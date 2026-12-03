import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { loadEvaluationSplit } from "../eval/dataset.js";
import type { RequestItem } from "../eval/dataset.js";
import { decideWithLlm, routeHybrid, thresholdsSchema } from "./index.js";
import type { LlmObservation, RulesObservation, Thresholds, Variant } from "./index.js";
import { summarize } from "./metrics.js";
import type { EvaluationRow, Summary } from "./metrics.js";

const configDirectory = "config";
const thresholdsFile = "thresholds.json";
const suggestedThresholdsFile = "thresholds.suggested.json";
const chosenThresholdsSchema = thresholdsSchema.extend({
  date: z.iso.date(),
  devSize: z.number().int().positive(),
  note: z.string().trim().min(1),
  comparisonPoints: z.array(thresholdsSchema).default([]),
});

export async function saveSweepThresholds(
  thresholds: Thresholds,
  metadata: { date: string; devSize: number; accept: boolean },
  directory = configDirectory,
) {
  const suggestion = {
    ...thresholds,
    date: metadata.date,
    devSize: metadata.devSize,
    note: "chosen on dev only",
  };
  const contents = JSON.stringify(suggestion, null, 2) + "\n";
  const suggested = join(directory, suggestedThresholdsFile);
  await mkdir(directory, { recursive: true });
  await writeFile(suggested, contents, "utf8");
  if (!metadata.accept) return { suggested, accepted: null };

  const accepted = join(directory, thresholdsFile);
  await writeFile(accepted, contents, "utf8");
  return { suggested, accepted };
}

export async function loadFinalInputs(
  paths: { thresholds?: string; dataset?: string; hash?: string } = {},
) {
  let contents: Buffer;
  try {
    contents = await readFile(paths.thresholds ?? join(configDirectory, thresholdsFile));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error(
        "Thresholds file is missing. Choose thresholds by hand or run the hybrid dev sweep with --accept.",
        { cause: error },
      );
    }
    throw error;
  }
  const chosen = chosenThresholdsSchema.parse(JSON.parse(contents.toString("utf8")));
  const thresholdsHash = createHash("sha256").update(contents).digest("hex");
  const items = await loadEvaluationSplit("test", true, paths.dataset, paths.hash);
  return { chosen, thresholdsHash, items };
}

export function requireFinalConfirmation(
  count: number,
  yes: boolean,
  print: (message: string) => void = console.log,
) {
  print(
   `Final evaluation expects ${count} initial LLM calls, one per test request on a cold cache. Output and provider retries may add calls.`,
  );
  if (!yes) throw new Error("Pass --yes to authorize the final LLM evaluation.");
}

export type Observation = {
  item: RequestItem;
  rules: RulesObservation;
  llm: LlmObservation;
};
type SweepRow = Thresholds & { summary: Summary };
const rulesGrid = ["off", 0.70, 0.80, 0.90, 0.95] as const;
const llmGrid = [0, 0.5, 0.7, 0.8, 0.9, 0.95, 1] as const;

export function replay(
  observations: readonly Observation[],
  thresholds: Thresholds,
  variant: Variant = "hybrid",
): Promise<EvaluationRow[]> {
  return Promise.all(observations.map(async ({ item, rules, llm }) => ({
    item,
    decision: await routeHybrid(
      { rules: () => rules, llm: async () => llm },
      thresholds,
      variant,
    ),
  })));
}

export function chooseBest<T extends {
  summary: Pick<Summary, "accuracy" | "llmCalls" | "reviewRate">;
}>(rows: readonly T[]): T {
  const [best] = [...rows].sort((a, b) =>
    b.summary.accuracy - a.summary.accuracy ||
    a.summary.llmCalls - b.summary.llmCalls ||
    a.summary.reviewRate - b.summary.reviewRate,
  );
  if (!best) throw new Error("Cannot choose thresholds from an empty sweep.");
  return best;
}

export async function sweep(observations: readonly Observation[]) {
  const primary: SweepRow[] = [];
  for (const rulesThreshold of rulesGrid) {
    for (const llmThreshold of llmGrid) {
      const thresholds = { rulesThreshold, llmThreshold };
      primary.push({ ...thresholds, summary: summarize(await replay(observations, thresholds)) });
    }
  }
  const extra = await Promise.all(llmGrid.map(async (llmThreshold) => ({
    llmThreshold,
    summary: summarize(await replay(observations, { rulesThreshold: "off", llmThreshold }, "llm_first")),
  })));
  const { rulesThreshold, llmThreshold } = chooseBest(primary);
  return { primary, extra, thresholds: { rulesThreshold, llmThreshold } };
}

export async function compare(
  observations: readonly Observation[],
  thresholds: Thresholds,
  comparisonPoints: readonly Thresholds[] = [],
) {
  const rulesOnly: EvaluationRow[] = observations.map(({ item, rules }) => ({
    item,
    decision: {
      path: "rules",
      label: rules.prediction.matched ? rules.prediction.label : "clarification_needed",
      rules,
      llm: null,
    },
  }));
  const llmOnly = observations.map(({ item, llm }) => ({
    item,
    decision: decideWithLlm(null, llm, 0),
  }));
  const hybrid = await replay(observations, thresholds);
  const llmFirst = await replay(observations, thresholds, "llm_first");
  const comparisons = await Promise.all(comparisonPoints.map(async (point) => ({
    point,
    summary: summarize(await replay(observations, point)),
  })));
  return {
    hybrid,
    comparisons,
    summaries: [
      { method: "Hybrid (chosen)", summary: summarize(hybrid) },
      { method: "Rules only", summary: summarize(rulesOnly) },
      { method: "LLM only", summary: summarize(llmOnly) },
      { method: "LLM-first (extra)", summary: summarize(llmFirst) },
    ],
  };
}
