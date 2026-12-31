---
name: order.extract.v1
display_name: Merch Order Sheet Extraction v1
version: 0.1.0
task: order.extract.v1
contract_version: "1.0"
license: Apache-2.0
runtime:
  node: ">=20.19"
  dependencies:
    - ajv@8.20.0
    - ajv-formats@3.0.1
entrypoints:
  cli: run.ts
  library: src/tasks/order-extract/index.ts
contracts:
  input: contracts/tasks/order.extract.v1/input.schema.json
  model_output: contracts/tasks/order.extract.v1/output.schema.json
  result: contracts/tasks/order.extract.v1/result.schema.json
prompt_package: prompts/order.extract.v1/1.0.0/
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

# Merch Order Sheet Extraction v1 — a SUZI skill

Takes ONE merch order sheet or order form and returns its stated fields —
seller name, order date, customer name, customer contact, the item lines
(description, variant, quantity, unit price, and line total for each),
subtotal, shipping amount, total amount, currency, payment method, payment
status, fulfillment method, delivery address, and notes — **each with a
verbatim quote from the sheet plus its UTF-16 offsets** in a specific
evidence block. The skill rejects the whole result if a quote is missing,
appears more than once, or does not match exactly. It does not repair or
guess: a field the sheet does not state comes back as `unknown` with a
reason, never invented. The skill extracts stated figures only and never
does arithmetic — if the sheet states a total, the total is claimed with
its quote; a total is never computed from the item lines. A document that
is not an order sheet at all gets an abstention, not a partial extraction.
The output is a transcription of the sheet's own statements, not an
action — the skill does not fulfill the order, charge anyone, verify the
customer, or check stock.

## Governance

The input contract requires a `governance` block that keeps three roles
distinct: the **provider** who supplied the sheet, the **subjects** the
sheet describes, and the **viewers** who may see the extracted fields,
plus the consent basis relied on and the use that was disclosed. The
service enforces the block before inference (including a fail-closed check
that the three roles have not collapsed into a single party) and never
sends governance values to the model.

**Personal data, plainly:** an order sheet normally contains personal
data. The `customer_contact` field (a customer's phone number or email)
and the `delivery_address` field are personal data about the customer, and
`customer_name` identifies them. Treat extracted output as personal data:
limit `viewer_refs` to the people who actually process the order, rely on
a consent basis that covers order fulfillment, and do not reuse the
extracted contact details for any use that was not disclosed.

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
  createOrderExtractionService,
  createLiveAdapter,
  liveAdapterConfigFromEnv,
} from "./src/tasks/order-extract/index.js";

const service = createOrderExtractionService({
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

The canonical sources live in the SUZI repository (`src/tasks/order-extract/`,
`contracts/`, `prompts/`); this folder is their packaged copy, and the
repository's test suite fails if the two drift apart. Improvements — a better
eval case, a new sample document, an adapter — land as pull requests against
the canonical sources and are re-packaged from there. See "Help build it" in
the SUZI README.
