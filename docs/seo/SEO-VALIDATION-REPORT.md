# SEO validation report (2026-12-21)

Everything here was run locally on the `seo/discoverability` worktree with Node 22.14.0. Nothing was
deployed or published. Post-deployment checks are in [SEO-DEPLOYMENT-CHECKLIST.md](SEO-DEPLOYMENT-CHECKLIST.md).

## Automated tests

| Suite | Result |
|---|---|
| `npm run test:seo` (seo-meta, seo-indexing, seo-staging-noindex, seo-site-consistency, plan-copy, landing-marketing, pricing-page, ai-surface, cost-calculator, referral-attribution) | 126 / 126 pass |
| `competitor-pricing.test.js`, `feature-matrix.test.js`, `guide-anchors`, `pricing-grid-quote-plan`, `inline-handlers-under-dashboard-csp` | all pass |
| Full server suite (`npm test`) on the integrated tree | 11,692 tests: 11,669 pass, 15 skipped, 8 failed, all caused by this branch and fixed (below) |
| After the fixes: every test file that references a changed file (41 files) | 393 / 393 pass |
| `node server/scripts/security-scan.js` | 0 findings not in the baseline |
| `node server/scripts/build-legacy-player.js --check` | player untouched; legacy.html in sync |

The 8 full-suite failures and their fixes:
- `/delete-account` must carry no script: the attribution script was removed from that page.
- Certified Hardware is generated from `certified-hardware.json` and must be readable without
  JavaScript: the nav and trademark changes moved into the generator (`lib/certified-hardware.js`), the
  attribution script was removed, and the page was regenerated (`--check` passes).
- The API-contract test read the calculator's own module object (`api`) as dashboard API calls: renamed
  to `calcModule`.
- The hardcoded-English test: the calculator and attribution scripts are English-only public pages
  like `pricing-page.js`, and were added to its list of unwired public scripts.
- The markup-escaping test did not know the calculator's `h` template, which escapes every value: a
  narrow exemption for that file and that tag.
- The landing page's "a real price is on the page" check relied on the removed "$5 VPS" claim: it now
  checks a filled plan figure ("up to 22 screens").

What the new tests cover:
- **Indexing:**
  - Alpha (a screentinker.com subdomain) says noindex on every response and withdraws its sitemap.
  - Production, a customer's domain, localhost and private addresses are unchanged.
  - A spoofed Host header changes nothing.
  - Look-alike hosts (`evilscreentinker.com`, `screentinker.com.example.net`) are not treated as ours.
- **Site-wide:**
  - one canonical per page, equal to its sitemap URL, with `og:url` agreeing;
  - valid JSON-LD with no ratings or reviews;
  - no noindex on a sitemap page;
  - no alpha, www or wiredsignage links;
  - no typed plan figures, including the old "15 screens";
  - new pages: one H1, breadcrumbs, dated articles, visible FAQ matching FAQPage, no third-party scripts, no dashes;
  - trademark marks and notices on every page.
- **Pricing and the calculator:**
  - Arithmetic in cents; tier boundaries (8/9, 22/23, 50/51, quote).
  - Screen counts 1 to 1,000; Free with SSO.
  - Storage and feature restrictions; unverified features shown as unresolved.
  - Quote-only plans; unknowns stay unknown.
  - Incentives applied once, never automatically when unverified; overrides; zero and negative savings.
  - CSV formula injection; no network beyond the same origin.
  - The 3-year claim appears exactly when true, and switches off for a dearer Pro, a competitor price cut or stale data.
  - The owner's 22-screen figures:

    | Comparison | Monthly saving | Annual saving | 5 years at unchanged rates |
    |---|---|---|---|
    | OptiSigns Pro Plus | $231 (70.0%) | $2,575 (72.3%) | $17,820 vs ScreenTinker's $4,945 |
    | Yodeck Enterprise | $253 (71.9%) | $3,235 (76.6%) | $21,120 vs ScreenTinker's $4,945 |
    | OptiSigns Enterprise (25 billed for 22 active, kept separate) | n/a | $11,161 (91.9%) | n/a |
