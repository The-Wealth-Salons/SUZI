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
community records in B.'s Gmail). Record ID: Chingona-43-26-types-v1
(community records in B.'s Gmail, 2026-12-05 capture). Standing caveat from
the SUZI announcement evidence pack: the underlying records search is still
open and no derived skill exists yet — this candidate carries that search
as its first step.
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

## Candidates from the SUZI/Pinq opportunity lane — cycle 1, 2026-12-19

Filed by the SUZI/Pinq opportunity lane (standing discovery lane stood up
2026-12-19; charter and cycle record:
`~/workspace/goals/ymir-engineering-coordination/hidden_files/suzi-pinq-opportunity-lane-2026-12-19.md`,
tracking program goal_aef6eb22aa8d). Scoring per the lane charter: national
scale of the gap × severity for the people affected × SUZI/Pinq fit ×
buildability from what the fleet already has, each 1–5, product shown.
Evidence sources, in the lane's trust order: (a) the fleet's own unmet-need
data — 191 open signals in `public.gap_signals` (Resources), read live
2026-12-19 01:03 PT; (b) the Chingona Community document-type mining
(2026-12-05, 43 messages / 26 threads in B.'s Gmail corpus); (c) national
public evidence, web-verified 2026-12-19 with sources named per entry.
An external Manus research pass (task 2iq6d3doAJTtZvbTbsrfT9) was still
in flight at filing time; its findings, when they land, are scored as a
cycle-1 addendum, not silently merged.

**UC-14 — Benefits enrollment & renewal companion.**
Problem: people who are eligible for benefits cannot find, complete, or
keep them — enrollment is a multi-program paperwork gauntlet and renewal
churn drops people who never stopped being eligible.
Source: fleet evidence — 56 open benefits-enrollment miss signals across
10 cities in `public.gap_signals` (Chicago 7, Eureka 7, Austin 6,
Cincinnati 6, Denver 6, San Jose 6, Santa Rosa 6, Columbus 5, Cleveland 4,
El Paso 3), read 2026-12-19. National evidence — roughly $68.1B/year in
cash and food benefits goes unclaimed across eight programs (Single Stop
compilation of Urban Institute / IRS / USDA / FRAC estimates): SNAP alone
$32.7B with 29.4M eligible people not receiving (42.5%); 43.9% of eligible
women and children not receiving WIC; EITC $8.2B unclaimed; ASPE 2018
participation rates: CCDF reaches only 15% of eligible persons, LIHEAP 20%.
Implied area: cross-program eligibility pre-screen → per-program document
checklists → renewal/churn watch with deadline tracking (a SUZI workflow;
Pinq learns the eligibility-rule and document patterns).
Catalog home: none yet — new family (benefits navigation). The absence is
the expansion signal.
Score: scale 5 × severity 5 × fit 5 × buildability 4 = 500.
State: candidate.

**UC-15 — Childcare find-and-verify.**
Problem: parents cannot find licensed childcare with a real opening, and
cannot navigate the subsidy (CCDF) process that would make it affordable.
Source: fleet evidence — 46 open childcare miss signals across 10 cities
(Fort Worth 7, Austin 6, Cincinnati 6, Columbus 5, Denver 5, Chicago 4,
Cleveland 4, Colorado Springs 4, Dallas 4, El Paso 1), read 2026-12-19.
National evidence — Center for American Progress childcare-desert
research: 51% of Americans lived in a childcare desert (2018); the 2025
update puts 46% of children under 6 in childcare deserts, and the most
remote rural areas exceed 70%.
Implied area: licensed-provider find-and-verify (openings checked, not
just listed) + subsidy navigation + waitlist tracking.
Catalog home: none yet — pairs with UC-14's benefits family for the
subsidy half.
Score: scale 5 × severity 4 × fit 5 × buildability 4 = 400.
State: candidate.

**UC-16 — Place-first help navigation with freshness verification.**
Problem: "what help exists near me?" is the most common unmet question,
and directory answers rot — listings exist but are stale, closed, or
wrong, so the search itself fails people.
Source: fleet evidence — roughly 89 place-level open miss signals (an
Atlanta hub cluster of 51, full-hub 8, location pages ~30), read
2026-12-19; this generalizes UC-06's findability slice to the whole
place-level class. National evidence — 211 (United Way) made 19M
referrals in 2025; housing is the largest category (6M, 31%) and the
biggest unmet need (~95% of 211 leaders reported unmet housing needs,
2023 survey).
Implied area: place-based resource navigation with freshness
verification as a first-class step (verify before presenting), across
need classes including housing and utilities.
Catalog home: extends the Resources corpus/extraction family
(resource.extract.v1 lineage).
Score: scale 5 × severity 4 × fit 5 × buildability 3 = 300.
State: candidate.

**UC-19 — Flyer-to-record.**
Problem: community organizations announce everything on flyers and
appeal letters — unstructured paper and images — so events and campaigns
never become records anyone can search, reuse, or follow up.
Source: Chingona Community document-type mining, 2026-12-05 — flyer
attested twice and partner appeal letter once among 10 document types in
43 messages / 26 threads (18 with attachments).
Implied area: flyer/appeal-letter → structured event/campaign record,
feeding Resources intake; a sibling of the shipped resource.extract.v1.
Catalog home: extraction family (resource.extract.v1 lineage).
Score: scale 4 × severity 3 × fit 5 × buildability 5 = 300.
State: candidate.

**UC-20 — Legal-help navigation & intake pre-screen.**
Problem: people with civil legal problems (housing, benefits, family,
debt) mostly get no help at all, and cannot tell what kind of problem
they have or where legal aid for it exists.
Source: national evidence — Legal Services Corporation Justice Gap
2022: low-income Americans received no or inadequate help for 92% of
their substantial civil legal problems; 74% of low-income households
had at least one civil legal problem in the prior year; LSC grantees
turn away roughly half of requests. 211's legal/consumer/public-safety
category is its #4 referral category (2024) — the demand reaches
general help lines because specialist doors are hard to find.
Implied area: plain-language problem description → issue classification
→ legal-aid finder → intake preparation. Navigation and preparation
only — never legal advice.
Catalog home: none yet — new family (civic-help navigation).
Score: scale 5 × severity 5 × fit 4 × buildability 3 = 300.
State: candidate.

**UC-17 — Community-org roster & attendance records family.**
Problem: small community organizations run on rosters — event/meeting
rosters, check-in sheets, program rosters, merch order sheets — rebuilt
by hand every time in whatever tool is nearest.
Source: Chingona Community document-type mining, 2026-12-05 — roster
family types 1–4 (event/meeting roster ×3, check-in sheet, program
roster, merch order sheet) are the most-attested types in the corpus.
Implied area: downloadable SUZI skills for the roster family, in the
host-agnostic format UC-13 requires (also addable to Brain Console).
Catalog home: document/records skills family (extends UC-10's mining
candidate with the concrete first family).
Score: scale 3 × severity 3 × fit 5 × buildability 5 = 225.
State: candidate.

**UC-18 — Funder-document reuse.**
Problem: small organizations rewrite the same organizational facts into
every grant LOI and impact report from scratch, and the versions drift.
Source: Chingona Community document-type mining, 2026-12-05 — types 5–6
(grant LOI narrative, annual impact report) attested in the corpus.
Implied area: extract an organization's canonical facts once → reuse
across funder documents (LOI, impact report) with the facts checked
against the canonical record.
Catalog home: document/records skills family, beside UC-17.
Score: scale 3 × severity 2 × fit 5 × buildability 5 = 150.
State: candidate.

**Declined in cycle 1 (gate evidence).** A national awareness content
series about resource deserts — declined-with-reason: it is a content
idea, not a workflow SUZI can carry or a resource model Pinq can learn;
the lane's charter rejects content/marketing candidates in the record.
Filed 2026-12-19, opportunity lane cycle 1.
---

## Candidates from the SUZI/Pinq opportunity lane — cycle 1, 2026-12-19

Filed by the SUZI/Pinq opportunity lane (standing discovery lane stood up
2026-12-19; charter and cycle record:
`~/workspace/goals/ymir-engineering-coordination/hidden_files/
suzi-pinq-opportunity-lane-2026-12-19.md`, tracking program
goal_aef6eb22aa8d). Scoring per the lane charter: national scale of the
gap × severity for the people affected × SUZI/Pinq fit × buildability
from what the fleet already has, each 1–5, product shown.
Evidence sources, in the lane's trust order: (a) the fleet's own unmet-need
data — 191 open signals in `public.gap_signals` (Resources), read live
2026-12-19 01:03 PT; (b) the Chingona Community document-type mining
(2026-12-05, 43 messages / 26 threads in B.'s Gmail corpus); (c) national
public evidence, web-verified 2026-12-19 with sources named per entry.
An external Manus research pass (task 2iq6d3doAJTtZvbTbsrfT9) was still
in flight at filing time; its findings, when they land, are scored as a
cycle-1 addendum, not silently merged.

**UC-14 — Benefits enrollment & renewal companion.**
Problem: people who are eligible for benefits cannot find, complete, or
keep them — enrollment is a multi-program paperwork gauntlet and renewal
churn drops people who never stopped being eligible.
Source: fleet evidence — 56 open benefits-enrollment miss signals across
10 cities in `public.gap_signals` (Chicago 7, Eureka 7, Austin 6,
Cincinnati 6, Denver 6, San Jose 6, Santa Rosa 6, Columbus 5, Cleveland 4,
El Paso 3), read 2026-12-19; Resources DB table `public.gap_signals`, live
read 2026-12-19 01:03 PT. National evidence — roughly $68.1B/year in cash
and food benefits goes unclaimed across eight programs (Single Stop
compilation of Urban Institute / IRS / USDA / FRAC estimates,
recorded 2026-12-19): SNAP alone $32.7B with 29.4M eligible people not
receiving (42.5%); 43.9% of eligible women and children not receiving WIC;
EITC $8.2B unclaimed; ASPE 2018 participation rates: CCDF reaches only 15%
of eligible persons, LIHEAP 20%.
Implied area: cross-program eligibility pre-screen → per-program document
checklists → renewal/churn watch with deadline tracking (a SUZI workflow;
Pinq learns the eligibility-rule and document patterns).
Catalog home: none yet — new family (benefits navigation). The absence is
the expansion signal.
Score: scale 5 × severity 5 × fit 5 × buildability 4 = 500.
State: candidate.

**UC-15 — Childcare find-and-verify.**
Problem: parents cannot find licensed childcare with a real opening, and
cannot navigate the subsidy (CCDF) process that would make it affordable.
Source: fleet evidence — 46 open childcare miss signals across 10 cities
(Fort Worth 7, Austin 6, Cincinnati 6, Columbus 5, Denver 5, Chicago 4,
Cleveland 4, Colorado Springs 4, Dallas 4, El Paso 1), read 2026-12-19.
National evidence — Center for American Progress childcare-desert
research (CAP, 2018 baseline; 2025 update): 51% of Americans lived in a
childcare desert (2018); the 2025 update puts 46% of children under 6 in
childcare deserts, and the most remote rural areas exceed 70%. Recorded
2026-12-19 from CAP published summaries.
Implied area: licensed-provider find-and-verify (openings checked, not
just listed) + subsidy navigation + waitlist tracking.
Catalog home: none yet — pairs with UC-14's benefits family for the
subsidy half.
Score: scale 5 × severity 4 × fit 5 × buildability 4 = 400.
State: candidate.

**UC-16 — Place-first help navigation with freshness verification.**
Problem: "what help exists near me?" is the most common unmet question,
and directory searches leave these place queries unanswered — people do
not reach a result at all, so the search itself fails them. Freshness
verification (whether a listed place is still open, at the same address,
and still serves the need) is proposed as the remedy to test; the
existing evidence only supports the unanswered-query observation.
Source: fleet evidence — roughly 89 place-level open miss signals (an
Atlanta hub cluster of 51, full-hub 8, location pages ~30), read
2026-12-19; this generalizes UC-06's findability slice to the whole
place-level class. National evidence — 211 (United Way) made 19M
referrals in 2025; housing is the largest category (6M, 31%) and the
biggest unmet need (~95% of 211 leaders reported unmet housing needs,
2023 survey). Source recorded 2026-12-19 from UWW / 211 published summaries.
Implied area: place-based resource navigation with freshness
verification as a first-class step (verify before presenting), across
need classes including housing and utilities.
Catalog home: #32 Resource & Option Finder / extends the Resources
corpus/extraction family (resource.extract.v1 lineage).
Score: scale 5 × severity 4 × fit 5 × buildability 3 = 300.
State: candidate.

**UC-19 — Flyer-to-record.**
Problem: community organizations announce everything on flyers and
appeal letters — unstructured paper and images — so events and campaigns
never become records anyone can search, reuse, or follow up.
Source: Chingona Community document-type mining, 2026-12-05 — flyer
attested twice and partner appeal letter once among 10 document types in
43 messages / 26 threads (18 with attachments). Record ID: Chingona-43-26-types-v1
(community records in B.'s Gmail, 2026-12-05 capture).
Implied area: flyer/appeal-letter → structured event/campaign record,
feeding Resources intake; a sibling of the shipped resource.extract.v1.
Catalog home: extraction family (resource.extract.v1 lineage).
Score: scale 4 × severity 3 × fit 5 × buildability 5 = 300.
State: candidate.

**UC-20 — Legal-help navigation & intake pre-screen.**
Problem: people with civil legal problems (housing, benefits, family,
debt) mostly get no help at all, and cannot tell what kind of problem
they have or where legal aid for it exists.
Source: national evidence — Legal Services Corporation Justice Gap
2022: low-income Americans received no or inadequate help for 92% of
their substantial civil legal problems; 74% of low-income households
had at least one civil legal problem in the prior year; LSC grantees
turn away roughly half of requests. 211's legal/consumer/public-safety
category is its #4 referral category (2024) — the demand reaches
general help lines because specialist doors are hard to find. Sources
recorded 2026-12-19 from LSC / UWW / 211 published summaries.
Implied area: plain-language problem description → issue classification
→ legal-aid finder → intake preparation. Navigation and preparation
only — never legal advice.
Catalog home: none yet — new family (civic-help navigation).
Score: scale 5 × severity 5 × fit 4 × buildability 3 = 300.
State: candidate.

**UC-17 — Community-org roster & attendance records family.**
Problem: small community organizations run on rosters — event/meeting
rosters, check-in sheets, program rosters, merch order sheets — rebuilt
by hand every time in whatever tool is nearest.
Source: Chingona Community document-type mining, 2026-12-05 — roster
family types 1–4 (event/meeting roster ×3, check-in sheet, program
roster, merch order sheet) are the most-attested types in the corpus.
Record ID: Chingona-43-26-types-v1 (community records in B.'s Gmail,
2026-12-05 capture).
Implied area: downloadable SUZI skills for the roster family, in the
host-agnostic format UC-13 requires (also addable to Brain Console).
Catalog home: document/records skills family (extends UC-10's mining
candidate with the concrete first family).
Score: scale 3 × severity 3 × fit 5 × buildability 5 = 225.
State: candidate.

**UC-18 — Funder-document reuse.**
Problem: small organizations rewrite the same organizational facts into
every grant LOI and impact report from scratch, and the versions drift.
Source: Chingona Community document-type mining, 2026-12-05 — types 5–6
(grant LOI narrative, annual impact report) attested in the corpus.
Record ID: Chingona-43-26-types-v1 (community records in B.'s Gmail,
2026-12-05 capture).
Implied area: extract an organization's canonical facts once → reuse
across funder documents (LOI, impact report) with the facts checked
against the canonical record.
Catalog home: document/records skills family, beside UC-17.
Score: scale 3 × severity 2 × fit 5 × buildability 5 = 150.
State: candidate.

**Declined in cycle 1 (gate evidence).** A national awareness content
series about resource deserts — declined-with-reason: it is a content
idea, not a workflow SUZI can carry or a resource model Pinq can learn;
the lane's charter rejects content/marketing candidates in the record.
Filed 2026-12-19, opportunity lane cycle 1.
## Candidates (cycle 2 filing, 2026-12-22 — opportunity lane weekly deep scan)

Sources, in the lane's trust order: (a) the fleet's own unmet-need
data — 130 open signals in `public.gap_signals` (Resources), read live
2026-12-22 via the Lovable query route, plus the miss-seeker queue's
per-cell outcomes (`public.miss_seeker_queue`, same read); (b) national
public evidence, web-verified 2026-12-22 with sources named per entry.
An external Manus research pass for this cycle (task
EAMNkf6ECieHgUiKQ7wmzk, housing + tax-filing evidence) was in flight
at filing time; its findings, when they land, are scored as a cycle-2
addendum, not silently merged. The cycle-1 Manus pass (task
2iq6d3doAJTtZvbTbsrfT9) is still waiting on its sub-researchers at
this read — the cycle-1 addendum remains outstanding.

### Cycle-2 evidence updates to existing entries (merged, not refiled)

- **UC-14 (benefits enrollment & renewal companion):** open
  benefits-enrollment signals now 49 across 10 city cells (Chicago 9,
  Eureka 9, San Jose 8, Denver 8, Santa Rosa 7, Cleveland 2, Austin 2,
  El Paso 2, Cincinnati 1, Columbus 1). Every worked benefits cell in
  the miss-seeker queue closed as `already_covered` — the corpus has
  the answer; the failure is findability and enrollment completion,
  which is exactly UC-14's workflow. Added frequency, no new entry.
- **UC-15 (childcare find-and-verify):** childcare is now the largest
  open cluster — 56 signals across 10 city cells (Fort Worth 9,
  Austin 8, Cincinnati 8, Columbus 7, Dallas 7, Cleveland 6, Chicago 6,
  Denver 2, Colorado Springs 2, El Paso 1), likewise all
  `already_covered` in the seeker queue. Added frequency, no new entry.
- **UC-16 (place-first help navigation):** the place cluster shrank
  from ~89 signals (cycle 1) to ~25 — the Atlanta place cell (51
  signals) closed `answered_by_promotion` after the cycle-1 sourcing
  pass, and 6 further place cells closed `staged`. The remaining
  place-level weight is the full-hub cell (10 signals, seeker outcome
  `no_source_found` — the one genuinely unmet cell in the queue),
  which strengthens UC-16's guided-entry half (UC-09's problem) rather
  than its directory half. Added evidence, no new entry.
- **Population movement:** open signals 191 (cycle 1) → 105 (after the
  automatic miss-sourcing feedback leg closed 86) → 130 at this read,
  newest signal 2026-12-22. Seeker outcomes across 35 cells:
  `already_covered` 23 cells / 146 signals, `answered_by_promotion`
  2 / 53, `staged` 6 / 14, `no_source_found` 1 / 10, `invalid_signal`
  3 / 6. Learning for the scoring model: in this population the
  dominant failure is findability of existing help, not absence of
  help — fit and buildability for navigation/completion workflows
  (UC-14/15/16 class) are confirmed; source-discovery candidates
  should be scored down unless a cell reads `no_source_found`.

### From national public evidence (new gap classes)

**UC-21 — Housing-help & eviction-prevention companion.**
Problem: a person behind on rent, facing eviction, or shut off from
utilities has to find rental/utility assistance that is actually open,
apply inside short and varying windows with the right documents, and —
once a filing lands — meet court deadlines they usually learn about
too late. The help exists in fragments; the sequence is what fails.
Source: United Way Worldwide 211 Impact Survey (2025 data, released
2026-03-31) — 19M referrals in 2025, of which housing was 6M (31%,
the largest category, up 150% in a decade) and was named by local 211
leaders the biggest unmet need; utilities second at 3.1M referrals.
Eviction Lab (Princeton; PNAS 2022 estimates) — an average of 3.6M
eviction cases filed per year (2000–2018), ~2.7M households threatened
annually. Fleet corroboration: housing is not yet a Resources miss
category — this candidate arrives from the national leg (charter
source c), and the lane records that honestly.
Implied area: assistance find-and-apply sequencing (rental + utility
assistance, application document checklists, window/deadline
tracking) and eviction-timeline preparation (notice → filing → hearing
documents), handing the legal questions themselves to UC-20's
navigation — preparation only, never legal advice.
Catalog home: none yet — new family (housing-help workflows), beside
UC-14's benefits companion and UC-20's civic-help navigation.
Score: scale 5 × severity 5 × fit 4 × buildability 3 = 300.
State: candidate.

**UC-22 — Tax-filing & refund-recovery companion.**
Problem: people who most need their refunds are the least likely to
file for them — they do not know a refund is waiting, cannot assemble
the documents, miss the free help that exists, or learn about the
three-year claim window after it closes.
Source: IRS news release IR-2025-46 (2025-04-11) — more than $1B in
tax-year-2021 refunds unclaimed by an estimated 1.1M non-filers at
that read; IRS IR-2026-37 (2026-03-20) — about $1.2B unclaimed for tax
year 2022 by over 1.3M people, median refund $686. VITA/TCE free
preparation serves roughly 2.5–3M returns a year (Brookings/IRS
program figures) against a far larger eligible population, and the
Direct File report record estimates $5–12B/yr in refundable credits
currently unclaimed by low-income non-filers.
Implied area: filing-readiness workflows — document gathering
checklists (W-2/1099/5498 recovery), free-route routing (VITA/TCE,
Free File) by eligibility, prior-year and three-year-window deadline
tracking. Preparation and routing only — SUZI does not prepare or
file the return.
Catalog home: none yet — new family (civic-finance workflows), beside
UC-05's financial-reporting integrity family.
Score: scale 5 × severity 4 × fit 4 × buildability 3 = 240.
State: candidate.

**Declined in cycle 2 (gate evidence).** A public "housing crisis by
the numbers" dashboard/content series built on the 211 data —
declined-with-reason: it is a content idea, not a workflow SUZI can
carry or a resource model Pinq can learn; the charter's rejection
gate applies as in cycle 1. A second notion — scoring tenants'
eviction risk for landlords — was rejected without filing: the
requester it serves is not the person SUZI is for, and no fleet
evidence supports it.
Filed 2026-12-22, opportunity lane cycle 2.

---

## Candidates (cycle 3 filing, 2026-12-29 — opportunity lane weekly deep scan)

Sources, in the lane's trust order: (a) the fleet's own unmet-need
data — 217 open signals in `public.gap_signals` (Resources), read live
2026-12-29 via the Lovable query route, plus the miss-seeker queue's
per-cell outcomes (`public.miss_seeker_queue`, same read); (b) the
Chingona Community document-type mining (2026-12-05, unchanged — no
newer mining in fleet records); (c) national public evidence,
web-verified 2026-12-29 with sources named per entry. The cycle-3
Manus research pass could not be dispatched: the Manus API returned
429 `resource_exhausted` (credit limit exceeded) on 2026-12-29; the
manus.im / Manus 2.0 Lite browser route is recorded as the fallback
for the main agent, and the still-outstanding cycle-1/cycle-2 Manus
addenda remain outstanding — nothing Manus-sourced is claimed in
this filing. A Perplexity question (disability-stage preparation
patterns) is filed for the main route on SUZI#27 with this cycle.

### Cycle-3 evidence updates to existing entries (merged, not refiled)

- **UC-14 (benefits enrollment & renewal companion):** open
  benefits-enrollment signals rose from 49 (cycle 2) to **90 across
  the same 10 city cells** (Chicago 13, Denver 13, San Jose 13,
  Eureka 12, Santa Rosa 11, Austin 7, Cleveland 6, Cincinnati 5,
  Columbus 5, El Paso 5). The miss-seeker queue still closes every
  worked benefits cell `already_covered` (now 25 cells / 229 signals
  across all needs) — the corpus has the answer; findability and
  enrollment completion remain the failure, which is UC-14's exact
  workflow. Added frequency, no new entry.
- **UC-15 (childcare find-and-verify):** childcare remains the
  largest open cluster and grew from 56 to **94 signals across 10
  city cells** (Fort Worth 14, Austin 12, Cincinnati 12, Dallas 12,
  Columbus 11, Chicago 10, Cleveland 10, Colorado Springs 6,
  Denver 5, El Paso 2), likewise `already_covered` in the seeker
  queue. Added frequency, no new entry.
- **UC-16 / UC-09 (place-first navigation / full-hub guided entry):**
  the full-hub cell — the queue's one `no_source_found` cell — grew
  from 10 to **15 signals**; place/location cells hold ~18 further
  signals. The guided-entry half of UC-16 (state your problem, get
  routed) remains the one genuinely unmet fleet cell. Added
  evidence, no new entry.
- **Population movement:** open signals 130 (cycle 2) → **217** at
  this read, newest signal 2026-12-29; ~87 net new signals arrived
  in seven days, concentrated in the two `already_covered` clusters
  above. Seeker outcomes across 37 cells: `already_covered` 25
  cells / 229 signals, `answered_by_promotion` 2 / 53, `staged`
  6 / 14, `no_source_found` 1 / 15, `invalid_signal` 3 / 6.
  Learning, confirming cycle 2's revision: the dominant failure is
  still findability of existing help, not absence of help — and the
  arrival rate is accelerating, which raises the buildability value
  of the UC-14/15/16 navigation-and-completion class rather than
  opening a new fleet-evidence class this cycle.
- **Outcome movements since cycle 2 (LEARNING loop):** cycle-2's
  filing PR #65 merged 2026-12-29 — UC-21 and UC-22 are on main,
  still `candidate`. No queue candidate has yet moved to
  `accepted-into-catalog`, `building`, or `built`, and no real
  usage signal exists for any UC entry; the scoring model is
  therefore unchanged this cycle. Adjacent build signal outside the
  queue's states: skills in UC-17/UC-10's document family continue
  to land in this repo (checkin.extract.v1 merged via #56;
  loi.extract #50, media.extract #52, order.extract #53 and
  meeting.extract #54 open) — the roster/document family's
  buildability scores (5) are corroborated, and Chingona type 9
  (meeting transcript) is already covered by that build line, so
  it is not filed as a candidate.

### From national public evidence (new gap class)

**UC-23 — Disability claim & appeal companion (SSDI/SSI).**
Problem: a person who cannot work must carry a disability claim
through a multi-stage process measured in years — gathering medical
and work evidence, meeting 60-day appeal windows at each stage, and
understanding which stage they are in — while most first
applications are denied and the appeal ladder is where claims are
actually won. The sequence, the evidence file, and the deadlines
are what fail people; the adjudication itself is SSA's.
Source: SSA FY2025 Workload Data: Disability Decisions (prepared
2026-01-08) — 2,246,542 initial decisions, only 36% allowed (64%
denied); reconsideration 584,625 decisions, 16% allowed; ALJ
hearings 277,740 dispositions, 50% allowed. SSA FY2025 Agency
Financial Report figures: ~885,180 initial disability claims
pending at end of FY2025 (down from the 1.3M FY2024 all-time high,
still nearly double FY2019), average initial processing ~226 days
in FY2025, hearings averaging 284 days from request to decision —
a denied-then-appealed claim routinely spans about two years.
Fleet corroboration: disability is not a Resources miss category;
this candidate arrives from the national leg (charter source c),
recorded honestly, and is distinct from UC-14 — UC-14 covers
means-tested benefits enrollment/renewal, while disability is a
determination-and-appeals process with medical-evidence assembly
at its center.
Implied area: claim-stage navigation and preparation — stage
explanation in plain language, medical/work evidence gathering
checklists, 60-day appeal-window deadline tracking, function-report
preparation help, and representative / legal-aid finder (handing
the legal questions to UC-20's navigation). Preparation and
navigation only — never adjudication, never outcome prediction,
never legal advice.
Catalog home: none yet — new family (determination & appeals
workflows), beside UC-14's benefits companion and UC-20's
civic-help navigation.
Score: scale 5 × severity 5 × fit 4 × buildability 3 = 300.
State: candidate.

**Declined in cycle 3 (gate evidence).** Chingona document type 10
(event photo album share → media record) — declined-with-reason:
single attestation in the 2026-12-05 corpus, no national-scale
evidence behind it, and low severity for the people affected; it
does not clear the lane's evidence bar. A second notion — predicting
an individual disability claim's chances — was rejected without
filing: outcome prediction is adjudication-adjacent, serves no
preparation workflow, and no fleet evidence supports it.
Filed 2026-12-29, opportunity lane cycle 3.

---

*Queue opened 2026-12-12. Maintenance: new candidates are appended as new
UC entries with their sources; state changes are edited in place with the
date and the record that decided them. The SUZI/Pinq push consumes this queue
as a named intake class alongside the catalog.*
