# TimeTinker

**Capture today. Discover tomorrow.** *(Because Future You deserves a warning.)*

TimeTinker is a free, open-source digital time capsule for ScreenTinker. People write messages and
predictions now, by scanning a QR code on a screen or in the dashboard, and they are revealed later:
on your screens, on their phones, and in the dashboard. Try the Christmas demo in three minutes.

**Before upgrading to 1.2.1** review collecting campaigns with a reveal date and no submission
deadline. Collection now ends at reveal time. Overdue campaigns can reveal on the first scheduler
pass after restart. Reschedule them before upgrading if they should stay closed to viewers.
New Christmas campaigns in the dashboard suggest December 25 of the following year at 9 a.m.
in the browser's time zone. Check the date and zone before opening collection.

Status: **experimental first-party plugin, 1.2.1-experimental.** Optional, off by default, and
independent of the ScreenTinker release it ships beside. No core ScreenTinker code is changed.

- No licence system, no paywall, no external service, no AI, no telemetry. Works on a LAN with no
  internet.
- Private by default. Public display needs the author's explicit consent and a moderator's approval.
- Nothing is shown before its reveal time, and the rendered screen pages carry no entry text at all.
- A scheduled reveal is enforced by this server's clock. **It is not cryptographic time-locking**:
  whoever runs the server can read its database.

## Install

TimeTinker is bundled with ScreenTinker 3.5.0 and later: in `plugins/timetinker` of a git checkout
and in `/app/plugins/timetinker` of the Docker image, so there is nothing to copy. On a self-hosted
server:

1. Set `PLUGINS_ENABLED=true` and restart.
2. Admin > Plugins: enable **TimeTinker**, restart again.
3. Optional, Admin > Plugins > TimeTinker: the networks phones and screens may use when no LAN
   fence is set (default `private`: RFC 1918 and unique-local addresses).

A **Plugins > TimeTinker** page appears in the sidebar.

Copy this folder (from the release zip) to `$DATA_DIR/plugins/timetinker/` only to run a different
version than the bundled one, or on a 3.4.x server, then follow the same steps. A data-dir copy
overrides the bundled one with the same id, also after a ScreenTinker upgrade, until you remove it.
Dashboard zip upload is not supported: the zip allowlist accepts only `index.js` server-side, and
TimeTinker keeps its logic in `lib/` on purpose (see [ADR 0001](docs/ADR-0001-architecture.md)).

Requirements: Node 22.14 or later. TimeTinker uses the server's own SQLite driver and `qrcode`
package; it installs nothing.

## Upgrade

Replace the folder, restart. Database migrations run once at start, forward only; a database written
by a newer TimeTinker is refused rather than downgraded. Take a backup first (`tools/backup.js`).

From 1.1.0-experimental to 1.2.0-experimental: no migration. Festive (Christmas) campaigns gain the
snow globe artwork on their widgets; after upgrading, open and save each TimeTinker widget once so
players fetch the new page (they keep a widget page for a year, keyed by the widget's revision).

From 1.0.0-experimental to 1.1.0-experimental: migration 5 adds the reuse consent column (every
existing entry gets "no", so nothing already collected becomes exportable), and public archives now
carry `consent_model: explicit-reuse-v1`. HolidayTinker 0.10 imports only such archives: export the
public archive again after upgrading. Rolling back to 1.0.0 after migration 5 is refused by design;
restore the backup you took before upgrading instead.

## Remove

Admin > Plugins: disable TimeTinker, restart. Its routes, pages, kiosk door and widgets stop at once
(screens show a blank in that spot); its data stays in `$DATA_DIR/plugin-data/timetinker/` until
you delete that folder. Re-enabling brings everything back.

## Network and QR codes

Phones submit, and screens fetch released entries, through ScreenTinker's **fenced kiosk door**
(`/api/plugin-kiosk/timetinker`): they must be on a network the server's LAN fence (or the plugin's
networks setting) allows. Each campaign's **Address phones use to reach this server** is what the QR
code points to: use an address phones on the venue Wi-Fi can open, for example
`http://192.168.1.10:3001`, never `localhost`. Internet-facing submissions are not part of this
version.

## What it does

| Area | What you get |
| --- | --- |
| Campaigns | Event and group capsules with questions, a submission window, reveal and expiry, a time zone, branding and rules. Templates: CypherCon, New Year's Eve, Christmas, graduation, corporate review, anniversary, family memories, blank. |
| Participants | A phone page from the QR code: pick a question, write, choose visibility, consent, get a receipt, see the countdown. Receipts reopen your own entry after the reveal. Optional challenge coin claim. Voting page after the reveal. |
| Moderation | Approve, reject, hide, restore, in bulk, with search, filters and per-entry history. Independent of the lifecycle. |
| Lifecycle | Draft, collecting, sealed, scheduled, revealed, archived. Server clock, UTC storage; restart-safe, idempotent scheduler; a reveal missed while down happens on the first pass after start. |
| Screens | Widgets: countdown, scan to take part (QR), reveal, then and now, leaderboard, memories. Every eligible entry is reached (paged), landscape and portrait, long text fits, reduced motion. |
| Predictions | Original text immutable; outcomes, commentary and verdicts after the reveal; audience votes (a show of hands, not verified voting); leaderboard over every eligible prediction. |
| Capsules | Personal, prediction and memory capsules for signed-in members: private to the owner, sealed until their date, revision history, export. |
| Challenge coins | Batches of public serials (`CC27-FN-0042`) with private claim codes; a coin collects entries across campaigns and years. |
| Data | Disaster-recovery backup and restore tools; versioned JSON archive (campaign export, public archive, personal capsules); daily local snapshots in a worker thread; retention. |

Guides: [operator](docs/OPERATOR.md), [participant](docs/PARTICIPANT.md),
[privacy and retention](docs/PRIVACY.md), [architecture](docs/ADR-0001-architecture.md),
[testing](docs/TESTING.md), [release notes](docs/RELEASE-NOTES.md), [artwork provenance](docs/ASSETS.md).

## Licence

MIT, like ScreenTinker. No new dependencies.