- **Data:**
  - The competitor dataset schema, sources, review dates and a 90-day staleness warning.
  - Every evidence path in the feature matrix exists, and no plan figures are typed in it.
- **Attribution:**
  - Only a hostname, a path and tags survive; queries and tokens never.
  - AI, search, community and review sources are classified; direct stays direct; our own host is never a referrer.
  - The funnel is shown by source and by journey.
  - The marketing script never makes a request or sets a cookie, and honours Global Privacy Control and Do Not Track.

## Lighthouse (13.7, every sitemap page, local production-mode server)

Run with `~/Downloads/seo-tools/audit.js` against the branch served locally (`NODE_ENV=production`,
`APP_URL=https://screentinker.com`). Reports: `~/Downloads/seo-tools/reports/` (full run summary in
`summary-full-2026-12-21.md`; the 2026-12-07 baseline kept in `reports-2026-12-07/`).

| | SEO | Performance | Accessibility | Best practices |
|---|---|---|---|---|
| All 96 pages, average | 100 | 99.3 | 99.6 (100 after the fix below) | 99.0 |
| The five new pages and `/compare/` | 100 | 100 | 100 | 100 |

- SEO is 100 on every page.
- One regression found and fixed: the ScreenTinker™ line on the legal pages and delete-account used
  `opacity: 0.7` and failed colour contrast (100 to 93-94). Without the opacity they are back to 100.
- Best practices 96 on about 20 guides: a cookie notice from their embedded YouTube videos, unchanged
  since the baseline.
- `/api-docs.html` (accessibility 83, performance 31): identical on `main` without this branch; the drop
  from 87/40 on 2026-12-07 comes from the embedded API reference viewer and a larger API description on
  main, not from this work. Worth its own fix (an unlabelled dropdown, contrast and heading order inside
  the viewer).
- Performance figures were taken while the full test suite was also running, so treat them as a floor.

## Four-way pricing page

- Tests: `npm run test:seo` 188 / 188 (now including pricing-fourway, pricing-fourway-e2e,
  competitor-pricing, feature-matrix, pricing-grid-quote-plan, plan-pages-serve); security scan 0 new.
