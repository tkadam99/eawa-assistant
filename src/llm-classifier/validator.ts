import { z } from "zod";
import { LABELS } from "../labels.js";

const confidenceSchema = z.number().min(0).max(1);
const reportedConfidenceSchema = z.object({ confidence: confidenceSchema });

const outputSchema = z.strictObject({
  category: z.enum(LABELS),
  confidence: confidenceSchema,
  reason: z
    .string()
    .max(199)
    .refine((reason) => reason.trim().length > 0),
});
export type ClassifierOutput = z.infer<typeof outputSchema>;
export type ValidationResult =
  { valid: true; output: ClassifierOutput } | { valid: false; error: string };

const fence =
  /^[ \t\r\n]*\x60\x60\x60(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60\x60\x60[ \t\r\n]*$/i;
function parseOutput(text: string): unknown {
  return JSON.parse(fence.exec(text)?.[1] ?? text);
}

export function readReportedConfidence(text: string): number | undefined {
  try {
    const reported = reportedConfidenceSchema.safeParse(parseOutput(text));
    return reported.success ? reported.data.confidence : undefined;
  } catch {
    return undefined;
  }
}

const fieldErrors = {
  category: "category must be one of the allowed categories",
  confidence: "confidence must be a number between 0 and 1",
  reason:
    "reason must contain 1 to 199 characters and include non-whitespace text",
} as const;

export function validateOutput(text: string): ValidationResult {
  let value: unknown;
  try {
    value = parseOutput(text);
  } catch {
    return {
      valid: false,
      error: "The response must be a single JSON object.",
    };
  }
  const result = outputSchema.safeParse(value);
  if (result.success) return { valid: true, output: result.data };

  // Retry diagnostics use fixed text, never content or keys from the response.
  const errors = result.error.issues.map(({ code, path }) => {
    const field = path[0];
    if (code === "unrecognized_keys") return "extra keys are forbidden";
    if (field === "category" || field === "confidence" || field === "reason") {
      return fieldErrors[field];
    }
    return "response must be an object with category, confidence, and reason";
  });
  return { valid: false, error: [...new Set(errors)].join("; ") + "." };
}
