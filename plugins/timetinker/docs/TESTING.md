# TimeTinker automated tests

The tests live with ScreenTinker's other tests in `server/test/` (repository convention) and use
`node:test`. From a ScreenTinker checkout with `npm ci` done in `server/`:

```bash
cd server
node --test test/plugin-timetinker-*.test.js                        # everything (about 3 minutes, 147 tests)
ST_SQLITE_DRIVER=node node --test test/plugin-timetinker-*.test.js  # the built-in node:sqlite driver
```

Use Node 22.14 or later (the CI baseline), and Node 24 with `ST_SQLITE_DRIVER=node` for the second CI
configuration. The browser tests use headless Chrome through `puppeteer-core` (already a dev
dependency) and skip themselves when no Chrome is installed (`test/helpers/web-player-e2e.js`).

| File | What it covers |
| --- | --- |
| `plugin-timetinker-unit.test.js` | Business rules on an in-memory database with a fake clock: lifecycle, privacy, moderation, scheduler idempotency, limits, predictions, votes, coins, capsules, isolation, archive, storage |
| `plugin-timetinker-paging.test.js` | Every eligible entry reachable through display and voting pages at 0 to 25,000 entries; ties; changes mid-walk; bad cursors; leaderboard over the whole population |
| `plugin-timetinker-lifecycle-time.test.js` | Every capsule type end to end, the transition matrix, concurrent administrators and moderators, interrupted reveals, repeated imports, settings changed mid-campaign, immutability, time zones (including +5:45 and +12:45), DST, leap day, year boundary, clock corrections, restarts |
| `plugin-timetinker-snapshot.test.js` | Worker snapshots: consistency, event loop keeps turning, no overlap, retention, disk-space refusal, broken worker, timeout, leftovers, concurrent writes |
| `plugin-timetinker-widget-browser.test.js` | Widgets in Chrome: 401/403/404/410 drop content, 5xx/429/reset/timeout keep it, stale answers, fades, multi-campaign revocation, state machine, paging on screen, hard-content layout at four viewports |
| `plugin-timetinker-e2e.test.js` | Real server boots: plugins off, roles, isolation, fenced kiosk door, moderation, background reveal, widgets through core, export/import, reveal while down, capsules, disabling |
| `plugin-timetinker-restore-e2e.test.js` | Disaster recovery: backup while running, restore into a clean environment, codes and receipts, pending reveal; no secret; wrong core database; tampered backup |
| `plugin-timetinker-consent-archive.test.js` | Display versus portable eligibility: event-only entries never in a public archive, separate reuse consent, historical entries never broadened, consent triggers, withdrawn and complete markers, backups carry consents, every campaign in a backup, erasure of one entry, `secure_delete` |
| `plugin-timetinker-christmas-dates.test.js` | A Christmas 2026 family capsule on a simulated clock in five time zones: sealed on Christmas Eve, revealed at local midnight exactly once through New Year, one catch-up pass after downtime, what screens are told meanwhile |
| `plugin-timetinker-privacy-e2e.test.js` | Marker and secret scan of logs, widgets, every feed page, phones, dashboard roles, exports, analytics, audit; serial-only claims; account deletion cleanup |

Also run the plugin invariants that guard every plugin: `plugins-invariants`, `plugin-kiosk-door`,
`plugin-dashboard-pages*`, `plugin-routes-authz`, and `node scripts/security-scan.js`.
