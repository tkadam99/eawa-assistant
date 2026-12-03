import { describe, expect, it } from "vitest";
import { validateOutput } from "../src/llm-classifier/validator.js";

const output = { category: "incident", confidence: 1, reason: "VPN failure" };

describe("classifier output validation", () => {
  it("accepts the exact output contract", () => {
    expect(validateOutput(JSON.stringify(output))).toEqual({
      valid: true,
      output,
    });
  });

  it("accepts a single outer JSON fence", () => {
    const fenced =
      "\x60\x60\x60json\n" + JSON.stringify(output) + "\n\x60\x60\x60";
    expect(validateOutput(fenced)).toEqual({ valid: true, output });
    expect(validateOutput("Result:\n" + fenced).valid).toBe(false);
  });

  it.each(
    [
      { ...output, category: "other" },
      { ...output, extra: true },
      { ...output, confidence: -0.01 },
      { ...output, confidence: 1.01 },
      { ...output, confidence: "1" },
      { ...output, reason: "   " },
      { ...output, reason: "x".repeat(200) },
      [output],
    ].map((payload) => ({ payload })),
  )("rejects invalid payload %#", ({ payload }) => {
    expect(validateOutput(JSON.stringify(payload)).valid).toBe(false);
  });
});
