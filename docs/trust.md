# Your data, provably

ScreenTinker is open source, and you can self-host it. That helps IT and procurement, but they still
have to check what the server actually does. This feature lets them check it on the running server:

- **Outbound connections**: every external host the server contacted, the day it did, and the
  feature that caused it.
- **Data handling page**: where data lives, what is encrypted, which integrations are on and what
  each one sends, how long data is kept, backups, and sign-in security. The page is built from the
  running configuration, so it changes when the configuration changes.
- **Complete export**: everything an organization has, or everything about one person, as a zip
  file with a machine-readable manifest.
- **Delete everything**: an organization owner can delete the organization, after a grace period.

| Who | Where |
|---|---|
| Organization owners and admins | **Settings → Data & privacy** (`#/privacy`) |
| Everyone else | **Settings → Data & privacy** shows the personal export only |
| Platform admins | **Platform → Data & privacy** (`#/platform/privacy`) shows the whole instance |
| Anyone, if a platform admin turns it on | **`/trust`**, a public page you can print |

## Outbound connections

The server counts every HTTP request it makes to another host. It counts at the two places all HTTP
traffic in the process has to pass, whichever library makes the request:

- **`node:http` / `node:https`**: Node's `http.client.request.created` diagnostics channel. This
  covers the SSRF guard (`lib/ssrf-guard.js`), `lib/ai-fetch.js`, the AWS, Azure and Stripe SDKs,
  the mesh's WebSocket client, and any raw `https.request`.
- **Global `fetch`**: undici's `undici:request:create` channel.

Listening on a diagnostics channel does not alter or delay a request. The only code inside the
request path is a thin wrapper around `globalThis.fetch`. It records which code called `fetch` and
passes the arguments through unchanged.

SMTP is not HTTP, so `services/email.js` records each SMTP send itself (host and port only).

**What is recorded.** One row per UTC day, per host, per feature, per workspace. Each row holds:

- the host, with the port when it is not the default;
- the feature and its category;
- the network: internet, private network, this server, or a local socket;
- the workspace and organization the request was made for;
- request count, error count, and declared bytes in and out (from `Content-Length`);
- first seen and last seen.

**What is never recorded:** paths, query strings, headers, bodies, or credentials. The ledger cuts
the host out of the request before it looks at anything else, and the table has no column that
could hold a URL.

**Which feature caused it.** The ledger tries these in order:

1. An explicit context, when the code supplied one.
2. The first server file on the caller's stack that is not itself an outbound chokepoint.
3. The SDK package on the stack.
4. The destination host.

The file, package and host tables are in `lib/trust/features.js`. Attribution is best effort; the
host is always exact.

**Which organization.** A request made while serving a dashboard request is attributed to that
request's workspace. Data-source refreshes are attributed to the source's workspace, including the
ones the background poller runs.

> ⚠️ A timer started inside a request inherits that request's context. Once the response has
> finished, the ledger ignores that context and records the row at instance level. Without this
> rule, a background job could appear in one organization's view under another organization's
> name.

**Who sees it.**

- Platform admins see every host, for the last 30 or 90 days.
- Organization admins see only the hosts contacted for their organization.

The server writes rows every minute and at shutdown. It keeps them for 400 days.

### Outbound paths, and the chokepoint test

`test/trust-ledger.test.js` reads every server file. It fails when a file can make an outbound
request but is not on the list of reviewed files. A file can make an outbound request if it does any
of these:

- calls or references `fetch`;
- loads an http, https, net or tls client;
- loads an SDK that has its own HTTP client;
- opens a WebSocket client.

Each file on the list has one of these kinds:

| Kind | Meaning |
|---|---|
| chokepoint | A guard that callers should use: `lib/ssrf-guard.js`, `lib/ai-fetch.js`, `lib/bi/http.js` |
| feature | A direct caller. Its feature must be named in `lib/trust/features.js` |
| browser | Code inside a template string that a player or browser runs, not the server |
| inbound | A server, or a module that uses `net` only for `isIP` |

