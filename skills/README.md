# SUZI skills

Downloadable, self-contained capabilities. Each skill is one folder:

```
skills/<task-id>/
  SKILL.md          manifest (YAML frontmatter) + the human guide
  contracts/        the task's input / model-output / result schemas
  prompts/          the pinned prompt package (digest-checked at load)
  src/              the task implementation and its model adapters
  sample/           a sample input and its expected output
  run.ts            a standalone runner (offline MOCK by default)
  package.json      the skill's own runtime dependencies
```

The rules of the format:

- **Self-contained.** Nothing in a skill folder references a path outside it.
  Download the folder, `npm install`, run — no SUZI checkout required.
- **Host-agnostic.** The same folder is a built-in capability surface for
  hosts like The Brain Console and a download for everyone else. Hosts embed
  the library entrypoint; people use the CLI. Neither path changes the skill.
- **Contract-first.** The schemas are the skill's public surface. Behavior
  that is not in the contract does not ship; output that fails the contract
  is rejected, never repaired.
- **Model-pluggable, mock by default.** A skill runs offline with an
  explicitly labeled canned adapter and runs live with any model its
  adapters can address, selected by environment configuration alone.
- **Packaged, not forked.** Canonical sources live in this repository
  (`src/tasks/…`, `contracts/`, `prompts/`); a skill folder is their packaged
  copy, and the test suite fails if the two drift apart. Improvements land
  as pull requests against the canonical sources.

## Skills

| Skill                                                 | What it does                                                            | Status               |
| ----------------------------------------------------- | ----------------------------------------------------------------------- | -------------------- |
| [`resource.extract.v1`](resource.extract.v1/SKILL.md) | Evidence-quoted structured extraction from community-resource documents | v0.1.0 — first skill |

Further document types become skills two, three, four in this same format as
their contracts are proven.

## The three loops

The SUZI skill program runs on three named loops. A loop that is present
but not named here counts as a miss (B., 2026-12-05).

- **Open loop — what the program keeps questioning and watching:**
  extraction quality and drift against the gold set. Are the resource
  extraction skills still extracting what the evidence actually states, and
  has the packaged skill copy drifted from the canonical sources
  (`src/tasks/…`, `contracts/`, `prompts/`)? Drift and quality are watched
  continuously, not rediscovered at release time.
- **Learning loop — what improves:** the model bake-off and its eval
  scorecard, and revisions to the pinned prompt package. A bake-off result
  or a scorecard regression changes which model serves a skill or how its
  prompt package reads; a learning item closes only when the mechanism
  that prevents recurrence ships — for example a new eval case in the gold
  set or a drift-guard test that fails the suite the next time the same
  drift appears.
- **Close loop — how work in the program finishes and is verified:** a
  skill's work is done only when its results are contract-valid —
  structured claims carrying a verbatim quote from the source plus its
  UTF-16 offsets, with unstated fields returned as `unknown` rather than
  guessed — and that result is verified by the drift-guard tests (packaged
  copy against canonical sources) and the eval scorecard. A result that
  fails the contract is rejected, never repaired, and does not close.
