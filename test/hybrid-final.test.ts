import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readDataset } from "../src/eval/dataset.js";
import { loadFinalInputs, saveSweepThresholds } from "../src/hybrid/evaluation.js";

let directory: string;
let thresholds: string;
let dataset: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "eawa-final-"));
  thresholds = join(directory, "thresholds.json");
  dataset = join(directory, "requests.jsonl");
});

afterEach(async () => {
  await rm(directory, { force: true, recursive: true });
});

async function writeThresholds() {
  await writeFile(thresholds, JSON.stringify({
    rulesThreshold: "off",
    llmThreshold: 0.9,
    date: "2026-12-03",
    devSize: 42,
    note: "chosen on dev only",
  }));
}

it("refuses final evaluation when the thresholds file is missing", async () => {
  await expect(loadFinalInputs({ thresholds, dataset })).rejects.toThrow("Thresholds file is missing");
});

it("writes sweep suggestions without replacing approved thresholds unless accepted", async () => {
  await writeThresholds();
  const original = await readFile(thresholds, "utf8");
  const point = { rulesThreshold: 0.7, llmThreshold: 0.8 };
  const metadata = { date: "2026-12-03", devSize: 42, accept: false };
  const { suggested, accepted } = await saveSweepThresholds(point, metadata, directory);
  const suggestion = await readFile(suggested, "utf8");
  expect(accepted).toBeNull();
  expect(await readFile(thresholds, "utf8")).toBe(original);
  expect(JSON.parse(suggestion)).toEqual({
    ...point,
    date: metadata.date,
    devSize: metadata.devSize,
    note: "chosen on dev only",
  });

  const promoted = await saveSweepThresholds(point, { ...metadata, accept: true }, directory);
  expect(promoted.accepted).toBe(thresholds);
  expect(await readFile(thresholds, "utf8")).toBe(suggestion);
});

it("loads the approved point and comparison points and hashes the approved file", async () => {
  const config = {
    rulesThreshold: "off",
    llmThreshold: 0.8,
    date: "2026-12-03",
    devSize: 42,
    note: "Manually chosen on dev.",
    comparisonPoints: [
      { rulesThreshold: 0.7, llmThreshold: 0.8 },
      { rulesThreshold: 0.8, llmThreshold: 0.8 },
    ],
  };
  const contents = JSON.stringify(config, null, 2) + "\n";
  await writeFile(thresholds, contents);
  const items = await readDataset();
  await writeFile(dataset, items.map((item) => JSON.stringify({ ...item, verified: true })).join("\n") + "\n");

  const final = await loadFinalInputs({ thresholds, dataset });
  expect(final.chosen).toEqual(config);
  expect(final.items).toHaveLength(30);
  expect(final.thresholdsHash).toBe(createHash("sha256").update(contents).digest("hex"));
});

it.each(["unverified", "changed hash"])("refuses final evaluation with %s", async (failure) => {
  await writeThresholds();
  const items = (await readDataset()).map((item) => ({
    ...item,
    verified: failure !== "unverified" || item.id !== "eawa-001",
    text: failure === "changed hash" && item.id === "eawa-031" ? item.text + "?" : item.text,
  }));
  await writeFile(dataset, items.map((item) => JSON.stringify(item)).join("\n") + "\n");
  await expect(loadFinalInputs({ thresholds, dataset })).rejects.toThrow(
    failure === "unverified" ? "Unverified" : "Test split hash mismatch",
  );
});
