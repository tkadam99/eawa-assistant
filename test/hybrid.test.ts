import { expect, it, vi } from "vitest";
import type { LlmPrediction } from "../src/llm-classifier/index.js";
import { chooseBest, compare, requireFinalConfirmation, sweep } from "../src/hybrid/evaluation.js";
import { observeLlm, routeHybrid } from "../src/hybrid/index.js";
import type { RulesObservation } from "../src/hybrid/index.js";
import { decisionRecord } from "../src/hybrid/metrics.js";

const matched: RulesObservation = {
  prediction: { matched: true, label: "incident", confidence: 0.8, rule: "fixture" },
  latencyMs: 3,
};
const unmatched: RulesObservation = {
  prediction: { matched: false, confidence: 0 },
  latencyMs: 2,
};
const thresholds = { rulesThreshold: 0.8, llmThreshold: 0.9 };
const call = {
  attempt: 1,
  inputTokens: 12,
  outputTokens: 4,
  cached: true,
  providerRetries: 0,
  providerAttempts: [],
  originalProviderLatencyMs: 22,
};

function fixture(result: LlmPrediction | Error, rules = matched) {
  const classify = vi.fn<(text: string) => Promise<LlmPrediction>>();
  if (result instanceof Error) classify.mockRejectedValue(result);
  else classify.mockResolvedValue(result);
  return {
    classify,
    routes: { rules: vi.fn(() => rules), llm: () => observeLlm(classify, "sample") },
  };
}

const valid: LlmPrediction = {
  valid: true,
  output: { category: "knowledge", confidence: 0.9, reason: "fixture" },
  calls: [call],
  attempts: 1,
};
const invalid: LlmPrediction = {
  valid: false,
  error: "Invalid output",
  attempts: 2,
  calls: [call, { ...call, attempt: 2 }],
};

it("uses a rules match at the threshold and skips the LLM", async () => {
  const { routes, classify } = fixture(valid);
  const decision = await routeHybrid(routes, thresholds);
  expect(decision).toMatchObject({ path: "rules", label: "incident", llm: null });
  expect(classify).not.toHaveBeenCalled();
  expect(decisionRecord("eawa-001", decision)).toMatchObject({
    latencyMs: 3, attempts: 0, cachedOrLive: null,
  });
});

it("uses an LLM result at the threshold when rules are off and records its cache timing", async () => {
  const { routes } = fixture(valid);
  const decision = await routeHybrid(routes, { ...thresholds, rulesThreshold: "off" });
  expect(decisionRecord("eawa-002", decision)).toEqual({
    id: "eawa-002", path: "llm", label: "knowledge",
    rulesLabel: "incident", rulesConfidence: 0.8,
    llmLabel: "knowledge", llmConfidence: 0.9,
    latencyMs: 22, inputTokens: 12, outputTokens: 4, attempts: 1, cachedOrLive: "cached",
  });
});

it("sends low-confidence output to review and keeps its confidence in the log", async () => {
  const { routes } = fixture(valid, unmatched);
  const decision = await routeHybrid(routes, { ...thresholds, llmThreshold: 0.95 });
  expect(decisionRecord("eawa-003", decision)).toMatchObject({
    path: "review", label: null, llmLabel: "knowledge", llmConfidence: 0.9,
  });
});

it.each([invalid, new Error("provider failure")])(
  "reviews unsuccessful LLM results and allows the extra variant to fall back",
  async (result) => {
    const { routes } = fixture(result);
    const config = { ...thresholds, rulesThreshold: 0.95 };
    expect(await routeHybrid(routes, config)).toMatchObject({ path: "review", label: null });
    expect(await routeHybrid(routes, config, "llm_first")).toMatchObject({
      path: "rules_fallback", label: "incident",
    });
    expect(await routeHybrid(fixture(result, unmatched).routes, config, "llm_first"))
      .toMatchObject({ path: "review", label: null });
  },
);

it("does not fall back in LLM-first mode when valid confidence is too low", async () => {
  const { routes } = fixture(valid);
  const decision = await routeHybrid(routes, { ...thresholds, llmThreshold: 1 }, "llm_first");
  expect(decision).toMatchObject({ path: "review", label: null });
  expect(routes.rules).not.toHaveBeenCalled();
});

it("ranks settings by accuracy, LLM requests, then review rate", () => {
  const row = (name: string, accuracy: number, llmCalls: number, reviewRate: number) =>
    ({ name, summary: { accuracy, llmCalls, reviewRate } });
  const best = row("best", 0.9, 5, 0.1);
  expect(chooseBest([
    row("more review", 0.9, 5, 0.2),
    row("more LLM calls", 0.9, 6, 0),
    row("lower accuracy", 0.8, 0, 0),
    best,
  ])).toBe(best);
});

it("replays all threshold settings over the supplied observations", async () => {
  const { routes, classify } = fixture(valid);
  const llm = await routes.llm();
  const result = await sweep([{
    item: {
      id: "eawa-001", text: "fixture", label: "knowledge",
      split: "dev", tags: [], verified: false,
    },
    rules: matched,
    llm,
  }]);
  expect(result.primary).toHaveLength(35);
  expect(result.extra).toHaveLength(7);
  expect(result.extra.find((row) => row.llmThreshold === 1)?.summary).toMatchObject({
    accuracy: 0,
    autoLabeledAccuracy: null,
    reviewRate: 1,
  });
  expect(classify).toHaveBeenCalledTimes(1);
});

it("reports the chosen point first and replays pre-declared points without calling the LLM again", async () => {
  const { routes, classify } = fixture(valid);
  const llm = await routes.llm();
  const comparisonPoints = [
    { rulesThreshold: 0.7, llmThreshold: 0.8 },
    { rulesThreshold: 0.8, llmThreshold: 0.8 },
  ];
  const { hybrid, summaries, comparisons } = await compare(
    [{
      item: {
        id: "eawa-031", text: "fixture", label: "knowledge",
        split: "test", tags: [], verified: true,
      },
      rules: matched,
      llm,
    }],
    { rulesThreshold: "off", llmThreshold: 0.8 },
    comparisonPoints,
  );

  expect(hybrid[0].decision).toMatchObject({ path: "llm", label: "knowledge" });
  expect(summaries.map(({ method }) => method)).toEqual([
    "Hybrid (chosen)", "Rules only", "LLM only", "LLM-first (extra)",
  ]);
  expect(comparisons.map(({ point }) => point)).toEqual(comparisonPoints);
  for (const { summary } of comparisons) {
    expect(summary).toMatchObject({ accuracy: 0, llmCalls: 0, p50LatencyMs: 3 });
  }
  expect(classify).toHaveBeenCalledTimes(1);
});

it("prints the expected calls and requires explicit final authorization", () => {
  const print = vi.fn();
  expect(() => requireFinalConfirmation(30, false, print)).toThrow("--yes");
  expect(print).toHaveBeenCalledWith(expect.stringContaining("30 initial LLM calls"));
  expect(() => requireFinalConfirmation(30, true, print)).not.toThrow();
});
