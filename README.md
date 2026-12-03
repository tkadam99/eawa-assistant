# EAWA Assistant

EAWA Assistant compares rules-only, LLM-only, and hybrid intent classification for a ServiceNow IT-support assistant.

EAWA takes a natural-language request from an employee and assigns an intent for analysis. Request text is untrusted throughout. The classifier returns a label when classification succeeds and triggers no actions.

## Labels

| Label                  | Meaning                                           |
| ---------------------- | ------------------------------------------------- |
| `incident`             | An identifiable IT service or device is broken.   |
| `access_request`       | An employee needs an IT account or access change. |
| `ticket_status`        | An employee asks about an existing ticket.        |
| `knowledge`            | An employee asks an IT how-to or policy question. |
| `clarification_needed` | The request needs more detail.                    |
| `unsupported`          | The request is outside IT support.                |

See the [labeling guide](docs/labeling-guide.md) for examples and the primary-intent rule.

## Day 8 commands

Use Node 20.19+, 22.13+, or 24+ as specified by the package's engine range. Run from the repository root.

```powershell
npm install
npm run lint
npm run typecheck
npm test
npm run eval -- --method rules --split dev
Copy-Item .env.example .env
```

Configure these variables in `.env` before running the LLM comparison.

| Variable | Purpose |
| --- | --- |
| `LLM_API_KEY` | Required. Authenticates requests to the configured provider. |
| `LLM_MODEL` | Required. Selects the provider-specific model ID. |
| `LLM_BASE_URL` | Required. Sets the provider's OpenAI-compatible API base URL. |
| `LLM_REQUESTS_PER_MINUTE` | Paces live requests per process. Defaults to 12 and can be lowered. |
| `LLM_REQUESTS_PER_DAY` | Caps live requests per process. Defaults to 400 and can be lowered. |