- Lighthouse on `/pricing`: SEO 100, performance 100 (FCP/LCP 1.0 s, CLS 0, TBT 0 ms), accessibility
  100 (after enlarging the SSO table's source links, which first scored 96 on tap-target size), best
  practices 100. The calculator guide: 100 in all four.
- Browser: 360, 768, 1280, 1440 and a 1280 window at 200% zoom; four cards visible together, no
  overflow, no console or CSP errors, no external requests; before/after/reference screenshots in
  `/tmp/claude-1000/s/192312492307/scratchpad/pricing-shots/` (local only).
- 22 screens with SAML SSO, from production's plan rows and the 2026-12-21 competitor data:

  | Billing | Yodeck™ Enterprise | OptiSigns™ Pro Plus | ScreenTinker™ Cloud Pro | Self-hosted (default estimate) |
  |---|---|---|---|---|
  | Annual | $4,224 ($16/screen/mo); Cloud $3,235 less (76.6%) | $3,564 ($13.50); Cloud $2,575 less (72.3%) | $989 ($3.75) | $1,500 ($5.68); $511 more than Cloud |
  | Monthly | $352 ($16) published tab price, may be higher at checkout; Cloud $253 less (71.9%), qualified | $330 ($15); Cloud $231 less (70.0%) | $99 ($4.50) | $125 ($5.68); $26 more than Cloud |

## Verified in a real browser (headless Chrome, production-shaped plan rows)

- **Coverage:** 16 pages (the five new or extended pages, the hub, pricing, the calculator in all three presets, the Yodeck and OptiSigns comparisons, the enterprise page, the roles guide, the privacy policy and the homepage) at 375, 768, 1366 and 1920 px.
- **Clean on every page and width:**
  - no horizontal overflow;
  - no broken images;
  - exactly one H1;
  - no CSP violations;
  - no unfilled tokens;
  - no requests to other sites.
- **Two exceptions, both pre-existing:**
  - The homepage's live-counter request (`/api/public/stats`) returns 404 on a test server; it only exists where the telemetry collector runs.
  - The users and roles guide embeds a YouTube video that was there before this work.
- **Pricing with JavaScript off:** the server-rendered SSO comparison and features table appear, and the 3-year line is shown with these plans.
- **Attribution:**
  - first visit recorded as direct;
  - a ChatGPT-tagged arrival recorded as the last touch, path only, a `token=` query dropped;
  - nothing stored under Global Privacy Control.
- **Print view** of the calculator renders.
- **Screenshots** are in `/tmp/claude-1000/s/192312492307/scratchpad/final-shots/` (local only, not committed).
- **Defects found by looking, and fixed:**
  - long commands overflowing phones;
  - the results tables not scrolling;
  - SSO table rows 400 px tall on phones (now cards);
  - a duplicate calculator button;
  - the calculator preset landing on "Unknown";
  - "free plan for 2 screen";
  - the homepage notice outside its container.

## Pricing evidence

- **ScreenTinker:** `GET https://screentinker.com/api/subscription/plans`, read 2026-12-21:

  | Plan | Screens | Storage | Monthly | Yearly |
  |---|---|---|---|---|
  | Free | 1 | 500 MB | free | free |
  | Home | 2 | 2 GB | $9.99 | $99 |
  | Starter | 8 | 5 GB | $39 | $389 |
  | Pro | 22 | 20 GB | $99 | $989 |
  | Business | 50 | 100 GB | $199 | $1,989 |
  | Custom | n/a | n/a | by quote | by quote |
- **Competitors:** `frontend/data/competitor-pricing.json`, every figure with its source URL, reviewed 2026-12-21. All the owner's candidate figures were confirmed. Corrections and unverified items are in SEO-AUDIT.md and SEO-EXTERNAL-ACTIONS.md.

## Release assessment

**Verified locally:**
- Every new page renders, passes the SEO and consistency tests, and reads correctly at four widths.
- The pricing data comes only from the plan rows and the two data files.
- The SSO comparison and its 3-year claim are computed, and switch themselves off when untrue.
- Alpha is noindexed by config, with no effect on production or customer domains.
- Attribution stores nothing sensitive and sends nothing until signup.
- No new security-scan findings.

**Unresolved claims, withheld or labelled on the pages:**
- OIDC, enforced SSO and version history at Yodeck, OptiSigns and ScreenCloud.
- ScreenCloud's SSO add-on price.
- The terms of Yodeck's own-device saving.
- Per-plan features for Xibo Pro and Screenly.
- Pi 3 with the native player, Pi 400 and CM4 hardware results.
- Air-gapped installation (not claimed).

**Needs checking after deployment:** alpha's header and sitemap, production still indexable, cache purge, Search Console and Bing submissions, and the funnel showing a real signup's source. The full list is in the deployment checklist.

**Owner decisions recorded:**
- SSO on every plan (confirmed).
- White-label API (no change).
- Privacy wording (approved).
- Trademark use (™ until registration).

## Who pays for what (buyer summary)

- **ScreenTinker Cloud:** we run the servers, updates and backups. Plans are a flat price for a number of screens and storage, from a free one-screen plan up, with custom terms above the largest plan. Every hosted plan, Free included, has the same security controls: SAML and OIDC single sign-on, required SSO, verified domains, SCIM, roles, two-factor sign-in, passkeys, approvals, version history and the activity log. Upgrading buys screens, storage, priority support and contract terms, not security.
- **ScreenTinker Self-hosted:** the same MIT-licensed software on your own server, with no licence fee and no screen limit by default. You pay for the server, storage, backups, power, your team's time and any support agreement you choose.
- **Paid services, separate from the software:** support agreements with response times, on-premises installation help, and contract or invoice billing, by quote.
- **When an alternative costs less:**
  - A very small fleet may cost less on a low per-screen rate than on a flat plan sized for more screens.
  - Self-hosting one or two screens costs more than the hosted plans once your time is counted.
  - If you are mid-contract or prepaid with your current provider, moving early can mean paying twice.
  - The calculator shows all of these honestly.
