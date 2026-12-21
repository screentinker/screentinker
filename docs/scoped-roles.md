# Scoped roles: limiting a member to some folders and playlists (#1192)

**Status: design only. Nothing here is enforced yet.** This page is the plan for the last part of
#1153: "the info desk can edit the Lobby playlist and the Lobby folder, and nothing else". It was
written against `origin/main` at `02388cd5` (2026-12-21). Line numbers below are from that tree;
refresh them with `node scripts/scope-inventory.js` (in `server/`) before building.

Related: [member-groups.md](member-groups.md) (hidden and view-only pages, the model this builds on),
`server/lib/page-access.js`, `server/lib/tenancy.js`, `server/lib/agency-targets.js` (the one place
the product already confines a caller to chosen playlists and a folder subtree).

## Why it is not built yet

The request was: build it only if every read and write path goes through one choke point (or a
small set) that can be proven with a test per path. That is not true of the code today:

- **There is no per-row choke point.** `resourceAccess(req, workspace)` (`server/lib/tenancy.js:115`)
  is the shared check, but it is handed the *workspace*, not the row, so it cannot tell the Lobby
  folder from any other. Changing its signature touches every by-id route in the server.
- **List and search queries do not pass through any helper.** Each list builds its own
  `WHERE workspace_id = ?` (for example `server/routes/content.js:85`, `server/routes/playlists.js:1509`,
  `server/routes/folders.js:56`, `server/lib/library-folders.js` `snapshot`). Each needs its own filter.
- **Content and playlists are reached from far outside their own routers.**
  `node scripts/scope-inventory.js --summary` finds **196 handlers in 45 files** that read or write
  content, folders, playlists, playlist items, library folders or slide decks, or take one of their ids
  in a body: screens, groups, assignments, schedules, walls, zone overrides, kiosk, mixer, stream out,
  experiments, corporate, slots, reports, approvals, revisions, content requests, tokens, agency,
  Canva, Microsoft 365, stock media, ONVIF, storage profiles, AI, accessibility, workspace import and
  export, and seven public content-file routes in `server/server.js`.
- **Some reads leak names without touching the content router.** A screen's detail
  (`routes/devices.js:472`) carries the playlist and content it plays; schedules
  (`routes/schedules.js:319`), reports (`routes/reports.js:51`), the activity log
  (`routes/activity.js:9`) and the approvals queue (`routes/approvals.js:54`) name items too.

A partial enforcement (content and playlist routers only) would look finished in the dashboard and
still let the same person read and change out-of-scope items through Screens, Schedule, an API token,
the MCP server or a batch route. That is the outcome this design exists to avoid. So the work is split
into phases, and **phase 1 must refuse everything it does not filter** (below).

## What a scope is

