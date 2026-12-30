# AGENTS.md

Instructions for AI coding agents (Claude Code, Grok Build, Codex, Cursor, Copilot and the like) working in
this repository. People should start with [CONTRIBUTING.md](CONTRIBUTING.md). Ready-made prompts
for building plugins, templates, slides and data sources are in [docs/PROMPTS.md](docs/PROMPTS.md).

Two files hold rules that no single source file shows. Read them before a change in their area,
and if a change seems to need breaking one, stop and say so instead of working around it:

- [ARCHITECTURE.md](ARCHITECTURE.md): a one-screen code map (how the dashboard, server and players
  connect, and how a playlist reaches a screen), then the mesh and scale-out invariants, each with
  the test that guards it.
- [docs/plugins.md](docs/plugins.md): plugin invariants P1 to P10 and the plugin API.

## Where things live

| Path | What |
| --- | --- |
| `server/` | Node.js 22.14+ backend: Express 5, Socket.IO, SQLite (better-sqlite3, or `node:sqlite`). CommonJS. |
| `server/server.js` | Entry point and middleware order. |
| `server/config/api-surface.js` | The list of API routers. `PUBLIC_ROUTERS` are reachable with an API token; `JWT_ONLY_ROUTERS` are dashboard-only. Register a new API router here; `server/test/api.test.js` checks the split. |
| `server/routes/`, `server/lib/`, `server/services/`, `server/ws/` | Route handlers, shared logic, background jobs, Socket.IO namespaces. |
| `server/db/schema.sql`, `server/db/database.js` | Schema, and the idempotent migrations that run at boot. |
| `server/player/index.html` | The web player. `legacy.html` and the `*-legacy.js` files next to it are generated (`server/scripts/build-legacy-player.js`). |
| `server/test/` | The `node:test` suite (one file per concern). |
| `frontend/` | The dashboard: vanilla JS ES modules, no framework, no build step. Pages in `js/views/`, shared UI in `js/components/`, API client in `js/api.js`, strings in `js/i18n/en.js`. |
| `frontend/guides/` | The public user guides (served at `/guides/`). |
| `plugins/` | Bundled sample plugins (`countdown`, `json-api`, `webhook`). |
| `catalog/` | Sources of the official template catalog: `templates/<id>/`, `CONTRIBUTING.md` (the template format). |
| `scripts/` | Operator and maintainer tools, including `template-catalog.js` and `license-check.js`. |
| `docs/` | Feature and design docs. `docs/player-parity.md` lists what each player supports. |
| `android/`, `tizen/`, `webos/`, `samsung-sssp3/`, `brightsign/`, `roku/`, `vega/`, `native/`, `ios/` | The native players. |

## Setup and commands

```bash
cd server
npm ci                                   # always npm ci, never npm install: the lockfile is the truth
npm run dev                              # http://localhost:3001, restarts on change; reads server/.env
node --test test/<name>.test.js          # one test file
npm test                                 # the whole suite (slow: hundreds of files)
node scripts/security-scan.js            # the OWASP static scan CI runs
npm run security:gate                    # the scan and every security suite; required to merge (docs/security-gate.md)
npm run build:legacy-player              # regenerate player/legacy.html after editing player/index.html
node scripts/build-legacy-player.js --check   # fails if legacy.html is stale
```

Use Node 22 (`.nvmrc`). CI runs the full suite on Node 22.14.0, the newest 22, and Node 24 with
`ST_SQLITE_DRIVER=node`. Set `ST_SKIP_DEP_PREFLIGHT=1` if the boot-time dependency check gets in the
way of a local run.

**Run the tests your change affects, not the whole suite, while you work:** every test you added or
changed, every test that `require`s a module you changed (follow the require graph), and every test
that names a changed file in a string (many tests read source files by path). If you changed server
code, also run the end-to-end tests that start a server (`*-e2e.test.js`) for that area. Run
`npm test` before you call a large change done if CI will not run it for you.

## Security rules (past advisories were these exact classes)

- **XSS.** Never put user or data values into `innerHTML` or a template string of HTML without
  escaping. Use `textContent`, or wrap every `${...}` in `esc()` from `frontend/js/utils.js` (and
  check the file imports it). For `href`, `src`, `location` and `window.open`, escaping is not
  enough: allow only `http:`/`https:` or build the URL from a fixed path. Server-rendered HTML
  (widgets, plugins) uses `escapeHtml`, `safeUrl`, `safeCss`, `safeNumber`.
- **SSRF.** Every server-side fetch of a URL that a user, tenant or upstream API supplied goes
  through `server/lib/ssrf-guard.js` (`guardedRequest`), redirects included. No raw `fetch`,
  `http.get` or bypass flag. Private and LAN addresses are reachable only through the existing
  `OUTBOUND_ALLOW_HOSTS` / `OUTBOUND_ALLOW_PRIVATE` settings ([docs/outbound-requests.md](docs/outbound-requests.md)).
- **Cross-tenant access.** An id from another organization or workspace answers **404**, exactly
  like an id that does not exist; never 403, never a different message. Load the row, then check
  its workspace with `resourceAccess()` from `server/lib/tenancy.js`.