Model names are provider-specific. The example file pairs `gemini-3.5-flash-lite` with [Gemini's OpenAI-compatible API](https://ai.google.dev/gemini-api/docs/openai). Each LLM evaluation prints the selected model and base URL at startup and includes them in the report header.

```powershell
npm run eval -- --method llm --split dev
npm run export:rules -- data/seed-rules.csv
```

The vendored LLM layer writes to `cache/`. Live requests are paced by configurable per-process limits of at most 12 per minute and 400 per day. Cache hits bypass the limiter. The daily bucket reserves part of the cap for refill time, and the app uses one LLM client per run. Use one evaluation process at a time when sharing a provider quota.

The evaluator prints its report and writes it to `results/<method>-<split>-<date>.md` using the New York calendar date. The same method and split on the same date share a filename. Rules reports show p50 request latency. LLM reports show p50 and p95 provider latency across live HTTP attempts, including provider retries. Provider latency excludes cache hits, rate-limiter wait, and retry backoff. Total rate-limiter wait is shown separately. The per-call table sums provider time and limiter wait across the live attempts for each completion. Average input and output tokens are calculated per completion, including cached completions and completions that returned invalid output. An invalid first response gets one retry. If the retry also returns invalid output, the request is incorrect and appears in the invalid column of the confusion matrix. An unrecovered provider or transport error aborts the evaluation.

HTTP 429 and 5xx responses get up to three provider attempts, with backoff and rate limiting on every attempt. The report counts provider retries separately from retries after invalid classifier output. Live calls include the provider retries. If the provider still fails, the CLI prints the HTTP status, model, base URL, and any available sanitized provider message, along with the two retry counts for the failed request.

The LLM call table shows self-reported confidence when the response contains a numeric score from 0 to 1. Confidence summaries use only the final valid prediction per request and group scores by expected label and prediction correctness.

## Review before Day 9

1. List requests and proposed labels with `npm run review:labels`.
2. Compare each label with the [labeling guide](docs/labeling-guide.md). Mark only IDs you have reviewed. For example, use `npm run review:labels -- --mark eawa-001 eawa-002`.
3. Review and verify all 72 items before final evaluation. A dev run reads only the first 42 dataset rows. A final run requires `--split test --final` and checks every item's verification flag before classification.

The SHA-256 lock covers the test rows' IDs, texts, labels, splits, tags, and order. The verification flag is excluded so review can proceed without changing the lock. Any correction to locked test content changes the digest and blocks final evaluation. Seed-rule changes belong in the [rules changelog](docs/rules-changelog.md).

## Day 9 Node evaluation

Run the dev sweep after configuring `.env`.

```powershell
npm run eval -- --method hybrid --split dev --sweep
```

The sweep collects one rules observation and one LLM classification per dev request, using the disk cache and filling misses. All 35 hybrid settings and the seven extra LLM-first settings replay those same observations. The sweep writes `config/thresholds.suggested.json` using accuracy with review as a miss, then fewest LLM requests, then lowest review rate. Set `config/thresholds.json` by hand or add `--accept` to the dev sweep to replace the approved file with that run's suggestion. The LLM-first variant falls back to any matched rule only after invalid LLM output or provider failure.

After reviewing and verifying all 72 labels, check the final call estimate before authorizing the run.

```powershell
npm run eval -- --method hybrid --split test --final
npm run eval -- --method hybrid --split test --final --yes
```

Final evaluation uses the approved `config/thresholds.json`, checks the test lock, and records the SHA-256 of the approved file. The report leads with the chosen hybrid point. Rules only, LLM only, LLM-first (extra), and the two pre-declared cost/latency comparison points replay the same test observations. An uncached run starts with 30 LLM calls. Retries can add calls. The decision and review-queue JSONL files describe the chosen hybrid route for each request. They contain IDs, labels, confidence, timing, and usage. Review is a routing outcome and triggers no workflow.

LLM request counts measure how many items each route sends to the classifier. Live HTTP counts also include provider retries. Decision latency uses rules time on the rules path and provider time on LLM paths. LLM-first rules fallback includes time spent on both. New cache entries retain original provider time for replay. Older entries without this field are excluded from decision latency percentiles, and the reports show the sample count. Live provider percentiles exclude all cache hits.

## Results

### Test results (n=30, `gemini-3.5-flash-lite`)

| Method | Accuracy | LLM requests | Review rate | Decision p50 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Hybrid (chosen, rules off, LLM 0.8) | 100.00% (30/30) | 30 (100%) | 0.00% | 2769.36 |
| Rules only | 43.33% (13/30) | 0 | 0.00% | 0.05 |
| LLM only | 100.00% (30/30) | 30 | 0.00% | 2769.36 |
| LLM-first (extra) | 100.00% (30/30) | 30 | 0.00% | 2769.36 |

Live provider latency for the LLM rows was 2513.00 ms at p50 and 8519.65 ms at p95. The 30 LLM requests took 33 live HTTP attempts (3 retries) and used 11749 input tokens and 1055 output tokens.

### Pre-declared comparison points, not tuned on test

| Rules threshold | LLM threshold | Test accuracy (n=30) | LLM requests | Review rate | Decision p50 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0.7 | 0.8 | 70.00% | 10 (33.33%) | 0.00% | 0.06 |
| 0.8 | 0.8 | 96.67% | 29 (96.67%) | 0.00% | 2611.06 |

### Dev results (n=42)

The v0 baseline was reported on the original 30 dev requests. The median column names the timing measure used in each report.

| Method or sweep setting | Dev requests | Accuracy | LLM workload reported | Review rate | Reported median (ms) |
| --- | ---: | ---: | --- | ---: | --- |
| Rules v0 (original baseline) | 30 | 16.7% | — | — | — |
| Rules v1 | 42 | 35.71% | 0 live calls | — | 0.02 request |
| LLM only (`gemini-3.5-flash-lite`) | 42 | 100.00% | 44 live calls | — | 7547.48 live provider |
| Hybrid sweep winner (rules off, LLM 0) | 42 | 100.00% | 42 routed requests | 0.00% | 7652.25 decision |
| Hybrid chosen (rules off, LLM 0.8) | 42 | 100.00% | 42 routed requests | 0.00% | 7652.25 decision |
| Rules-first (rules 0.7, LLM 0.8) | 42 | 76.19% | 23 routed requests | 0.00% | 1684.21 decision |
| Rules-first (rules 0.8, LLM 0.8) | 42 | 97.62% | 41 routed requests | 0.00% | 7652.25 decision |

[Rules v1 dev report](results/rules-dev-2026-12-03.md) · [LLM dev report](results/llm-dev-2026-12-03.md) · [Hybrid dev sweep](results/hybrid-dev-2026-12-03.md) · [Final test report](results/hybrid-test-2026-12-03.md)

### What this shows

The chosen hybrid matched LLM-only accuracy on dev because rules were off and every LLM prediction cleared the confidence threshold. The rules-first setting with a rules threshold of 0.7 traded accuracy for faster decisions and fewer LLM requests. LLM self-reported confidence was saturated on dev at 0.900–1.000, so the chosen confidence threshold did not send any dev requests to review.

The chosen hybrid also matched LLM-only on test because rules were off. At a rules threshold of 0.7, rules-first cut LLM requests by 67% and accuracy fell to 70.00% on test (76.19% on dev). Every test request was auto-labeled, so the run left the review queue unexercised. The test set was run once after the thresholds were frozen.

## Limitations

- The dataset is synthetic and was written by an LLM. The test split contains 30 requests.
- The comparison uses one model and one run per setting.
- The LLM reached the ceiling on dev (42/42). The benchmark cannot distinguish that result from perfect performance on this sample.
- Rules v1 was written from general IT-support vocabulary after v0 matched none of the original dev requests.
- Thresholds were chosen on dev only. The LLM threshold of 0.8 was selected by judgment from settings that tied on dev.
- Latency was measured on a rate-limited free tier and can vary between runs.
- A ServiceNow instance run serves as a smoke test. The accuracy tables use Node evaluation results.
- Substring matching has known gaps with negation, partial words, and competing intents.
- The first `--final` run freezes the rules. Any later rule change must be logged as post-test in the [rules changelog](docs/rules-changelog.md).
- `CREATE_INCIDENT` is the only workflow implemented in the current app. `ticket_status`, `knowledge`, and `access_request` return a “no workflow configured” message.
