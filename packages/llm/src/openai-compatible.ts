import { LlmError } from "./errors.js";
import type {
  CompleteRequest,
  LlmProvider,
  Message,
  ToolCall,
} from "./types.js";

function encodeMessage(message: Message) {
  switch (message.role) {
    case "tool":
      return {
        role: message.role,
        content: message.content,
        tool_call_id: message.toolCallId,
      };
    case "assistant":
      return {
        role: message.role,
        content: message.content,
        tool_calls: message.toolCalls?.map((call) => ({
          id: call.id,
          type: "function",
          ...(call.extraContent !== undefined && {
            extra_content: call.extraContent,
          }),
          function: {
            name: call.name,
            arguments: call.rawArguments ?? JSON.stringify(call.arguments),
          },
        })),
      };
    default:
      return { role: message.role, content: message.content };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidResponse(reason: string, options?: ErrorOptions) {
  return new LlmError(
    `The LLM provider returned an invalid completion response (${reason}).`,
    {
      retryable: false,
      ...options,
    },
  );
}

function decodeToolCall(call: unknown): ToolCall {
  if (!isRecord(call)) throw invalidResponse("tool_calls[] is not an object");
  if (call.type !== "function")
    throw invalidResponse("tool_calls[].type is not function");
  if (typeof call.id !== "string")
    throw invalidResponse("tool_calls[].id missing");
  if (!isRecord(call.function))
    throw invalidResponse("tool_calls[].function missing");
  if (typeof call.function.name !== "string")
    throw invalidResponse("tool_calls[].function.name missing");
  if (typeof call.function.arguments !== "string")
    throw invalidResponse("tool_calls[].function.arguments is not a string");

  const { name, arguments: rawArguments } = call.function;
  const toolCall = {
    id: call.id,
    name,
    ...(isRecord(call.extra_content) && { extraContent: call.extra_content }),
  };
  try {
    const args: unknown = JSON.parse(rawArguments);
    if (isRecord(args)) return { ...toolCall, arguments: args };
  } catch {
    // Keep the original string for replay without exposing it in the diagnostic.
  }
  return {
    ...toolCall,
    arguments: {},
    parseError: "Tool arguments must be a JSON object.",
    rawArguments,
  };
}

function decodeCompletion(
  data: unknown,
): Omit<Awaited<ReturnType<LlmProvider["complete"]>>, "latencyMs"> {
  if (!isRecord(data)) throw invalidResponse("body is not an object");
  if (data.choices == null) throw invalidResponse("choices missing");
  if (!Array.isArray(data.choices))
    throw invalidResponse("choices is not an array");
  const choice: unknown = data.choices[0];
  if (!isRecord(choice)) throw invalidResponse("choices[0] missing");
  if (!isRecord(choice.message))
    throw invalidResponse("choices[0].message missing");
  const { content, tool_calls: calls } = choice.message;
  if (content != null && typeof content !== "string")
    throw invalidResponse("message.content has an unexpected type");
  if (calls != null && !Array.isArray(calls))
    throw invalidResponse("tool_calls is not an array");

  if (!isRecord(data.usage)) throw invalidResponse("usage missing");
  const { prompt_tokens: inputTokens, completion_tokens: outputTokens } =
    data.usage;
  if (typeof inputTokens !== "number")
    throw invalidResponse("usage.prompt_tokens is not a number");
  if (typeof outputTokens !== "number")
    throw invalidResponse("usage.completion_tokens is not a number");

  const reason = choice.finish_reason;
  return {
    text: content ?? "",
    toolCalls: calls?.map(decodeToolCall) ?? [],
    finishReason:
      reason === "stop" || reason === "tool_calls" || reason === "length"
        ? reason
        : "other",
    usage: { inputTokens, outputTokens },
  };
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const value = header.trim();
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1_000
    : Date.parse(value) - Date.now();
  return Number.isSafeInteger(ms) ? Math.max(0, ms) : undefined;
}

export function redactDiagnostic(
  value: string,
  apiKey: string | undefined,
): string {
  let redacted = value;
  if (apiKey) {
    const forms = [
      apiKey,
      encodeURIComponent(apiKey),
      JSON.stringify(apiKey).slice(1, -1),
    ];
    for (const form of forms) redacted = redacted.replaceAll(form, "[redacted]");
  }
  return redacted
    .replace(
      /\b(?:proxy-)?authorization\b["']?[ \t]*[:=][^\r\n]*(?:(?:\r\n?|\n)[ \t]+[^\r\n]*)*/gi,
      "[redacted header]",
    )
    .replace(/\bbearer[ \t]+[^\s"',;}\]]+/gi, "[redacted credential]")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .trim();
}

async function providerErrorMessage(
  response: Response,
  apiKey: string | undefined,
) {
  let body: string;
  try {
    body = await response.text();
  } catch {
    return "";
  }
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    const contentType = response.headers.get("content-type");
    return !contentType || /^text\/plain\b/i.test(contentType)
      ? redactDiagnostic(body, apiKey).slice(0, 300)
      : "";
  }
  if (Array.isArray(data)) data = data[0];
  if (!isRecord(data)) return "";
  const providerError = isRecord(data.error) ? data.error.message : data.error;
  const message =
    typeof providerError === "string" ? providerError : data.message;
  return typeof message === "string"
    ? redactDiagnostic(message, apiKey).slice(0, 300)
    : "";
}

async function httpError(
  response: Response,
  debug: boolean,
  apiKey: string | undefined,
  model: string,
  baseUrl: string,
): Promise<LlmError> {
  const { status } = response;
  const detail = new Map([
    [400, "Check the request, tool schemas, and model parameters."],
    [401, "Check LLM_API_KEY."],
    [403, "Check the key's permissions and model access."],
    [404, "Check LLM_MODEL and model access."],
    [429, "The rate limit or quota was exceeded."],
  ]).get(status);
  const retryAfter = retryAfterMs(response.headers.get("retry-after"));
  const providerDetail = debug ? await providerErrorMessage(response, apiKey) : "";
  if (!debug) void response.body?.cancel().catch(() => undefined);
  return new LlmError(
    [
      `LLM provider request failed (HTTP ${status}).`,
      `Model ${redactDiagnostic(model, apiKey)}.`,
      `Base URL ${redactDiagnostic(baseUrl, apiKey)}.`,
      detail,
      providerDetail && `Provider message: ${providerDetail}`,
    ]
      .filter(Boolean)
      .join(" "),
    {
      status,
      retryable: status === 429 || (status >= 500 && status < 600),
      retryAfterMs: retryAfter,
    },
  );
}

export function readBaseUrl(value: string | undefined) {
  const invalidBaseUrl = (options?: ErrorOptions) =>
    new LlmError(
      "LLM_BASE_URL must be an HTTPS base URL or use HTTP with localhost or 127.0.0.1. Omit credentials, query parameters, and fragments.",
      { retryable: false, ...options },
    );
  let url: URL;
  try {
    url = new URL(value?.trim() || "https://api.openai.com/v1");
  } catch (error) {
    throw invalidBaseUrl({ cause: error });
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw invalidBaseUrl();
  }
  const baseUrl = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  return { baseUrl, endpoint: `${baseUrl}/chat/completions`, local };
}

function transportError(signal: AbortSignal, options: ErrorOptions) {
  return new LlmError(
    signal.aborted
      ? "The LLM provider request timed out."
      : "Could not reach the LLM provider.",
    { retryable: true, ...options },
  );
}

export function createOpenAICompatibleProvider(
  env: NodeJS.ProcessEnv,
): LlmProvider {
  const { baseUrl, endpoint, local } = readBaseUrl(env.LLM_BASE_URL);
  const apiKey = env.LLM_API_KEY?.trim() || undefined;
  if (!apiKey && !local)
    throw new LlmError("Set LLM_API_KEY to use the LLM provider.", {
      retryable: false,
    });

  const timeoutMs = Number(env.LLM_TIMEOUT_MS?.trim() || "60000");
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2_147_483_647
  ) {
    throw new LlmError(
      "LLM_TIMEOUT_MS must be a positive integer up to 2147483647.",
      { retryable: false },
    );
  }
  const maxTokensParam = env.LLM_MAX_TOKENS_PARAM?.trim() || "max_tokens";
  const debug = env.LLM_DEBUG_ERRORS === "1";

  return {
    async complete(req: CompleteRequest) {
      let body: string;
      try {
        body = JSON.stringify({
          model: req.model,
          messages: req.messages.map(encodeMessage),
          tools: req.tools?.map((tool) => ({
            type: "function",
            function: tool,
          })),
          temperature: req.temperature ?? 0,
          ...(req.maxTokens !== undefined && {
            [maxTokensParam]: req.maxTokens,
          }),
        });
      } catch (error) {
        throw new LlmError(
          "Could not encode the LLM provider request as JSON.",
          { retryable: false, cause: error },
        );
      }

      // A provider error can echo the opaque data sent back on a tool call.
      const allowDebug =
        debug &&
        !req.messages.some(
          (message) =>
            message.role === "assistant" &&
            message.toolCalls?.some((call) => call.extraContent !== undefined),
        );
      const startedAt = performance.now();
      const signal = AbortSignal.timeout(timeoutMs);
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          redirect: "error",
          signal,
          headers: {
            ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
            "Content-Type": "application/json",
          },
          body,
        });
      } catch (error) {
        throw transportError(signal, { cause: error });
      }
      if (!response.ok) {
        throw await httpError(response, allowDebug, apiKey, req.model, baseUrl);
      }

      let data: unknown;
      try {
        data = await response.json();
      } catch (error) {
        throw signal.aborted || !(error instanceof SyntaxError)
          ? transportError(signal, { cause: error })
          : invalidResponse("body is not valid JSON", { cause: error });
      }
      const result = decodeCompletion(data);
      return { ...result, latencyMs: performance.now() - startedAt };
    },
  };
}
