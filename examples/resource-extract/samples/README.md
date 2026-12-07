# Demo samples

Each folder is one sample: a plain-text `document.txt`, a `sample.json`
manifest (title, what to notice, which fields the demo requests), and — for
MOCK mode — a `canned-output.json`: the model reply the canned adapter
returns for exactly this document. The demo builds the contract input from
the document text itself (paragraphs become evidence blocks; the digest is
computed, never hand-written).

| Sample | Shows                                                                         |
| ------ | ----------------------------------------------------------------------------- |
| `01`   | One resource, a qualified cost that must not be flattened, one unstated field |
| `02`   | A fuller program description: 10 fields stated, 4 honestly unknown            |
| `03`   | Two resources on one page: a valid abstention instead of a merged record      |

Run them:

```bash
npm run --silent demo                 # sample 01
npm run --silent demo -- --sample 02
npm run --silent demo -- --sample 03
npm run --silent demo -- --live --sample 02   # same documents, real model (SUZI_MODEL_* env)
```

## Add a sample (a welcome first contribution)

1. Create `samples/<next-number>/` with a `document.txt`: synthetic or
   public-domain text about one resource (or, for an abstention case, a
   document that should not yield a single record). **No real personal
   data, no real people's contact details** — invented programs only.
2. Write `sample.json` following the existing manifests.
3. Write `canned-output.json`: the model reply for your document, by hand,
   following `contracts/tasks/resource.extract.v1/output.schema.json`.
   Every quote must appear **exactly once** in the block it cites, and
   every requested field must be claimed or listed unknown with a reason —
   the demo runs the real validator, so a canned reply that guesses will
   fail in front of everyone. That is the point.
4. Register the sample: add its id to `SAMPLE_IDS` in
   `examples/resource-extract/demo.ts` and add an explicit end-to-end case
   for it in `tests/resource-extract/demo.test.ts`. Samples are registered,
   not auto-discovered — an unregistered folder does not run.
5. Run `npm run --silent demo -- --sample <next-number>` and `npm test`.
