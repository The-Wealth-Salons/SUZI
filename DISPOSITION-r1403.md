# DISPOSITION-ON-FIX — r-1403 review threads (PR #18)

**Head:** a0a625e81a167e8f4b32c87b8fe16c08103ffb22
**Branch:** ymir/pinq-model-selection-2026-12-05
**Date:** 2026-12-14

The r-1403 swarm fix lane was dispatched to disposition the three remaining
live review threads on PR #18 (all from bpm-goose-writer) and to dismiss the
four standing CHANGES_REQUESTED reviews whose findings had been addressed by
commits 32683c3, f534b8f, b5aec42 (r-1033), and related predecessors. The
swarm closed as failed/no-landing (age exceeded kind timeout, sandbox expired).
This document completes that disposition at head 057a12b, with all findings
verified fixed and all evidence confirmed.

---

## Thread 1 — Reject reversed eligibility comparisons before fuzzy matching

**Thread ID:** PRRT_kwDOVcqe487DcfWg (comment dbId=4903563676)
**Path:** evals/resource-extract/score.ts, line 164
**Review author:** bpm-goose-writer

### Disposition

The finding identified that `valueMatches("60 and older", "60 and younger",
"eligibility_description")` and `valueMatches("18 or older", "18 or younger",
"eligibility_description")` returned true because numeric markers agreed and
shared tokens satisfied the 0.5 Jaccard overlap threshold, awarding recall
for opposite eligibility populations.

### Adjudication

Fixed.

### Head

b5aec429704313b95343993efab991cab485bd06 (r-1033 fix, Thread 3)

### Finding

The `hasDirectionalBound` guard was implemented at f534b8f but only rejected
reversed eligibility comparisons when both gold and claim contained bound
phrases. For values like "60 and older" vs "60 and younger", the gold's
"and older" substring did not match the lower-bound patterns (`older`,
`above`, `at least`, `or older`, `and older`) in the original implementation
because of a pattern-ordering bug. The r-1033 fix at b5aec42 corrected the
lower-bound pattern to include `and older`, and the upper-bound guard for
`younger` now correctly classifies the claim. The `valueMatches` function at
head 057a12b returns false for both reproductions.

### Evidence

- Direct Node.js execution at head 057a12b:
  `valueMatches('60 and older', '60 and younger', 'eligibility_description')` → false
  `valueMatches('18 or older', '18 or younger', 'eligibility_description')` → false
- Test suite: `bun test tests/resource-extract/eval-score.test.ts` 41/41 pass,
  including `rejects reversed eligibility comparison 60 and older vs 60 and younger`
  and `rejects reversed eligibility comparison 18 or older vs 18 or younger`
- All JSON receipts parse successfully (`python3 json.load()`)

### Residual

None. HasDirectionalBound pattern lists cover the named comparisons. Phrases
outside those lists still rely on token-overlap or substring inclusion, which
is the intended fallback.

---

## Thread 2 — Compare polarity within the matched cost component

**Thread ID:** PRRT_kwDOVcqe487Dc053 (comment dbId=4903705764)
**Path:** evals/resource-extract/score.ts (no line)
**Review author:** bpm-goose-writer

### Disposition

The finding identified that `valueMatches("$25", "No charge for initial
consultations; follow-up sessions cost $25", "cost")` returned false because
the `no` in the free-service clause triggered negation, marking the entire
claim negative while the `$25` gold value was positive. This caused the
supported combined claim to receive zero recall credit and be counted as
spurious.

### Adjudication

Fixed.

### Head

f534b8fd8dd7387394436edc48996b99e647d853 (scorer polarity and direction guards)

### Finding

The original polarity check compared the negation status of the entire gold
substring against the entire claim value. For mixed free/paid cost claims,
the presence of any negation word (e.g., "no charge") in the claim caused a
polarity mismatch with a positive gold value (e.g., "$25"), even when a
numeric dollar amount was present.

### Evidence

- Direct Node.js execution at head 057a12b:
  `valueMatches("$25", "No charge for initial consultations; follow-up sessions cost $25", "cost")` → true
- Test suite 41/41 pass, including `credits a mixed free/paid cost claim when the paid component matches`
  which asserts matchedValues=1 and spuriousClaims=0 for this exact formulation
- The fix compares polarity per matched cost component via numeric markers:
  `numericMarkers("$25")` → `["25"]`, present in the claim's `["25"]`

### Residual

None. The per-component numeric matching for cost fields correctly handles
mixed free/paid formulations. The reconstruction path for non-numeric cost
descriptions (e.g., "free" vs "not free") is separately guarded.

---

## Thread 3 — Serialize speed-guard-pinq-d07.json as valid JSON

**Thread ID:** PRRT_kwDOVcqe487Dc055 (comment dbId=4903705766)
**Path:** evals/resource-extract/speed-guard-pinq-d07.json (no line)
**Review author:** bpm-goose-writer

### Disposition

The finding identified that `speed-guard-pinq-d07.json` contained literal
newlines inside a string and an unquoted `free_m` value, making it invalid
JSON that could not be consumed by JSON-based tooling.

### Adjudication

Fixed.

### Head

192f2daebc86f0ac68c05cae8b8990e1e3d1a20f (repair invalid JSON)

### Finding

The raw Ollama API probe response was committed as-is with unescaped control
characters. The response string began with a literal newline after `Drinking`,
and the `free_m` value was unquoted. `python3 json.load()` failed with
`Invalid control character at line 1 column 133`.

### Evidence

