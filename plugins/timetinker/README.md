# TimeTinker

**Capture today. Discover tomorrow.** *(Because Future You deserves a warning.)*

TimeTinker is a free, open-source digital time capsule for ScreenTinker. People write messages and
predictions now, by scanning a QR code on a screen or in the dashboard, and they are revealed later:
on your screens, on their phones, and in the dashboard. Its first outing is CypherCon 2027, revealed
at CypherCon 2028.

Status: **experimental first-party plugin, 1.0.0-experimental.** Optional, off by default, and
independent of the ScreenTinker release it ships beside.

- No licence system, no paywall, no external service, no AI, no telemetry. Works on a LAN with no
  internet.
- Private by default. Public display needs the author's explicit consent and a moderator's approval.
- Nothing is shown before its reveal time, and the rendered screen pages carry no entry text at all.
- A scheduled reveal is enforced by this server. **It is not cryptographic time-locking**: whoever
  runs the server can read its database.

## Install

TimeTinker is bundled in `plugins/timetinker`. On a self-hosted server:

1. Set `PLUGINS_ENABLED=true` and restart.
2. Admin > Plugins: enable **TimeTinker**, then restart again.
3. Optional, Admin > Plugins > TimeTinker settings: the networks phones and screens may use when no
   LAN fence is set (default `private`, meaning RFC 1918 and unique-local addresses).

A **Plugins > TimeTinker** page appears in the sidebar. To install it on another server, copy this
folder to `$DATA_DIR/plugins/timetinker/` and follow the same steps. Dashboard zip upload is not
supported: the zip allowlist accepts only `index.js` server-side, and TimeTinker keeps its logic in
`lib/` on purpose (see [ADR 0001](docs/ADR-0001-architecture.md)).

Requirements: ScreenTinker 3.4.0 or later, Node 22.14 or later (it uses the server's own SQLite
driver and `qrcode` package; nothing new is installed).

## What it does

| Area | What you get |
| --- | --- |
| Campaigns | Event and group capsules with questions, a submission window, reveal and expiry dates, a time zone, branding and per-campaign rules. Templates: CypherCon, New Year's Eve, Christmas, graduation, corporate review, anniversary, family memories, blank. |
| Participants | A phone page from the QR code: pick a question, write, choose visibility, consent, get a receipt, see the countdown. Receipts reopen your own entry after the reveal. Optional challenge coin claim. |
| Moderation | Approve, reject, hide, restore, in bulk, with search, filters and per-entry history. Independent of the lifecycle. |
| Lifecycle | Draft, collecting, sealed, scheduled, revealed, archived. Server clock, UTC storage, restart-safe and idempotent scheduler, late reveals reconciled on boot. |
| Screens | Widgets: countdown, scan to take part (QR), reveal, then and now, leaderboard, memories. Landscape and portrait, theme colors, reduced motion. |
| Predictions | Original text preserved from sealing; outcomes, commentary and verdicts recorded after the reveal; audience votes (a show of hands, not verified voting). |
| Capsules | Personal, prediction and memory capsules for signed-in members: private to the owner, sealed until their date, revision history, export. |
| Challenge coins | Batches of public serials (`CC27-FN-0042`) with private claim codes; a coin collects entries across campaigns and years. |
| Data | Versioned JSON archive (backup, public, capsules) built for a future memoir tool; import with validation; daily local SQLite snapshots; retention. |

Guides: [operator](docs/OPERATOR.md), [participant](docs/PARTICIPANT.md),
[privacy and retention](docs/PRIVACY.md), [architecture](docs/ADR-0001-architecture.md),
[release notes](docs/RELEASE-NOTES.md).

## Licence

MIT, like ScreenTinker. No new dependencies.
