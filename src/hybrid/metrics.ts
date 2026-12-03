import type { RequestItem } from "../eval/dataset.js";
import type { Decision, Path } from "./index.js";

export const paths = ["rules", "llm", "review", "rules_fallback"] as const;

function providerAttempts(decision: Decision) {
  const llm = decision.llm;
  if (!llm) return [];
  return [
    ...llm.calls.flatMap((call) => call.cached ? [] : call.providerAttempts),
    ...llm.failedProviderAttempts,
  ];
}

export function decisionRecord(id: string, decision: Decision) {
  const { path, label, rules, llm } = decision;
  const calls = llm?.calls ?? [];
  const llmOutput = llm?.prediction?.valid ? llm.prediction.output : null;
  const cachedCalls = calls.filter((call) => call.cached).length;
  const liveAttempts = providerAttempts(decision);
  const failed = llm !== null && llm.prediction === null;
  const live = liveAttempts.length > 0 || failed || calls.some((call) => !call.cached);
  const cachedOrLive = live ? (cachedCalls ? "mixed" : "live") : cachedCalls ? "cached" : null;
  const cachedTimes = calls.filter((call) => call.cached).map(
    (call) => call.originalProviderLatencyMs ?? null,
  );
  const missingTime = cachedTimes.some((time) => time === null) ||
    (failed && !llm?.failedProviderAttempts.length);
  const providerTime = liveAttempts.reduce(
    (sum, attempt) => sum + attempt.providerLatencyMs,
    0,
  ) + cachedTimes.reduce<number>((sum, time) => sum + (time ?? 0), 0);
  const latencyMs = !llm
    ? rules?.latencyMs ?? null
    : missingTime
      ? null
      : providerTime + (path === "rules_fallback" ? rules?.latencyMs ?? 0 : 0);

  return {
    id,
    path,
    label,
    rulesLabel: rules?.prediction.matched ? rules.prediction.label : null,
    rulesConfidence: rules?.prediction.confidence ?? null,
    llmLabel: llmOutput?.category ?? null,
    llmConfidence: llmOutput?.confidence ?? null,
    latencyMs,
    inputTokens: calls.reduce((sum, call) => sum + call.inputTokens, 0),
    outputTokens: calls.reduce((sum, call) => sum + call.outputTokens, 0),
    attempts: calls.length + Number(failed),
    cachedOrLive,
  };
}

function percentile(sorted: readonly number[], fraction: number) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function ratio(numerator: number, denominator: number) {
  return denominator ? numerator / denominator : 0;
}

export type EvaluationRow = { item: RequestItem; decision: Decision };
export type DecisionRecord = ReturnType<typeof decisionRecord>;

export function summarize(rows: readonly EvaluationRow[]) {
  const pathCounts: Record<Path, number> = { rules: 0, llm: 0, review: 0, rules_fallback: 0 };
  let correct = 0;
  let llmCalls = 0;
  let cachedCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const latencies: number[] = [];
  const liveLatencies: number[] = [];
  for (const { item, decision } of rows) {
    const record = decisionRecord(item.id, decision);
    pathCounts[record.path]++;
    if (record.label === item.label) correct++;
    if (decision.llm) llmCalls++;
    cachedCalls += decision.llm?.calls.filter((call) => call.cached).length ?? 0;
    inputTokens += record.inputTokens;
    outputTokens += record.outputTokens;
    if (record.latencyMs !== null) latencies.push(record.latencyMs);
    liveLatencies.push(...providerAttempts(decision).map((attempt) => attempt.providerLatencyMs));
  }
  latencies.sort((a, b) => a - b);
  liveLatencies.sort((a, b) => a - b);
  const autoLabeled = rows.length - pathCounts.review;

  return {
    accuracy: ratio(correct, rows.length),
    autoLabeledAccuracy: autoLabeled ? correct / autoLabeled : null,
    reviewRate: ratio(pathCounts.review, rows.length),
    pathCounts,
    llmCalls,
    llmShare: ratio(llmCalls, rows.length),
    p50LatencyMs: percentile(latencies, 0.5),
    latencySamples: latencies.length,
    liveCalls: liveLatencies.length,
    cachedCalls,
    liveP50Ms: percentile(liveLatencies, 0.5),
    liveP95Ms: percentile(liveLatencies, 0.95),
    inputTokens,
    outputTokens,
  };
}

export type Summary = ReturnType<typeof summarize>;
