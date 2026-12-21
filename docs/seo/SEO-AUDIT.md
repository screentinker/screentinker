# SEO audit (2026-12-21)

The starting state of screentinker.com's public pages, what was wrong, and why. What was changed is in
[SEO-IMPLEMENTATION.md](SEO-IMPLEMENTATION.md).

## What already existed (and is kept)

| Area | Where | State before this work |
|---|---|---|
| Marketing pages | `frontend/landing.html` (served at `/`), `pricing.html`, `cloud-digital-signage.html`, `certified-hardware.html`, `templates.html` | Good. Plan figures filled from the `plans` table by `{{plan:...}}` tokens (`server/lib/plan-copy.js`). |
| Guides | `frontend/guides/` (55 pages incl. the hub) | One template (`/css/seo-page.css`), canonical, OG, Markdown twin link. |
| Comparisons | `frontend/compare/*-alternative.html` (6) | No hub page; breadcrumbs pointed at `/#compare`. Several stale facts (below). |
| Solutions, integrations | `frontend/solutions/`, `frontend/integrations/` | Hubs plus spokes, FAQ JSON-LD, tested. |
| Sitemap | `frontend/sitemap.xml`, served by `server.js` | 91 URLs, all `https://screentinker.com`. |
| robots.txt | `frontend/robots.txt` | Allows everything public; disallows `/api/ /app /player /uploads/ /scripts/ /unsubscribe`. Content Signals `search=yes, ai-input=yes, ai-train=yes` (the owner's deliberate choice; kept). |
| llms.txt | `frontend/llms.txt` (static) | Thorough index. No `llms-full.txt`. |
| Markdown renditions | any page + `.md` (`server/lib/markdown-rendition.js`) | Generated from the HTML, `X-Robots-Tag: noindex`. |
| www | `server.js` SEO middleware | Published pages on `www.` 301 to `APP_URL`'s host; players, API, sockets, downloads never redirected. |
| Canonical host | every page | Hard-coded `https://screentinker.com/...` canonical, OG and JSON-LD. |
| Structured data | landing (Organization `#org`, WebSite `#site`, SoftwareApplication, FAQPage); pages (BreadcrumbList, FAQPage on solutions/integrations) | Valid; no ratings (a fabricated rating was removed earlier). |
| SEO tests | `server/test/seo-meta.test.js`, `seo-indexing.test.js`, `landing-marketing.test.js`, `plan-copy.test.js`, `ai-surface.test.js` | Titles < 70, descriptions <= 160, canonical present, internal links resolve, no orphans, unique meta, trial length = server's. |
| Attribution | `st_signup_src` (which homepage/pricing button), on the funnel's `signup` event | Which button, not where the visitor came from. No referrer, UTM, first or last touch. |
| Localization | dashboard only (14 languages) | Marketing pages are English only; not in scope. |

Deployment and proxy configuration (nginx, Cloudflare) is not in this repository; `docker/` and the
compose examples cover the app container only.

## Findings

### Domains
1. **alpha.screentinker.com was indexable.** It serves the same marketing files as production, with
   no noindex. Its canonical tags pointed at screentinker.com (a hint), but nothing told search
   engines not to index it (an instruction). Robots.txt alone could not fix it: a disallowed page can
   stay indexed, and a crawler that may not fetch a page never sees its noindex.
2. **wiredsignage.com is not in this repository**, its configuration, or any note: no redirect,
   link or reference exists. Whether it is ours is unknown. See SEO-EXTERNAL-ACTIONS.md.
3. **www.screentinker.com** was already handled (301 for published pages only).
4. No public page, sitemap URL or structured-data URL referenced alpha, www or wiredsignage.

### The 15 vs 22 screens conflict (root cause)
- The Pro plan was raised from 15 to 22 screens in the Platform admin. Pages that use plan tokens
  followed automatically; text typed by hand did not.
- Still typed by hand in the repo: `compare/xibo-alternative.html` ("$99/mo for 15 devices"),
  `guides/self-hosted-digital-signage.html` ("$39/mo for 5 devices": Starter is 8),
  `compare/anthias-alternative.html` ("Starter $39/mo, Pro $99/mo"), and
  **`docs/seo-directory-listings.md`, the "paste everywhere" kit for directory listings, which said
  "Pro $99/mo (15)"**. Any listing or third-party page written from that kit still says 15; the
  wiredsignage.com page is consistent with that.

### Unsupported or wrong claims
- "A $5 VPS drives / can comfortably manage hundreds of screens": README, landing, open-source guide
  (3 places, one in FAQ JSON-LD), compare pages. Nothing in the repo measures a $5 VPS.
- "Run air-gapped": README. Playback continues offline, but installation and upgrades need the image
  or packages brought in; no air-gapped procedure is documented or tested.
- Self-hosted guide: "Node.js 18 or newer" (the server refuses below 22.14), `cp .env.example .env`
  (no such file), VPS sizing tiers and per-screen storage figures with no source.
- Open-source guide: the same `.env.example` / `node server.js` install steps.
- The built-in importer was under-described: ScreenTinker imports from Yodeck, OptiSigns,
  ScreenCloud, Xibo, Anthias, Screenly and MagicINFO (`server/lib/migrate/vendors/`,
  `docs/migrate.md`). The pages either did not mention it or implied manual migration only.

### Competitor pages (re-read against vendor pages, 2026-12-21)
- **Xibo** split into a free Community Edition and paid Xibo Pro (November 2026); "Android/Tizen/
  webOS players require paid perpetual licences" was stale. "Around since 2010" (first release 2009).
- **Anthias** runs on x86 Debian, not Pi only; added a LAN multi-screen controller (November 2026);
  licence is GPLv2 or commercial.
- **OptiSigns** offers on-premise / private cloud on Enterprise (25-screen minimum), an official Pi
  app, a web player; several rows said "No" or "Limited".
- **ScreenCloud** does not support Raspberry Pi (the page said "ScreenCloud OS").
- **Yodeck**: free Pi player only with annual plans; founded 2015, not 2014.
- Absolute or superlative wording ("best-in-class", "the only way", "one of the most expensive").

### Technical
- Long inline commands overflowed phone-width pages (375 px) on the Pi and self-hosted guides.
- "Free plan for {{plan:free.screens}} screen" reads "2 screen" on installs whose free plan has 2.
- No `/compare/` hub; `/compare/` fell through to the app shell.
- No `llms-full.txt`.
- `api-docs.html` writes `<link ... />`; tests that match `">` must allow both forms.

### Attribution
- No way to tell ChatGPT, Claude, Perplexity, Gemini, Copilot, Google, Bing, Reddit, GitHub or
  Capterra visitors apart. The funnel records signup, first pairing, checkout start and payment, but
  not where the account came from.

### Noted, not changed (product behaviour)
- The anonymous update check (`server/lib/ghcr-check.js`, every 36 h) is on by default and cannot be
  switched off by config (`config.js`: `|| 36`). The self-hosted guide now says so plainly. Whether it
  should get an off switch is a product decision.

## Crawler categories (for reference)

The owner's policy is to allow search, AI answers and AI training (`Content-Signal: search=yes,
ai-input=yes, ai-train=yes`, `User-agent: *` allowed). Nothing was widened or narrowed.

| Purpose | Examples (user agent tokens as published by each vendor) |
|---|---|
| Search indexing | Googlebot, Bingbot, OAI-SearchBot, Claude-SearchBot, PerplexityBot, DuckDuckBot, Applebot |
| Model training | GPTBot, ClaudeBot, Google-Extended (a control token, not a crawler), CCBot, Applebot-Extended |
| User-initiated fetches | ChatGPT-User, Claude-User, Perplexity-User |

These tokens were not re-checked against each vendor's documentation in this session; confirm
before relying on a specific one. Robots.txt is a request to well-behaved crawlers, not access
control: `/api`, `/app` and customer media are protected by authentication, not by robots.txt.

## Second-phase findings (2026-12-21)

### Entitlements, verified in code
- The plans table gates only screens, storage, remote URL content (enforced) and remote control
  (flag set on every production plan, but enforced nowhere: `checkRemoteControl` is never mounted).
- SSO (SAML, OIDC), Require SSO, DNS domain verification, SCIM, roles, member groups, TOTP with recovery
  codes, passkeys, approvals, version history and the activity log carry no plan gate anywhere (routes,
  mounting, middleware, dashboard): they are on Free. The owner confirmed this is intended.
- White-label: the dashboard shows it on Enterprise only, but `POST /api/white-label` accepts any
  workspace admin. Custom domain and custom CSS stay platform-admin only. Owner: no change wanted.

### Competitor facts, re-verified
- All the owner's candidate figures were confirmed (OptiSigns Pro Plus $15/$13.50, Yodeck Enterprise
  $16 on both cadences, OptiSigns Enterprise $45/$40.50 with a 25-screen minimum).
- Corrections to what plans include: OptiSigns' GraphQL API is Pro Plus and up (not an Enterprise
  addition); Yodeck integrations start at Basic, only the API needs Premium; ScreenCloud SSO is
  included on Enterprise or on Pro at 35+ licences, otherwise an unpriced add-on.
- Yodeck's "$70 per screen with your own device" is a pricing-page tooltip with no published terms:
  recorded as unverified and never applied automatically.
