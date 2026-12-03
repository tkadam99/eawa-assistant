import { readFile } from "node:fs/promises";
import { z } from "zod";
import { LABELS } from "../labels.js";
import type { Label } from "../labels.js";

const ruleSchema = z.strictObject({
  name: z.string().min(1),
  keywords: z.string().nullish().transform((value) => value ?? ""),
  intent: z.enum(LABELS),
  order: z.number().int(),
  active: z.boolean(),
  minimum_confidence: z
    .union([z.number(), z.string()])
    .nullish()
    .transform((value) => value ?? ""),
});

export type Rule = z.infer<typeof ruleSchema>;

export async function loadRules(
  path = "data/seed-rules.json",
): Promise<Rule[]> {
  return z.array(ruleSchema).parse(JSON.parse(await readFile(path, "utf8")));
}

export type RulePrediction =
  | { label: Label; matched: true; confidence: number; rule: string }
  | { matched: false; confidence: 0 };

// ported from the ServiceNow IntentEngine Script Include
export function createRulesClassifier(rows: readonly Rule[]) {
  const rules = rows
    .filter((row) => row.active)
    .sort((a, b) => a.order - b.order)
    .map((row) => ({
      ...row,
      phrases: row.keywords
        .split(",")
        .map((phrase) => phrase.trim().toLowerCase())
        .filter(Boolean)
        .map((phrase) => ({ phrase, words: phrase.split(/\s+/).length })),
    }));

  return (text: string): RulePrediction => {
    const query = text.trim().toLowerCase();
    let winner: (typeof rules)[number] | undefined;
    let bestScore = 0;
    for (const row of rules) {
      for (const { phrase, words } of row.phrases) {
        if (words > bestScore && query.indexOf(phrase) !== -1) {
          bestScore = words;
          winner = row;
        }
      }
    }

    const confidence = Math.min(0.95, 0.6 + bestScore * 0.1);
    if (!winner) return { matched: false, confidence: 0 };

    const minimumConfidence = Number.parseFloat(
      String(winner.minimum_confidence),
    );
    if (!Number.isNaN(minimumConfidence) && confidence < minimumConfidence) {
      return { matched: false, confidence: 0 };
    }
    return {
      label: winner.intent,
      matched: true,
      confidence,
      rule: winner.name,
    };
  };
}
