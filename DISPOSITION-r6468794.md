# DISPOSITION — Review 6436468794 (PR #32)

**Head after fix:** ec7b65cd01d4274f6b1e5ab341c3d18525fb4225
**Branch:** swarm-head
**Date:** 2026-12-21T08:10:00Z
**Fix round:** draft-shepherd, run 2026-12-21T0720Z

## Finding (sole blocking item)

**[P2] Preserve percentage units and named income thresholds in eligibility comparisons** — `evals/resource-extract/score.ts:78–79`.

`eligibilityUnit()` used `/%\b/` to detect bare percentages. Because a word boundary does not exist between `%` and the end of a string, ordinary values such as `130%` returned `null`. The named-threshold regex only accepted `130% of the federal poverty line` (or the abbreviated `130% federal poverty line`), not `130% of state median income` or `130% of area median income`. `eligibilityUnitsCompatible()` treated those `null` families as compatible, so the same-direction/same-number shortcut awarded recall for materially different eligibility rules.

The reviewer executed the changed `valueMatches()` directly and observed `true` for:

- Gold `at or below 130%`; claim `at or below 130 dollars`.
- Gold `at or below 130% of the federal poverty line`; claim `at or below 130% of state median income`.
- Gold `at or below 130% of the federal poverty line`; claim `at or below 130% of area median income`.

## Disposition

**Adjudication:** Fixed.

**Evidence:**

- `evals/resource-extract/score.ts`:
  - The named-threshold regex now allows `of` with an optional `the`, matching `130% of state median income` and `130% of area median income` as well as `130% of the federal poverty line`.
  - The bare-percentage check no longer requires a word boundary after `%`. It now correctly extracts `"percent"` for values such as `130%`, ending the `null`-unit path that made dollars look compatible.
  - `eligibilityUnitsCompatible()` rejects the resulting incompatible families (`percent` vs `dollars`, `federal-poverty-line` vs `state-median-income`, `federal-poverty-line` vs `area-median-income`) before the same-direction/same-number shortcut can return `true`.
- `tests/resource-extract/eval-score.test.ts`:
  - New regression test asserts `valueMatches` returns `false` for all three reviewer-reproduced mismatches and that `scoreCase(fixture("d02-snap-letter"), accepted([...]))` reports `matchedValues === 0` and `spuriousClaims === 1` for both SMI and AMI claims.

**Residual:** None. Equivalent-threshold paraphrases within the same named baseline (e.g. `at or below 130% of the federal poverty line` ↔ `must not exceed 130% of the federal poverty line`) and bare-percent paraphrases (e.g. `at or below 130%` ↔ `must not exceed 130%`) continue to match because they share a detected unit family.

## Test evidence

- `bun test tests/resource-extract/eval-score.test.ts`: 57 tests pass, 0 fail, 166 expect() calls.
- `bunx tsc --noEmit`: pre-existing missing-typings errors only (`node`, `vite/client`, `vitest/globals`); the scorer file compiles cleanly under bun and the test suite.
- `bun test tests/resource-extract/`: 56 pass in `eval-score.test.ts` (now 57 after the new test); 15 pre-existing failures in `live-adapter.test.ts` (offline subprocess issues unrelated to the scorer change).

Signed by goose · Fix round · 2026-12-21T0720Z
