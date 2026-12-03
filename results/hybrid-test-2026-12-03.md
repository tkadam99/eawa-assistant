# hybrid evaluation · test · 2026-12-03

Model gemini-3.5-flash-lite

Base URL https://generativelanguage.googleapis.com/v1beta/openai

Thresholds file SHA-256 5b14b9783c20200f9eff76e1222687cdea7e2880ade2428fb5349a6013585feb

## Chosen hybrid point

Rules threshold off. LLM threshold 0.8.

rules off was the best dev setting; llmThreshold 0.8 was chosen over the sweep's tied 0 because it gives identical dev results, sits below the lowest observed LLM confidence (0.90), and keeps the confidence-review path active

Review counts as a miss. LLM requests count items sent to the classifier, regardless of its cache or retry behavior. Decision latency excludes limiter wait and backoff. Legacy cache entries without original provider latency are omitted from timing summaries.

The four rows replay the same rule and LLM observations. Live HTTP attempts include retries. Tokens include usage attached to cached completions.

| Method | Accuracy | Auto-labeled accuracy | Review rate | rules | llm | review | rules_fallback | LLM requests | LLM share | Decision p50 (ms) | Timed decisions | Live HTTP attempts | Cached completions | Live provider p50 (ms) | Live provider p95 (ms) | Input tokens | Output tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Hybrid (chosen) | 100.00% | 100.00% | 0.00% | 0 | 30 | 0 | 0 | 30 | 100.00% | 2769.36 | 30 | 33 | 0 | 2513.00 | 8519.65 | 11749 | 1055 |
| Rules only | 43.33% | 43.33% | 0.00% | 30 | 0 | 0 | 0 | 0 | 0.00% | 0.05 | 30 | 0 | 0 | — | — | 0 | 0 |
| LLM only | 100.00% | 100.00% | 0.00% | 0 | 30 | 0 | 0 | 30 | 100.00% | 2769.36 | 30 | 33 | 0 | 2513.00 | 8519.65 | 11749 | 1055 |
| LLM-first (extra) | 100.00% | 100.00% | 0.00% | 0 | 30 | 0 | 0 | 30 | 100.00% | 2769.36 | 30 | 33 | 0 | 2513.00 | 8519.65 | 11749 | 1055 |

## Pre-declared comparison points, not tuned on test

These descriptive cost and latency comparisons replay the same test observations as the chosen point.

| Rules threshold | LLM threshold | Accuracy | Auto-labeled accuracy | Review rate | rules | llm | review | rules_fallback | LLM requests | LLM share | Decision p50 (ms) | Timed decisions | Live HTTP attempts | Cached completions | Live provider p50 (ms) | Live provider p95 (ms) | Input tokens | Output tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0.7 | 0.8 | 70.00% | 70.00% | 0.00% | 20 | 10 | 0 | 0 | 10 | 33.33% | 0.06 | 30 | 10 | 0 | 4712.11 | 8816.87 | 3890 | 347 |
| 0.8 | 0.8 | 96.67% | 96.67% | 0.00% | 1 | 29 | 0 | 0 | 29 | 96.67% | 2611.06 | 30 | 32 | 0 | 2091.78 | 8550.26 | 11350 | 1021 |
