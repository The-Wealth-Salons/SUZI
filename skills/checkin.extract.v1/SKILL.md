---
name: checkin.extract.v1
display_name: Event Check-In Sheet Extraction v1
version: 0.1.0
task: checkin.extract.v1
contract_version: "1.0"
license: Apache-2.0
runtime:
  node: ">=20.19"
  dependencies:
    - ajv@8.20.0
    - ajv-formats@3.0.1
entrypoints:
  cli: run.ts
  library: src/tasks/checkin-extract/index.ts
contracts:
  input: contracts/tasks/checkin.extract.v1/input.schema.json
  model_output: contracts/tasks/checkin.extract.v1/output.schema.json
  result: contracts/tasks/checkin.extract.v1/result.schema.json
prompt_package: prompts/checkin.extract.v1/1.0.0/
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

# Event Check-In Sheet Extraction v1 — a SUZI skill

Takes ONE event check-in / sign-in sheet and returns its stated fields —
event name, event date, event host, venue, and organizer contact —
**each with a verbatim quote from the sheet plus its UTF-16 offsets** in a
specific evidence block, plus the sheet's attendee rows as a structured
list (name, organization, contact, and check-in marker/time for each
attendee, modelled on roster.extract.v1's people shape, each row with its
own verbatim evidence). An attendee count is returned only when the sheet
itself states one. The prompt tells the model not to count rows into a
claim the document does not state. The skill rejects the whole result if
a quote is missing, appears more than once, or does not match exactly.
It does not repair or
guess: the prompt tells the model to return a field the sheet does not
state as `unknown` with a reason, never an invented value. The runtime
validator does not check this: it checks structure and quote presence
only, and structural validation does not confirm semantic accuracy. A
document that is not a check-in sheet at all
gets an abstention (`not_a_checkin_sheet`), not a partial extraction. The
output is a transcription of the sheet's own statements, not a
verification — the skill does not confirm who actually attended, verify
anyone's identity, or evaluate the event.

## Governance

The input contract requires a `governance` block that keeps three roles
distinct: the **provider** who supplied the sheet, the **subjects** the
sheet describes (the event's attendees), and the **viewers** who may see
the extracted fields, plus the consent basis relied on and the use that
was disclosed. The service enforces the block before inference (including
a fail-closed check that the three roles have not collapsed into a single
party) and never sends governance values to the model.

**Attendee contact details are personal data.** Names paired with direct
phone numbers or email addresses, as check-in sheets routinely carry,
are personal data about the attendees; the prompt package requires the
model to flag them (`possible_personal_data`), and callers must handle
the extracted attendee list — contacts included — under the governance
block's disclosed use only.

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

The runner also accepts a plain markdown/text check-in sheet
(`--mode live --input sheet.md --out result.json`): it wraps the text as a
single evidence block under a synthetic governance block for local runs.
Missing configuration is an error, never a silent fallback to the mock.
Outputs that fail validation are reported as bounded failure codes, never
repaired.

## Embed it

```ts
import {
  createCheckinExtractionService,
  createLiveAdapter,
  liveAdapterConfigFromEnv,
} from "./src/tasks/checkin-extract/index.js";

const service = createCheckinExtractionService({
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

The canonical sources live in the SUZI repository (`src/tasks/checkin-extract/`,
`contracts/`, `prompts/`); this folder is their packaged copy, and the
repository's test suite fails if the two drift apart. Improvements — a better
eval case, a new sample document, an adapter — land as pull requests against
the canonical sources and are re-packaged from there. See "Help build it" in
the SUZI README.
