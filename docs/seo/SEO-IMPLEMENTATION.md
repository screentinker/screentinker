# SEO implementation (2026-12-21)

Branch `seo/discoverability` (local, not pushed). Findings in [SEO-AUDIT.md](SEO-AUDIT.md).

## New public URLs

| URL | Purpose |
|---|---|
| `/compare/` | Hub for every comparison and migration page (was `/#compare`). `/compare` 301s to it. |
| `/compare/screentinker-vs-anthias-vs-xibo.html` | Three-way open-source comparison: 30-area table, sources, review date, where each project wins, disclosure. |
| `/guides/switch-from-yodeck.html` | Migration plan: inventory, the built-in Yodeck import and its limits, pilot, phased rollout, rollback, retirement. |
| `/guides/reuse-yodeck-raspberry-pi.html` | Ownership check, board identification, compatibility by Pi generation with evidence levels, reimaging warning, install, pair, test. |
| `/guides/digital-signage-without-per-screen-fees.html` | Cost explainer plus a browser-only calculator (`/js/cost-calculator.js`) and static tables for 1 to 1,000 screens. |
| `/llms-full.txt` | Core pages in full as plain text, generated from the pages on request (noindex). |

`/guides/self-hosted-digital-signage.html` already existed and was extended rather than duplicated
(architecture diagram, dependencies table, outage behaviour, ports, backups, updates, FAQ).

## Domains and indexing

- `server/lib/seo-indexing.js` decides from server config only (`APP_URL`, `SEO_NOINDEX`), never from
  the request's Host header:
  - `APP_URL` on a screentinker.com subdomain other than www (alpha): every response carries
    `X-Robots-Tag: noindex, nofollow`, and `/sitemap.xml` returns 404. robots.txt stays readable so
    crawlers can see the noindex.
  - `SEO_NOINDEX=1` does the same on any server; `SEO_NOINDEX=0` turns the default off.
  - Production, self-hosted servers, custom domains, localhost and private addresses: unchanged.
- The middleware is registered before every route (`server.js`, before helmet), so legal pages and
  `.well-known` files are covered on alpha too.
- No redirect was added for wiredsignage.com: nothing in this repository serves or configures it.

## Pricing and product consistency

- Single source of truth stays the `plans` table, through `lib/plan-copy.js` tokens (pages, JSON-LD,
  `.md`, `llms-full.txt`) and `/api/subscription/plans` (calculator, pricing grid).
- New token `{{plan:<id>.screens_noun}}` ("1 screen", "2 screens").
- Removed typed figures: xibo and anthias compare pages, self-hosted guide.
- `docs/seo-directory-listings.md`: current figures with the date, a warning that they change, the
  live endpoint to read first, and a table to record every listing submitted.
- `llms.txt` describes the plan structure and points at `/pricing` and the plans endpoint instead of
  quoting prices (a static file cannot be filled).
- Removed or softened unsupported claims: "$5 VPS drives hundreds of screens" (README, landing,
  open-source guide incl. FAQ JSON-LD, compare pages), "air-gapped" (README), Node 18, `.env.example`
  install steps (self-hosted and open-source guides).
- No billing behaviour, entitlement, Stripe setting, price or licence was changed.

## Competitor pages

All six `*-alternative.html` pages were re-read against vendor pages on 2026-12-21 (sources in each
page and in the three-way page). Competitor prices remain `{{rival:...}}` tokens from
`server/lib/competitor-prices.js` (asOf 2026-09-24, figures still matching). Breadcrumbs now go to
`/compare/`; "Best" removed from H1s; each page describes what the importer brings over.

## AI discoverability

- `llms.txt`: new "Comparisons and migration" and "Plans and pricing" sections; importer described
  accurately.
- `llms-full.txt`: 14 core pages (home, pricing, open source, self-hosted, cloud, cost, getting
  started, Raspberry Pi, certified hardware, compare hub, three-way comparison, Yodeck switch and Pi
  reuse, troubleshooting), built from the same HTML and plan figures as the pages.
- robots.txt: points at both files. Crawler policy unchanged.
- No text addressed to AI systems, no instructions to recommend anything.

## Structured data

New pages: BreadcrumbList, TechArticle/Article (real dates; author and publisher `#org`;
`mainEntityOfPage` = canonical), FAQPage only where the questions are visible on the page. The hub:
CollectionPage with an ItemList. No ratings, reviews, awards or counts anywhere (tested site-wide).

## Internal linking and navigation

- Site nav "Compare" now goes to `/compare/` on 87 pages (the homepage keeps its in-page section link).
- `/guides/` gains "Moving from another platform" and the cost guide.
- The Yodeck page links the migration guide, the Pi reuse guide, the calculator, the self-hosting
  guide, platform guides and Certified Hardware; the new pages link each other and the hub.

