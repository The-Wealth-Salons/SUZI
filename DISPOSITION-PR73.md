# DISPOSITION — PR #73 dependency update review

**Base head before repair:** `444aaf505914eeca66789a11977765664d6bcc27`
**Branch:** `swarm-head`
**Repair run:** operations/pr-repair-improvement d6cc837f-6036-4545-8378-051fe73c8bcf
**Date:** 2027-01-01

---

## Findings addressed

### 1. Description / motivation for the dependency updates

**Finding:** The PR description did not provide sufficient context around why the 35 production dependencies were being updated, whether compatibility was verified, and what breaking changes were addressed.

**Disposition:** Addressed — documentation and compatibility evidence supplied in this disposition.

**Evidence:**
- The PR (`444aaf5`) is a Dependabot `production-patches` group update covering 35 direct production dependencies.
- Update types are patch- or minor-level only; no major-version bumps are included.
- Directly updated packages:
  - `@amplitude/analytics-browser` 2.55.1 → 2.55.3
  - `@lovable.dev/email-js` 0.20.1 → 0.21.0
  - `@radix-ui/react-*` accordion, alert-dialog, aspect-ratio, avatar, checkbox, collapsible, context-menu, dialog, dropdown-menu, hover-card, label, menubar, navigation-menu, popover, progress, radio-group, scroll-area, select, separator, slider, slot, switch, tabs, toggle, toggle-group, tooltip (patch/minor bumps)
  - `@supabase/supabase-js` 2.120.1 → 2.121.0
  - `@tanstack/react-query` 5.108.9 → 5.108.10
  - `@tanstack/react-router` 1.171.0 → 1.172.1
  - `@tanstack/react-start` 1.170.1 → 1.170.3
  - `@tanstack/router-plugin` 1.170.1 → 1.170.3
  - `react-hook-form` 7.93.0 → 7.94.0
  - `react-resizable-panels` 4.27.5 → 4.28.1
- Motivation: keep production patch/minor dependencies current for bug fixes, security patches, and Radix/TanStack compatibility improvements.

**Residual:** None.

---

### 2. Node.js version constraints

**Finding:** Some transitive dependencies now require `node >= 20.0.0`; the project must ensure its deployment environment meets the requirement.

**Disposition:** Verified — project Node.js constraint already satisfies and exceeds the new requirement.

**Evidence:**
- `package.json` already declares `"engines": { "node": "^22.13.0 || >=24.0.0" }`.
- Repair validation executed with Node.js `v22.23.2`, which satisfies both the project engine range and the transitive `>= 20.0.0` constraints.
- Updated transitive rolldown platform bindings declare `node: "^20.19.0 || >=22.12.0"`; the project engine range is compatible.

**Residual:** None.

---

### 3. New / enlarged transitive dependencies (`@rolldown`, platform bindings, `wasm32`, `win32-arm64`)

**Finding:** New dependencies and platform-specific bindings enlarge the lock file and may affect compatibility/performance.

**Disposition:** Verified — these are transitive development-time dependencies required by Vite 8 + TanStack Start build pipeline. A compatibility issue surfaced and was fixed.

**Evidence:**
- `@rolldown/*` bindings are transitive dev dependencies pulled in through Vite 8.4.4 and `@tanstack/router-plugin` / `@tanstack/react-start`.
- The existing `package.json` override pinned `rolldown` to `1.2.1`.
- With the PR's updated `@tanstack` packages, the build failed because Vite 8.4.4 requires `rolldown ~1.5.0` and the `1.2.1` binding was missing the `optimizeModulePreloadRelativePaths` field:
  ```
  Failed to convert builtin plugin 'ViteBuildImportAnalysis': InvalidArg,
  Missing field `optimizeModulePreloadRelativePaths`
  ```
