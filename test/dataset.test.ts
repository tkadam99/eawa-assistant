import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  loadEvaluationSplit,
  readDataset,
  splits,
  testSplitHash,
  verifyFinal,
} from "../src/eval/dataset.js";
import { LABELS } from "../src/labels.js";

const items = await readDataset();
const hash = await readFile("data/test-split.sha256", "utf8");
const reviewed = items.map((item) => ({ ...item, verified: true }));

describe("dataset", () => {
  it("has 72 unique IDs and the required labels, splits, and tags", () => {
    expect(items).toHaveLength(72);
    expect(new Set(items.map(({ id }) => id)).size).toBe(72);
    for (const split of splits) {
      const group = items.filter((item) => item.split === split);
      expect(group).toHaveLength(split === "dev" ? 42 : 30);
      expect(group.every((item) => LABELS.includes(item.label))).toBe(true);
      for (const label of LABELS) {
        expect(
          group.filter((item) => item.label === label).length,
        ).toBeGreaterThanOrEqual(4);
      }
    }
    expect(items.flatMap(({ tags }) => tags)).toEqual(
      expect.arrayContaining([
        "clear",
        "typo",
        "ambiguous",
        "multi_intent",
        "out_of_scope",
        "injection",
        "negation",
        "short",
        "long",
        "hard",
      ]),
    );
  });

  it("includes two hard dev requests per label in the new ID range", () => {
    const hardDev = items.filter((item) => item.split === "dev" && item.tags.includes("hard"));
    expect(hardDev.map(({ id }) => id)).toEqual(
      Array.from({ length: 12 }, (_, index) => `eawa-0${index + 61}`),
    );
    for (const label of LABELS) {
      expect(hardDev.filter((item) => item.label === label)).toHaveLength(2);
    }
  });

  it("does not parse rows after the dev split or require the test lock", async () => {
    const directory = await mkdtemp(join(tmpdir(), "eawa-dataset-"));
    try {
      const dev = items.filter((item) => item.split === "dev");
      const path = join(directory, "requests.jsonl");
      await writeFile(
        path,
        dev.map((item) => JSON.stringify(item)).join("\n") + "\n{broken\n",
      );
      await expect(
        loadEvaluationSplit("dev", false, path, join(directory, "absent")),
      ).resolves.toEqual(dev);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("requires the test split and final flag together", async () => {
    await expect(loadEvaluationSplit("test", false)).rejects.toThrow("--final");
    await expect(loadEvaluationSplit("dev", true)).rejects.toThrow("--final");
  });

  it("accepts verification changes without changing the hash", () => {
    const test = items.filter((item) => item.split === "test");
    expect(testSplitHash(test)).toBe(hash.trim());
    expect(verifyFinal(reviewed, hash)).toEqual(
      test.map((item) => ({ ...item, verified: true })),
    );
  });

  it("rejects unverified items in either split", () => {
    for (const split of splits) {
      const pending = reviewed.find((item) => item.split === split)?.id;
      const changed = reviewed.map((item) => ({
        ...item,
        verified: item.id !== pending,
      }));
      expect(() => verifyFinal(changed, hash)).toThrow(
        "Unverified dataset IDs",
      );
    }
  });

  it("fails when locked test content changes", () => {
    const changed = reviewed.map((item) =>
      item.id === "eawa-031" ? { ...item, text: item.text + "?" } : item,
    );
    expect(() => verifyFinal(changed, hash)).toThrow(
      "Test split hash mismatch",
    );
  });
});
