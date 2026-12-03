import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs, parseEnv } from "node:util";
import { createClient } from "../packages/llm/src/index.js";
import {
  readBaseUrl,
  redactDiagnostic,
} from "../packages/llm/src/openai-compatible.js";
import { loadEvaluationSplit } from "../src/eval/dataset.js";
import { evaluate } from "../src/eval/index.js";
import type { Classifier, Method } from "../src/eval/index.js";
import { formatReport } from "../src/eval/report.js";
import type { LlmRunInfo } from "../src/eval/report.js";
import { runHybrid } from "../src/hybrid/run.js";
import { createLlmClassifier } from "../src/llm-classifier/index.js";
import { createRulesClassifier, loadRules } from "../src/rules/index.js";

async function loadClassifier(
  method: Method,
): Promise<{ classify: Classifier; llm?: LlmRunInfo }> {
  if (method === "rules") {
    const classify = createRulesClassifier(await loadRules());
    return {
      classify: (text) => {
        const prediction = classify(text);
        return {
          valid: true,
          label: prediction.matched ? prediction.label : "clarification_needed",
        };
      },
    };
  }

  const { classify, llm } = await loadLlmRuntime();
  return {
    llm,
    classify: async (text) => {
      const prediction = await classify(text);
      return prediction.valid
        ? {
            valid: true,
            label: prediction.output.category,
            confidence: prediction.output.confidence,
            calls: prediction.calls,
          }
        : { valid: false, calls: prediction.calls };
    },
  };
}

async function loadLlmRuntime() {
  let env: NodeJS.ProcessEnv = {};
  try {
    env = parseEnv(await readFile(".env", "utf8"));
  } catch (error) {
    if (!(
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    )) {
      throw error;
    }
  }
  const model = env.LLM_MODEL?.trim();
  if (!model) {
    throw new Error(
      "LLM_MODEL is not set. Copy .env.example to .env and set LLM_MODEL (e.g. gemini-3.5-flash-lite).",
    );
  }
  const apiKey = env.LLM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "LLM_API_KEY is not set. Copy .env.example to .env and set LLM_API_KEY.",
    );
  }
  const configuredBaseUrl = env.LLM_BASE_URL?.trim();
  if (!configuredBaseUrl) {
    throw new Error(
      "LLM_BASE_URL is not set. Copy .env.example to .env and set LLM_BASE_URL.",
    );
  }
  const { baseUrl } = readBaseUrl(configuredBaseUrl);
  const llm = {
    model: redactDiagnostic(model, apiKey),
    baseUrl: redactDiagnostic(baseUrl, apiKey),
  };
  console.log(`LLM model ${llm.model}\nLLM base URL ${llm.baseUrl}`);

  const client = createClient({
    env: {
      ...process.env,
      ...env,
      LLM_API_KEY: apiKey,
      LLM_BASE_URL: baseUrl,
      LLM_CACHE_DIR: "cache",
      LLM_CACHE_MODE: "readwrite",
      LLM_DEBUG_ERRORS: "1",
    },
  });
  const prompt = await readFile("prompts/classifier-v1.md", "utf8");
  const classify = createLlmClassifier(client, prompt, model);
  return { llm, classify };
}

async function main() {
  const { values } = parseArgs({
    options: {
      method: { type: "string" },
      split: { type: "string" },
      final: { type: "boolean", default: false },
      sweep: { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
      accept: { type: "boolean", default: false },
    },
  });
  const { method, split, final, sweep, yes, accept } = values;
  if (
    (method !== "rules" && method !== "llm" && method !== "hybrid") ||
    (split !== "dev" && split !== "test")
  ) {
    throw new Error(
      "Usage: npm run eval -- --method rules|llm|hybrid --split dev; hybrid dev requires --sweep and hybrid final requires --split test --final --yes.",
    );
  }

  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/New_York",
  }).format(new Date());
  if (method === "hybrid") {
    await runHybrid({ split, final, sweep, yes, accept, date }, loadLlmRuntime);
    return;
  }
  if (sweep || yes || accept) {
    throw new Error("--sweep, --yes, and --accept are used with --method hybrid.");
  }
  const items = await loadEvaluationSplit(split, final);
  const { classify, llm } = await loadClassifier(method);
  const result = await evaluate(items, classify);
  const report = formatReport(result, method, split, date, llm);
  await mkdir("results", { recursive: true });
  const destination = `results/${method}-${split}-${date}.md`;
  await writeFile(destination, report, "utf8");
  console.log(report);
  console.log(`Wrote ${destination}`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Evaluation failed.");
  process.exitCode = 1;
}