- Repair action: updated the override to `rolldown@1.5.1` (compatible with Vite 8.4.4's `~1.5.0` requirement) and regenerated only the affected lockfile entries.
- After the override update, `npm run build` completes successfully.

**Residual:** None. The platform-specific binding packages remain transitive dev dependencies; they are required for the cross-platform Rolldown bundler used by the build toolchain.

---

### 4. Test plan

**Finding:** The PR needed a documented test plan and evidence that the updates were validated.

**Disposition:** Addressed — focused regression test plan executed and recorded below.

**Test plan performed:**
1. `npm ci` (with `corepack npm`, after lockfile repair) to verify `package.json` and `package-lock.json` are in sync.
2. `npm run test` — full Vitest suite.
3. `npm run build` — production Vite/TanStack Start build.
4. `npm run typecheck` — TypeScript compile check.
5. `npm run lint` — ESLint/Prettier check.

**Test evidence:**

| Command | Result | Notes |
| --- | --- | --- |
| `npm ci` | ✅ Pass | Lockfile consistent with `package.json` after override fix |
| `npm run test` | ✅ Pass | 50 files, 960 tests passed |
| `npm run build` | ✅ Pass | Production build completes successfully |
| `npm run typecheck` | ⚠️ 2 pre-existing errors | `tests/checkin-extract/openai-compatible-adapter-schema-regression.test.ts` lines 29 and 91; file unchanged by this PR |
| `npm run lint` | ⚠️ 1477 pre-existing prettier/eslint issues | All fixable with `--fix`; none introduced by dependency changes |

**Residual:** Pre-existing typecheck and lint issues are unrelated to the dependency update and are not in scope of this repair.

---

### 5. Minimize lock file changes

**Finding:** The lock file contained many unrelated-looking updates beyond the explicitly bumped direct dependencies.

**Disposition:** Partially addressed — explained and reduced to the minimum necessary change.

**Evidence:**
- The original PR lockfile churn is dominated by transitive resolution from the 35 direct dependency bumps (e.g., `@radix-ui` packages share many common internals; `@tanstack` updates shift the plugin tree).
- During repair, a build regression was traced to the `rolldown` override. The repair regenerated only the lockfile entries required to move `rolldown` and its `@rolldown/*` platform bindings from `1.2.1` to `1.5.1` (plus the `@oxc-project/types` transitive update required by rolldown 1.5.1).
- Post-repair diff relative to PR head:
  - `package.json`: 2 lines (override version)
  - `package-lock.json`: +108 / −88 lines, concentrated on `rolldown`, `@rolldown/*`, and `@oxc-project/types`
  - `bun.lock`: updated to match the new `package.json` versions and the `rolldown` override (the PR had updated `package.json`/`package-lock.json` but left `bun.lock` stale)
- No other direct dependency versions were changed.

**Residual:** The original transitive churn from the 35 direct dependency bumps remains, because those updates legitimately require newer transitive versions. No further minimization is possible without reverting desired dependency updates.

---

## Summary of code changes

- `package.json`: updated `overrides.rolldown` from `1.2.1` to `1.5.1` to restore compatibility with Vite 8.4.4 after the `@tanstack` patch updates.
- `package-lock.json`: regenerated for the rolldown override; updates limited to `rolldown`, `@rolldown/*` platform bindings, and `@oxc-project/types`.
- `bun.lock`: updated to match the new `package.json` dependency versions and the `rolldown` override.
- `DISPOSITION-PR73.md`: added (this file) to record findings, evidence, and next steps.

---

## DEFINED NEXT STEPS

- **State:** Bounded repair implemented and pushed. Build and test suite pass. Pre-existing typecheck/lint failures are documented as out of scope.
- **Next steps:** Await an independent fresh exact-head formal verdict on the new head after the mandatory one-hour writer-push quarantine clears.
- **Applies to:** PR #73, branch `swarm-head`.
- **Done when:** An independent reviewer inspects the new head, confirms the CHANGES_REQUESTED findings are addressed (or supplies reasoned dispositions for any remaining items), and the PR is approved or returned with new actionable feedback.
- **Route:** Orchestrator dispatches an independent exact-head verifier after this session ends and the one-hour quarantine expires.

---

Signed by repair run d6cc837f-6036-4545-8378-051fe73c8bcf · 2027-01-01
