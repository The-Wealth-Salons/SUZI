# Follow-up: test(match-explain): remove the duplicate test outside the Vitest globs and add role-marker regressions (follow-up to #71)

Filed by the follow-up sweep (daily light screen, 2026-12-30).

## Source

- Source: https://github.com/The-Wealth-Salons/SUZI/pull/71#pullrequestreview-6561695737
- Quoted: "Non-blocking test notes: `test/match-explain-service.test.ts` is outside the configured Vitest include globs; the regression in `tests/match-explain/service.test.ts` is included. Consider removing that duplicate and adding persistent blank-line/Unicode-line-separator regressions for the newly restricted role-marker pattern."

## First deliverable

test/match-explain-service.test.ts (the duplicate outside the Vitest globs) is removed, with its unique coverage — if any — confirmed present in tests/match-explain/service.test.ts first.
