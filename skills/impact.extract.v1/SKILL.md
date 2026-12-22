---
name: impact.extract.v1
display_name: Impact Report Extraction v1
version: 0.1.0
task: impact.extract.v1
contract_version: "1.0"
license: Apache-2.0
runtime:
  node: ">=20.19"
  dependencies:
    - ajv@8.20.0
    - ajv-formats@3.0.1
entrypoints:
  cli: run.ts
  library: src/tasks/impact-extract/index.ts
contracts:
  input: contracts/tasks/impact.extract.v1/input.schema.json
  model_output: contracts/tasks/impact.extract.v1/output.schema.json
  result: contracts/tasks/impact.extract.v1/result.schema.json
prompt_package: prompts/impact.extract.v1/1.0.0/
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

# Impact Report Extraction v1 — a SUZI skill

Takes ONE annual impact report (or impact summary) and returns its stated
impact metrics — people served, events held, volunteer hours, funds raised,
and more — each as the figure exactly as the report states it, with a bare
numeric value, unit, and period where the report gives them, **plus a
verbatim source quote with its UTF-16 offsets** in a specific evidence
block. The skill rejects the whole result if a quote is missing, appears
more than once, or does not match exactly. It does not repair, recompute,
or guess: a requested metric the report does not state comes back as
`unknown` with a reason. The output is a transcription of the report's own
claims, not an audit — organizations restate the same numbers in grants,
decks, and reports, and this keeps every restatement tied to its source
sentence.

## Governance

The input contract requires a `governance` block that keeps three roles
distinct: the **provider** who supplied the report, the **subjects** the
report describes, and the **viewers** who may see the extracted metrics,
plus the consent basis relied on and the use that was disclosed. The
service enforces the block before inference (including a fail-closed check
that the three roles have not collapsed into a single party) and never
sends governance values to the model.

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
  createImpactExtractionService,
  createLiveAdapter,
  liveAdapterConfigFromEnv,
} from "./src/tasks/impact-extract/index.js";

const service = createImpactExtractionService({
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

The canonical sources live in the SUZI repository (`src/tasks/impact-extract/`,
`contracts/`, `prompts/`); this folder is their packaged copy, and the
repository's test suite fails if the two drift apart. Improvements — a better
eval case, a new sample document, an adapter — land as pull requests against
the canonical sources and are re-packaged from there. See "Help build it" in
the SUZI README.
