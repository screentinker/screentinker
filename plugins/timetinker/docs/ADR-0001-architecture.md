# ADR 0001: TimeTinker architecture

Status: accepted for the experimental 1.0 plugin. Date: 2026-12-18.

## Context

TimeTinker is a digital time capsule: people write messages and predictions now, and they are
revealed later (on a screen, in the dashboard, or to the person who wrote them). The first event is
CypherCon 2027, revealed at CypherCon 2028. It must be optional, independently deployable, and
unable to destabilise the ScreenTinker release candidate.

What the repository offers a plugin (read from `docs/plugins.md`, `server/lib/plugins/*`,
`plugins/family-apps`):

| Need | What exists | Decision |
| --- | --- | --- |
| Off by default | `PLUGINS_ENABLED` + per-plugin enable (P1) | Ship as a bundled plugin under `plugins/timetinker`. No core change. |
| Storage | `api.dataDir()`, no `db` handle | Own SQLite file `timetinker.db` in the plugin data dir, opened with the host's own driver module (`server/db/sqlite-driver.js`, so `ST_SQLITE_DRIVER=node` works too). No table in the main database. |
| Dashboard | Declared pages, framed at `/plugins/<id>/...`, `_sdk.js` handshake | One page, "TimeTinker", with its own tabs. |
| Dashboard API | `registerRouter` at `/api/plugins/timetinker` behind `requireAuth` + `resolveTenancy` | Every route takes the workspace from `req.workspaceId`, checks `api.access.canRead/canWrite/canAdmin`. |
| Phones and kiosks | `registerKioskRouter` at `/api/plugin-kiosk/timetinker`: rate limit, 16 KiB body, LAN fence, key check, workspace must exist | Participants submit through this door. Internet-facing ingress is NOT built (see "Out of scope"). |
| Screens | Widget render is server-side, synchronous, no network I/O (P8); a rev-pinned render is cached by players for a year | Six widget types. The rendered page carries only non-secret configuration and fetches the live, already-filtered feed from the kiosk door. No entry text is ever baked into a rendered page. |
| Workspace deletion | `workspace.deleted` hook + `api.workspaceExists()` | Delete on the hook; sweep for deletions made while the plugin was off. |
| QR codes | `qrcode` is already a server dependency | Generated server-side as SVG, synchronously. |
| i18n | Plugin pages have no i18n mechanism (family-apps note) | English strings in one file (`public/strings.js`), keyed for a future translation. |

## Decisions

1. **Layers, for a future standalone app.** `lib/` holds framework-free modules: `model.js` (validation,
   constants, pure lifecycle rules), `db.js` (schema and migrations), `service.js` (business logic over a
   database handle), `scheduler.js` (time-driven transitions), `feed.js` (the ONE function that decides
   what a screen may show), `archive.js` (versioned export and import), `render.js` (widget HTML),
   `qr.js`, `tokens.js`, `http.js` (a tiny router). Only `index.js` knows about ScreenTinker. Nothing in
   `lib/` requires a ScreenTinker module except the SQLite driver lookup in `db.js`.

2. **Server time is the only clock.** Every timestamp is stored as UTC milliseconds. A campaign has a
   time zone used only for display. A reveal happens when the server's clock passes `reveal_at`, never
   because a client said so.

3. **Lifecycle is a one-way state machine, separate from moderation.** `draft -> collecting -> sealed
   -> scheduled -> revealed -> archived`. Transitions are compare-and-set updates
   (`UPDATE ... WHERE status = ?`) inside a transaction, so a scheduler that runs twice, or two runs at
   once, cannot reveal twice or skip a state. Reveal events have a unique key
   `(target_type, target_id, scheduled_for)`. Moderation (`pending / approved / rejected / hidden`) is
   its own column with its own audit trail.

4. **One display filter.** `feed.js` is the only code that produces anything a screen or a public
   page sees. An entry is included only if: the campaign is revealed AND the server clock is past
   `reveal_at`; the entry is approved and not hidden; the author chose a public visibility AND gave
   explicit consent. Attribution appears only for `public_attributed`. Everything else stays in the
   database and is never serialised to a player.

5. **Tokens are derived, not stored.** The plugin keeps one random 32-byte secret in its data dir
   (`secret.key`, mode 0600). Submission and display codes are `HMAC(secret, purpose|campaign|rotation)`,
   so rotating a campaign's codes (bump `rotation`) revokes every printed QR code at once. Receipts and
   challenge coin claim codes are random 128-bit values stored only as SHA-256 hashes.

6. **Private by default.** A new capsule is `private`; a participant's default visibility is
   `private`. Private capsules are readable only by their owner (the signed-in user), and only after
   their reveal once sealed. Campaign submissions marked private are not shown to moderators before
   the reveal and are never displayed. A scheduled reveal is a policy enforced by this server, not
   cryptographic time-locking: an operator with the database can read everything.

7. **Bounded everything.** Text limits, per-participant caps, list limits, paginated queries, a
   bounded audit log, daily local snapshots kept for 7 days, and an optional retention period.

## Out of scope for 1.0 (documented follow-ups)

- Internet-facing submissions from mobile data: would need a separate, optional ingress component;
  the LAN fence is not weakened.
- Email delivery, multimedia, advanced analytics, standalone extraction, BookTinker (P2).
- "Selected recipients" for private capsules: the plugin API cannot verify workspace membership of
  another user, so sharing is limited to the owner in 1.0.
- Upload as a dashboard zip: the zip allowlist accepts only `index.js` server-side, and TimeTinker is
  split into `lib/` modules on purpose. Install by bundling or drop-folder.
