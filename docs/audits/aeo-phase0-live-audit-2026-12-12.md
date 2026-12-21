# AEO/GEO/SEO Phase 0 — Live Site Audit

**Site:** SUZI Labs — suzilabs.com
**Audit date:** 2026-12-12 ~21:15–21:25 PT (fetched 2026-12-13 05:15–05:21 UTC)
**Program:** AEO/GEO/SEO program, Phase 0 item 0.1 (program record: controlplane-coordinated, 2026-12-12)
**Method:** live read-back only — HTTP fetch of `/`, `/robots.txt`, `/sitemap.xml`, `/llms.txt` plus rendered-text fetch of the homepage. No repo state was assumed; every claim below is from the live response.
**Code repo of record for this site:** The-Wealth-Salons/SUZI
**Search/index baseline:** `site:` queries through the available search route returned no countable results for any site in this batch, and no Search Console access was exercised in this pass — **indexed-page count and search-referral baseline: not measurable today** (per program rule, no number is invented).


## Repo note
The suzilabs.com site's code lives in this repo (The-Wealth-Salons/SUZI): it contains the Lovable app (`site/`, `src/routes/`, `src/components/SiteChrome.tsx`) whose code references suzilabs.com directly (61 org-wide code-search hits for `suzilabs.com`, concentrated in this repo). No separate suzilabs site repo exists in the org.

## What serves today
- `GET /` → 200, final URL `https://suzilabs.com/`, 27,322 bytes of HTML; homepage body text (~3,800 chars) present in served HTML.
- Platform/stack signals: Lovable/Vite SPA (`/__l5e/events.*.js`, `/assets/index-*.js`).
- Title: "SUZI — Intelligence for everyone". Meta description and Open Graph tags present.

## Findings — this site is currently fully de-indexed
| Check | Result |
|---|---|
| robots.txt | 200, entire content: `User-agent: *` / **`Disallow: /`** — every crawler is blocked from every path. |
| Meta robots | The served homepage itself carries **`<meta name="robots" content="noindex, nofollow"/>`**. |
| sitemap.xml | **Absent — HTTP 404** (SPA fallback body, 0 `<loc>` entries). |
| Canonical | **None** — no canonical tag on the homepage. |
| JSON-LD / structured data | **None — 0 blocks.** No Organization or SoftwareApplication markup. |
| llms.txt | **Absent — HTTP 404.** |
| Indexed / referral baseline | Not measurable today (see header) — and with the block above, the expected indexed count is zero by construction. |

## Gap summary (feeds Phase 2.5 — deadline 2027-01-16 announcement)
The de-indexing is consistent with a pre-launch holding state, but every element of it must be reversed for the launch surface: robots.txt block, homepage noindex/nofollow, missing sitemap, missing canonical, missing JSON-LD, missing llms.txt. This audit is the baseline that reversal is measured against; nothing here was changed by the audit.