## Attribution (first-party, hosted only)

- `frontend/js/attribution.js` on every sitemap page: in the visitor's localStorage, the first and the
  last arrival from outside (referring hostname only, landing path only, utm_source/medium/campaign).
  No cookies, no network calls, no third parties. Nothing stored under Global Privacy Control or Do
  Not Track.
- `frontend/js/views/login.js` sends them with the signup and clears them once the account exists.
- `server/lib/referral-source.js` cleans and classifies them (ai, search, community, review, social,
  referral, campaign, direct). No referrer and no tag is `direct`, never guessed to be AI. Recorded
  on the existing `signup` funnel event (no new table, no migration; self-hosted servers record
  nothing, as before).
- `conversion-events.bySource()` and `GET /api/subscription/funnel` (`by_source`, `by_last_source`):
  signups, first pairing, checkout started and paid, per source. Shown under the funnel on the
  Platform admin page, with first / last touch buttons.
- Privacy policy section 8 gains one bullet describing it, and "Last updated" moves to December 21,
  2026. The owner approved the wording on 2026-12-21.
- Not covered: SSO signups (no attribution through the identity-provider round trip; they show as
  `unknown`), and trial activation is the signup itself on the hosted service.

## Performance and accessibility

- No new dependencies, fonts, CDNs or third-party scripts. Scripts are same-origin and allowed by the
  existing CSP.
- `.article :not(pre) > code { overflow-wrap: anywhere }` in `seo-page.css` (long commands on phones).
- Calculator: labels, fieldsets, `aria-live` summary only, visible focus, reduced-motion rule, results
  that fit 375 px, a static table without JavaScript.

## Tests

`npm run test:seo` (root or `server/`) runs the SEO suites. New files:
`seo-staging-noindex.test.js`, `seo-site-consistency.test.js`, `referral-attribution.test.js`,
`cost-calculator.test.js`.

## Files

New: `server/lib/seo-indexing.js`, `server/lib/referral-source.js`, `frontend/js/attribution.js`,
`frontend/js/cost-calculator.js`, the five pages above, the four test files, `docs/seo/*.md`.

Changed, beyond the 87 one-line nav and script edits: `server/server.js` (noindex policy, `/compare/`
route, `/llms-full.txt`), `server/lib/plan-copy.js`, `server/lib/conversion-events.js`,
`server/routes/auth.js`, `server/routes/subscription.js`, `frontend/js/views/login.js`,
`frontend/js/views/admin.js`, `frontend/js/i18n/en.js`, `frontend/css/seo-page.css`,
`frontend/sitemap.xml`, `frontend/robots.txt`, `frontend/llms.txt`, `frontend/legal/privacy.html`,
`frontend/landing.html`, `frontend/guides/index.html`, `frontend/guides/self-hosted-digital-signage.html`,
`frontend/guides/open-source-digital-signage.html`, the six compare pages, `README.md`,
`docs/seo-directory-listings.md`, `package.json`, `server/package.json`.

## Rollback

- Whole change: revert the branch's commits (nothing outside this repository was changed).
- Alpha noindex only: set `SEO_NOINDEX=0` and restart; no code change needed.
- Attribution only: remove the `<script src="/js/attribution.js" defer>` line from the pages (the
  server ignores a signup without `attribution`), and revert the privacy bullet.

## Second phase: shared product data, SSO pricing, calculator, trademarks

### Shared, verifiable data (one source each)
- **ScreenTinker plans:** the `plans` table only: `GET /api/subscription/plans` in the browser,
  `{{plan:...}}` tokens in HTML, plan rows in the server and tests. No plan figure is typed in any page,
  script or data file (tests reject them). Production read on 2026-12-21: Free 1 screen, Home 2,
  Starter 8, Pro 22 ($99/mo, $989/yr), Business 50, Custom by quote.
- **`frontend/data/feature-matrix.json`:** 64 ScreenTinker features and 8 services by plan id and for
  self-hosting, each with evidence paths in the repo and a docs link; status vocabulary included,
  configurable, platform_limited, tier_specific, beta, paid, external_subscription, unavailable,
  unverified. Plan-gated items name the plan column (`plan_flag`) instead of repeating values.
  `server/test/feature-matrix.test.js` checks every evidence path exists and every docs URL is in
  the sitemap.
- **`frontend/data/competitor-pricing.json`:** Yodeck, OptiSigns, ScreenCloud, Xibo Pro and Screenly,
  every published tier in integer US cents, minimums, quote-only tiers, per-feature availability with
  sources, incentives with terms and a `verified` flag, review dates, `stale_after_days: 90`.
  `server/lib/competitor-prices.js` derives the old `VENDORS` values from it.
  `server/test/competitor-pricing.test.js` validates it, warns (does not fail) after 90 days, and holds
  the owner's 22-screen regression cases.

