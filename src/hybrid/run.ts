import { mkdir, writeFile } from "node:fs/promises";
import { loadEvaluationSplit } from "../eval/dataset.js";
import type { Split } from "../eval/dataset.js";
import { table } from "../eval/report.js";
import type { LlmRunInfo } from "../eval/report.js";
import type { LlmPrediction } from "../llm-classifier/index.js";
import { createRulesClassifier, loadRules } from "../rules/index.js";
import {
  compare,
  loadFinalInputs,
  replay,
  requireFinalConfirmation,
  saveSweepThresholds,
  sweep,
} from "./evaluation.js";
import type { Observation } from "./evaluation.js";
import { observeLlm, observeRules } from "./index.js";
import { decisionRecord, paths } from "./metrics.js";
import type { DecisionRecord, EvaluationRow, Summary } from "./metrics.js";

const percent = (value: number) => `${(value * 100).toFixed(2)}%`;
const milliseconds = (value: number | null) => value?.toFixed(2) ?? "—";

function commonCells(summary: Summary) {
  return [
    percent(summary.accuracy),
    summary.autoLabeledAccuracy === null ? "—" : percent(summary.autoLabeledAccuracy),
    percent(summary.reviewRate),
    ...paths.map((path) => summary.pathCounts[path]),
    summary.llmCalls,
    percent(summary.llmShare),
    milliseconds(summary.p50LatencyMs),
    summary.latencySamples,
  ];
}

const commonHeaders = [
  "Accuracy",
  "Auto-labeled accuracy",
  "Review rate",
  ...paths,
  "LLM requests",
  "LLM share",
  "Decision p50 (ms)",
  "Timed decisions",
];

const finalHeaders = [
  ...commonHeaders,
  "Live HTTP attempts",
  "Cached completions",
  "Live provider p50 (ms)",
  "Live provider p95 (ms)",
  "Input tokens",
  "Output tokens",
];

function finalCells(summary: Summary) {
  return [
    ...commonCells(summary),
    summary.liveCalls,
    summary.cachedCalls,
    milliseconds(summary.liveP50Ms),
    milliseconds(summary.liveP95Ms),
    summary.inputTokens,
    summary.outputTokens,
  ];
}

function jsonl(records: readonly DecisionRecord[]) {
  return records.map((record) => JSON.stringify(record) + "\n").join("");
}

async function writeResults(
  split: Split,
  date: string,
  report: string,
  rows: EvaluationRow[],
) {
  const decisions = rows.map(({ item, decision }) => decisionRecord(item.id, decision));
  const destination = `results/hybrid-${split}-${date}.md`;
  await mkdir("results", { recursive: true });
  await Promise.all([
    writeFile(destination, report, "utf8"),
    writeFile(`results/decisions-${split}-${date}.jsonl`, jsonl(decisions), "utf8"),
    writeFile(
      `results/review-queue-${split}-${date}.jsonl`,
      jsonl(decisions.filter(({ path }) => path === "review")),
      "utf8",
    ),
  ]);
  console.log(report);
  console.log(`Wrote ${destination}`);
}

type Runtime = {
  llm: LlmRunInfo;
  classify: (text: string) => Promise<LlmPrediction>;
};

export async function runHybrid(
  options: {
    split: Split;
    final: boolean;
    sweep: boolean;
    yes: boolean;
    accept: boolean;
    date: string;
  },
  loadRuntime: () => Promise<Runtime>,
) {
  const { split, date } = options;
  const devSweep = split === "dev" && options.sweep && !options.final;
  const finalRun = split === "test" && options.final && !options.sweep;
  if (options.accept && !devSweep) {
    throw new Error("--accept is only available for the hybrid dev sweep.");
  }
  if (!devSweep && !finalRun) {
    throw new Error("Use --method hybrid --split dev --sweep or --method hybrid --split test --final --yes.");
  }

  const final = finalRun ? await loadFinalInputs() : undefined;
  if (final) requireFinalConfirmation(final.items.length, options.yes);
  const items = final?.items ?? await loadEvaluationSplit("dev", false);
  const rules = createRulesClassifier(await loadRules());
  const runtime = await loadRuntime();
  const observations: Observation[] = [];
  for (const item of items) {
    observations.push({
      item,
      rules: observeRules(rules, item.text),
      llm: await observeLlm(runtime.classify, item.text),
    });
  }

  const sections = [
    `# hybrid evaluation · ${split} · ${date}`,
    `Model ${runtime.llm.model}\n\nBase URL ${runtime.llm.baseUrl}`,
    "Review counts as a miss. LLM requests count items sent to the classifier, regardless of its cache or retry behavior. Decision latency excludes limiter wait and backoff. Legacy cache entries without original provider latency are omitted from timing summaries.",
  ];
  if (final) {
    const { chosen, thresholdsHash } = final;
    sections.splice(
      2,
      0,
      `Thresholds file SHA-256 ${thresholdsHash}`,
      `## Chosen hybrid point\n\nRules threshold ${chosen.rulesThreshold}. LLM threshold ${chosen.llmThreshold}.`,
      chosen.note,
    );
    const { hybrid, summaries, comparisons } = await compare(
      observations,
      chosen,
      chosen.comparisonPoints,
    );
    sections.push(
      "The four rows replay the same rule and LLM observations. Live HTTP attempts include retries. Tokens include usage attached to cached completions.",
      table(
        ["Method", ...finalHeaders],
        summaries.map(({ method, summary }) => [method, ...finalCells(summary)]),
      ),
    );
    if (comparisons.length) {
      sections.push(
        "## Pre-declared comparison points, not tuned on test",
        "These descriptive cost and latency comparisons replay the same test observations as the chosen point.",
        table(
          ["Rules threshold", "LLM threshold", ...finalHeaders],
          comparisons.map(({ point, summary }) => [
            point.rulesThreshold,
            point.llmThreshold,
            ...finalCells(summary),
          ]),
        ),
      );
    }
    await writeResults(split, date, sections.join("\n\n") + "\n", hybrid);
    return;
  }

  const results = await sweep(observations);
  sections.push(
    `## Suggested hybrid thresholds\n\nRules threshold ${results.thresholds.rulesThreshold}. LLM threshold ${results.thresholds.llmThreshold}.`,
    "## Hybrid sweep",
    table(
      ["Rules threshold", "LLM threshold", ...commonHeaders],
      results.primary.map(({ rulesThreshold, llmThreshold, summary }) =>
        [rulesThreshold, llmThreshold, ...commonCells(summary)]),
    ),
    "## LLM-first sweep (extra)",
    table(
      ["LLM threshold", ...commonHeaders],
      results.extra.map(({ llmThreshold, summary }) => [llmThreshold, ...commonCells(summary)]),
    ),
  );
  await writeResults(
    split,
    date,
    sections.join("\n\n") + "\n",
    await replay(observations, results.thresholds),
  );
  const { suggested, accepted } = await saveSweepThresholds(results.thresholds, {
    date,
    devSize: items.length,
    accept: options.accept,
  });
  console.log(`Wrote ${suggested}`);
  if (accepted) console.log(`Wrote ${accepted} (--accept)`);
}
