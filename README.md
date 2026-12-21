# SUZI

**Intelligence for everyone.**

Human-centered, open-source AI infrastructure making intelligence accessible to everyone.

SUZI is an emerging human-centered open-source AI initiative by **The Wealth Salons**, developed with build partner **Lumenfolk**. The project explores small portable models, source-grounded answers, user-controlled personalization, and practical evaluation methods intended to help everyday people navigate information and opportunities.

> **Status: v0.1.0 — the first usable release.** This repository holds the first SUZI task
> contract, `resource.extract.v1`, a runnable demo (offline MOCK by default, a real model
> when you configure one), and deterministic tests. No model has been benchmarked yet:
> Pinq's model is being chosen by a measured bake-off of free candidates against this
> contract, and until a winner is pinned the live adapter is bring-your-own-endpoint.
> Nothing is deployed as a service yet.
>
> [`docs/SUZI_LAUNCH_AND_REMEDIATION_PLAN.md`](docs/SUZI_LAUNCH_AND_REMEDIATION_PLAN.md) is the design and remediation plan behind this work.

- [Visual identity and usage rules](brand/README.md)
- [Holding-page preview source](site/index.html)
- [Public PR disclosure protocol](docs/PUBLICATION_REVIEW.md)

Public contributions are welcome through asynchronous GitHub collaboration when contribution guidance is added. Internal implementation context, user data, family photographs, secret credentials, and partner-owned source material are not part of this public repository. Publishable configuration values (such as Supabase project references) are tracked so the holding page can build, but they do not grant access to protected resources.

**Licensing:** Code in this repository is licensed under Apache-2.0 (see [LICENSE](LICENSE)). Apache-2.0 does not grant permission to use SUZI names, logos, or other brand/trademark assets except as required for reasonable and customary use in describing the origin of the Work and reproducing NOTICE-file content. Trademark clearance remains pending.
> [`docs/SUZI_LAUNCH_AND_REMEDIATION_PLAN.md`](docs/SUZI_LAUNCH_AND_REMEDIATION_PLAN.md) is
> the design and remediation plan behind this work.

## resource.extract.v1

The task takes caller-supplied evidence about a community resource (for example, a career center
or a benefits program) and returns structured claims. **Every extracted value carries
a verbatim quote from the source plus its UTF-16 offsets** (`start` inclusive, `end`
exclusive) in a specific block. SUZI rejects the whole result if a quote is missing,
appears more than once or does not match exactly. It does not repair or guess. A field the
evidence does not state comes back as `unknown` with a reason. That is better than a
confident guess.

- Contracts (JSON Schema 2020-12): `contracts/tasks/resource.extract.v1/`
  (`input.schema.json`, `output.schema.json` = what the model must return,
  `result.schema.json` = the validated result with spans and receipt)
- Implementation: `src/tasks/resource-extract/`
- Pinned prompt package: `prompts/resource.extract.v1/1.0.0/` (digest checked at load)
- Tests: `tests/resource-extract/` (no network, no API keys)

## Try it

```bash
npm ci
npm run --silent demo                    # sample 01, offline MOCK — no model, no keys
npm run --silent demo -- --sample 02     # a fuller program: 10 fields stated, 4 unknown
npm run --silent demo -- --sample 03     # two programs on one page: a valid abstention
```

The demo prints a reading view: each extracted field with the verbatim evidence
quote and its character span, each unstated field as `unknown` with its reason,
and the execution receipt. MOCK mode returns a canned response written for each
sample — the inference is fake, everything after it (digest checks, schema
validation, quote resolution, field coverage, the receipt) is the real pipeline.

With a real model, the same demo reads **your** text:

```bash
export SUZI_MODEL_BASE_URL=http://127.0.0.1:8080/v1   # any OpenAI-compatible endpoint
export SUZI_MODEL_ID='<model-id>'  # replace with the model id your endpoint serves
npm run --silent demo -- --live --file my-program.txt
```

