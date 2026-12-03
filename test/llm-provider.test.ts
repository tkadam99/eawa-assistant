import { expect, it, vi } from "vitest";
import { LlmError } from "../packages/llm/src/errors.js";
import { createOpenAICompatibleProvider } from "../packages/llm/src/openai-compatible.js";
import { rateLimitProvider } from "../packages/llm/src/rate-limit.js";
import type { LlmProvider } from "../packages/llm/src/types.js";

const request = { model: "gemini-3.5-flash-lite", messages: [] };

it("reports the provider message and connection context without credentials", async () => {
  const key = "fixture-key-do-not-print";
  const headerValue = "different-fixture-header-value";
  const baseUrl = "https://example.test/v1beta/openai";
  const response = Response.json(
    {
      error: {
        message: `Service temporarily unavailable for ${key}.\nAuthorization: ${headerValue}`,
      },
    },
    { status: 503 },
  );
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  try {
    const provider = createOpenAICompatibleProvider({
      LLM_API_KEY: key,
      LLM_BASE_URL: baseUrl,
      LLM_DEBUG_ERRORS: "1",
    });
    const failure = await provider.complete(request).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LlmError);
    if (!(failure instanceof LlmError)) throw new Error("Expected an LLM error.");
    expect(failure.status).toBe(503);
    expect(failure.message).toContain("HTTP 503");
    expect(failure.message).toContain("Service temporarily unavailable");
    expect(failure.message).toContain(request.model);
    expect(failure.message).toContain(baseUrl);
    expect(failure.message).not.toContain(key);
    expect(failure.message).not.toContain(headerValue);
    expect(failure.message).not.toMatch(/authorization/i);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses increasing backoff and stops after three provider attempts", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "performance"] });
  try {
    const unavailable = new LlmError("Unavailable", {
      status: 503,
      retryable: true,
    });
    const complete = vi.fn<LlmProvider["complete"]>()
      .mockRejectedValueOnce(new LlmError("Limited", {
        status: 429,
        retryable: true,
      }))
      .mockRejectedValue(unavailable);
    const provider = rateLimitProvider({ complete }, {});
    const failure = provider.complete(request).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(complete).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(complete).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(complete).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await failure).toMatchObject({ status: 503, providerRetries: 2 });
    expect(complete).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it("measures provider time separately from the wait for a rate-limit slot", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "performance"] });
  try {
    const complete = vi.fn<LlmProvider["complete"]>(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 75));
      return {
        text: "{}",
        toolCalls: [],
        finishReason: "stop",
        usage: { inputTokens: 1, outputTokens: 1 },
        latencyMs: 75,
      };
    });
    const provider = rateLimitProvider({ complete }, {});
    const first = provider.complete(request);
    const second = provider.complete(request);

    await vi.advanceTimersByTimeAsync(5_075);
    expect((await first).providerAttempts).toEqual([
      { providerLatencyMs: 75, rateLimiterWaitMs: 0 },
    ]);
    expect((await second).providerAttempts).toEqual([
      { providerLatencyMs: 75, rateLimiterWaitMs: 5_000 },
    ]);
  } finally {
    vi.useRealTimers();
  }
});
