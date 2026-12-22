# DISPOSITION — Review 6436014694 (PR #32)

**Head after fix:** 39fb2f8bcc5b1731f62bd611b474bd543ed1830e
**Branch:** swarm-head  
**Date:** 2026-12-21T07:30:00Z  
**Fix round:** draft-shepherd, run 2026-12-21T0650Z

## Finding (sole blocking item)

**[P2] Reject explicit monetary eligibility thresholds when the gold measures a poverty-line percentage** — `evals/resource-extract/score.ts:69–81, 113–130`.

`eligibilityUnit()` recognized years, months, and named percentage thresholds, but returned `null` for explicit dollar amounts. `eligibilityUnitsCompatible()` then permitted that unknown unit, allowing the same-direction/same-number fast path to award recall for a materially different eligibility rule. The reviewer executed the added scorer against the d02 fixture with the claim `Household income must be at or below 130 dollars` and observed `matchedValues: 1` and `spuriousClaims: 0`, even though the fixture requires income **at or below 130% of the federal poverty line**, not a $130 limit. Direct `valueMatches()` also returned `true` for this mismatch.

## Disposition

**Adjudication:** Fixed.

**Evidence:**
- `evals/resource-extract/score.ts`:
  - `eligibilityUnit()` now returns `"dollars"` for text that contains `dollar`/`dollars` or a `$` sigil directly followed by a number.
  - Because `"dollars"` is a first-class unit family, a claim like `Household income must be at or below 130 dollars` has unit `dollars`, while the gold `at or below 130% of the federal poverty line` has unit `federal-poverty-line`. The units are now incompatible.
  - `eligibilityUnitsCompatible()` therefore returns `false` for this pair, blocking both the same-direction/same-number shortcut and the final unit-compatibility gate.
  - Unit-less (bare number) claims remain compatible with everything, preserving legitimate paraphrases that omit units.
- `tests/resource-extract/eval-score.test.ts`:
  - New regression test at the d02 fixture asserts `valueMatches("at or below 130% of the federal poverty line", "Household income must be at or below 130 dollars", "eligibility_description") === false`.
  - The same test asserts `scoreCase(fixture("d02-snap-letter"), accepted([...])).matchedValues === 0` and `spuriousClaims === 1`.

**Residual:** None. Legitimate unit-omitting paraphrases continue to work because they fall through the legacy null-unit path. If a future gold value is intentionally denominated in dollars, the same unit family allows it to match a dollar claim, which is the correct behavior.

## Test evidence

- `vitest run --project resource-extract tests/resource-extract/eval-score.test.ts`: 56 tests pass.
- `vitest run`: 279/280 tests pass; the one failure is in `tests/resource-extract/example.test.ts` (`npm run example` exits 1 in the spawned subprocess when tests are run together, but passes in isolation). This failure is unrelated to the scorer change.
- `bun run typecheck`: 1 pre-existing unrelated error in `src/routes/sitemap[.]xml.ts` remains.

Signed by goose · Fix round · 2026-12-21T0650Z