See [Running with a live model](#running-with-a-live-model) and
[`examples/resource-extract/README.md`](examples/resource-extract/README.md).

The model sits behind a small pluggable interface:

```ts
interface ExtractionAdapter {
  readonly descriptor: { adapter_id: string; model_ref: string; mock: boolean };
  generate(request: unknown): Promise<{ outputText: string; finishReason: "stop" | "length" | "refusal"; usage?: ... }>;
}
const service = createResourceExtractionService({ adapter });
const result = await service.execute(input); // {status:"ok",data} | {status:"abstained",reason,data} | {status:"failed",error:{code}}
```

There are three adapters:

- `mock`: canned responses for the bundled example and demo samples. Offline,
  explicitly labeled, and the default wherever a demo runs without configuration.
  It is never a fallback for a missing or failing model configuration.
- `live`: the one named route to a real model — a thin provider shim
  (`src/tasks/resource-extract/adapters/live.ts`) over the OpenAI-compatible
  transport. Which model serves Pinq is configuration, not code: endpoint, model
  id and optional key arrive through `SUZI_MODEL_BASE_URL`, `SUZI_MODEL_ID` and
  `SUZI_MODEL_API_KEY` (names only — see `.env.example`), and the receipt records
  the model that actually answered.
- `openai-compatible`: the transport itself — any OpenAI-compatible chat endpoint
  (llama.cpp `llama-server`, Ollama, vLLM, or a hosted endpoint) serving an
  open-weight model. One request, no retries, no provider switching, no fallback.

**Model selection is open, on purpose.** Pinq's model must be truly free to run.
A measured bake-off of free candidates against this contract — same inputs, same
validator, contract-pass rate and quote accuracy as the score — decides the
default. Until it lands, no model is baked in as the live default; when it
lands, the winner drops in as configuration alone.

## Requirements

Node.js **22.13+ on the 22 line, or 24+** (the intersection of the locked
dependency graph's engine ranges — `@tanstack/react-start` requires
>=22.12.0 and the locked ESLint/rolldown tooling requires ^22.13.0 on the
22 line, while Vitest excludes Node 23; tested on 24.22.1, see `.nvmrc`).
The resource-extract task code itself also runs on Node 20.19+.

## Commands

```bash
npm ci                                   # install exact locked dependencies
npm test                                 # vitest run (full merged suite, offline)
npm run typecheck                        # tsc --noEmit, strict
npm run --silent demo                    # the demo: reading view, offline MOCK
npm run --silent example                 # offline MOCK example, JSON to stdout
npm run --silent example > result.json   # save the result
npm run --silent hash-evidence -- examples/resource-extract/input.json   # print content_sha256 for each source
```

Sample output (truncated; full file at `examples/resource-extract/expected-output.json`):

```json
{
  "status": "ok",
  "data": {
    "outcome": "extracted",
    "claims": [
      {
        "claim_id": "c2",
        "field": "cost",
        "value": "Initial consultations are free.",
        "assertion_kind": "source_statement",
        "evidence": [{ "evidence_id": "ev-0001", "block_id": "b1",
          "quote": "Initial consultations are free.",
          "span": { "start": 23, "end": 54, "unit": "utf16_code_unit" } }]
      }
    ],
    "receipt": { "adapter": { "adapter_id": "mock-canned@1", "mock": true }, "attempts": 1 }
  }
}
```

stderr also shows `WARNING: MOCK MODE, NO MODEL ...`. See
[`examples/resource-extract/README.md`](examples/resource-extract/README.md) for exit codes,
failure codes and how to use your own input.

## Input format (summary)

- `contract_version` `"1.0"`, `request_id`, `target` (`new_candidate` with optional
  `name_hint`, or `existing_resource` with `resource_id`)
- `requested_fields`: a unique subset of `name, provider_name, description, cost,
  service_area, eligibility_description, availability, application_deadline,
  application_url, contact, hours, languages, accessibility, application_requirements`
- `evidence[]`: `evidence_id`, `source_ref`, `source_kind`, `retrieved_at`, `blocks[]`
  (`block_id`, `text`), `content_sha256` = SHA-256 of the UTF-8 bytes of
  `JSON.stringify(blocks.map(b => [b.block_id, b.text]))`, and `provenance` (origin,
  collection, verification, rights and handling-policy references, preparation events)

Total evidence over 48,000 UTF-16 code units is rejected as `INVALID_INPUT`, not truncated.
Provenance, URLs and digests are checked but never sent to the model. Evidence goes to the
model as untrusted data, separate from the trusted instructions.

## Running with a live model

The live adapter takes any OpenAI-compatible chat endpoint. For a local,
free-to-run model, for example llama.cpp or Ollama serving an open-weight
model on your own machine:

```bash
export SUZI_MODEL_BASE_URL=http://127.0.0.1:8080/v1
export SUZI_MODEL_ID='<model-id>'  # replace with the model id your server reports
# optional, only if your server requires it: export SUZI_MODEL_API_KEY=...
npm run --silent demo -- --live --file my-program.txt
npx tsx examples/resource-extract/run.ts --adapter live --input your-input.json
```

The endpoint must support `response_format: {type: "json_schema"}` or tolerate
it. Outputs that fail validation are reported as failures, never repaired. If
the `SUZI_MODEL_*` variables are missing, the runner exits with a configuration
error — it never falls back to the mock.

## Downloadable skills

SUZI's tasks ship as **downloadable skills** — one self-contained folder
each, holding the contract, the pinned prompt package, the implementation
and adapters, a sample with its expected output, and a standalone runner.
Download a folder, `npm install`, run it with the free model of your choice;
nothing in it references this repository's paths. The same folder is the
capability surface hosts like The Brain Console embed.

| Skill | What it does |
| ----- | ------------ |
| [`resource.extract.v1`](skills/resource.extract.v1/SKILL.md) | Evidence-quoted structured extraction from community-resource documents |
| [`event.extract.v1`](skills/event.extract.v1/SKILL.md) | Evidence-quoted structured extraction from event flyers and announcements |
| [`roster.extract.v1`](skills/roster.extract.v1/SKILL.md) | Clean attendee records from event and meeting rosters, evidence-quoted |
| [`impact.extract.v1`](skills/impact.extract.v1/SKILL.md) | Structured impact metrics with source quotes from annual impact reports |

See [`skills/README.md`](skills/README.md) for the format and the full
catalog.

## Help build it

SUZI is built in the open, and the useful first contributions are small.
Start in the [`skills/`](skills/README.md) directory — that is the surface
people download, embed and improve:

- **A sample document.** Add a synthetic program description to
  [`examples/resource-extract/samples/`](examples/resource-extract/samples/README.md)
  with its hand-written canned reply. The demo's validator runs on it in the
  test suite, so a sample that guesses instead of quoting fails publicly —
  that discipline is the contribution.
- **An eval case.** The model bake-off scores candidates on contract-pass
  rate and quote accuracy over cases in `tests/resource-extract/fixtures/`.
  A new case — a resource type, language or layout the current fixtures miss —
  directly changes which model wins.
- **An adapter.** Implement the `ExtractionAdapter` interface (two members:
  a descriptor and `generate`) for a runtime the shim cannot express, in
  `src/tasks/resource-extract/adapters/`. The task service's validation is
  provider-blind; adapters are transport only, must make exactly one attempt,
  and must never repair output or fall back to another model. Skill folders
  are packaged copies of these canonical sources — the test suite fails if
  they drift — so improvements land here and are re-packaged, never edited
  into a skill folder alone.
- **A field report.** Ran the demo against a real program description with a
  live model? Open an issue with the document type and the failure code (never
  the document itself if it holds personal data). The resource types that fail
  most are the project's open question, and reports are how it gets answered.

## Limitations

- The mock example and demo are not inference and show nothing about accuracy.
- No model has been evaluated yet: the free-model bake-off is the evaluation, and until
  it lands there are no accuracy, latency or cost numbers to claim.
- Quote matching is exact. There is no Unicode or whitespace normalization, so an
  ambiguous quote is rejected even if a human could tell the spans apart.
- `verification_state` and all `*_ref` values are recorded as supplied. This task does not
  resolve them against an external registry.
- The receipt records `"unknown"` for token counts when the server does not report them.
- Nothing here publishes, verifies or ranks resources.
