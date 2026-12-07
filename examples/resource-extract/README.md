# resource.extract.v1: demo and offline MOCK example

## The demo (start here)

```bash
npm run --silent demo                    # sample 01, offline MOCK, reading view
npm run --silent demo -- --sample 02     # fuller program: 10 fields stated, 4 unknown
npm run --silent demo -- --sample 03     # two programs, one page: a valid abstention
npm run --silent demo -- --live --file my-program.txt   # your text, real model (SUZI_MODEL_* env)
npm run --silent demo -- --sample 02 --json             # raw result JSON instead of the reading view
```

The demo builds the contract input from plain text for you — paragraphs become
evidence blocks, the digest is computed, the provenance boilerplate is filled —
and prints each extracted field with its verbatim evidence quote and character
span, each unstated field as `unknown` with its reason, and the receipt.
Samples live in [`samples/`](samples/README.md), including how to add one.

MOCK is the default and works offline with zero setup. It cannot extract from
new text: its canned replies were written for the bundled samples, so `--file`
and `--text` require `--live`. With `--live`, the demo uses the live adapter
(`SUZI_MODEL_BASE_URL`, `SUZI_MODEL_ID`, optional `SUZI_MODEL_API_KEY` — names
only, see the root `.env.example`); a missing variable is a configuration
error, never a silent mock fallback.

## The raw runner

> **MOCK MODE, NO MODEL.** `--adapter mock` returns a canned model response written for
> the bundled synthetic evidence. Everything after the adapter is real: input and digest
> checks, the JSON parse, output-schema validation, the verbatim-quote and UTF-16 span
> checks, field coverage and the receipt. It shows the workflow and the validation. It
> does not show model accuracy.

## Run it

```bash
npm ci
npm run --silent example                   # JSON result on stdout, MOCK warning on stderr
npm run --silent example > result.json     # save the result (stdout only holds JSON)
```

Use `--silent` so npm's script banner stays out of stdout. You can also call the runner
directly:

```bash
npx tsx examples/resource-extract/run.ts --adapter mock --input path/to/input.json
```

The default `--input` is `input.json` next to `run.ts`, so it is found from any working
directory. The runner only reads files. It never writes or overwrites them.

## Files

| File | Purpose |
| --- | --- |
| `input.json` | Synthetic input: one source, one block, fields `name`, `cost`, `hours` |
| `mock-model-output.json` | The canned "model" reply used by `--adapter mock` |
| `expected-output.json` | The exact stdout of `npm run --silent example` (checked by tests) |
| `run.ts` | The CLI runner |

The synthetic evidence is: *"Example Career Center. Initial consultations are free.
Follow-up appointments cost $50."* The expected result keeps the qualified cost as two
separate quoted claims (free initial consultation; $50 follow-up). It never reduces this
to "free". `hours` comes back as `unknown` / `not_stated`.

## Using your own input

1. Copy `input.json` and change `request_id`, `target`, `requested_fields` and `evidence`.
2. Recompute each source's `content_sha256` with `npm run --silent hash-evidence -- your-input.json`.
   The command only **prints** each digest — copy each printed value into the matching
   source's `content_sha256` field in your input file. Skipping this step leaves a stale
   digest in place and the run fails with `INVALID_INPUT` before extraction.
3. Run `npx tsx examples/resource-extract/run.ts --adapter mock --input your-input.json`.

With the mock adapter, changed evidence fails with `EVIDENCE_QUOTE_INVALID` **when the
canned quotes are missing from, or ambiguous in, your text**: quote validation checks the
canned quotes against the supplied blocks. Changing other evidence while keeping those
quotes intact and unambiguous can still return `ok` with the same canned claims. To extract
from new evidence, use the live adapter (see the root README):

```bash
export SUZI_MODEL_BASE_URL=http://127.0.0.1:8080/v1   # llama.cpp / Ollama / vLLM server
export SUZI_MODEL_ID='<model-id>'  # replace with the model id your server reports
npx tsx examples/resource-extract/run.ts --adapter live --input your-input.json
```

If those variables are missing, the runner exits 2. It never falls back to the mock.

## Exit codes

| Code | Meaning | stdout |
| --- | --- | --- |
| 0 | `status: "ok"`, or a valid `status: "abstained"` | result JSON |
| 1 | `status: "failed"` with a bounded error code | result JSON |
| 2 | Usage, missing file, malformed JSON or missing model config | empty |
| 3 | Unexpected runner failure (details withheld) | empty |

Failure codes: `INVALID_INPUT`, `INVALID_JSON`, `OUTPUT_SCHEMA_INVALID`,
`EVIDENCE_REFERENCE_INVALID`, `EVIDENCE_QUOTE_INVALID`, `CLAIM_INTEGRITY_INVALID`,
`FIELD_COVERAGE_INVALID`, `MODEL_OUTPUT_TRUNCATED`, `MODEL_REFUSAL`, `MODEL_UNAVAILABLE`.
Errors never include raw model text, evidence text, stack traces or credentials.
