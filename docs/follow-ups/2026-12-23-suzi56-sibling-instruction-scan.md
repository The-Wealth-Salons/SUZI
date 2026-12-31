# Follow-up: apply the checkin instruction-scan fix to the five sibling extract services

Filed by the follow-up sweep (daily light screen, 2026-12-23) from SUZI#56.

## Source

- Thread: https://github.com/The-Wealth-Salons/SUZI/pull/56#discussion_r5006238114
- Remainder named at: https://github.com/The-Wealth-Salons/SUZI/pull/56#discussion_r5009656522
- Quoted: "Scope note: the same expression in the five sibling services named in this thread predates this PR and is outside this PR's branch scope; it is named here as a remainder for the coordinator to route as its own fix round, not silently dropped."
- CodeRabbit's closing analysis on the same thread confirms both checkin copies were fixed and "The five sibling services still use the earlier pattern."

## Sibling services named in the thread

impact-extract, resource-extract, roster-extract, match-explain, event-extract (each in both `src/tasks/<name>/service.ts` and `skills/<skill>/src/tasks/<name>/service.ts` copies, which are kept byte-identical).

## First deliverable

Reproduction/confirmation per service: compare each sibling's instruction-like-text scan against the checkin fix landed in 3cf000df81 (linear instruction scan + the replacement role-reassignment pattern + the long-whitespace regression) and record, per service, whether the quadratic-backtracking shape is still present.

## Acceptance criteria

- Every sibling service that still carries the earlier scan/pattern receives the same fix approach as 3cf000df81, in both of its copies.
- A long-whitespace regression equivalent to checkin's (pathological `you are now in` + long space run resolves in bounded time, detection unchanged) exists for each changed service.
- Existing per-service test suites pass.
