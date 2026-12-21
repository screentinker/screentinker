# SEO: actions outside this repository

None of these has been done. Each needs an account, a console or a decision this repository cannot
make. Mark them off here as they are completed.

## wiredsignage.com (the 15 vs 22 screens page)

- [ ] Find out who controls wiredsignage.com (WHOIS, registrar, the Cloudflare account). Nothing in
      this repository, its configuration or the project notes references it.
- If it is ours:
  - [ ] Point it at Cloudflare (or the registrar's forwarding) and add 301 redirects per path to the
        equivalent screentinker.com page (e.g. its comparison page to
        `https://screentinker.com/compare/`), not everything to the homepage.
  - [ ] Request removal of the outdated URLs in its own Search Console property.
- If it is not ours:
  - [ ] Ask the owner to update the figures, giving the live source
        (`https://screentinker.com/pricing`) rather than numbers that will change again.
- Root cause in our repo, fixed: the directory-listing kit (`docs/seo-directory-listings.md`)
  typed "Pro $99/mo (15)". It now generates the line from the live plans endpoint.

## Directory listings already submitted

- [ ] Re-check every listing made from the old kit (Capterra, G2, AlternativeTo, SourceForge,
      SaaSHub and any others) for "15 screens" and for the "$5 VPS" and "air-gapped" claims, and
      update them. Record each in the table at the end of `docs/seo-directory-listings.md`.

## DNS and Cloudflare

- [ ] No DNS change is required by this release.
- [ ] After each deploy, purge the HTML cache (see the deployment checklist).
- [ ] Optional: a Cloudflare rule adding `X-Robots-Tag: noindex` on alpha would duplicate what the
      server now does; not needed.

## Google Search Console

- [ ] Verify the `screentinker.com` domain property (if not already).
- [ ] Submit `https://screentinker.com/sitemap.xml` again after the deploy.
- [ ] URL Inspection, request indexing for the five new or extended pages and `/compare/`.
- [ ] Verify an `alpha.screentinker.com` property and use Removals for any alpha URLs that appear in
      results (the noindex header makes removal permanent once Google recrawls).
- [ ] Watch Pages > "Excluded by noindex" for alpha only; production pages must not appear there.

## Bing Webmaster Tools

- [ ] Submit the sitemap again; inspect the five new pages.
- [ ] `scripts/indexnow-submit.sh` notifies Bing and Yandex of changed URLs. Run it once, by hand,
      after the production deploy (one notification, not a mass submission).
- [ ] Same alpha removal as Google if alpha URLs show up.

## Analytics

- [ ] None: no third-party analytics were added. Signup attribution is first-party and shows in the
      Platform admin funnel ("Where signups came from": first touch, last touch, first page).

## Product decisions recorded during this work

- **SSO on every plan:** confirmed by the owner (no entry fee); verified in code.
- **White-label:** the dashboard offers it on Enterprise; the API accepts it from any workspace admin.
  The owner does not mind; no change.
- **Remote control plan flag:** set on every production plan but enforced nowhere; no hosted impact.
  No change.
- **Update check on self-hosted servers:** on by default and cannot be switched off by config
  (`server/lib/ghcr-check.js`). The self-hosted guide says so. Whether to add an off switch is open.
- **Trademark:** ScreenTinker™ (US application 50231904, pending) now appears in page footers, the
  README and llms.txt. Use ® only once the registration issues.

## Competitor figures

- [ ] Re-read `frontend/data/competitor-pricing.json` against the vendors' pages every 90 days; the
      test warns when they are stale, and the pricing page hides its comparison claim when the data is
      stale. Never change a `reviewed` date without reading the page.
- Unverified and therefore not applied: Yodeck's "save $20/$70 per screen with your own device"
  (pricing-page tooltip only), OIDC and enforced SSO at Yodeck, OptiSigns and ScreenCloud, version
  history at all three, and ScreenCloud's SSO add-on price.
