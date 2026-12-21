# SEO release: deployment checklist

For the `seo/discoverability` branch. Nothing here has been done; it is the owner's list for when the
branch is merged and deployed. External work that is not a deployment step is in
[SEO-EXTERNAL-ACTIONS.md](SEO-EXTERNAL-ACTIONS.md).

## Before merging

- [ ] `npm run test:seo` and the full `npm test` pass on the merge commit (CI runs the full suite).
- [ ] `node server/scripts/security-scan.js` reports no new findings (it reported 0 on this branch).
- [x] Privacy policy wording for signup attribution approved by the owner (2026-12-21).
- [ ] Re-read the competitor figures if more than 90 days have passed since 2026-12-21
      (`frontend/data/competitor-pricing.json`; the test prints a warning when they are stale).
- [ ] Skim `/compare/` and `/pricing#sso` once more: they are the pages that quote other vendors.

## Deploy to alpha first

1. Deploy as usual (alpha recipe). No new environment variables are required.
2. Check alpha is now out of search results (its `APP_URL` is `https://alpha.screentinker.com`):
   ```sh
   curl -sI https://alpha.screentinker.com/ | grep -i x-robots-tag      # noindex, nofollow
   curl -sI https://alpha.screentinker.com/guides/ | grep -i x-robots-tag
   curl -s -o /dev/null -w '%{http_code}\n' https://alpha.screentinker.com/sitemap.xml   # 404
   ```
   The log line at boot reads `[seo] search indexing off for this instance: ...`.
3. Purge alpha's Cloudflare cache for HTML (cached pages were stored without the header).
4. Spot-check on alpha: `/compare/`, the five new or extended pages, `/pricing` (SSO section and
   features table with JavaScript on and off), the calculator with `#scenario=sso-22`, `/llms-full.txt`,
   `/data/feature-matrix.json`, `/data/competitor-pricing.json`.
5. Sign up a throwaway account on alpha from `/?utm_source=test&utm_campaign=release` and confirm the
   Platform admin funnel shows it under that source and under the "First page" view. Delete the account.

## Deploy to production

1. Deploy as usual.
2. Confirm production is still indexable (it must NOT carry the header):
   ```sh
   curl -sI https://screentinker.com/ | grep -i x-robots-tag            # nothing
   curl -sI https://screentinker.com/guides/switch-from-yodeck.html | grep -i x-robots-tag   # nothing
   curl -s -o /dev/null -w '%{http_code}\n' https://screentinker.com/sitemap.xml    # 200
   ```
   If production unexpectedly says noindex, set `SEO_NOINDEX=0` and restart, then find out why
   (it would mean production's APP_URL is a screentinker.com subdomain other than www).
3. Purge Cloudflare's cache for the changed HTML (or everything under `/`, `/guides/`, `/compare/`,
   `/solutions/`, `/pricing`), plus `/llms.txt`, `/robots.txt`, `/sitemap.xml`, `/css/seo-page.css`.
4. Check the new URLs return 200 with a canonical to themselves: `/compare/`,
   `/compare/screentinker-vs-anthias-vs-xibo.html`, `/guides/switch-from-yodeck.html`,
   `/guides/reuse-yodeck-raspberry-pi.html`, `/guides/digital-signage-without-per-screen-fees.html`.
5. `/pricing` with JavaScript off (or `curl -s https://screentinker.com/pricing | grep -c data-sso-claim`):
   the three-year line appears only while 3 x Pro yearly is below both alternatives.
6. Then the search-console steps in SEO-EXTERNAL-ACTIONS.md.

## Rollback

- Whole change: revert the merge and redeploy. Nothing outside the repository was changed.
- Alpha noindex only: `SEO_NOINDEX=0` and restart.
- Attribution only: remove the `attribution.js` script tag from the pages and redeploy; signups
  without attribution are recorded as before (`unknown`).
- Pricing sections only: replace the two `{{pricing:...}}` tokens in `pricing.html` with nothing;
  the page's script still draws them in the browser.
