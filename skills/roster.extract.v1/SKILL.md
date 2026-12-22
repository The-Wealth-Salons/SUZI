---
name: roster.extract.v1
display_name: Roster Extraction v1
version: 0.1.0
task: roster.extract.v1
contract_version: "1.0"
license: Apache-2.0
runtime:
  node: ">=20.19"
  dependencies:
    - ajv@8.20.0
    - ajv-formats@3.0.1
entrypoints:
  cli: run.ts
  library: src/tasks/roster-extract/index.ts
contracts:
  input: contracts/tasks/roster.extract.v1/input.schema.json
  model_output: contracts/tasks/roster.extract.v1/output.schema.json
  result: contracts/tasks/roster.extract.v1/result.schema.json
prompt_package: prompts/roster.extract.v1/1.0.0/
model:
  required: false
  default: mock
  live_env:
    - SUZI_MODEL_BASE_URL
    - SUZI_MODEL_ID
    - SUZI_MODEL_API_KEY
    - SUZI_MODEL_TIMEOUT_MS
sample:
  input: sample/input.json
  expected_output: sample/expected-output.json
---

# Roster Extraction v1 — a SUZI skill

Takes ONE event or meeting roster (a spreadsheet or sign-in list already
converted to text) and returns one clean attendee record per person: name,
and — only when the caller requested them — organization, contact, role,
sessions attended, notes. **Every record carries verbatim evidence quotes
plus their UTF-16 offsets** in a specific evidence block. The skill rejects
the whole result if a quote is missing, appears more than once, or does not
match exactly; if a record populates an attribute the caller did not
request; or if two records are exact duplicates. It does not repair or
guess. Community organizations hold years of roster files; this turns them
into a member and attendance database without re-typing.

## Governance

A roster is personal data, so the input contract requires a `governance`
block that keeps three roles distinct: the **provider** who supplied the
roster, the **subjects** — the people listed on it — and the **viewers** who
may see the extracted records, plus the consent basis relied on and the use
that was disclosed. The service enforces the block before inference
(including a fail-closed check that the three roles have not collapsed into
a single party) and never sends governance values to the model. Extraction
scope is part of the disclosed use: the service rejects output that
populates attributes the caller did not request.

## Self-contained

This folder is the whole skill: contract schemas (`contracts/`), the pinned
prompt package (`prompts/`, digest-checked at load), the task implementation
and adapters (`src/`), a runner (`run.ts`), and a sample with its expected
output (`sample/`). Nothing references paths outside this folder. A host —
The Brain Console, a SUZI service, or you on a laptop — vendors the folder
as it is.

## Run it

```bash
npm install            # inside this folder: ajv + ajv-formats (+ tsx to run)
npx tsx run.ts         # offline MOCK on the bundled sample; JSON to stdout
```

With a real model — any OpenAI-compatible endpoint serving a free,
open-weight model:

```bash
export SUZI_MODEL_BASE_URL=http://127.0.0.1:8080/v1
export SUZI_MODEL_ID='<model-id>'  # replace with the model id your endpoint serves
npx tsx run.ts --adapter live --input your-input.json
```

Missing configuration is an error, never a silent fallback to the mock.
Outputs that fail validation are reported as bounded failure codes, never
repaired.

## Embed it

```ts
import {
  createRosterExtractionService,
  createLiveAdapter,
  liveAdapterConfigFromEnv,
} from "./src/tasks/roster-extract/index.js";

const service = createRosterExtractionService({
  adapter: createLiveAdapter(liveAdapterConfigFromEnv(process.env)),
});
const result = await service.execute(input);
// {status:"ok",data} | {status:"abstained",reason,data} | {status:"failed",error:{code}}
```

The service owns all validation; an adapter is transport only — one attempt,
no retries, no provider switching, no output repair. To support a runtime the
bundled adapters cannot express, implement the two-member `ExtractionAdapter`
interface beside them.

## Improve it

The canonical sources live in the SUZI repository (`src/tasks/roster-extract/`,
`contracts/`, `prompts/`); this folder is their packaged copy, and the
repository's test suite fails if the two drift apart. Improvements — a better
eval case, a new sample document, an adapter — land as pull requests against
the canonical sources and are re-packaged from there. See "Help build it" in
the SUZI README.
