# resource.extract.v1 — model evaluation

The bake-off harness that chose Pinq's free model (2026-12-05). It runs
the gold set through the **real** task service — the same validators
that gate production traffic (output schema, verbatim-quote resolution,
field coverage, claim integrity) — so a "contract-valid" result here is
the same object SUZI would return in production.

## Gold set

`gold.ts` — 12 synthetic documents (no real personal data; 555-01xx
phone numbers, example domains): clean provider flyer, government
benefits letter, multi-resource directory page (existing-resource
target), housing-voucher window, sparse flyer, conflicting-hours pair,
Spanish-language clinic flyer, reported-experience submission,
no-resource abstention case, confidential-location shelter,
ambiguous-deadline flyer, full-featured provider page. Each case
declares the expected claim values, the fields the evidence leaves
unstated, and bonus signals (review flags, conflicts,
reported-experience assertion kinds).

## Run it

Any OpenAI-compatible endpoint works; the local free route is Ollama:

```bash
OLLAMA_CONTEXT_LENGTH=16384 ollama serve &  # http://127.0.0.1:11434
ollama pull qwen2.5:7b
SUZI_MODEL_API_KEY= \
SUZI_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
SUZI_MODEL_ID=qwen2.5:7b \
  npx tsx evals/resource-extract/run-eval.ts --out results-qwen2.5-7b.json
```

The local example explicitly clears `SUZI_MODEL_API_KEY` for that command
so a previously exported paid-provider key is not sent to the loopback server.
Set a provider key only together with that provider's endpoint.

## Scoring

- **Contract-valid rate** — results the service accepted (ok or valid
  abstention) over all 12 cases; failures are reported by code
  (`OUTPUT_SCHEMA_INVALID`, `EVIDENCE_QUOTE_INVALID`, …).
- **Field recall** — gold values matched by a claim (normalized
  containment / token overlap, with numeric and temporal markers required
  to agree), over the 11 extraction cases. Failed cases retain their gold
  values in the denominator. Literal ambiguous deadlines are scored;
  invented calendar dates do not match.
- **Spurious claims** — claims matching no gold value, or claiming a
  field the evidence leaves unstated.
- **Unknown-field accuracy**, **abstention correctness**, **latency**,
  plus the bonus signals per case.

The selection record (route inventory, results table, decision) lives
with the fleet's coordination records; the headline outcome is also
summarized in `docs/pinq-model.md`.

## Historical result files

The committed `results-*.json` files were generated before the numeric
matching and failed-case denominator corrections. They remain historical
run receipts. Re-run the eval before using their field-recall or
spurious-claim totals to compare models; no model run was repeated as part
of the scorer repair.
