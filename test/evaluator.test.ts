import { expect, it, vi } from "vitest";
import type { RequestItem } from "../src/eval/dataset.js";
import { evaluate } from "../src/eval/index.js";
import type { Prediction } from "../src/eval/index.js";
import { formatReport } from "../src/eval/report.js";

it("counts wrong labels, invalid responses, latency, and all LLM attempts", async () => {
  const items: RequestItem[] = [
    {
      id: "eawa-1",
      text: "one",
      label: "incident",
      split: "dev",
      tags: [],
      verified: false,
    },
    {
      id: "eawa-2",
      text: "<two>|",
      label: "access_request",
      split: "dev",
      tags: [],
      verified: false,
    },
    {
      id: "eawa-3",
      text: "three",
      label: "access_request",
      split: "dev",
      tags: [],
      verified: false,
    },
  ];
  const live = {
    attempt: 1,
    inputTokens: 9,
    outputTokens: 3,
    cached: false,
    providerRetries: 1,
    confidence: 0.9,
    providerAttempts: [
      { providerLatencyMs: 40, rateLimiterWaitMs: 4 },
      { providerLatencyMs: 120, rateLimiterWaitMs: 6 },
    ],
  };
  const cached = {
    attempt: 2,
    inputTokens: 12,
    outputTokens: 6,
    cached: true,
    providerRetries: 0,
    confidence: 0.95,
    providerAttempts: [],
  };
  const classifier = vi
    .fn<(text: string) => Promise<Prediction>>()
    .mockResolvedValueOnce({
      valid: true,
      label: "incident",
      confidence: 0.9,
      calls: [live],
    })
    .mockResolvedValueOnce({ valid: true, label: "incident", confidence: 0.25 })
    .mockResolvedValueOnce({ valid: false, calls: [live, cached] });
  const clock = vi
    .spyOn(performance, "now")
    .mockReturnValueOnce(0)
    .mockReturnValueOnce(10)
    .mockReturnValueOnce(10)
    .mockReturnValueOnce(30)
    .mockReturnValueOnce(30)
    .mockReturnValueOnce(60);

  try {
    const result = await evaluate(items, classifier);
    expect(result).toMatchObject({
      accuracy: 1 / 3,
      invalidOutputs: 1,
      liveCalls: 4,
      cachedCalls: 1,
      providerRetries: 2,
      invalidOutputRetries: 1,
      p50LatencyMs: 20,
      liveProviderP50Ms: 80,
      liveProviderP95Ms: 120,
      totalRateLimiterWaitMs: 20,
      avgInputTokens: 10,
      avgOutputTokens: 4,
    });
    expect(result.confusion[0]).toMatchObject({ precision: 0.5, recall: 1 });
    expect(result.confusion[1].counts).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(result.confidenceByLabel[1]).toEqual({
      label: "access_request",
      count: 1,
      mean: 0.25,
      min: 0.25,
    });
    expect(result.confidenceByCorrectness).toEqual({
      correct: { count: 1, mean: 0.9, min: 0.9 },
      incorrect: { count: 1, mean: 0.25, min: 0.25 },
    });
    expect(result.wrong.map(({ item, got }) => [item.id, got])).toEqual([
      ["eawa-2", "incident"],
      ["eawa-3", "invalid"],
    ]);
    const report = formatReport(result, "llm", "dev", "2026-12-03", {
      model: "fixture-model",
      baseUrl: "https://example.test/v1",
    });
    expect(report.split("## Per-class metrics")[0]).toContain(
      "Model fixture-model\nBase URL https://example.test/v1",
    );
    expect(report).toContain("| Live provider p50 latency (ms) | 80.00 |");
    expect(report).toContain("| Live provider p95 latency (ms) | 120.00 |");
    expect(report).toContain("| Total rate-limiter wait (ms) | 20.00 |");
    expect(report).toContain(
      "| eawa-3 | 2/2 | cached | 0 | 0.950 | — | — | 12 | 6 |",
    );
    expect(report).toContain("| Incorrect | 1 | 0.250 | 0.250 |");
    expect(report).toContain(
      "| eawa-2 | &#60;two&#62;&#124; | access_request | incident |",
    );
  } finally {
    clock.mockRestore();
  }
});

it("shows no provider percentiles when every completion is cached", async () => {
  const item: RequestItem = {
    id: "eawa-1",
    text: "one",
    label: "incident",
    split: "dev",
    tags: [],
    verified: false,
  };
  const result = await evaluate([item], () => ({
    valid: true,
    label: "incident",
    calls: [{
      attempt: 1,
      cached: true,
      inputTokens: 9,
      outputTokens: 3,
      providerRetries: 0,
      providerAttempts: [],
    }],
  }));
  const report = formatReport(result, "llm", "dev", "2026-12-03");
  expect(result).toMatchObject({ liveCalls: 0, cachedCalls: 1 });
  expect(report).toContain("| Live provider p50 latency (ms) | — |");
  expect(report).toContain("| Live provider p95 latency (ms) | — |");
});
