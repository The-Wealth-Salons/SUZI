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
| [`event.extract.v1`](event.extract.v1/SKILL.md)       | Evidence-quoted structured extraction from event flyers and announcements | v0.1.0               |
| [`roster.extract.v1`](roster.extract.v1/SKILL.md)     | Clean attendee records from event and meeting rosters, evidence-quoted | v0.1.0               |
| [`impact.extract.v1`](impact.extract.v1/SKILL.md)     | Structured impact metrics with source quotes from annual impact reports | v0.1.0               |
| [`meeting.extract.v1`](meeting.extract.v1/SKILL.md) | Evidence-quoted structured extraction of decisions and action items from meeting transcripts | v0.1.0               |
| [`match.explain.v1`](match.explain.v1/SKILL.md)         | Evidence-quoted explanations of caller-supplied ranked matches for a stated need | v0.1.0               |
| [`donation.extract.v1`](donation.extract.v1/SKILL.md) | Evidence-quoted structured extraction from partner donation / support request letters | v0.1.0               |
| [`need.interpret.v1`](need.interpret.v1/SKILL.md)       | Structured interpretation of a person's stated need, evidence-quoted, without sensitive identity inference | v0.1.0               |
| [`checkin.extract.v1`](checkin.extract.v1/SKILL.md)   | Evidence-quoted structured extraction from event check-in / sign-in sheets | v0.1.0               |
| [`media.extract.v1`](media.extract.v1/SKILL.md) | Evidence-quoted structured extraction from event media records (credits and consent) | v0.1.0               |
| [`order.extract.v1`](order.extract.v1/SKILL.md)      | Evidence-quoted structured extraction from merch order sheets and forms | v0.1.0               |

The event, roster, and impact skills use the same format.
Further document types become skills in this format as their
contracts are proven. Every contract carries a governance block: the
provider of a document, its subjects, and who may view the extracted data
are distinct roles, with the consent basis and disclosed use recorded.

## The three loops

The SUZI skill program runs on three named loops. A loop that is present
but not named here counts as a miss (B., 2026-12-05).

- **Open loop — what the program keeps questioning and watching:**
  extraction quality and packaged-source drift. Are the resource extraction
  skills still extracting what the evidence actually states, and has the
  packaged skill copy drifted from the canonical sources
  (`src/tasks/…`, `contracts/`, `prompts/`)? The drift-guard tests run
  when a contributor runs the test suite; the current CI documentation
  smoke checks do not continuously monitor this drift. A held-out gold set
  and model evaluation scorecard are still pending.
- **Learning loop — what improves:** the planned model bake-off, its
  pending evaluation scorecard, and revisions to the pinned prompt package.
  Once the held-out gold set and scorecard exist, their results can inform
  model selection and prompt revisions. Until then, deterministic fixtures
  and reported failures guide improvements without establishing model
  accuracy. A learning item closes only when a preventive mechanism ships,
  such as a regression case or packaged-source drift guard.
- **Close loop — how work in the program finishes and is verified:**
  current executable checks are the packaged-source drift tests and runtime
  result validation. The validator checks quote existence and uniqueness
  within the cited block, UTF-16 offsets, claim structure, and field coverage;
  invalid results are rejected, never repaired. It does not establish that
  a claim's value is supported by its quote. Returning `unknown` for
  unstated values is a prompt rule, not a semantic guarantee of the runtime
  validator. Verification of unsupported values against a held-out gold
  set and evaluation scorecard remains pending; passing the existing
  structural checks does not close that semantic-quality obligation.
