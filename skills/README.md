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

Skills two, three and four (event, roster, impact) landed in the same
format. Further document types become skills in this same format as their
contracts are proven. Every contract carries a governance block: the
provider of a document, its subjects, and who may view the extracted data
are distinct roles, with the consent basis and disclosed use recorded.
