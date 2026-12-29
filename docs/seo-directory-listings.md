# SEO: Off-Site Listings & Backlink Checklist

These are the **off-repo** SEO actions that can't be done in code — they need an account, a
form submission, or outreach. Every serious competitor (Yodeck, ScreenCloud, OptiSigns, Xibo,
Anthias) is listed across these; ScreenTinker currently is not. Each listing is both a
high-authority backlink and a surface that ranks for "best/free/open-source/alternative"
queries. Ordered by ROI.

## Reusable submission kit (prepare once, paste everywhere)

- **Name:** ScreenTinker
- **Category:** Digital Signage Software / Digital Signage CMS
- **One-liner:** Free, open-source, self-hostable digital signage CMS. Runs on Android TV, Fire TV, Tizen, webOS, Raspberry Pi, Windows and any browser, with no per-device player licence.
- **Short desc (≈50 words):** ScreenTinker is an open-source (MIT) digital signage platform you can self-host or run in the cloud. Manage TVs, video walls, and kiosks from one dashboard with remote control, scheduling, playlists, multi-zone layouts, and analytics. Free hosted plan and flat-rate paid plans; free with no screen limit when self-hosted.
- **Pricing:** never typed here. Generate the line from the live plan data each time you paste it, so it is whatever the Platform admin says today:

  ```sh
  curl -s https://screentinker.com/api/subscription/plans | jq -r '[.[] | if .max_devices < 0 then "\(.display_name) by quote" elif .price_monthly == 0 then "\(.display_name) (\(.max_devices) screen\(if .max_devices == 1 then "" else "s" end)) free" else "\(.display_name) $\(.price_monthly)/mo (\(.max_devices) screens)" end] | join(" · ") + " · Self-hosted: free, no screen limit by default (your own server and hardware costs apply)"'
  ```
  - ⚠️ Pro was 15 screens when this kit was first written and is 22 now; listings written from the old typed line still say 15 (one surfaced on a third-party comparison page in December 2026). Where a listing allows it, prefer wording that cannot go stale ("flat-rate plans, see screentinker.com/pricing").
  - Keep a list of every listing you submit (site, URL, date, figures used) in the table at the end of this file, so a price change can be followed by an update everywhere.
- **Deployment:** Cloud (SaaS) + On-premise / Self-hosted
- **Platforms:** Android TV, Fire TV, Samsung Tizen, LG webOS, Amazon Vega OS, Raspberry Pi, Windows, ChromeOS, Web
- **License:** MIT (open source)
- **Website:** https://screentinker.com
- **Repo:** https://github.com/screentinker/screentinker
- **Logo / screenshots:** dashboard-preview.png + assets/icon-512.png (grab 3–4 dashboard shots)
- **Differentiators to emphasize:** open source, self-hosted on your own network (playback continues offline; see the self-hosted guide for what needs the internet), no per-screen software fee, all players free, live Android remote control.

## Tier 1 — highest ROI (do first)

- [ ] **Capterra** — https://www.capterra.com/vendors/sign-up · digital-signage category. The #1 review moat competitors have (Yodeck 4,700+ reviews). Claim/create the profile, then seed honest reviews from real users.
- [ ] **G2** — https://www.g2.com/products/new · ranks for "[competitor] alternatives". Create the product, request reviews.
- [ ] **AlternativeTo** — https://alternativeto.net/manage-item/ · submit ScreenTinker as an alternative to **Yodeck, ScreenCloud, OptiSigns, Xibo, Anthias/Screenly**. Tag: open source, self-hosted, free. This is where OSS-seekers browse.
- [ ] **awesome-selfhosted** — PR to https://github.com/awesome-selfhosted/awesome-selfhosted (Digital Signage / Media section). High-authority, high-intent backlink; Anthias/Xibo are there. ⚠️ **BLOCKED UNTIL ~2026-10-10.** PR #2392 was closed 2026-04-29 for their "first released more than 4 months ago" rule; first release is v1.8.0, 2026-06-10. Resubmitting early burns the second attempt, so do not.
- [ ] **fingoweb "Top open source digital signage" roundup** — pitch inclusion via their contact form (their article ranks #1 for several OSS queries and omits us). Highest-value single listicle.

## Tier 2 — directory saturation

- [ ] **SourceForge** — https://sourceforge.net/create/ (OSS directory, ranks for "open source digital signage").
- [ ] **GetApp** — https://www.getapp.com/ (Gartner network; often auto-generates "vs" pages).
- [ ] **Software Advice** — https://www.softwareadvice.com/ (Gartner network).
- [ ] **GoodFirms** — https://www.goodfirms.co/ (their "Top Free & Open Source" roundup ranks).
- [ ] **SoftwareSuggest / SaaSHub / Slashdot** — quick profile submissions.
- [ ] **Product Hunt** — a launch post (one-time spike + durable backlink).

## Tier 3 — community / organic signals

- [ ] **r/selfhosted** — a genuine "I built/self-host this" post (Anthias gets real traffic here). No spam; lead with the self-host story.
- [ ] **r/digitalsignage** — participate, link where relevant.
- [ ] **Hacker News (Show HN)** — "Show HN: ScreenTinker – open-source self-hosted digital signage."
- [x] **GitHub repo polish** (done) — topics/tags: `digital-signage`, `signage`, `self-hosted`, `open-source`, `cms`, `raspberry-pi`, `kiosk`, `android-tv`. Keyword-rich description + README (done). Stars are themselves a ranking signal (Anthias ranks partly because its repo does).
- [ ] **Roundup outreach** — signagespace.com, cenareo, nento, digitalsignagehub.org, softwaresuggest "15 best" — ask to be added.

## Notes

- **Do NOT fabricate reviews or ratings** — seed real ones from actual users only. Fake aggregateRating is a Google penalty risk (we already removed a fabricated one from the landing page).
- Reuse the exact same name/desc/logo everywhere for entity consistency (helps Google's Knowledge Graph).
- Re-run `scripts/indexnow-submit.sh` after the new pages deploy to prod so Bing/Yandex re-crawl immediately.

## Listings submitted (update when prices change)

| Site | Listing URL | Submitted | Figures used | Last checked |
|---|---|---|---|---|
| | | | | |
