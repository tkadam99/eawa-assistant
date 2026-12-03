import { writeFile } from "node:fs/promises";
import { loadRules } from "../src/rules/index.js";
import type { Rule } from "../src/rules/index.js";

const fields = [
  "name",
  "keywords",
  "intent",
  "order",
  "active",
  "minimum_confidence",
] as const satisfies readonly (keyof Rule)[];

const destination = process.argv[2] ?? "data/seed-rules.csv";
const rows = (await loadRules()).map((rule) =>
  fields
    .map((field) => '"' + String(rule[field]).replaceAll('"', '""') + '"')
    .join(","),
);
await writeFile(
  destination,
  [fields.join(","), ...rows, ""].join("\r\n"),
  "utf8",
);
console.log("Wrote the rules CSV.");