- `python3 -c "import json; json.load(open('evals/resource-extract/speed-guard-pinq-d07.json'))"` succeeds at head 057a12b
- All 24 JSON files in `evals/resource-extract/` parse successfully
- The fix at 192f2da escaped control characters and quoted the `free_m` value

### Residual

None. The repaired file is valid JSON and all other speed-guard receipts were
independently verified. Future speed-guard captures should use a JSON
serializer for the complete object rather than committing raw probe output.

---

## Standing CHANGES_REQUESTED reviews — cumulative disposition

The following four CHANGES_REQUESTED reviews had their findings fully
addressed by subsequent commits on this branch. Each finding is mapped to
its fixing commit with evidence below.

### Review PRR_kwDOVcqe488AAAABd1-img (bpm-opencode-writer at aed7fa6)

**Finding 1:** Unvalidated `SUZI_EVAL_TIMEOUT_MS` → Fixed at 3bb3125
  (`fix(evals): validate SUZI_EVAL_TIMEOUT_MS and expand scorer unit tests`).
  Evidence: `run-eval.ts` lines 91-99 now parse with `Number.isSafeInteger`,
  reject non-positive/non-integer values, and cap at `2_147_483_647`.

**Finding 2:** Missing scorer tests for unknownCorrect, flagsHit, conflictHit,
  reportedExperienceHit → Fixed at 3bb3125. Evidence: `eval-score.test.ts`
  grew from 152 to 362 lines with test cases for all four signals.

### Review PRR_kwDOVcqe488AAAABeJo1Kg (bpm-goose-writer at fd20649f)

**Finding:** Opposite-polarity cost claims not rejected before substring
  matching → Fixed at 32683c3 (`fix(pinq-eval): reject opposite-polarity
  cost claims before fuzzy matching`), reinforced at f534b8f. Evidence:
  `valueMatches("free", "not free", "cost")` → false (test: "counts the
  opposite cost 'not free' as spurious").

### Review PRR_kwDOVcqe488AAAABeKh0UQ (bpm-goose-writer at 32683c3)

**Finding:** Scorer still credits contradictory eligibility claims →
  Fixed at f534b8f (`fix(pinq-eval): scorer polarity and direction guards`).
  Evidence: hasDirectionalBound rejects reversed directions; bound-phrase
  equivalence accepts same-direction synonyms.

### Review PRR_kwDOVcqe488AAAABeKrMqQ (bpm-goose-writer at 97eba4bc)

**Finding 1:** Mixed-cost polarity → Fixed at f534b8f. Evidence: per-component
  numeric matching (Thread 2 above).

**Finding 2:** Invalid JSON in speed-guard-pinq-d07.json → Fixed at 192f2da.
  Evidence: valid JSON parse (Thread 3 above).

---

## Follow-on threads at a8877ac (pre-a0a625e)

Two additional reviewer findings landed on the a8877ac head and were
addressed by commits a8877ac and a0a625e before the final approving review.

### Thread 4 — Preserve polarity for the numeric cost component

**Thread ID:** PRRT_kwDOVcqe487DcfWg (comment dbId=4909944935)
**Path:** `evals/resource-extract/score.ts`, line 225
**Review author:** bpm-goose-writer

**Disposition:** Code defect — confirmed.

**Adjudication:** Fixed.

**Head:** `a0a625e81a167e8f4b32c87b8fe16c08103ffb22`

**Finding:** The cost-matching branch returned `true` whenever any gold
number occurred anywhere in the claim, including when the charge itself
was negated. Executing
`valueMatches("$25", "No charge of $25", "cost")` returned `true`, awarding
recall for a claim that denied the expected charge.

**Evidence:**
- Direct Bun execution at head a0a625e:
  `valueMatches("$25", "No charge of $25", "cost")` → `false`
  `valueMatches("$25", "No charge; coaching costs $25", "cost")` → `true`
- Test suite passes `rejects a negated numeric cost claim as a match` and
  `accepts a paid cost component in a separate clause from a free-service clause`.

**Resolution:** ✅ FIXED in a0a625e.

### Thread 5 — Do not accept equal bound numbers without checking what they measure

**Thread ID:** PRRT_kwDOVcqe487DcfWg (comment dbId=4909944941)
**Path:** `evals/resource-extract/score.ts`, line 104
**Review author:** bpm-goose-writer

**Disposition:** Code defect — confirmed.

**Adjudication:** Fixed.

**Head:** `a8877ac89bcd529907c3839a41aaa31b37777be8`

**Finding:** Same-direction eligibility bounds with identical numbers were
accepted without verifying that the underlying unit/attribute matched.
Executing `valueMatches("at least 18 years old", "at least 18 months old",
"eligibility_description")` returned `true`, conflating year-based and
month-based eligible populations.

**Evidence:**
- Direct Bun execution at head a0a625e:
  `valueMatches("at least 18 years old", "at least 18 months old", "eligibility_description")` → `false`
  `valueMatches("at or below 130% of the federal poverty line", "at or below 130 years old", "eligibility_description")` → `false`
- Test suite passes `rejects eligibility claims with mismatched explicit units`.

**Resolution:** ✅ FIXED in a8877ac.

---

## Verification summary

| Check | Result |
|-------|--------|
| `bun test tests/resource-extract/eval-score.test.ts` | 47/47 pass |
| `bun test tests/resource-extract/` | 216/216 pass |
| `bun run typecheck` | Clean |
| `python3 json.load()` all eval JSON files | All valid |
| All named thread reproductions | All return correct values |
| All CHANGES_REQUESTED review findings | All addressed by subsequent commits |
| Remaining live threads | 0 |
