import { LlmError } from "../../packages/llm/src/index.js";
import type {
  LlmClient,
  ProviderAttemptTiming,
} from "../../packages/llm/src/index.js";
import { LABELS } from "../labels.js";
import { readReportedConfidence, validateOutput } from "./validator.js";
import type { ValidationResult } from "./validator.js";

export type CallTelemetry = {
  attempt: number;
  inputTokens: number;
  outputTokens: number;
  cached: boolean;
  providerRetries: number;
  providerAttempts: ProviderAttemptTiming[];
  confidence?: number;
};
export type LlmPrediction = ValidationResult & {
  attempts: number;
  calls: CallTelemetry[];
};

export function createLlmClassifier(
  client: LlmClient,
  prompt: string,
  model: string,
) {
  const system = prompt.replace("{{LABELS}}", LABELS.join(", "));
  return async (text: string): Promise<LlmPrediction> => {
    const untrusted = JSON.stringify(text)
      .replaceAll("<", "\\u003c")
      .replaceAll(">", "\\u003e");
    const content = `<untrusted_input>\n${untrusted}\n</untrusted_input>`;
    const calls: CallTelemetry[] = [];

    async function attempt(retry?: string): Promise<ValidationResult> {
      const completion = await client.complete({
        model,
        temperature: 0,
        messages: [
          {
            role: "system",
            content: retry
              ? `${system}\n\nValidation error on the previous attempt: ${retry} Return a corrected JSON object.`
              : system,
          },
          { role: "user", content },
        ],
      });
      const validation = validateOutput(completion.text);
      calls.push({
        attempt: calls.length + 1,
        inputTokens: completion.usage.inputTokens,
        outputTokens: completion.usage.outputTokens,
        cached: completion.cached,
        providerRetries: completion.providerRetries,
        providerAttempts: completion.providerAttempts,
        confidence: validation.valid
          ? validation.output.confidence
          : readReportedConfidence(completion.text),
      });
      if (completion.toolCalls.length) {
        return {
          valid: false,
          error: "Tool calls are forbidden. Return JSON only.",
        };
      }
      return validation;
    }

    try {
      let result = await attempt();
      if (!result.valid) result = await attempt(result.error);
      return { ...result, calls, attempts: calls.length };
    } catch (error) {
      if (!(error instanceof LlmError)) throw error;
      const providerRetries = calls.reduce(
        (total, call) => total + call.providerRetries,
        error.providerRetries,
      );
      throw new Error(
        `${error.message} Provider retries for this request: ${providerRetries}. Invalid-output retries for this request: ${calls.length}.`,
        { cause: error },
      );
    }
  };
}
