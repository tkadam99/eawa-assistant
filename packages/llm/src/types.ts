export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; content: string; toolCallId: string };

export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema object describing the tool's arguments. */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Parsed arguments. This is an empty object if JSON parsing failed. */
  arguments: Record<string, unknown>;
  /** Set when the provider's arguments string cannot be parsed as a JSON object. */
  parseError?: string;
  /** Original provider arguments string, kept only when parseError is set. */
  rawArguments?: string;
  /** Opaque provider-specific data. Must be sent back unchanged on the same tool call. */
  extraContent?: Record<string, unknown>;
}

export interface CompleteRequest {
  model: string;
  messages: Message[];
  tools?: ToolDef[];
  /** Defaults to 0 when omitted. */
  temperature?: number;
  maxTokens?: number;
}

export type FinishReason = "stop" | "tool_calls" | "length" | "other";

export type ProviderAttemptTiming = {
  providerLatencyMs: number;
  rateLimiterWaitMs: number;
};

export interface CompleteResponse {
  text: string;
  toolCalls: ToolCall[];
  finishReason: FinishReason;
  usage: {
    inputTokens: number;
    outputTokens: number;
  };
  /** Fetch and response parsing time for the successful attempt. */
  latencyMs: number;
  /** Client time including queueing and retries. */
  totalMs: number;
  cached: boolean;
  /** Additional HTTP attempts made for this completion. Cache hits report zero. */
  providerRetries: number;
  /** Timings for the live attempts, including any retries. Empty on cache hits. */
  providerAttempts: ProviderAttemptTiming[];
  /** Provider time from the original live completion, excluding waits. */
  originalProviderLatencyMs: number | null;
}

export interface LlmProvider {
  complete(
    req: CompleteRequest,
  ): Promise<
    Omit<
      CompleteResponse,
      | "cached"
      | "totalMs"
      | "providerRetries"
      | "providerAttempts"
      | "originalProviderLatencyMs"
    >
  >;
}
