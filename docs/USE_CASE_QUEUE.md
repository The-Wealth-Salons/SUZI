# SUZI/Pinq Use-Case Queue

**The use-case accumulation engine for SUZI/Pinq toolset expansion.**

Standing rule (B., 2026-12-12 ~20:49 PT; recorded in MEMORY.md Facts, "EVERY GRANT
APPLICATION FUNNELS ITS USE CASES INTO THE SUZI/PINQ QUEUE — BUILD AS WE LEARN"):

> Every grant application the fleet makes has its use cases extracted into this
> queue as candidate areas to expand (or consider expanding) the toolset. The
> build does NOT wait on winning the grant — grants land in defined windows,
> waiting could hurt, and the work would be done anyway — so expansion building
> proceeds as the learning arrives, grant outcome or not.

Refinement (B., same direction): *"What we're really looking for are use cases —
the more use cases the more we learn, the more we can tackle real live problems."*
Grant applications are therefore ONE intake class, not the only one. This queue
accumulates real problems, in the requester's own terms, from every surface
where a real problem surfaces.

## How this queue works

- **Parent record:** the reconciled 34-skill catalog (controlplane#2271;
  `skills/README.md` in this repo). Every candidate enters AGAINST the catalog:
  it names the catalog home it would extend, or states plainly that no catalog
  home exists yet — that absence is itself the expansion signal.
- **Entry shape:** the problem in the requester's own terms · the source
  (record + link/id) · the toolset area it implies · nearest catalog home ·
  state.
- **States:** `candidate` → `accepted-into-catalog` → `building` → `built`, or
  `declined-with-reason`. A candidate is a learning record, not a commitment;
  acceptance into the catalog is the decision point.
- **Merging:** near-duplicates merge into one use case with multiple sources.
  Frequency is a signal — a problem that arrives from five places is more real
  than one that arrives once — so merged entries keep every source and its
  count.
- **Build-as-we-learn:** accepted candidates do not wait on grant outcomes,
  funding windows, or announcements. They enter the SUZI/Pinq build queue as
  the learning arrives.

## Intake classes

1. **Grant & fellowship applications** — every application the fleet makes
   passes its use cases through this queue as a standing step of applying (see
   "Standing intake step" below).
2. **Resources misses** — the Resources system's open misses are live problems
   people brought that no tool answered (public.gap_signals, Resources DB).
   Each miss class is a use case; per-city/per-need frequency is kept.
3. **Community-need records** — needs documented in community records (the
   standing specimen: the Chingona Community document-type mining B. directed
   2026-12-05).
4. **Product-surface problems** — support, feedback, and walk findings recorded
   in fleet records that state a real problem a tool could tackle.

## Standing intake step (applications)

- **Fleet-side applications** (e.g. the Mozilla grant, controlplane#1199): the
  application's use cases are extracted into this queue in the same pass the
  application is prepared or submitted — not as an afterthought. The funnel
  step is recorded on the SUZI program record (controlplane#1227) and on the
  Mozilla application record (controlplane#1199).
- **Life Desk applications** (fellowships/applications are Kali Ma's desk,
  exclusively): use cases reach this queue through the standing coordination
  with Kali Ma — she shares application use cases as applications are made;
  the fleet does not intermediate her applications. Coordination note of
  record: the SUZI/Pinq funnel program record (fleet-side, 2026-12-12).

## Candidates (first filing, 2026-12-12)

### From grant & fellowship applications

**UC-01 — A model that works for people who can't pay for AI.**
Problem, in the program's own terms: a strong small model a person can run
free, layered with the fleet's human intelligence model — real capability for
people and small orgs priced out of frontier AI.
Source: Mozilla grant application (submitted 2026-11-19, controlplane#1199);
Pinq definition (controlplane#1938); SUZI program (controlplane#1227).
Implied area: Pinq model capabilities (model-side expansion, not a skill).
Catalog home: Pinq program — no skill-catalog home; the model is the home.
State: candidate (the program itself is building; the queue tracks the use
case as the demand record behind it).

**UC-02 — Turn messy descriptions of help into records people can use.**
Problem: help is described in unstructured documents and web pages; someone
has to turn that into structured records a person can search and act on.
Source: Mozilla grant program (controlplane#1199) — resource extraction is
Pinq's first runnable task (record, 2026-11-22).
Implied area: extraction skill family.
Catalog home: #34 Source-to-Record Extraction; shipped seed:
`skills/resource.extract.v1` (v0.1.0).
State: candidate (seed built; family expansion is the candidate work).

**UC-03 — Free tools small nonprofits can actually use.**
Problem: nonprofit and social-benefit organizations need working tools, not
demos — and their real use, with consent and disclosed use, teaches the system
what people actually need.
Source: Mozilla grant program (controlplane#1199); free-tools data flywheel
record (2026-11-22).
Implied area: free-tools surfaces (SUZI Labs site + this repo).
Catalog home: free-tools program alongside the catalog.
State: candidate.

**UC-04 — SUZI Connect.**
Problem: the connective scaffold that brings SUZI's tools to the people they
are for (stated honestly in the fleet's own evidence pack: planned, not yet
shipped).
Source: SUZI program record (controlplane#1227; 2026-11-22 record).
Implied area: SUZI Connect product surface.
Catalog home: SUZI Connect — its own program, tracked here as a use-case
demand record.
State: candidate.

**UC-05 — Financial reports a small org can trust.**
Problem, in the fellowship project's own terms: a small org's books live in
desktop spreadsheets and exports; they need reports where a corrupted or
drifting number is flagged in plain language and every number shows where it
came from.
Source: Halluminate fellowship project — legacy-first financial reporting
tool for small orgs/nonprofits (charter: controlplane#2389; MEMORY.md Facts,
fellowship/grant idea rule, 2026-12-10). Life Desk application — this entry
arrives via the standing coordination, not fleet intermediation.
Implied area: financial-reporting integrity tools (data-integrity skill
family: corruption/drift detection, plain-language flags, per-number
provenance).
Catalog home: none yet — new family.
State: candidate.

### From Resources misses

Source for UC-06…UC-09: Resources DB `public.gap_signals` (open misses,
review_state='open', result_quality='none'), read live 2026-12-12; drain
record `resources-miss-seekers-drain-2026-12-12-2033.md`. The miss records
carry surface + geography (the free-text classification defect is
demand-watch's); the problems below are stated exactly as far as the records
support.

**UC-06 — "What help exists in my city?"**
Problem: a person arrives at their city's resource hub and gets nothing —
no answer at all for their place.
Sources (merged, frequency kept): 73 open miss signals on city hub pages —
Atlanta, GA 51 · Los Angeles, CA 4 · Houston, TX 4 · Philadelphia, PA 3 ·
Chicago, IL 3 · New York, NY 3 · San Antonio, TX 2 · Seattle, WA 1 ·
Rochester, NY 1 · Brooklyn, NY 1.
Implied area: place-first semantic discovery — ask in your own words, get
the specific item and its direct link for your place.
Catalog home: #32 Resource & Option Finder.
State: candidate.

**UC-07 — "Help me enroll in benefits where I live."**
Problem: a person looks for benefits-enrollment help in their city and does
not reach an answer — while verified answers exist in the corpus (the
10:33 PT 2026-12-12 seeker pass verified published counts per city), so the
failure is findability, not absence.
Sources (merged, frequency kept): 8 benefits-enrollment × city miss cells —
Santa Rosa, CA count unrecorded in capture ·
Eureka, CA count unrecorded in capture ·
Chicago, IL count unrecorded in capture ·
Columbus, OH count unrecorded in capture ·
Cincinnati, OH count unrecorded in capture ·
Cleveland, OH count unrecorded in capture ·
Denver, CO count unrecorded in capture ·
Austin, TX count unrecorded in capture.
Implied area: semantic answering / findability for benefits enrollment.
Catalog home: #32 Resource & Option Finder.
State: candidate.

**UC-08 — "Find childcare where I live."**
Problem: a person looks for childcare in their city and does not reach an
answer, in the same semantic-miss class as UC-07.
Sources (merged, frequency kept): 6 childcare × city miss cells —
Cincinnati, OH count unrecorded in capture ·
Columbus, OH count unrecorded in capture ·
Austin, TX count unrecorded in capture ·
Dallas, TX count unrecorded in capture ·
Colorado Springs, CO count unrecorded in capture ·
Fort Worth, TX count unrecorded in capture.
Implied area: semantic answering for childcare.
Catalog home: #32 Resource & Option Finder.
State: candidate.

**UC-09 — "I came to the hub and couldn't find anything."**
Problem: a person arrives at the full Resources hub and leaves with nothing
— the front door itself failed them.
Sources: 8 open miss signals, source_page `full_hub`.
Implied area: guided entry — state your problem in your own words and get
routed, instead of browsing a catalog.
Catalog home: #32 Resource & Option Finder / hub intake.
State: candidate.

### From community-need records

**UC-10 — The documents people actually need, downloadable.**
Problem: community members need specific documents produced; the recurring
document types people ask for should exist as downloadable skills they can
just use.
Source: Chingona Community document-type mining (B. directed 2026-12-05;
community records in B.'s Gmail). Standing caveat from the SUZI announcement
evidence pack: the underlying records search is still open and no derived
skill exists yet — this candidate carries that search as its first step.
Implied area: downloadable document skills (also addable to Brain Console).
Catalog home: Chingona-derived skills family (not yet in the catalog).
State: candidate.

### From product-surface problems

**UC-11 — "Let us use your tools from our own tools."**
Problem: people and organizations want to use the SUZI/Resources toolset
from inside their own tools and workflows, not only on our surfaces.
Source: B., 2026-12-09 ("Would be cool if we offered api, cli, MCP etc. to
utilize our tools/resources"); design filed as SUZI#23 (one core, three thin
surfaces: REST / CLI / MCP).
Implied area: access surfaces for the corpus, extraction, and the skill
library.
Catalog home: none — access layer across the catalog.
State: candidate (design exists; build is the candidate work).

**UC-12 — "Show the work once; do it the same way every time."**
Problem: a person demonstrates how they do a task once and gets a reusable
skill — where today skills arrive pre-built and the authoring half (and a
runtime that proves a personalized run still conforms) does not exist.
Source: Teach the Work Once program (controlplane#2390; B.'s own IP,
developed in-house — recorded here as a toolset-expansion candidate only,
never as a fellowship deliverable).
Implied area: skill authoring (demonstration → compiled skill) + conformance
runtime.
Catalog home: new family beside the catalog.
State: candidate.

**UC-13 — Skills inside the tools people already use.**
Problem: the downloadable SUZI skills should also work inside Brain Console,
the fleet's designated skill host, unchanged — people should not have to
leave their workspace to use them.
Source: B. directed 2026-12-05 (SUZI extraction capabilities packaged as
downloadable skills, and the same skills addable to The Brain Console);
Brain Console skill-host record (2026-12-08).
Implied area: skill hosting/distribution surfaces.
Catalog home: catalog-wide property (host-agnostic format is the
requirement).
State: candidate.

---

*Queue opened 2026-12-12. Maintenance: new candidates are appended as new
UC entries with their sources; state changes are edited in place with the
date and the record that decided them. The SUZI/Pinq push consumes this queue
as a named intake class alongside the catalog.*
