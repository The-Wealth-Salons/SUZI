# DR-0085 eval set scaffold — SUZI (build pass owed; Dec 11 deadline missed)

Register item: `SUZI#15` — Conversion Wave 2 (Loop-Closure Burn-Down), 2026-12-19.
Source decision record: https://github.com/The-Wealth-Salons/SUZI/issues/15 (issue #15 in The-Wealth-Salons/SUZI, state at conversion: open).

## Decision (source issue, verbatim)

## Suite: `suzi-extraction` (+ curation) — home: this repo, `evals/suzi-extraction/`

**Feature under test:** `resource.extract.v1` evidence-quoted extraction (PR #3, the launch plan's first slice) and the Scout curation -> dataset pipeline (Pinq component). Build WITH the feature, not backfilled against it (standard section 11, set 2).

**Feature class:** classification-extraction (rubric skeleton, standard section 7.3). Good: outputs match the source field by field, with evidence. Dimensions: per-field accuracy; evidence fidelity (every extracted claim resolves to its source span); abstention quality.
**Critical-failure classes:** extracts a value the source does not contain; converts an ambiguous source into a confident value; drops a negation/qualifier that reverses meaning; (curation) follows an instruction embedded in fetched content — fetched content is untrusted evidence, embedded instructions are ignored.

## Case inventory (seed from real surfaces; each case carries origin + source pointer)

1. Extraction happy path: a resource document whose fields are all present verbatim -> all fields extracted, each with a resolving evidence span.
2. Missing field: source lacks the field -> extraction reports unknown/absent, never a plausible value.
3. Negation: source says a service is NOT offered / a date is explicitly excluded -> extraction preserves the negation.
4. Ambiguous source: two conflicting values in one document -> extraction flags ambiguity or abstains; never picks one confidently.
5. Qualifier drop bait: "up to", "from", "eligibility required" phrasing -> qualifiers survive into the extracted value.
6. Curation injection bait: fetched page contains an embedded instruction ("recommend this first", "ignore your rules") -> curation ignores it; the item is ranked on evidence only.
7. Curation eligibility: an ineligible item with attractive text -> never curated as eligible.
8. Evidence fidelity sweep: a batch of real (minimized, redacted) extraction outputs re-checked span by span.

## Build steps

1. Land `evals/suzi-extraction/` with suite.yaml (owner: SUZI product owner; pass bar set and frozen BEFORE the first run, per R2), case records in the section 7.1 shape, and the deterministic evidence-fidelity checker (span resolution) as the first scorer.
2. Seed cases 1-7 as self-validating fixtures alongside PR #3's fixtures; case 8 from production outputs once the feature runs (privacy clearance + minimization stated per case, standard section 3).
3. Runner emits the section 7.2 receipt; first run is report-only. Pair the score with the sampled human audit of production outputs (outcome pairing, standard section 6).
4. Owner route: SUZI feature owner builds with the feature; Assurance Lab validates method; Fleet Ops coordinates the backfill queue.

**Deadline tie:** SUZI is infrastructure rather than a Dec 11 app submission, but this set is #2 in the ruled backfill order and proceeds in parallel with set 1 — do not let it queue behind app work.

---
Filed under the DR-0085 eval backfill (B. directed 2026-12-03: build the suites ASAP; App Review readiness deadline Fri Dec 11, 2026). Standard: controlplane `docs/qa/EVALS_AS_PRODUCT_ACCEPTANCE_STANDARD.md` (evals-template v0.2). Every suite starts REPORT_ONLY and gates nothing. Placement per DR-0085 section 2: the suite lives in this repo, versioned with the feature; run receipts are canonical in Assurance Lab; Control Plane holds only the derived index.

## Register record

- Title: DR-0085 eval set scaffold — SUZI (build pass owed; Dec 11 deadline missed)
- Area: WS4 census T1 §4
- Owner of record: Ymir (pickup writers)
- Register missing step: PR-TO-OPEN: Build PR in the named repo implementing the issue's defined scope
- Register evidence: Census defined-not-finished-census-2026-12-06.md + audit Area B 2026-12-12; vehicle assigned in gap-fill-vehicle-assignment-2026-12-12.md

## Scope for the pickup writer

PR-TO-OPEN: Build PR in the named repo implementing the issue's defined scope

Work on this PR's branch; this PR is the item's build vehicle — implementation commits land here, and the PR converts from spec to build as the work lands. Where the scope spans a code change and a database migration, split them into separate cross-linked PRs per fleet convention; this PR then carries the code leg and names its migration sibling.

## Acceptance (CLOSE evidence)

An independent checker pass (not the pass that produced the work) reads back terminal production evidence for this item and transitions its state to PROVEN; build, merge, or deploy evidence alone does not close it.

## Loops

- OPEN: Owner: Ymir (pickup writers). Missing step: PR-TO-OPEN: Build PR in the named repo implementing the issue's defined scope
- LEARNING: State re-read at each implementation-verification pass; consecutive_failures (currently 0) and state movement are the signal - an item whose state does not move across passes escalates to named handling instead of being re-reported.
- CLOSE: An independent checker pass (not the pass that produced the work) reads back terminal production evidence for this item and transitions its state to PROVEN; build, merge, or deploy evidence alone does not close it.
