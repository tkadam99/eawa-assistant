import { predictionColumns } from "./index.js";
import type { Split } from "./dataset.js";
import type { Evaluation, Method } from "./index.js";

export type LlmRunInfo = { model: string; baseUrl: string };

export function table(headers: readonly string[], rows: (string | number)[][]) {
  return [headers, headers.map(() => "---"), ...rows]
    .map((row) => `| ${row.join(" | ")} |`)
    .join("\n");
}

function escapedText(value: string) {
  // Prevent untrusted text from creating Markdown, HTML, or terminal controls.
  return Array.from(value, (character) =>
    /[\p{P}\p{S}\p{C}\p{Zl}\p{Zp}]/u.test(character)
      ? `&#${character.codePointAt(0)};`
      : character,
  ).join("");
}

const percent = (number: number) => `${(number * 100).toFixed(2)}%`;
const milliseconds = (value: number | undefined) => value?.toFixed(2) ?? "—";
const confidence = (value: number | undefined) => value?.toFixed(3) ?? "—";

export function formatReport(
  result: Evaluation,
  method: Method,
  split: Split,
  date: string,
  llm?: LlmRunInfo,
) {
  const heading = [`# ${method} evaluation · ${split} · ${date}`];
  if (llm) {
    heading.push(
      [
        "```text",
        `Model ${llm.model}`,
        `Base URL ${llm.baseUrl}`,
        "```",
      ].join("\n"),
    );
  }
  const latencyRows =
    method === "llm"
      ? [
          ["Live provider p50 latency (ms)", milliseconds(result.liveProviderP50Ms)],
          ["Live provider p95 latency (ms)", milliseconds(result.liveProviderP95Ms)],
          ["Total rate-limiter wait (ms)", milliseconds(result.totalRateLimiterWaitMs)],
        ]
      : [["p50 request latency (ms)", milliseconds(result.p50LatencyMs)]];
  const sections = [
    ...heading,
    table(
      ["Metric", "Value"],
      [
        ["Requests", result.count],
        ["Accuracy", percent(result.accuracy)],
        ["Invalid outputs", result.invalidOutputs],
        ["Live calls", result.liveCalls],
        ["Cached calls", result.cachedCalls],
      ["Provider retries", result.providerRetries],
      ["Invalid-output retries", result.invalidOutputRetries],
      ...latencyRows,
        ["Average input tokens per call", result.avgInputTokens.toFixed(2)],
        ["Average output tokens per call", result.avgOutputTokens.toFixed(2)],
      ],
    ),
    "## Per-class metrics",
    table(
      ["Label", "Support", "Precision", "Recall"],
      result.confusion.map(({ label, support, precision, recall }) => [
        label,
        support,
        percent(precision),
        percent(recall),
      ]),
    ),
    "## Confusion matrix",
    table(
      ["Expected ↓ / Predicted →", ...predictionColumns],
      result.confusion.map(({ label, counts }) => [label, ...counts]),
    ),
    "## Wrong predictions",
    result.wrong.length
      ? table(
          ["ID", "Text", "Expected", "Got"],
          result.wrong.map(({ item, got }) => [
            item.id,
            escapedText(item.text),
            item.label,
            got,
          ]),
        )
      : "None.",
  ];

  if (method === "llm") {
    const { correct, incorrect } = result.confidenceByCorrectness;
    sections.push(
      "## Self-reported confidence",
      "Summaries use confidence from the final valid prediction for each request.",
      table(
        [
          "Expected label",
          "Scored requests",
          "Mean confidence",
          "Minimum confidence",
        ],
        result.confidenceByLabel.map(({ label, count, mean, min }) => [
          label,
          count,
          confidence(mean),
          confidence(min),
        ]),
      ),
      table(
        ["Prediction", "Scored requests", "Mean confidence", "Minimum confidence"],
        [
          ["Correct", correct.count, confidence(correct.mean), confidence(correct.min)],
          ["Incorrect", incorrect.count, confidence(incorrect.mean), confidence(incorrect.min)],
        ],
      ),
    );
  }

  if (result.calls.length) {
    sections.push(
      "## LLM calls",
      table(
        [
          "ID",
          "Output attempt",
          "Source",
          "Provider retries",
          "Confidence",
          "Provider time (ms, sum)",
          "Rate-limiter wait (ms, sum)",
          "Input tokens",
          "Output tokens",
        ],
        result.calls.map((call) => [
          call.id,
          `${call.attempt}/${call.attempts}`,
          call.cached ? "cached" : "live",
          call.providerRetries,
          confidence(call.confidence),
          call.cached
            ? "—"
            : milliseconds(
                call.providerAttempts.reduce(
                  (total, attempt) => total + attempt.providerLatencyMs,
                  0,
                ),
              ),
          call.cached
            ? "—"
            : milliseconds(
                call.providerAttempts.reduce(
                  (total, attempt) => total + attempt.rateLimiterWaitMs,
                  0,
                ),
              ),
          call.inputTokens,
          call.outputTokens,
        ]),
      ),
    );
  }
  return sections.join("\n\n") + "\n";
}