New code should use `guardedRequest`, `guardedFetch` or `lib/data-sources/http.js` `fetchText`. To
add a direct caller, put it on the list with a feature.

Some outbound traffic does not go through Node's HTTP stack, so the ledger does not see it:

| Path | Notes |
|---|---|
| Headless Chromium (embedded renders, only when puppeteer is installed) | Has its own network stack. Every request is still checked by `assertSafeUrl`. |
| `npm ci` at boot | Only when dependencies need repair. Set `ST_SKIP_DEP_PREFLIGHT=1` to turn it off. |
| DNS lookups | Includes custom-domain TXT/CNAME checks (`lib/domain-verify.js`). |
| `scripts/updater/st-updater.sh` | Runs outside the server process. Uses `git fetch` and `docker pull`. |

Some network calls are made by players and browsers, not by the server:

- the weather widget (`wttr.in`);
- the radar widget (`api.rainviewer.com` and `tilecache.rainviewer.com` for radar frames, or an org's own map-tile host if one is set; the built-in map is bundled Natural Earth data and makes no request);
- room panel and live-publish code;
- the STUN server handed to WebRTC.

News widgets are not on this list. Since 3.0 the server reads every news feed itself (feature
`news_feeds`, `lib/news-feed/`), and a screen reads the headlines and pictures from the server. See
[news-feeds.md](news-feeds.md).

Several direct callers do not go through the SSRF guard. Their destinations are fixed hosts or URLs
set by the operator:

| File | Destination |
|---|---|
| `lib/telemetry.js` | Install statistics |
| `lib/ghcr-check.js` | Update check |
| `lib/ai-hosted.js` | Hosted AI providers |
| `lib/canva.js`, `lib/user-deletion.js` | Canva API and token revoke |
| `lib/m365.js` | Microsoft Graph |
| `lib/rooms/http.js` | Calendar providers |
| `lib/bi/powerbi.js`, `routes/bi-connections.js` | Power BI |
| `routes/content.js` | YouTube oEmbed |
| `lib/go2rtc.js` | Live video relay |
| `lib/replica-proxy.js` | Scale-out primary |
| `routes/mesh-enroll.js`, `lib/mesh/*` | Mesh peers |

On a self-hosted server, bring-your-own AI also uses plain `fetch`, as documented in
`lib/ai-fetch.js`. This feature does not change any of these paths. It counts them.

**The update check is always on.** It sends an anonymous GET to `ghcr.io` 30 seconds after boot and
then every `GHCR_CHECK_INTERVAL_HOURS` (default 36). It sends no instance data. The data handling
page lists it as always on.

## The data handling page

`GET /api/trust/report` builds the report every time it is called (`lib/trust/report.js`). It reads:

| Section | Read from |
|---|---|
| Where data lives | The storage layer's effective profile, the same one uploads use (`STORAGE_PROVIDER`, or the instance, organization and workspace profiles). Shows provider, region, bucket, endpoint and who set it. Also the content rows actually stored and, for platform admins, the database file, its size and the data folder. |
| Encryption at rest | Every `*_enc` column in the live schema, which are AES-256-GCM via `lib/secretbox.js`. Passwords are bcrypt and API tokens are SHA-256. Media and the database file are not encrypted by the application; use disk encryption for those. |
| What leaves this server | Every integration in `lib/trust/integrations.js`: whether it is on now, what it sends, whether that includes customer data, and the hosts it sends to. Instance integrations come from env and app settings. Organization integrations are counted from the organization's own rows. |
| Install statistics | `lib/telemetry.js` state, and the exact fields it sends. |
| Retention | `PLAY_LOG_RETENTION_DAYS`, `STATUS_LOG_RETENTION_DAYS`, `TELEMETRY_RETENTION_DAYS`, `REVISION_KEEP`, `REVISION_COALESCE_SEC`, `BILLING_USAGE_RETENTION_DAYS`. Plus fixed values: audit log 90 days, screenshots (latest only), export files 24 h, upgrade snapshots (newest 3), deletion grace 14 days. |
| Backups | Database snapshots taken before each upgrade (`lib/upgrade-snapshot.js`) and the platform admin's database download. The application makes no off-site copies. |
| Sign-in security | Members with two-step sign-in, passkeys and authenticator apps. SSO providers, whether SSO is required, and SCIM. |
| Residency | "All of your data stays on this server" when media and the database are local and no integration that sends customer data is on toward an internet host. Otherwise the page lists the integrations that send data off the server. |

The residency statement never overclaims:

- If the page cannot name an integration's destination, it counts that integration as sending data
  off the server.
- Object storage on a private address, such as MinIO next to the server, counts as local.

### The public `/trust` page

The public page is **off by default**. A platform admin turns it on under **Platform → Data &
privacy**. That tab also previews exactly what the page publishes.

The page (`frontend/trust.html`) reads `GET /api/public/trust`, which is rate-limited. Both return 404
while the page is off.

The page shows an allowlist of facts:

- storage provider and region;
- database type;
- how secrets, passwords and tokens are stored;
- which instance-level services are on, by name;
- install statistics on or off;
- retention periods;
- the backup policy;
- which sign-in protections exist;
- the residency statement.

It never shows host names, buckets, endpoints, paths, organization or user names, counts, or the
server version. The version is left out because it tells an attacker what to try.

The public view is built by copying named fields, not by deleting fields from the full report. A
field added to the report later is therefore private until someone adds it to the allowlist.

Use your browser's print command to print the page. The print stylesheet produces a clean document
for a procurement pack.

## Complete export

**Settings → Data & privacy → Export everything.** An export is a background job
(`lib/trust/export.js`).

1. The server streams a zip to `DATA_DIR/exports/<id>.zip`. It reads rows in pages and writes them
   as JSON Lines, so no table or media library is ever held in memory.
2. When the zip is ready, a **Download** button appears.
3. The button asks for a link that works for 15 minutes. Only a hash of the link's key is stored.
4. The file is deleted 24 hours after it was made.

### Organization export (owners and admins)

| Path in the zip | Contents |
|---|---|
| `manifest.json` | `screentinker-org-export-v1`. Every category with its tables, row counts and files; the columns removed because they hold credentials; and each table deliberately left out, with the reason. |
| `tables/<table>.jsonl` | Every row of every table that belongs to the organization. |
| `files/<content id>/…` | Uploaded media and thumbnails, wherever they are stored. |
| `fonts/<font id>/…` | Uploaded fonts. |
| `workspaces/<id>/export.json` | Each workspace in the format **Settings → Import data** reads. To restore one workspace, zip its `export.json` together with `files/`. |

### Move one workspace

**Settings → Your data** has two exports in the same import format (`screentinker-export-v3`):

- **Export My Data** exports what *you* created, in every workspace you belong to. Items other
  members created are not in it.
- **Export this workspace** (workspace admins, and the organization's owners and admins) exports
  everything in the workspace you are in, whoever created it. It is the same file the organization
  export writes for each workspace. The API is `GET /api/status/export?scope=workspace`.

Tick **Include media files** for a zip with the media. **Import Data** adds the file to the
workspace you are in.

The file carries screens, content (with its expiry, whether it is active, and its tags and meta),
widgets, layouts and zones, playlists (with the zone of every item and the version that was last
published), schedules, video walls, groups, zone overrides of groups and screens, kiosk pages, data
sources, slide decks and their translations, alerts and branding. A workspace export also carries
its "Now serving" queues (name, timezone, daily limit, sound) and curbside locations (name,
timezone, spots, words), never their customer and staff links, tickets or check-ins. On import:

- Each queue and curbside location is created again with new links, and the "Now serving" and
  curbside widgets show the new one. The old QR codes and staff links do not work on the new server:
  the import notes name each queue and location to print a new QR code for, and today's numbers
  start again at 1. A widget that named a queue or location the file does not carry (an older
  export, a personal export) shows nothing until one is picked, and the notes name that widget. If
  Now serving or Curbside pickup is view-only or hidden for you, they are not created and the notes
  say so, with one note for each widget that showed one (it shows nothing until a workspace admin
  creates the queue or location and it is picked in the widget).
- A complete organization export restored on another server (Org import, `docs/move-server.md`)
  does the same with the same code: queues and curbside locations are created again from their
  settings with new links, never their tickets, check-ins or old links; the widgets show the new
  ones; and the reconnect checklist names each queue and location whose QR code must be printed
  again.

- Content that had expired stays inactive and off the screens, and so does content whose expiry
  passed between the export and the import. A future expiry is kept, so the item stops on time.
- A group's or screen's zone override (one zone playing another playlist) points at the imported
  group or screen, zone and playlist. A row naming anything the file does not import is dropped.

- A playlist that was published is published again as it was, so a player paired into an imported
  screen plays at once. Edits that were not published yet arrive as the playlist's draft, and a
  playlist nested in another one plays its published version there too, never its draft. An export
  from an older version has no published version; its playlists arrive as drafts, and the import
  notes say to publish them.
- In a workspace that requires approval nothing imported goes live by itself, whoever imports:
  playlists that were published arrive as drafts to submit for review, and an approved slide
  translation arrives as a draft for a reviewer or an admin to approve. The import notes say how many. What screens already play does not change.
- A data source keeps its short name (the `{{ds:name.field}}` the slides use) when it is free in the
  workspace. Otherwise it gets a new one, and the imported slides and widgets follow it.
- Passwords, tokens and keys of data sources are never in the file (the same rule as below),
  including those typed into the source's address: a query or fragment parameter with a secret-like
  name (`api_key`, `apikey`, `key`, `token`, `access_token`, `secret`, `password`, `sig`,
  `signature`, `auth` and other credential-looking names, in any letter case) is kept with an empty
  value (`?api_key=`), and a `user:password@` before the host is removed. Other parameters
  (`?city=London`) stay. A source that had any of them is imported with the status "enter the
  credentials again"; one that never had any (a public REST address, authentication "none") is
  imported ready to sync.
- Each playlist item keeps its own settings: its play window (from, until), on or off, its
  data-source or tag condition, weight, mute, fit, proof-of-play logging, "play every N seconds",
  play to end, transparent background and its daypart blocks. A value a hand-edited file gets wrong
  is dropped (the item keeps the default) and counted as `item_settings_dropped`.
- A screen group keeps its default playlist (mapped to the imported copy), its priority, its sync
  and reboot settings and its OS update policy (automatic installs only when a workspace admin
  imports; otherwise "notify"). A sync leader is kept when it is one of the group's imported screens.
  A layout keeps its main zone, and a playlist its background colour and default zone. Audience
  counting is never switched on by an import: it is an organization admin's choice on each server.
- What head office puts on a screen (a corporate playlist placed on it, or its local slot content)
  names head office's workspace and is not in a workspace export. The import notes name each screen
  that played head office's playlist and what it shows here instead (its own, its group's or its
  wall's playlist, or nothing until you assign one).

A workspace restored with **Settings → Import data** brings its screens back as screens **waiting for a
player**: their name, tags, playlist, zone overrides, video wall position, groups and schedules are there, but no player
is attached (tokens never leave a server). Start a player, then in **Screens** choose **Add screen**,
type the code the player shows and pick the screen under **Takes the place of** (or use **Pair a
player** on the waiting screen's card; a video wall's waiting panels have it on the wall's card). In
Simple view the screen reads **Waiting for a player** with the same **Pair a player** button, and
**Add a screen** offers **Takes the place of** on its pairing step. Everything the waiting screen held moves onto the new player,
which keeps its own identity. The API is `POST /api/provision/pair` with `replaces_device_id`.

Categories: organization, members, content, playlists, schedules, layouts, signs, widgets, data
sources, devices, alerts, automation, integrations, settings, history, proof of play, audit and
outbound.

**"Everything" is enforced by a test.** `lib/trust/export-tables.js` classifies every table in the
database: it is either exported, with a category and a rule for finding the organization's rows, or
excluded, with a reason. `test/trust-export.test.js` fails on any table that is not classified. A new
table therefore cannot be left out of the export by accident.

**Secrets never leave the server:**

- Columns whose names look like credentials are dropped. This uses the same rule mesh replication
  and MCP use (`lib/secret-names.js`).
- The mesh replication blocklist also applies.
- In JSON settings, encrypted values and keys with secret-looking names are removed. In a data
  source's settings, secrets inside addresses are removed too (secret-named query and fragment
  parameters are emptied, `user:password@` is dropped), and the restore asks for them again. Mesh
  replication applies the same rule to data sources; a widget's or kiosk page's address is copied
  to a replica as it is, because the screens it serves open that address themselves.

**Checkable on its own (3.0).** `manifest.json` lists the SHA-256 and size of every other file in the
zip (`integrity.entries`), and the download sends the whole archive's SHA-256 (`X-Export-SHA256`) and
supports `Range`, so a transfer can resume. Another server can restore the organization from this
zip, even after this server is gone: see [Move your organization to another server](move-server.md).
Platform administrators can also export the whole server as one bundle (same document).

### Personal export (anyone, for themselves)

The personal export covers the GDPR right of access.

| Path in the zip | Contents |
|---|---|
| `account.json` | Profile, organizations and workspaces with roles, passkeys (names and dates), API tokens (names, prefixes and scopes), Canva connection names, email preferences, receipts, and product events. |
| `activity.jsonl` | Every audit-log entry that records your actions. |
| `resources/export.json` | What you created, in the import format. |

Your password hash, two-factor secret, recovery codes, token hashes and OAuth tokens are never
included. Content, screens and settings belong to the organization, so they are in the organization
export, not the personal one.

### Limits and audit

- Only one export of the same kind can be in progress at a time.
- At most 3 exports per organization per day, and 3 personal exports per person per day.
- Requesting an export or downloading one writes an audit entry: `trust.export_org_requested`,
  `trust.export_org_downloaded`, `trust.export_personal_requested` or
  `trust.export_personal_downloaded`.
- On every download, the server checks again that the person who asked still has access. An org
  admin who is removed from the organization loses the link they already hold.
- Break-glass and support sessions cannot export.

## Delete everything

**Settings → Data & privacy → Delete everything.** Only an organization **owner** can do this; org
admins cannot. To confirm, the owner types the organization's exact name.

- Nothing is deleted for **14 days**. Any owner can cancel until then, and a platform admin can also
  cancel.
- Every owner and admin is emailed when the deletion is scheduled, if the server can send email.
- On a hosted instance, an organization with an active paid subscription must cancel it first.
- After the grace period, the server runs the same deletion a platform admin uses
  (`lib/user-deletion.js` `deleteOrgCascade`):
  - every workspace and every tenant row;
  - the integrations' credentials, with Canva tokens revoked at Canva;
  - the media files, once the database rows are deleted;
  - the organization's exports and outbound-ledger rows.
- People's accounts are not deleted, because they may belong to other organizations. They only lose
  access to this one.
- The audit row `trust.org_deleted`, which records the organization's name and who asked, is kept.

Platform admins can still delete an organization immediately under **Platform → Organizations**.

## API

All routes are under `/api/trust`. They require a dashboard sign-in; API tokens cannot use them.

| Method | Path | Who |
|---|---|---|
| GET | `/report` (`?scope=instance`) | Org owners and admins (platform admins for `instance`) |
| GET | `/outbound?days=30\|90` (`&scope=instance`) | Same |
| GET, PUT | `/public` | Platform admins |
| GET, POST | `/exports` (`{ kind: 'org' \| 'user' }`) | `org`: owners and admins. `user`: anyone, for themselves |
| POST | `/exports/:id/link` | The person who requested it, or the organization's admins |
| GET, POST, DELETE | `/org-deletion` | POST: owners only. DELETE: owners and platform admins |

Public routes, each with its own rate limit:

- `GET /trust`
- `GET /api/public/trust`
- `GET /api/public/trust-export/:id?key=…`

This feature adds no new environment variables. It does add three tables: `outbound_ledger`,
`data_exports` and `org_deletion_requests`.