- A **member group** (#1180) gets a scope: **All of the workspace** (the default, today's behaviour)
  or **Only these**, with a list of **content folders** and a list of **playlists**.
- A person is **scoped** in a workspace when at least one group that applies to them there (their own
  groups and everyone-groups) is "Only these". Their reach is the **union** of the grants of those
  groups. A group left on "All of the workspace" grants nothing and does **not** lift a limit set by
  another group. (If it did, any group that only hides pages would silently undo every scope, because
  "All" is the default.)
- **Never scoped:** workspace admins, org owners and org admins acting in the workspace, platform staff.
  A scoped group may list an admin; the scope is ignored for them and the editor says so. Editors and
  viewers can be scoped. A viewer stays read only inside their scope.
- **Empty means nothing.** A scoped person whose grants are all gone (the folder or playlist was deleted)
  reaches nothing. Losing the last grant never turns the limit off. This is the fail-closed rule.
- **A content folder grant covers its subtree**, resolved at request time (a recursive query like
  `folderSubtree` in `server/lib/agency-targets.js`). A folder an admin moves out of a granted folder
  leaves the scope at once. Content at the root (`folder_id IS NULL`) is never in a scope. The old text
  `content.folder` field is ignored; only `folder_id` counts.
- **Platform template content** (`workspace_id IS NULL`) stays readable, as today; it was never writable
  by members.
- **A playlist grant** covers the playlist and its items. Content shown as an item of an in-scope
  playlist is visible there (name, thumbnail, settings), but opening it in the library still needs a
  folder grant. A child playlist nested in an in-scope playlist shows as a reference; opening or editing
  it needs its own grant.
- Playlists are granted **by id only** in phase 1, not by playlist library folder: filing into a library
  folder (`routes/library-folders.js:137`) is "organisational only" and editors may do it, so a scope
  that followed library folders could be widened by anyone who can file.

### Answers to the issue's open questions

| Question | Answer |
| --- | --- |
| What can be scoped | Phase 1: content folders and playlists. Slide decks, widgets, layouts, screens and screen groups later (phase 3); until then a scoped person cannot reach them at all. |
| How it combines with groups | Grants are a union across the "Only these" groups; "All" groups do not widen; restrictions from hidden and view-only pages still apply on top. |
| Hide or show read only | **Hide.** An out-of-scope id answers **404**, exactly like an id that does not exist (the cross-tenant rule in AGENTS.md). Showing it read only would leak names, which is what the scope is for. |
| Server enforcement | A mount gate that refuses whole mounts to scoped people, plus per-row checks inside the few mounts that are made scope aware, each classified by a test (below). |

## Rules for a scoped person (phase 1)

| Action | Rule |
| --- | --- |
| List, search, sort, page the library (`GET /api/content`, with or without `envelope=1`, `q`, `focus_id`) | Only content whose `folder_id` is in the expanded folder set, plus platform templates. Search never widens this. `total` and `focus_id` paging count the same set. |
| Library counts (`/library-summary`, `/tags/usage`, legacy `/folders`) | Counted over the same set. |
| Get, change, replace, subtitle, audio tracks, usage, copies, delete content by id | 404 when out of scope. Read or write as the role allows when in scope. |
| Upload, remote, YouTube, HLS, hold, import (Canva, stock, ONVIF, storage) | Only into an in-scope folder. No folder (root) is refused with 403 `scope_folder_required`; the dashboard defaults to the first granted folder. |
| Batch delete, move, tag; tag rename | Every id must be in scope, or the whole batch is refused before any change (same "ask for every id first" rule as `liveDeleteRefusal`). A move's target folder must be in scope. Tag rename touches only in-scope rows. |
| Folders | The tree shows the granted folders as roots and their subtrees. Create only under an in-scope folder. A **granted** folder itself cannot be renamed, moved or deleted by the scoped person (it is the admin's anchor); folders below it can, and a move's new parent must be in scope. |
| Playlists list | Only granted playlists. |
| Playlist by id (read, items, layout zone map, preview payload) | 404 when out of scope. |
| Playlist edit, items add, edit, duplicate, selection (including `paste`), bulk, reorder, item schedules, publish, discard | Allowed on a granted playlist as the role allows. Every content id added (single, bulk, paste) must be in scope or a platform template. A widget item, slide item or child playlist may be added only once those kinds are scoped (phase 3); until then refused with 403 `scope_restricted`. |
| Create or delete a playlist | Refused (a new playlist is in no grant, so its creator would lose it at once; a granted playlist is the admin's anchor). |
| Smart playlists | Rules select across the whole workspace, so a scoped person cannot change smart rules or call `/smart-preview`; they may view and publish a granted smart playlist. |
| Assign a playlist to a screen (`/:id/assign`) | Refused in phases 1 and 2: screens are not scoped. |
| Approvals, revisions | Phase 2. In phase 1 refused (403 `scope_restricted`), so a scoped editor in a workspace that requires review cannot publish yet; ship phase 2 before telling such a customer it works. |
| Everything else | Refused at the mount (below). |

## Enforcement design

Two layers. Neither alone is enough.

### Layer 1: the mount gate (fail closed)

A new `scopeGate(mountPath)` in a new `server/lib/resource-scope.js`, mounted next to `pageGate` and
`writeGate` in `withPageGate` (`server/server.js:2737`, used for every PUBLIC and tenancy JWT-only
router at `:2743` and `:2753`). For a scoped person (computed for the active workspace, like
`accessForReq`, `server/lib/page-access.js:234`) every mount that is **not** in `SCOPE_AWARE` answers
403 `{ code: 'scope_restricted' }`, **reads included**, because reads of screens, schedules, reports and
so on name playlists and content. The dashboard gets the matching pages as hidden in
`GET /api/auth/me` (`hidden_pages`, `server/routes/auth.js:1144`), so a scoped person only sees Content
and Playlists (plus personal pages).

`SCOPE_AWARE` in phase 1: `/api/content`, `/api/folders`, `/api/playlists`. In phase 2 add
`/api/approvals`, `/api/revisions`, `/api/library-folders`, `/api/content-requests`.

Mounts that are not in the api-surface lists need their own refusal, each with a test:

- the plugin routers `/api/plugins/<id>` (`server/lib/plugins/load.js:449`, mounted at
  `server/server.js:2779`): plugin code can read any table, so refuse for scoped people;
- the workspace import `POST /api/status/import` (`server/routes/status.js:1063`, mounted at app level
  `server/server.js:2909`): it writes every area, refuse (it already checks view-only areas itself);
- "Export my data" in `routes/status.js` (`GET /export`, `:657`): exports what the person created, which
  can include items made before they were scoped; restrict to in-scope rows or refuse;
- the dashboard socket (`server/ws/dashboardSocket.js`): a scoped person must not join the workspace
  room (`:204`, it carries screen status) and device commands (`:572`), remote control, talk and the
  terminal are refused, as `area_read_only` already does for Screens;
- `/api/devices/:id/screenshot` (`server/server.js:2066`) and the provisioning routes
  (`:3787`, `:3848`): refuse.

A test walks `PUBLIC_ROUTERS`, `JWT_ONLY_ROUTERS` (tenancy ones) and `AGENCY_ROUTERS`
(`server/config/api-surface.js`) and fails if a mount is neither aware nor refused, the same way
`server/test/page-access-readonly.test.js` makes every tenant mount classified. A new mount is refused
for scoped people by default.

Why not use page hiding alone: hidden pages gate only the APIs that belong to one page
(member-groups.md, "An API another visible page also uses is not gated"), so content and playlist ids
stay reachable through `/api/devices`, `/api/schedules`, `/api/assignments` and others. The scope gate
must refuse the whole mount.

### Layer 2: per-row checks inside the aware mounts

`server/lib/resource-scope.js` exports, all pure functions of `(db, req, workspaceId)`:

- `scopeFor(db, req, workspaceId)`: `null` (not scoped) or `{ folders: Set, playlists: Set }` with the
  folder subtree expanded. Memoised on `req` per workspace id.
- `contentInScope`, `folderInScope`, `playlistInScope` (row or id).
- `contentScopeSql(scope, alias)` and `playlistScopeSql(scope, alias)`: a bound `AND (...)` fragment,
  `AND 0` for an empty scope, `''` when not scoped. Every list query appends it.

**The scope is computed in the workspace of the row, never the header's.** A person scoped in wsA and
unrestricted in wsB who sends `X-Workspace-Id: wsB` with a wsA content id must still get 404. This is
the same trap `resourceWriteBlocked` (`server/lib/page-access.js:413`) closes for view only, with
`server/test/member-groups-readonly-xws.test.js`.

Wire it into the existing helpers first; each covers many routes:

| Helper | File | Covers |
| --- | --- | --- |
| `checkContentRead` | `server/routes/content.js:885` | every `GET /:id...` |
| `checkContentWrite` | `server/routes/content.js:896` | every by-id write |
| `contentWritable` | `server/routes/content.js:928` | batch delete, move, tags, tag rename |
| `contentVisible` | `server/routes/content.js:881` | referenced ids |
| `accessibleFolder` | `server/routes/folders.js:35` | folder by id, parent ids |
| `loadPlaylistAccess` | `server/routes/playlists.js:240` | every `/:id` route (`requirePlaylistRead`/`Write`/`Assign`) |
| `adminLockedFor` | `server/routes/playlists.js:288` | exported to assignments and revisions; check its callers |
| `requesterCanAccessContent` | `server/server.js:2107` | the logged-in path of the public file routes |

Then each list query and each handler that takes an id in its body. A second static test parses
`routes/content.js`, `routes/folders.js` and `routes/playlists.js` (as `scripts/scope-inventory.js`
does) and fails if a handler is not in a `SCOPE_HANDLERS` table with its classification
(`by-id`, `list`, `body-ids`, `refused`), so a handler added later cannot skip the check silently.

### What scoping cannot protect

- **Bytes by id.** `GET /api/content/:id/file` and its siblings (`server/server.js:2145` to `:2450`) serve
  any content that a playlist or widget references to anyone, without logging in
  (`isReferencedForPlayers`, `server/lib/content-reference.js`), because players fetch that way. A
  scoped person who already knows the id of an out-of-scope item in use can fetch its file. Scoping
  protects discovery (lists, search, names, metadata) and every change, not capability URLs. Say so in
  the user guide.
- **What a screen shows.** A scoped person standing in front of a screen sees it; nothing to do.
- **Earlier copies.** Data the person downloaded or exported before being scoped.

## API tokens, MCP and agency tokens

- **API tokens** run as the person who minted them (`server/middleware/apiToken.js:57`), and the gates
  run after `resolveTenancy`, so the scope follows the minter at request time in the token's bound
  workspace, as hidden and view-only pages do. A scope change applies at once to tokens minted before
  it. `tokenReadsWorkspace` (`server/middleware/apiToken.js:107`), the token path of the public file
  routes, must also apply the minter's scope.
- **MCP** (`server/routes/mcp.js:62`) calls the HTTP API with the caller's token (`fetch` at `:104`), so
  it inherits both layers. Its tools on scoped resources (`server/lib/mcp/tools.js`: `list_playlists`
  `:126`, `get_playlist` `:136`, `list_content` `:144`, `add_youtube_video` `:240`, `add_web_page` `:251`,
  `add_media_url` `:277`, `create_playlist` `:296`, `add_to_playlist` `:307`, `remove_from_playlist` `:330`,
  `publish_playlist` `:340`, `assign_playlist_to_display` `:350`, `assign_playlist_to_group` `:361`,
  `set_display_zone_playlist` `:371`, `set_group_zone_playlist` `:381`) need an end-to-end test through
  `/mcp` with a scoped minter's token. The screen, group, schedule and report tools must come back refused.
- **Agency tokens** (`/api/agency`, `server/routes/agency.js`) already confine a token to chosen playlists
  (`api_token_targets`) and a folder subtree (`upload_folder_id`). When a scoped person mints or edits one
  (`server/routes/tokens.js:77`, `:184`, `:212`), every target and the upload folder must be in their
  scope, and at request time (`agency.js:33`, `:42`, `:65`, `:73`, `:114`) the token's targets are
  intersected with the minter's current scope.

## Data model and migration

```sql
ALTER TABLE member_groups ADD COLUMN scope_mode TEXT NOT NULL DEFAULT 'all';   -- 'all' | 'limited'
CREATE TABLE IF NOT EXISTS member_group_scopes (
  group_id    TEXT NOT NULL REFERENCES member_groups(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('content_folder', 'playlist')),
  resource_id TEXT NOT NULL,
  added_by    TEXT,
  added_at    INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  PRIMARY KEY (group_id, kind, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_member_group_scopes_resource ON member_group_scopes(kind, resource_id);
```

- Default `'all'` for every existing group: no behaviour change on upgrade.
- No foreign key to `content_folders` or `playlists`: a deleted grant must leave the group `limited`
  (fail closed). Resolution joins the live rows **and their workspace** (`workspace_id = group.workspace_id`),
  so a stale or foreign id grants nothing. Saving validates that every id is in the group's workspace (400
  otherwise, like an unknown page id today).
- Classification, as for `member_groups`: `server/lib/trust/export-tables.js` (category `members`, scope
  via `group_id`), `server/lib/trust/import-tables.js` (an organisation import skips it with a reason; the
  ids would not match anyway), user deletion (cascades through the group), workspace deletion (cascades),
  mesh (not replicated, like `member_groups`). Check whether a scale-out replica serves dashboard reads
  for a copied workspace; if it does, the scope tables must be on the replica or those reads must go to the
  primary.
- Activity log events: `member_group_scope_changed` with the before and after lists.

## API

- `/api/member-groups` `POST` and `PUT` (`server/routes/member-groups.js`) take
  `scope: { mode: 'all' | 'limited', content_folders: [ids], playlists: [ids] }`; `GET` returns it with
  names, and with a flag on members whose role makes the scope not apply (admins).
- `GET /api/auth/me` returns `scope: null | { content_folders: [...], playlists: [...] }` for the active
  workspace, and `hidden_pages` includes every page whose mounts the scope gate refuses.
- Errors: out-of-scope id 404 (`content not found`, `playlist not found`, unchanged messages); refused mount
  403 `{ error, code: 'scope_restricted' }`; upload without a folder 403 `{ code: 'scope_folder_required' }`.

## Dashboard

- Members page, group editor: a "What they can reach" section, **All of the workspace** or **Only these
  folders and playlists**, with a folder picker (tree) and a playlist picker. A line names members the scope
  does not apply to (admins). i18n keys in `frontend/js/i18n/en.js`.
- Content: the tree's roots are the granted folders; "All content", "Recently added" and "Unused" count
  only in-scope items; the upload target defaults to the first granted folder; the root drop target is gone.
- Playlists: the list shows granted playlists; "New playlist", "Delete" and "Assign to screen" are hidden;
  the add-content picker browses only the scope; the smart rules editor is read only.
- Sidebar: only the pages the scope gate allows. The Simple view and the Manager app follow `hidden_pages`
  already (member-groups.md).
- A 403 `scope_restricted` shows "This is outside the folders and playlists you can reach."

## Path inventory

Every path below must be either scope aware (with a test) or refused by the mount gate (with a test).
"Refused" in phases 1 and 2 means the scope gate answers 403 for the whole mount; the handler list is
kept so phase 3 knows what to convert.

### Aware in phase 1

`server/routes/content.js` (all 34 handlers):

| Line | Route | Treatment |
| --- | --- | --- |
| 85 | `GET /` (list, search, envelope, focus) | list filter |
| 198 | `GET /library-summary` | count over scope (`lib/content-library.js` `summary`) |
| 211 | `POST /:id/bundle-preview` | by id (today checks workspace only; switch to `checkContentRead`) |
| 239 | `GET /folders` (legacy text folders) | list filter |
| 318 | `POST /` upload | target folder in scope |
| 455, 533, 554, 596, 669 | resumable uploads (create, offset, chunk, finalize, cancel) | folder at create and finalize |
| 691, 721, 795, 830 | `POST /remote`, `/youtube`, `/hls`, `/hold` | target folder in scope (`bodyFolder`, `:680`); `/hold` also takes a playlist id |
| 1090, 1116, 1259 | batch delete, move, tags | every id plus target folder |
| 1178, 1193 | tag usage, tag rename | over scope only |
| 1250, 1304, 1312, 1319, 1328, 1336, 1634, 1701 | by-id reads and retries | `checkContentRead` / `checkContentWrite` |
| 1345, 1559, 1595, 1642, 1673, 1689, 1709 | update, replace, subtitle, audio tracks, delete | `checkContentWrite`; `PUT /:id` also checks a new `folder_id` |

`server/routes/folders.js`: `GET /` `:56` (list filter), `POST /` `:65`, `PUT /:id` `:106`,
`DELETE /:id` `:158` (parent and anchor rules).

`server/routes/playlists.js` (all 21 handlers): `GET /` `:1509` (list filter), `POST /` `:1541`
(refused), `POST /smart-preview` `:1590` (refused), `GET /:id` `:1795`, `/layout-zone-map` `:1805`,
`/preview-payload` `:1879`, `PUT /:id` `:1884` (smart rules refused), `POST /:id/publish` `:2083`,
`/discard` `:2158`, `DELETE /:id` `:2288` (refused), `GET /:id/items` `:2435`, item schedules `:2494`,
`:2501`, `POST /:id/items` `:2527` (content id in scope; widget and child refused), `PUT` item `:2698`
(new content id), `DELETE` item `:2871`, duplicate `:2886`, selection `:2958` (`paste` carries content
ids), bulk `:3267` (every content id), reorder `:3381`, `POST /:id/assign` `:3441` (refused).

Public content routes in `server/server.js`: `requesterCanAccessContent` `:2107` (JWT and token paths) used
by `/api/content/:id/file` `:2145`, `/sssp3-fit` `:2214`, `/bundle-preview/:token` `:2255`, `/bundle` `:2285`,
`/thumbnail` `:2367`, `/variant` `:2402`, `/image-as-video` `:2425`, `/poster` `:2450`. The
player-reference path stays (see "What scoping cannot protect").

### Aware in phase 2

- `server/routes/approvals.js`: queue `:54` and mine `:59` (filter by item kind and id; the list comes from
  `lib/approvals.js` `queue`), submit `:65`, get `:157`, withdraw `:208`, approve `:221`, request changes `:251`,
  publish `:271` (item in scope; other kinds refused).
- `server/routes/revisions.js`: `:39`, `:54`, `:61`, `:78`, `:103`, restore `:133`, publish draft `:167`,
  discard draft `:182` (types `content` and `playlist` by id; others refused).
- `server/routes/library-folders.js`: `GET /:kind` `:57` (`lib/library-folders.js` `snapshot` lists every
  playlist's placement; filter to granted ids), folders `:63`, `:81`, `:119`, move `:137` (every id in scope).
- `server/routes/content-requests.js`: options `:47` (lists playlists and folders as destinations), approve
  `:122`, publish `:133` (destination in scope).
- `server/routes/tokens.js` `:46`, `:77`, `:184`, `:212` and `server/routes/agency.js` (see above).

### Refused by the mount gate (phases 1 and 2)

Each of these reads or writes a scoped resource or names one; converting any of them later needs the
same per-row work. Full list with lines: run `node scripts/scope-inventory.js`; at `02388cd5` it reports:

- Screens and placement: `devices.js` (`:221`, `:472`, `:896`, `:925`, `:972`, `:1002`, `:1031`),
  `device-groups.js` (`:164`, `:306`, `:423`, `:467`, `:537`, `:638`), `assignments.js` (`:139`, `:160`,
  `:413`, `:504`, `:532`, `:578`), `video-walls.js` (`:137`, `:144`, `:205`, `:307`, `:341`, `:494`),
  `schedules.js` (`:319`, `:500`, `:662`, `:844`), `kiosk.js:373`, `mixer.js` (`:49`, `:111`, `:127`),
  `stream-out.js` (`:120`, `:206`, `:348`, `:480`, `:610`), `experiments.js` (`:70`, `:87`, `:171`),
  `cap-feeds.js` (`:127`, `:154`), `zapier.js` (`:142`, `:225`, `:240`), `diagnostics.js:70`,
  `embedded.js` (`:1199`, `:1336`), `player-raster.js:301`.
- Authoring that references content: `slide-decks.js` (`:131` to `:376`, 7 handlers), `signs.js:85`,
  `widgets.js` (`:423`, `:1079`), `layouts.js:373`, `brand-kit.js:41`, `ai.js` (`:494`, `:1022`, `:1223`,
  `:1414`), `ai-hosted.js:87`, `ai-private.js:230`, `accessibility.js` (`:125`, `:169`, `:188`),
  `templates.js:137`.
- Imports into the library: `canva.js` (`:221`, `:257`, `:278`, `:294`), `m365.js` (`:215`, `:233`, `:265`),
  `stock-media.js:83`, `onvif.js` (`:183`, `:208`, `:259`), `storage-profiles.js:400`, `migrate.js:125`,
  `media.js:230`.
- Head office: `corporate.js` (13 handlers, `:94` to `:781`), `corporate-slots.js` (11 handlers, `:151` to
  `:626`).
- Reporting: `reports.js` (`:51`, `:264`), `activity.js:9`.
- Not member reachable (platform or mesh; listed for completeness): `admin.js` (`:383`, `:1046`),
  `mesh.js` (`:922`, `:1002`, `:1094`), `mesh-enroll.js` (`:474`, `:1373`), `status.js:201` (platform backup).

### Paths that reach these tables only through a lib function

The script cannot see these; they are listed by hand: `lib/content-library.js` (`summary`, `usageFor`),
`lib/library-folders.js` (`snapshot`), `lib/smart-playlist.js` (`folderSetsFor` and the preview),
`lib/approvals.js` (`queue`), `lib/content-requests.js`, `lib/devices-playing.js`, the dashboard socket.
Before building, run `get_impact_radius` on each scoped table's readers to look for more.

## Test plan

Unit (`server/test/resource-scope.test.js`): not scoped by default; one limited group; two limited groups
(union); a limited and an all group (still limited); admin, org admin and platform staff never scoped;
subtree expansion and a folder moved out; a deleted grant leaves an empty scope; a grant id from another
workspace grants nothing; the SQL fragments for empty, unscoped and scoped.

Classification (static): every tenant and agency mount is aware or refused; every handler in the aware
routers is in `SCOPE_HANDLERS`.

End to end (`server/test/scoped-roles-e2e.test.js`), a workspace with folders Lobby (with a subfolder),
Cafe and root content, playlists Lobby and Cafe, and a scoped editor (Lobby folder, Lobby playlist), a
scoped viewer, an unscoped editor and an admin. For the scoped editor:

- list, search by name, by `#tag`, with `envelope=1`, `focus_id` of an out-of-scope item, `library-summary`,
  `/folders`, `/tags/usage`: only Lobby items and counts;
- `GET` by id of a Cafe and a root item: 404, same body as an unknown id; every by-id route in the table;
- batch delete, move, tags with one out-of-scope id: refused, nothing changed; move into Cafe: refused;
- upload to root: 403 `scope_folder_required`; to the Lobby subfolder: 201;
- folder tree; create under Cafe; rename or delete the Lobby anchor; move a subfolder to root: refused;
- playlists list; Cafe playlist by id, items, publish: 404; Lobby: allowed; add a Cafe content id, paste it,
  bulk it: refused; add a widget: refused; create, delete, assign, smart rules, smart preview: refused;
- every refused mount: `GET /api/devices`, `/api/schedules`, `/api/reports/plays`, `/api/activity`,
  `/api/slide-decks`, `/api/plugins/<id>`, `POST /api/status/import`: 403 `scope_restricted`;
- the public file routes with the editor's JWT for a Cafe item that no playlist references: 404;
- `X-Workspace-Id` of another workspace where the editor is unrestricted, with a Lobby workspace's Cafe id: 404;
- the same matrix with an API token minted by the editor (read and write scopes), including a scope change
  after minting; through `/mcp` with that token (`list_content`, `list_playlists`, `get_playlist`,
  `add_to_playlist`, `publish_playlist`, `list_displays`); an agency token minted by the editor;
- the dashboard socket: no workspace room, device command refused;
- the scoped viewer: reads as above, every write 403 `Read-only access`;
- the unscoped editor and the admin: every result unchanged from today (the regression half).

Phase 2 adds approvals (queue filtered, submit, publish, decide), revisions (restore of a Cafe playlist
404), library folders and content requests to the same file.

## Phases

1. Data model, `lib/resource-scope.js`, the mount gate with its classification test, content, folders and
   playlists aware, public file routes, tokens and MCP tests, the group editor and `auth/me`. Ship to alpha
   only with the whole phase-1 test matrix green.
2. Approvals, revisions, library folders, content requests, agency targets.
3. Further kinds (slide decks, widgets, layouts, then screens and screen groups), each converting its
   refused mounts to aware ones.

## Risks

- **A missed path is a data leak or a privilege escalation.** The mount gate makes a miss fail closed in
  every mount except the aware ones; inside those, the handler classification test is the guard. Keep both
  tests strict; never add an aware mount without its handlers classified.
- **Header workspace vs row workspace** (see above). Test it on every aware route family.
- **Smart playlists** select by rules across the workspace; that is why their rules are refused.
- **Nested playlists and items** can show names of out-of-scope content inside an in-scope playlist. This
  is by design (the admin put it there), and says nothing about content not in that playlist.
- **Content bytes are capability URLs** for referenced content; document it.
- **Performance:** the subtree query per request; memoise per request and keep the index on `parent_id`.
- **Scale-out replicas** must see the scope tables, or proxy scoped people's requests to the primary.
- **Teams redesign** (the Teams API is disabled): the issue plans scopes together with it. If Teams become
  the unit, the scope moves from `member_groups` to teams; keep the resolution in `lib/resource-scope.js` so
  only `scopeFor` changes.
