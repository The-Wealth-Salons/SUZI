# SUZI product inventory

Inspect available extraction tools and learn from fictional examples. The sample demo, research contributions and future services have different availability.

## Where to find the current experience

- [Tools](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/src/routes/tools.tsx)
- [Github](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/src/routes/github.tsx)
- [Pinq](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/src/routes/pinq.tsx)

This snapshot covers the product surfaces and seven adoption questions reviewed on December 21, 2026. Evidence links point to the reviewed code or planning record. A route shows where a flow is implemented. Availability in a deployed build needs separate verification.

## Capability review

Implemented means the requested behavior is represented in source. Planned items already have a documented home. Gated items have a dependency or a scope decision. Extensions cover the missing portion of an existing flow. Gaps are proposals for which the reviewed sources showed no equivalent.

### 1. Offer a browser walkthrough of a bundled public flyer with no setup.

**Extension** · The terminal demo includes offline examples. The tools page links to downloads.

Evidence · [1](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/examples/resource-extract/README.md) [2](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/src/routes/tools.tsx)

Remaining work · Build a browser-ready reading view from reviewed sample data without a model or upload.

### 2. Provide an environment checklist and a copyable offline sample command.

**Implemented** · The setup guide lists prerequisites and copyable commands for offline samples.

Evidence · [1](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/examples/resource-extract/README.md)

### 3. Highlight the quoted source when a user selects an extracted field.

**Extension** · The demo reports quotes and spans. Selecting a field in a browser requires an exact source mapping.

Evidence · [3](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/examples/resource-extract/demo.ts) [4](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/examples/resource-extract/samples/README.md)

Remaining work · Return safe text segments only for a unique verbatim quote in its specified block. Preserve repeated claims for one field.

### 4. Let reviewers export unknown fields as a verification checklist.

**Extension** · Unknowns carry reasons in the demo. A separate verification sheet is missing.

Evidence · [1](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/examples/resource-extract/README.md)

Remaining work · Export a plain-text list of unresolved fields with reasons, excluding claims and source text.

### 5. Publish a versioned example card with limits and known failure cases for each tool.

**Extension** · Skill metadata and guides are separate from the sample output.

Evidence · [5](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/skills/resource.extract.v1/SKILL.md) [2](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/src/routes/tools.tsx)

Remaining work · Present a sample card with tool version, limitations and known failure cases. Mark incomplete documentation explicitly.

### 6. Offer a side-by-side comparison of two skill versions against a fixed community flyer.

**Gap** · Sample manifests and extraction tests exist. Comparing the same fixture across releases needs an explicit pairing rule.

Evidence · [4](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/examples/resource-extract/samples/README.md) [6](https://github.com/The-Wealth-Salons/SUZI/issues/15)

Remaining work · Compare field evidence across two different versions of the same tool and fixture. Reject mismatched documents.

### 7. Let community reviewers propose an additional test example after removing personal details and reviewing usage rights.

**Implemented** · A documented contributor path already requires invented programs, forbids personal details and requires validation. Keep that stricter rule.

Evidence · [4](https://github.com/The-Wealth-Salons/SUZI/blob/ae72a71a16c1508bfb033ec6a2137b86e95fdccb/examples/resource-extract/samples/README.md)

## Proposed changes

See the [interaction design and integration notes](../gtm/adoption.md). The proposed helpers do not change any live workflow.

## Keep this current

Before new research, compare this inventory with the current routes, tests, open pull requests, issues and roadmap. When behavior changes, update the affected entry with its implementation, verification result and any remaining release condition. Only mark a customer flow live after recording the deployed version and an observed outcome.