- **Scoped roles (#1192).** A new API router is classified in `ROUTERS` (or an inline route in
  `APP_ROUTES`) of `server/lib/resource-scope.js`: `refused` unless every one of its handlers filters
  rows by the person's scope. A new handler on content, folders or playlists goes into
  `SCOPE_HANDLERS` in `server/test/scoped-roles-classification.test.js` with the check it uses
  ([docs/scoped-roles.md](docs/scoped-roles.md)).
- **Scale-out.** Every tenant route runs behind `resolveTenancy` (`server/lib/tenancy.js`). A new
  mutating route outside it fails `server/test/scale-out-guards.test.js` unless you add it there
  with a written reason.
- **Secrets.** A new secret column goes on the `BLOCKLIST` in `server/lib/mesh/replication.js`, is
  encrypted at rest with `server/lib/secretbox.js`, and is never returned by the API. Follow the
  existing pattern where a blank value on update keeps the stored secret.
- **SQLite.** Comparing an integer column with `strftime(...)` needs `CAST(... AS INTEGER)`.
- `node scripts/security-scan.js` must report **no new findings**. If a finding is genuinely safe,
  mark the line `// security-ok(<rule>): <specific reason>`. Never edit
  `server/test/security-baseline.json` to make a finding go away.

## Player rules

- `server/player/legacy.html` is **generated** from `server/player/index.html` for old TV engines.
  After editing `index.html`, run `npm run build:legacy-player` in `server/` and commit both;
  `node scripts/build-legacy-player.js --check` must pass.
- Tizen code (`tizen/js/`) is **ES5**: no `const`/`let`, arrow functions, template literals or
  classes. The same goes for any script inlined into HTML that players render (widget and plugin
  render output): old Tizen and webOS engines run it.
- A change to what players do usually needs every player, or a line in
  [docs/player-parity.md](docs/player-parity.md) saying which ones do not support it.
- Players must keep working offline and across reconnects; never make a screen depend on the
  server answering in time.

## Product rules

- **Licences.** No GPL, AGPL or SSPL dependency, ever, on the server, the players or the
  dashboard. LGPL and MPL need an explicit review. `scripts/license-check.js` (run from the repo
  root after `npm ci --omit=dev` in `server/`) is the gate CI uses.
- **Strings.** Every user-visible dashboard string is a key in `frontend/js/i18n/en.js` read with
  `t('key')`. Add English only; other languages fall back to English.
- **No phone home.** Nothing contacts screentinker.com or any other fixed host unless an operator
  switched it on.
- **No new dependencies or frameworks** without discussion, and no build step for the dashboard.
- **Docs.** A user-facing change updates the matching page in `docs/` or `frontend/guides/`.
- **New dashboard pages.** A new workspace page in the sidebar goes into `CORE_PAGES` in
  `server/lib/page-access.js` and `ROUTES` in `frontend/js/lib/hidden-pages.js`, so member groups can
  hide it ([docs/member-groups.md](docs/member-groups.md)). Give it an `api` entry only for an API no
  other page uses; hiding a page must never break a page someone can still see.
- Plugins are trusted server code, not a sandbox. Do not describe them as sandboxed, and never let
  uploaded code run without the platform admin approval step ([docs/plugins.md](docs/plugins.md)).

## OS update findings: snooze and risk acceptance

Every agent implements deferral of OS update health warnings the same way. The design, with the
reasons, is [docs/os-update-risk-acceptance.md](docs/os-update-risk-acceptance.md); the rules live in
`server/lib/os-risk.js` and nowhere else. Use its functions; do not re-derive states in a route or view.

- **Findings** are the security codes in `FINDING_CODES` (`os_security_updates`, `reboot_required`,
  `os_upgrade_failed`, `old_security_patch`) from a fresh report. A new security warning code that
  should be deferrable is added there, with a test.
- **Four states, three on the dashboard.** `classifier()` decides, in this order: accepted (current,
  unexpired acceptance covers the screen and code), snoozed, overdue (the acceptance expired),
  pending. The dashboard always shows accepted and current, pending or snoozed, and overdue for renewal.
- **Snooze (tier one):** per screen (workspace admin) or per organization (org admin); 7, 30 or 90
  days, capped by the organization's maximum (default 30). One click plus a required reason, no
  typed confirmation. Always record who, when and why on the row and with `logActivity`.
- **Risk acceptance (tier two):** org admins only, organization-wide, confirmed by typing
  `CONFIRM_PHRASE` ("I accept the risk") exactly; the server checks it. The record keeps the
  admin's name, the time and a snapshot of every screen and finding open at that moment.
- **One fixed annual renewal date per organization**, never per screen. Renewal opens 30 days before
  expiry; a renewal refreshes the snapshot and rolls every active snooze into the new record.
  Findings found mid-cycle stay pending (snoozable) until then; no second acceptance mid-cycle.
- **Nothing is dismissed permanently without an acceptance on record.** No dismiss, hide or mute
  path for a finding; snoozes always expire; acceptance rows are never updated or deleted.
- Cross-tenant ids answer 404, and a non-org-admin sees the snapshot only for their own workspace.

## Commits and pull requests

- Conventional commits, as in `git log`: `feat(area): ...`, `fix(area): ...`, `docs: ...`, with
  `(#issue)` at the end of the subject.
- One feature or fix per pull request. Say what you tested and how (which test files, how many
  passed). Do not commit `.env`, keys, keystores or database files.
- Do not write long dashes (the em dash) in code comments, docs or commit messages; use commas,
  periods or parentheses.
