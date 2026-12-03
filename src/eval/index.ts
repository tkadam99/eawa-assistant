import { LABELS } from "../labels.js";
import type { Label } from "../labels.js";
import type { CallTelemetry } from "../llm-classifier/index.js";
import type { RequestItem } from "./dataset.js";

export type Prediction =
  | {
      valid: true;
      label: Label;
      confidence?: number;
      calls?: CallTelemetry[];
    }
  | { valid: false; calls?: CallTelemetry[] };
export type Classifier = (text: string) => Prediction | Promise<Prediction>;
export type Method = "rules" | "llm";
export const predictionColumns = [...LABELS, "invalid"] as const;
type Predicted = (typeof predictionColumns)[number];

type Outcome = {
  item: RequestItem;
  got: Predicted;
  confidence?: number;
  latencyMs: number;
  calls: CallTelemetry[];
};

function ratio(numerator: number, denominator: number) {
  return denominator ? numerator / denominator : 0;
}

function percentile(sorted: readonly number[], fraction: number) {
  if (!sorted.length) return undefined;
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function summarizeConfidence(outcomes: readonly Outcome[]) {
  const scores = outcomes.flatMap(({ confidence }) =>
    confidence === undefined ? [] : [confidence],
  );
  return {
    count: scores.length,
    mean: scores.length
      ? scores.reduce((sum, score) => sum + score, 0) / scores.length
      : undefined,
    min: scores.length ? Math.min(...scores) : undefined,
  };
}

export async function evaluate(
  items: readonly RequestItem[],
  classify: Classifier,
) {
  const outcomes: Outcome[] = [];
  for (const item of items) {
    const startedAt = performance.now();
    const prediction = await classify(item.text);
    outcomes.push({
      item,
      got: prediction.valid ? prediction.label : "invalid",
      confidence: prediction.valid ? prediction.confidence : undefined,
      latencyMs: performance.now() - startedAt,
      calls: prediction.calls ?? [],
    });
  }

  const wrong = outcomes.filter(({ item, got }) => item.label !== got);
  const confidenceByLabel = LABELS.map((label) => ({
    label,
    ...summarizeConfidence(outcomes.filter(({ item }) => item.label === label)),
  }));
  const confidenceByCorrectness = {
    correct: summarizeConfidence(outcomes.filter(({ item, got }) => item.label === got)),
    incorrect: summarizeConfidence(wrong),
  };
  const confusion = LABELS.map((label) => {
    const expected = outcomes.filter(({ item }) => item.label === label);
    const counts = predictionColumns.map(
      (predicted) => expected.filter(({ got }) => got === predicted).length,
    );
    const correct = expected.filter(({ got }) => got === label).length;
    const predictedCount = outcomes.filter(({ got }) => got === label).length;
    return {
      label,
      counts,
      support: expected.length,
      precision: ratio(correct, predictedCount),
      recall: ratio(correct, expected.length),
    };
  });
  const calls = outcomes.flatMap(({ item, calls }) =>
    calls.map((call) => ({ id: item.id, attempts: calls.length, ...call })),
  );
  const cachedCalls = calls.filter(({ cached }) => cached).length;
  const liveAttempts = calls
    .filter(({ cached }) => !cached)
    .flatMap(({ providerAttempts }) => providerAttempts);
  const liveLatencies = liveAttempts
    .map(({ providerLatencyMs }) => providerLatencyMs)
    .sort((a, b) => a - b);
  const providerRetries = calls.reduce(
    (total, call) => total + call.providerRetries,
    0,
  );
  const invalidOutputRetries = outcomes.reduce(
    (total, outcome) => total + Math.max(0, outcome.calls.length - 1),
    0,
  );
  const latencies = outcomes
    .map(({ latencyMs }) => latencyMs)
    .sort((a, b) => a - b);
  const middle = Math.floor(latencies.length / 2);
  const p50LatencyMs =
    latencies.length % 2
      ? latencies[middle]
      : ((latencies[middle - 1] ?? 0) + (latencies[middle] ?? 0)) / 2;

  return {
    count: outcomes.length,
    accuracy: ratio(outcomes.length - wrong.length, outcomes.length),
    confusion,
    confidenceByLabel,
    confidenceByCorrectness,
    invalidOutputs: outcomes.filter(({ got }) => got === "invalid").length,
    liveCalls: liveAttempts.length,
    cachedCalls,
    providerRetries,
    invalidOutputRetries,
    p50LatencyMs,
    liveProviderP50Ms: percentile(liveLatencies, 0.5),
    liveProviderP95Ms: percentile(liveLatencies, 0.95),
    totalRateLimiterWaitMs: liveAttempts.reduce(
      (total, attempt) => total + attempt.rateLimiterWaitMs,
      0,
    ),
    avgInputTokens: ratio(
      calls.reduce((sum, call) => sum + call.inputTokens, 0),
      calls.length,
    ),
    avgOutputTokens: ratio(
      calls.reduce((sum, call) => sum + call.outputTokens, 0),
      calls.length,
    ),
    wrong,
    calls,
  };
}

export type Evaluation = Awaited<ReturnType<typeof evaluate>>;
