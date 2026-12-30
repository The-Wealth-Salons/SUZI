# r-1033: Disposition of three CodeRabbit review threads (PR #18 follow-on)

Commit: `b5aec429` — fix(pinq-eval): resolve 3 remaining r-1033 review threads

---

## Thread 1 — DRY: numericMarkers defined twice

**Disposition**: Code defect — confirmed.

**Adjudication**: Fixed.

**Head**: `evals/resource-extract/score.ts`

**Finding**: The `numericMarkers` function literal was defined inline at two
independent call sites (the polarity-guard block for `cost` and the main
numeric-comparison body), producing identical function bodies at lines 75–78
and 105–106 of the pre-fix file. This created a DRY violation: any future
edit to one definition would need to be manually replicated to the other,
and the duplication masked the fact that both sites intended the same logic.

**Evidence**: `grep -n numericMarkers evals/resource-extract/score.ts` at the
pre-fix HEAD (f534b8f) returned two independent definitions with identical
bodies: one inside the `field === "cost"` block, one in the main function
body following the contact-phone guard.

**Evidence at HEAD (b5aec429)**:
```
32: const numericMarkers = (value: string): string[] =>
33:   (value.normalize("NFKC").match(/\d+(?:\.\d+)?/g) ?? []).map((number) =>
34:     String(Number(number)),
35:   );
```
Single definition at module scope. Call sites at lines 84–85, 101–102,
120–121 all reference the hoisted definition.

**Residual**: None. Both call sites reuse the single module-scope
definition. No duplication remains.

**Resolution**: ✅ FIXED in b5aec429.

---

## Thread 2 — Phantom zero markers from time notation

**Disposition**: Code defect — confirmed.

**Adjudication**: Fixed.

**Head**: `evals/resource-extract/score.ts` (function `valueMatches`, lines 48–53)

**Finding**: The `normalize()` function strips all non-letter/non-digit
characters (including colons) and replaces them with a space. For `hours`
values like `"9:00 AM to 5:00 PM"`, this produced `"9 00 am to 5 00 pm"`,
and the subsequent `numericMarkers()` call extracted `[9, 0, 5, 0]` instead
of `[9, 5]`. Comparing against gold `"9 AM to 5 PM"` (which normalizes to
`"9 am to 5 pm"` → markers `[9, 5]`) failed because
`JSON.stringify([9,5]) !== JSON.stringify([9,0,5,0])`. This caused
perfectly correct hour claims to be scored as spurious when the only
difference was `:00` notation.

**Evidence**: Before the fix,
`valueMatches('9 AM to 5 PM', '9:00 AM to 5:00 PM', 'hours')` returned
`false`. After the fix, it returns `true`.

**Evidence at HEAD (b5aec429)**:
```typescript
const rawGold = field === "hours" ? goldSubstring.replace(/:00\b/g, "") : goldSubstring;
const rawClaim = field === "hours" ? claimValue.replace(/:00\b/g, "") : claimValue;
const g = normalize(rawGold);
const c = normalize(rawClaim);
```
`:00` is stripped from hours fields before normalization, so `"9:00 AM"`
becomes `"9 AM"` and produces markers `[9]` as expected.

**Residual**: `:30`, `:45`, and other non-zero minute notations are
correctly preserved (they carry real minute distinctions). The fix only
strips exact `:00` patterns for hours fields, before normalization and
numeric extraction.

**Resolution**: ✅ FIXED in b5aec429.

---

## Thread 3 — Bound-phrase equivalence gated on token-overlap

**Disposition**: Design gap — confirmed.

**Adjudication**: Fixed.

**Head**: `evals/resource-extract/score.ts` (function `valueMatches`, lines 97–106),
`tests/resource-extract/eval-score.test.ts` (lines 197–219)

**Finding**: The `hasDirectionalBound` guard correctly rejected reversed
directions (e.g., `"60 and older"` vs `"60 and younger"`) but did not accept
same-direction synonymous phrases whose token overlap fell below the 50%
threshold. For example, `"at or below 130%"` normalized to tokens
`[at, or, below, 130]`, and `"must not exceed 130%"` normalized to
`[must, not, exceed, 130]`. The only overlapping token was `130`, yielding
1/7 ≈ 14% overlap — well below the 50% threshold. The existing test
`"credits equivalent eligibility bound phrasing"` passed only because the
gold value `"130% of the federal poverty line"` lacked any bound phrase,
and substring inclusion of the `130%` suffix carried the match, not the
bound-phrase pathway.

**Evidence**: Before the fix,
`valueMatches('at or below 130%', 'must not exceed 130%', 'eligibility_description')`
returned `false`. After the fix, it returns `true`.

**Evidence at HEAD (b5aec429)**:
```typescript
if (goldBound && claimBound && goldBound === claimBound) {
  const goldNums = numericMarkers(goldSubstring);
  const claimNums = numericMarkers(claimValue);
  if (goldNums.length > 0 && JSON.stringify(goldNums) === JSON.stringify(claimNums)) {
    return true;
  }
}
```
Same-direction eligibility bounds with matching numeric markers now accept
without requiring token overlap (or substring inclusion).

**Test evidence at HEAD**: 8 new parameterized tests (5 upper-bound, 3
lower-bound) exercise the bound-phrase pathway directly:
- Upper: `"at or below 130%"` ↔ `"must not exceed 130%"`, `"no more than 130%"`, `"up to 130%"`, `"at most 130%"`; and `"must not exceed 130%"` ↔ `"at or below 130%"`
- Lower: `"above 130%"` ↔ `"at least 130%"`, `"18 or older"` ↔ `"at least 18 years"`, `"older than 60"` ↔ `"60 and older"`
- Reversed-direction tests continue to reject correctly
- All 41 tests pass

**Residual**: Synonym coverage is bounded by the `hasDirectionalBound`
pattern lists. Phrases outside those lists (e.g., `"cannot exceed"`,
`"not exceeding"`, `"not-to-exceed"`) still rely on token overlap or
substring inclusion. This is a documented scope limitation, not a
regression.

**Resolution**: ✅ FIXED in b5aec429.

---

## Summary

| Thread | Finding | Adjudication | Residual |
|--------|---------|-------------|----------|
| 1 — DRY `numericMarkers` | Duplicate definition | Fixed (hoisted to module scope) | None |
| 2 — Phantom zero markers | `:00` → `[9,0]` not `[9]` | Fixed (strip `:00` for hours) | Non-zero minutes preserved correctly |
| 3 — Bound-phrase equivalence | Token overlap < 50% blocked synonyms | Fixed (same-direction + same-numbers → accept) | Pattern-list coverage; documented limitation |

All three threads are resolved at HEAD `b5aec429`. No live findings remain.