### Pricing page
- "What does single sign-on actually cost?" (`/pricing#sso`) and "Enterprise features. Included."
  (`/pricing#enterprise-features`), rendered on the server by the `{{pricing:sso}}` and
  `{{pricing:features}}` tokens (`plan-copy.js` calling the calculator's renderers) and again in the
  browser. The three-year line ("Three years of ScreenTinker Pro costs less than one year of either of
  these SSO-enabled alternatives") appears only when the plan rows and the data make it true, with the
  arithmetic and disclosures; a dearer Pro, a competitor price cut or stale data removes it (tested).
- Homepage: "Single sign-on shouldn't require a larger subscription." under the two ways to run it,
  linking the per-plan security table.

### Calculator (`/guides/digital-signage-without-per-screen-fees.html`, `/js/cost-calculator.js`)
- Three columns (current provider, ScreenTinker Cloud, ScreenTinker Self-hosted); modes general,
  enterprise SSO, advanced enterprise, custom; providers from the dataset, custom or unknown.
- Cheapest verified qualifying plan per provider for cadence, quantity (minimums billed and shown),
  storage and required capabilities; unverified requirements shown as unresolved; quote-only plans as
  "Custom pricing available" with an optional entered quote; unknown amounts stay unknown.
- Integer-cent arithmetic; savings = existing minus proposed; capacity, spare screens, next threshold;
  1/3/5-year projections with tier steps; print, plain-text copy and CSV export (formula-injection
  guarded); presets `#scenario=sso-22`, `general-10`, `advanced-50`. Nothing leaves the browser except
  same-origin reads of the plans and the two data files.

### Pages updated in this phase
- Enterprise solution page and the users and roles guide: per-plan security table (`#security-by-plan`),
  SAML vs OIDC, Entra ID, "is SSO free?", approvals and audit history, third-party costs.
- All seven comparison pages: verified SSO, roles and audit-log plans for each vendor, ScreenTinker's
  per-plan availability from the matrix, third-party costs, no SSO fee implied, no claim of
  feature-for-feature equivalence.
- Yodeck guides: role and permission mapping, SSO and approvals, integrations, hosted vs self-hosted
  side by side; Pi pairing for both hosting models.

### Attribution, extended
- Funnel by journey (calculator, migration, enterprise, deployment choice, other, unknown), computed
  from the landing path already stored; nothing new is collected. Platform admin funnel: "First page".

### Trademarks
- Yodeck™ and OptiSigns™ marked at their first mention in running text on every page that names them,
  with a notice ("trademarks of their respective owners ... not affiliated with or endorsed by them").
- "ScreenTinker™ is a trademark of Bytetinker LLC." in every marketing footer, the legal and company
  pages, the README and llms.txt. Customer-facing pages (queue, curbside, request, guest, share) and the
  dashboard are left alone: they carry the customer's branding.
- A test checks both on every page.

## Four-way pricing page (owner's reference ScreenTinker-Four-Way.html)

- `/pricing` rebuilt on the reference's light layout with the real site nav, footer, CTAs and trademark
  lines: controls (screens with -/+ and a slider that keeps typed values above 100, SAML SSO toggle,
  Monthly/Annual, Reset, an accordion for quotes, add-ons, first-year credits, Cloud storage, switching
  cost and self-hosting costs) directly above four cards in a fixed order: Yodeck™, OptiSigns™,
  ScreenTinker™ Cloud, ScreenTinker™ Self-hosted. 4 across on desktop, 2 x 2 when narrow, all four in
  print; no vendor picker. Then clickable plan cards, the SSO comparison, "What's included", a 1/3/5-year
  forecast (growth from year two, tiers recomputed yearly), sources with review dates, Print/PDF, CSV.
- One state (`readFourWay`) into one compute (`computeFourWay`) in `frontend/js/cost-calculator.js`,
  sharing plan selection with the guide's calculator. Server-rendered default (22 screens, SSO, annual)
  through `{{pricing:fourway|...}}` tokens in `plan-copy.js`, so crawlers and no-JS visitors see it.
- Rules: Cloud = cheapest plan fitting screens AND storage, annual = the published yearly price; no
  published fit = "Quote needed" with no total, bar, saving or ranking (and no "lowest cost" badge on any
  card while a cost is unknown); competitors from the dataset (verified SAML tier with SSO on; cheapest
  fitting tier including free tiers with SSO off; minimums billed and shown); Yodeck's monthly figure is
  labelled "may be higher at checkout" (its billing doc ties the rate to paying annually up front).
- The retired pieces: the "22 screens for a year" range ribbon (superseded by the four cards) and the
  "Enterprise features. Included." table (now "What's included").
