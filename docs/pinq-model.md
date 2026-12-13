# Pinq model — selection record

**Decision (2026-12-05):** Pinq's primary model route is a **locally
served open-weight model via Ollama**, wired through the existing
`openai-compatible` adapter. This replaces the earlier Mistral Large 3
direction (owner ruling, B., 2026-12-05: Mistral Large 3 "is not the
greatest"; the model must be "truly free").

**Why this route:** it is the only no-cost route verified live on the
fleet today. The Kimi Code CLI's native model access is gated behind an
interactive account `/login` that exists in no fleet home (both fleet
Kimi configs point at paid Azure), and the Pi harness's only configured
provider is the same paid Azure route. Paid endpoints remain available
as an explicitly-configured fallback through the same adapter — never
an automatic one (the adapter does not fall back; see
`src/tasks/resource-extract/adapters/openai-compatible.ts`).

**How the model was chosen:** the bake-off in `evals/resource-extract/`
— a 12-document gold set run through the production service and its
validators. Results and the winning model id are recorded in the fleet
selection record (`pinq-model-selection-2026-12-05.md`, ymir
engineering coordination) and summarized in the PR that added this
file; re-run the eval before changing the pinned model.

**Pinned model: `qwen2.5:7b`** (Alibaba Qwen2.5 7B Instruct, Ollama
default Q4 build). Runner-up: `phi4-mini` — see the selection record
for the numbers and the caveats. The initial 2026-12-05 run on a
thermally throttled 8 GB MacBook Air completed only d01 end-to-end;
later partial runs on the same hardware produced additional
contract-valid receipts (`d07`, `d08`), a correct abstention (`d09`),
and abstentions with missing review flags (`d10`, `d11`). These
per-case receipts are committed as historical run records in
`evals/resource-extract/results-case-*.json`; see the record before
quoting latency figures and re-run on an uncontended host before using
a case score to compare models.

**Updates for selection and evaluation harness:**

Based on the bake-off and this PR, the following new components were added:

1. A synthetic 12-case test set (`evals/resource-extract/gold.ts`) and associated runner (`evals/resource-extract/run-eval.ts`) that validates the performance and contract-specific criteria.
2. Scoring logic (`evals/resource-extract`, `score.ts`) to measure contract validity, field coverage, and other evidence requirements.
3. A runner output table with results for different models (`evals/resource-extract/results-{model_name}.json`).

**Run it:**

```bash
OLLAMA_CONTEXT_LENGTH=16384 ollama serve &       # see constraints below
ollama pull qwen2.5:7b
SUZI_MODEL_API_KEY= \
SUZI_MODEL_BASE_URL=http://127.0.0.1:11434/v1 \
SUZI_MODEL_ID=qwen2.5:7b \
  npm run --silent extract -- --adapter openai-compatible --input your-input.json
```

**Serving requirements learned in the bake-off (do not skip):**

- **Context:** Ollama's default 4096-token slot is too small for this
  contract (prompt ≈2.6k tokens on the largest gold document + the
  2,048-token output budget overflows it, and generation degrades).
  Serve with `OLLAMA_CONTEXT_LENGTH=16384` or a model `num_ctx` of at
  least 16384; the contract's evidence ceiling (48,000 UTF-16 units)
  argues for 32768 on a host that can afford the KV cache.
- **Timeout:** the adapter's default request timeout is 120s. A 7B
  model on CPU-class hardware generates ~5–15 tokens/s, and a full
  extraction runs 800–2,000 output tokens — i.e. minutes, not seconds.
  Either serve on hardware that finishes inside the budget or raise
  the adapter timeout deliberately; do not let this surface as
  intermittent `MODEL_UNAVAILABLE` in production.
- **Host:** a thermally throttled 8 GB MacBook Air is not a viable
  serving host for this model (sustained generation collapsed to
  ~5 tok/s and long requests died server-side). Use an uncontended
  host with ≥8 GB free RAM for the 7B Q4 build.

**Constraints that shaped the choice:** the task budget is 48,000
UTF-16 evidence units and 2,048 output tokens (prompt package
`resource.extract.v1@1.0.0`); the serving host on the fleet VM has
4 CPUs and ~8 GB RAM with no GPU, which caps the practical model class
at ~8B parameters at Q4 quantization. A bigger host widens the class —
the adapter and contract do not change.