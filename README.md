# EAWA Assistant

EAWA Assistant compares rules-only and LLM-only intent classification for a ServiceNow IT-support assistant.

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

| Method                              | Test accuracy (n=30) | LLM calls | Review rate | p50 latency |
| ----------------------------------- | -------------------- | --------- | ----------- | ----------- |
| Hybrid (chosen, rules off, LLM 0.8) |                      |           |             |             |
| Rules only                          |                      |           |             |             |
| LLM only                            |                      |           |             |             |
| LLM-first (extra)                   |                      |           |             |             |

### Pre-declared comparison points, not tuned on test

| Rules threshold | LLM threshold | Test accuracy (n=30) | LLM calls | Review rate | p50 latency |
| --------------- | ------------- | -------------------- | --------- | ----------- | ----------- |
| 0.7             | 0.8           |                      |           |             |             |
| 0.8             | 0.8           |                      |           |             |             |

The best dev hybrid had rules off and was effectively LLM-only. The rules-first settings traded accuracy for lower latency and fewer LLM calls on dev. The comparison rows show how that trade-off carries over to test.

## Limitations

- The dataset was written by an LLM and is synthetic and small, with 42 dev items and 30 test items, for 72 items total.
- The LLM comparison uses a single model.
- The LLM reached the ceiling on dev (42/42). The benchmark cannot distinguish that result from perfect performance on this sample.
- Self-reported LLM confidence is saturated at 0.95–1.00 on dev. At a threshold at or below that observed floor, only invalid output or provider failures trigger review.
- Thresholds are chosen on dev only. Each setting uses one run on shared observations.
- The seed rules were written with AI from the label definitions and general IT-support vocabulary, without production data.
- The accuracy table will use Node evaluation results. A ServiceNow instance run serves as a smoke test.
- Substring matching has known gaps with negation, partial words, and competing intents.
- The first `--final` run freezes the rules. Any later rule change must be logged as post-test in the [rules changelog](docs/rules-changelog.md).
- `CREATE_INCIDENT` is the only workflow implemented in the current app. `ticket_status`, `knowledge`, and `access_request` return a “no workflow configured” message.
