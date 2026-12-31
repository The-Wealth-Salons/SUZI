# Offline sample evidence and version comparison

## Customer journey

Keep all five items under downloadable-tool sample review. Use only fictional prevalidated examples and distinguish two versions using the same input. Connect and pinq remain separate. Require public disclosure review for release.

Decision sources · [SUZI #66](https://github.com/The-Wealth-Salons/SUZI/issues/66) · [SUZI #70](https://github.com/The-Wealth-Salons/SUZI/issues/70)

The item numbers match [SUZI #44](https://github.com/The-Wealth-Salons/SUZI/issues/44). This extends the [original screen design](./adoption.md). Keep the current navigation and the product's vocabulary. No new top-level destination.

| Item | Screen | Existing operations | Disposition |
|---|---|---|---|
| 1 | Sample walkthrough | `readingView` | Integrate and verify |
| 3 | Source evidence | `highlight` | Integrate and verify |
| 4 | Verification sheet | `checklist` | Integrate and verify |
| 5 | Example limits | `exampleCard` | Integrate and verify |
| 6 | Version comparison | `compareSamples` | Integrate and verify |

## Interaction and data flow

1. Enter from the named feature. On mobile retain the prior screen and its scroll position for Back. On web keep the entry control available for return and restore focus. Never put private selections into URLs.
2. Resolve the allowed scope and data revision before loading. Use the host's authenticated service or approved public projection. Keep the current revision independent from the preview. Render a loading announcement without cached content.
3. Mount JourneyPanel with the matching item key, surface and current scope. Its render function receives only that screen's reviewed operations. Apply them to the authorized model. Render the result using existing product controls, with no raw object dumps. Follow the acceptance list below.
4. No records means an explicit empty state and a return action. Failed reads and changed revisions offer a retry that reloads the authoritative model. Missing permission, changed scope or restricted items must suppress the content completely.
5. Before committing an action, validate authorization and freshness again on the server. A client view cannot grant access. Reconcile retry results against the original action ID. No new storage, telemetry, sends or data migrations in this layer.

### 1 · Sample walkthrough

Offer a browser walkthrough of a bundled public flyer with no setup.

Acceptance · Build a browser-ready reading view from reviewed sample data without a model or upload.

### 3 · Source evidence

Highlight the quoted source when a user selects an extracted field.

Acceptance · Return safe text segments only for a unique verbatim quote in its specified block. Preserve repeated claims for one field.

### 4 · Verification sheet

Let reviewers export unknown fields as a verification checklist.

Acceptance · Export a plain-text list of unresolved fields with reasons, excluding claims and source text.

### 5 · Example limits

Publish a versioned example card with limits and known failure cases for each tool.

Acceptance · Present a sample card with tool version, limitations and known failure cases. Mark incomplete documentation explicitly.

### 6 · Version comparison

Offer a side-by-side comparison of two skill versions against a fixed community flyer.

Acceptance · Compare field evidence across two different versions of the same tool and fixture. Reject mismatched documents.

## Verification boundary

Run `vitest run src/lib/__tests__/gtm-adoption.test.ts`. The suite renders the panel for each mapping, exercises missing data, stale previews, access changes and restricted items, and checks incomplete or duplicate receipts. It also retains the original domain tests.

At the release boundary pass trusted records to requireCoverage, separately for each supported surface and exact revision. Reject missing or ambiguous proof, zero tests and unverified backfills. A synthetic passing record tests the validator only. Approval and provenance must be verified independently by the caller.

Remaining integration work lives in #44. Mount inside the approved route, connect real inputs and accessible output controls, bind the release check to a trusted evidence source, verify legacy data and record successful and failed journeys on the deployed build. Revert the additive panel, design and test additions together to roll back.
