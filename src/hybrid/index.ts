import { z } from "zod";
import type { ProviderAttemptTiming } from "../../packages/llm/src/index.js";
import type { Label } from "../labels.js";
import { LlmClassifierError } from "../llm-classifier/index.js";
import type { CallTelemetry, LlmPrediction } from "../llm-classifier/index.js";
import type { RulePrediction } from "../rules/index.js";

const confidence = z.number().min(0).max(1);
export const thresholdsSchema = z.strictObject({
  rulesThreshold: z.union([z.literal("off"), z.number()]),
  llmThreshold: confidence,
});
export type Thresholds = z.infer<typeof thresholdsSchema>;
export type Variant = "hybrid" | "llm_first";
export type Path = "rules" | "llm" | "review" | "rules_fallback";

export type RulesObservation = {
  prediction: RulePrediction;
  latencyMs: number;
};

export type LlmObservation = {
  prediction: LlmPrediction | null;
  calls: CallTelemetry[];
  failedProviderAttempts: ProviderAttemptTiming[];
};

export type Decision = {
  path: Path;
  label: Label | null;
  rules: RulesObservation | null;
  llm: LlmObservation | null;
};

export function observeRules(
  classify: (text: string) => RulePrediction,
  text: string,
): RulesObservation {
  const started = performance.now();
  const prediction = classify(text);
  return { prediction, latencyMs: performance.now() - started };
}

export async function observeLlm(
  classify: (text: string) => Promise<LlmPrediction>,
  text: string,
): Promise<LlmObservation> {
  try {
    const prediction = await classify(text);
    return { prediction, calls: prediction.calls, failedProviderAttempts: [] };
  } catch (error) {
    // The classifier's provider failure carries telemetry from earlier attempts.
    return {
      prediction: null,
      calls: error instanceof LlmClassifierError ? error.calls : [],
      failedProviderAttempts:
        error instanceof LlmClassifierError ? error.failedProviderAttempts : [],
    };
  }
}

export function decideWithLlm(
  rules: RulesObservation | null,
  llm: LlmObservation,
  threshold: number,
): Decision {
  const result = llm.prediction;
  if (result?.valid && result.output.confidence >= threshold) {
    return { path: "llm", label: result.output.category, rules, llm };
  }
  return { path: "review", label: null, rules, llm };
}

export async function routeHybrid(
  observe: {
    rules: () => RulesObservation;
    llm: () => Promise<LlmObservation>;
  },
  thresholds: Thresholds,
  variant: Variant = "hybrid",
): Promise<Decision> {
  if (variant === "llm_first") {
    const llm = await observe.llm();
    if (llm.prediction?.valid) {
      return decideWithLlm(null, llm, thresholds.llmThreshold);
    }
    const rules = observe.rules();
    return rules.prediction.matched
      ? { path: "rules_fallback", label: rules.prediction.label, rules, llm }
      : { path: "review", label: null, rules, llm };
  }

  const rules = observe.rules();
  if (
    thresholds.rulesThreshold !== "off" &&
    rules.prediction.matched &&
    rules.prediction.confidence >= thresholds.rulesThreshold
  ) {
    return { path: "rules", label: rules.prediction.label, rules, llm: null };
  }
  return decideWithLlm(rules, await observe.llm(), thresholds.llmThreshold);
}
