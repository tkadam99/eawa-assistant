import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { z } from "zod";
import { LABELS } from "../labels.js";

export const datasetPath = "data/requests.jsonl";
const lockPath = "data/test-split.sha256";
const devSize = 42;
const testSize = 30;
export const splits = ["dev", "test"] as const;
export type Split = (typeof splits)[number];
const requestSchema = z.strictObject({
  id: z.string().regex(/^eawa-\d+$/),
  text: z.string().min(1),
  label: z.enum(LABELS),
  split: z.enum(splits),
  tags: z.array(z.string().min(1)),
  verified: z.boolean(),
});
export type RequestItem = z.infer<typeof requestSchema>;

export async function readDataset(
  path = datasetPath,
  devOnly = false,
): Promise<RequestItem[]> {
  const items: RequestItem[] = [];
  const ids = new Set<string>();
  const input = createReadStream(path, { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let lineNumber = 0;
  try {
    for await (const line of lines) {
      lineNumber++;
      if (!line.trim()) continue;
      let item: RequestItem;
      try {
        item = requestSchema.parse(JSON.parse(line));
      } catch {
        throw new Error(`Invalid dataset row at line ${lineNumber}.`);
      }
      if (devOnly && item.split !== "dev") {
        throw new Error(`The first ${devSize} dataset rows must belong to dev.`);
      }
      if (ids.has(item.id)) throw new Error(`Duplicate dataset ID ${item.id}.`);
      ids.add(item.id);
      items.push(item);
      if (devOnly && items.length === devSize) break;
    }
  } finally {
    lines.close();
    input.destroy();
  }
  return items;
}

export function testSplitHash(items: readonly RequestItem[]): string {
  const hash = createHash("sha256");
  // Only the verification flag can change without breaking the lock.
  for (const { id, text, label, split, tags } of items) {
    hash.update(JSON.stringify({ id, text, label, split, tags }) + "\n");
  }
  return hash.digest("hex");
}

export function verifyFinal(
  items: readonly RequestItem[],
  expectedHash: string,
): RequestItem[] {
  const test = items.filter((item) => item.split === "test");
  if (testSplitHash(test) !== expectedHash.trim()) {
    throw new Error("Test split hash mismatch.");
  }
  if (test.length !== testSize || items.length !== devSize + testSize) {
    throw new Error(`Final evaluation requires ${devSize} dev and ${testSize} test items.`);
  }
  const unverified = items.filter((item) => !item.verified);
  if (unverified.length) {
    throw new Error(
      `Unverified dataset IDs: ${unverified.map((item) => item.id).join(", ")}`,
    );
  }
  return test;
}

export async function loadEvaluationSplit(
  split: Split,
  final: boolean,
  path = datasetPath,
  hashPath = lockPath,
): Promise<RequestItem[]> {
  if (final !== (split === "test")) {
    throw new Error("--split test and --final must be used together.");
  }
  const items = await readDataset(path, !final);
  if (final) return verifyFinal(items, await readFile(hashPath, "utf8"));
  if (items.length !== devSize) {
    throw new Error(`Dev evaluation requires ${devSize} dev items.`);
  }
  return items;
}
