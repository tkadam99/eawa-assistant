import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createClient } from "../packages/llm/src/index.js";
import type { LlmProvider } from "../packages/llm/src/index.js";

it("restores recorded provider time on hits and returns null for legacy cache entries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "eawa-cache-"));
  try {
    const complete = vi.fn<LlmProvider["complete"]>().mockResolvedValue({
      text: "{}",
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 2, outputTokens: 1 },
      latencyMs: 5,
    });
    const client = createClient({
      provider: { complete },
      env: { LLM_CACHE_DIR: directory },
    });
    const request = { model: "fixture", messages: [] };

    const live = await client.complete(request);
    expect(live.cached).toBe(false);
    expect(live.originalProviderLatencyMs).toEqual(expect.any(Number));
    expect(await client.complete(request)).toMatchObject({
      cached: true,
      latencyMs: 0,
      providerAttempts: [],
      originalProviderLatencyMs: live.originalProviderLatencyMs,
    });

    const name = (await readdir(directory)).find((file) => file.endsWith(".json"));
    if (!name) throw new Error("Expected a cache entry.");
    const path = join(directory, name);
    const entry = JSON.parse(await readFile(path, "utf8"));
    Reflect.deleteProperty(entry, "originalProviderLatencyMs");
    await writeFile(path, JSON.stringify(entry));
    expect(await client.complete(request)).toMatchObject({
      cached: true,
      providerAttempts: [],
      originalProviderLatencyMs: null,
    });
    expect(complete).toHaveBeenCalledTimes(1);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
