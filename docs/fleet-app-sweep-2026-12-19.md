# SUZI — design-vs-build census (fleet app sweep, 2026-12-19)

## Summary

SUZI is a TanStack Start (React + TanStack Router) web app backed by Supabase, verified from the shallow clone at `clones/SUZI` (415 files). **9 route files** in `src/routes/**`, of which **5 are user-facing pages**: home (`index.tsx`, 170 lines), free tools (`tools.tsx`, 245 lines — the downloadable-skills catalog surface, with skill-catalog JSON-LD), GitHub/open-source (`github.tsx`, 241 lines), Pinq (`pinq.tsx`, 44 lines), and privacy (`privacy.tsx`, 37 lines); the rest are `__root.tsx`, sitemap, and a Lovable email preview endpoint. **Shell state: NO native shell — verified in code: no `capacitor.config.*`, no `android/`, no `ios/`, no Capacitor dependency.** The built product today is a public marketing + free-tools surface over a real skills library: 5 extraction skills ship in `skills/` (event, impact, match.explain, resource, roster — each with a matching task package in `src/tasks/`). The chief-AI product itself — SUZI Connect, the proposed public API, the model runtime — is designed in `docs/SUZI_LAUNCH_AND_REMEDIATION_PLAN.md` and `docs/USE_CASE_QUEUE.md` but, by those documents' own status discipline and by code inspection, not built. All 13 use cases in the queue (UC-01…UC-13, filed 2026-12-12) remain in state `candidate` in the queue document itself.

## Gap table

| Page/Item | Design state | Build state (code evidence) | PR needed |
|---|---|---|---|
| Native shell (Capacitor android/iOS) | Never designed for SUZI specifically; no shell directive for SUZI found in repo docs or design-system records checked | **Not built** — no `capacitor.config.*`, `android/`, `ios/`, or Capacitor dep (verified) | decision (see Decisions) |
| SUZI Connect (UC-04) — first public tool / connective surface | Current — SUZI program record (controlplane#1227); queue state `candidate` | **Not built** — `src/routes/index.tsx:51` says in code "SUZI Connect is planned as our first public tool"; line 147 disclaims the shown products are "not current SUZI Connect integrations"; no Connect route exists | design-first |
| Public API /api/v1 (launch plan §8: discovery root, openapi.json, datasets, taxonomies, resource search/detail, contribution + data-request endpoints) | Current — proposed in `SUZI_LAUNCH_AND_REMEDIATION_PLAN.md` §8, explicitly "proposals, not verified deployed endpoints" | **Not built** — no `/api/v1` routes in `src/routes/**`; the only server surface is `src/lib/contributions.functions.ts` (contribution form backend) | build (spec PR; gated on launch-plan P0 G01/G10 decisions) |
| API / CLI / MCP access surfaces (UC-11; design filed as SUZI#23 — one core, three thin surfaces) | Current — design exists per queue; queue state `candidate (design exists; build is the candidate work)` | Partial — `examples/resource-extract/run.ts` accepts a file and adapter, and `skills/resource.extract.v1/run.ts` ships a skill CLI. The common UC-11 CLI, REST and MCP surfaces remain open. | build (spec PR, shared with /api/v1 row) |
| Pinq model (UC-01) | Current — Pinq definition (controlplane#1938); queue state `candidate` | **Not built as a model** — `src/routes/pinq.tsx` is a 44-line research/contribution page stating in code pinq is "a future, research-stage model SUZI intends to own — not an available trained model"; no inference service in repo | none (honestly labelled research page; model build is program work, not a page gap) |
| Extraction skill family expansion (UC-02; catalog #34) | Current — queue state `candidate (seed built; family expansion is the candidate work)` | Partial — seed built and verified: `skills/resource.extract.v1/` plus 4 sibling skills (event/impact/match.explain/roster) and matching `src/tasks/*-extract` packages; family expansion beyond these 5 not present | build |
| Free tools for small nonprofits (UC-03) | Current — queue state `candidate` | Partial — `src/routes/tools.tsx` ships the free-tools/skills directory surface with honest status labels; the nonprofit tool set beyond the 5 skills is not present | build |
| Resource-finder use cases UC-06…UC-09 (catalog #32 Resource & Option Finder; city/benefits/childcare/hub-intake semantic answering) | Current — queue states `candidate` (all four) | **Not built in this repo** — no finder/search route in `src/routes/**`; these are designed against the Resources/Groundwork corpus, and no SUZI surface answers them | design-first |
| Financial-report integrity tools (UC-05) | Current — queue state `candidate`; "Catalog home: none yet — new family" | **Not built** — no financial-reporting skill in `skills/` (only the 5 extraction skills exist) | design-first |
| Chingona document skills (UC-10) | Current — queue state `candidate`; queue itself records "the underlying records search is still open and no derived skill exists yet" | **Not built** — no Chingona-derived skill in `skills/` | design-first (first step is the records search, per the queue) |
| Teach the Work Once skill authoring + conformance runtime (UC-12) | Current — queue state `candidate` (controlplane#2390; B.'s IP, in-house only) | **Not built** — no authoring surface or conformance runtime in `src/` or `skills/` | design-first |
| Skills hostable in Brain Console unchanged (UC-13) | Current — queue state `candidate`; requirement is a host-agnostic skill format | Partial — `skills/resource.extract.v1/package.json` packages a host-independent runner (`run.ts`) backed by `src/tasks/resource-extract/index.ts`. Unchanged execution in Brain Console still needs a host test. | build |
| SUZI extraction eval set (`evals/suzi-extraction/`, DR-0085 scaffold) | Current — `docs/conversion-wave-2/suzi-15.md`: "build pass owed; Dec 11 deadline missed" | **Not built** — no `evals/` directory exists in the repo (verified absent) | build |
| Launch-plan release gates G03–G10 (ownership, rights inventory, repo security verification, runnable release, privacy/deletion, quality evals, operations, API compatibility) | Current — `SUZI_LAUNCH_AND_REMEDIATION_PLAN.md` §4 | Open — all eight gates remain open in the plan. G06 has README setup instructions, mock runs, fixtures and automated extraction tests. Pinned-model evaluation and release signoff remain outstanding. | design-first (program gates, not page builds) |

## No-gap count

14 gap rows above. The 5 built pages (home, tools, github, pinq, privacy) match their on-record presentation — including the Pinq page's honest research-stage labelling — with no contradiction found in code.

## Design queue

1. SUZI Connect surface design (UC-04) — the first public tool; no page design exists yet.
2. Resource & Option Finder surfaces for UC-06…UC-09 (guided, place-first intake) — design against the Resources corpus.
3. Financial-report integrity family design (UC-05) and Chingona document-skill designs (UC-10, after its records search).
4. Teach the Work Once authoring UX (UC-12).

## Decisions needed

1. **SUZI shell:** whether SUZI gets a Capacitor shell at all, and in what order — B.'s 2026-12-18 shell order (Brain Console → Culture Clash → Nextup → Groundwork → Rely → rest) does not name SUZI explicitly; SUZI's public surface is currently a web marketing + free-tools site, so a shell is a product decision, not a directed build.
2. Launch-plan P0 G01 (scope/ADR: separate repository, hosted service, and data offering) and G10 API-compatibility decisions — these gate the /api/v1 and UC-11 build PRs.
