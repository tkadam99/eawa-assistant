import { randomUUID } from "node:crypto";
import { open, rename, rm, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { datasetPath, readDataset } from "../src/eval/dataset.js";

const { values, positionals } = parseArgs({
  options: { mark: { type: "boolean" } },
  allowPositionals: true,
});

async function main() {
  if (!values.mark) {
    if (positionals.length)
      throw new Error("Pass IDs after --mark to verify them.");
    for (const item of await readDataset()) {
      console.log(
        `${item.id}\t${item.split}\t${item.label}\t${item.verified ? "verified" : "pending"}\t${JSON.stringify(item.text)}`,
      );
    }
    return;
  }
  const selected = new Set(positionals);
  if (!selected.size) throw new Error("Pass at least one ID after --mark.");

  const lockPath = `${datasetPath}.lock`;
  const lock = await open(lockPath, "wx");
  const temporary = `${datasetPath}.${randomUUID()}.tmp`;
  try {
    const items = await readDataset();
    const known = new Set(items.map((item) => item.id));
    const unknown = [...selected].filter((id) => !known.has(id));
    if (unknown.length)
      throw new Error(`Unknown IDs: ${JSON.stringify(unknown)}`);

    const jsonl = items.map((item) =>
      JSON.stringify({
        ...item,
        verified: item.verified || selected.has(item.id),
      }),
    );
    await writeFile(temporary, jsonl.join("\n") + "\n", { flag: "wx" });
    await rename(temporary, datasetPath);
    console.log(`Marked ${selected.size} request(s) verified.`);
  } finally {
    await rm(temporary, { force: true });
    await lock.close();
    await rm(lockPath);
  }
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Label review failed.",
  );
  process.exitCode = 1;
}
