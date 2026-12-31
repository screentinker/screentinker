# Scoped roles: limiting a member to some folders, playlists, slide decks and screens (#1192)

**Status: phase 1, reviews, slide decks and screens are built.** A member group can limit its members to some content
folders, playlists, slide decks and screens of a workspace: "the info desk can edit the Lobby playlist and the Lobby folder, and nothing
else". This is the last part of #1153 (member groups, [member-groups.md](member-groups.md)).

Code: `server/lib/resource-scope.js` (the rules, the router classification, the gate),
`server/lib/tenancy.js` (`reachableContext`), the per-row checks in `server/routes/content.js`,
`server/routes/folders.js`, `server/routes/playlists.js`, `server/routes/slide-decks.js` and `server/routes/my-screens.js`, `server/routes/member-groups.js` (the API),
`frontend/js/components/member-groups.js` (the editor). Tests: `server/test/resource-scope.test.js`,
`server/test/scoped-roles-e2e.test.js`, `server/test/scoped-roles-classification.test.js`,
`server/test/scoped-roles-bypass.test.js` (the review's bypasses, and the source audits below),
`server/test/scoped-roles-replica.test.js` (scale-out replicas), `server/test/scoped-roles-inprocess.test.js`
(the file replace race, Canva syncs, the cost of a batch delete).
User guide: [Users and roles](../frontend/guides/digital-signage-users-roles.html#scoped).

## What a scope is

- A member group has a scope: **All of the workspace** (`scope_mode = 'all'`, the default and what
  every existing group has, so nothing changes on upgrade) or **Only what is ticked below**
  (`'limited'`), with a list of content folders, one of playlists, one of slide decks and one of screens.
- A person is **scoped** in a workspace when at least one group that applies to them there (their own
  groups and everyone-groups) is limited. They reach the **union** of the grants of those groups. A
  group left on "All of the workspace" grants nothing and does **not** lift a limit another group sets
  (otherwise any group that only hides pages would undo every scope, because "all" is the default).
- **Never scoped:** workspace admins, owners and admins of the workspace's organization (even when they
  are also a direct member), platform staff. A limited group may list them; the editor names them as
  "not limited". Editors and viewers can be scoped; a scoped viewer stays read only inside the scope.
- **Fail closed.** A limited group with no grants reaches nothing. `member_group_scopes` has no foreign
  key to the folder, playlist, deck or screen, so deleting a granted one removes it from the scope and
  never lifts the limit. A grant of another workspace's id grants nothing (the resolver joins the live
  rows of the group's own workspace).
- **A folder grant covers its subtree**, resolved on each request. A folder moved out of a granted
  folder leaves the scope at once. Content at the root (`folder_id IS NULL`) is never in a scope; the old
  text `content.folder` field is ignored. Platform template content (`workspace_id IS NULL`) stays
  readable, as for everyone.
- **A playlist grant** is the playlist and its items. Items of a granted playlist are shown as items
  (including content outside the person's folders that an admin put there, and nested playlists as
  references); opening that content in the library, or the nested playlist, needs its own grant.
  Playlists are granted by id, not by playlist library folder (filing into a library folder is open to
  every editor, so it must not widen anyone's reach).
- **A slide deck grant** is the deck: its slides, its versions and publishing it. Publishing makes or
  updates the deck's own playlist, but does not grant that playlist: to put it on a screen or edit it
  as a playlist is somebody else's job unless it is granted too. Granted by id, not by library folder.
- **A screen grant** is one thing: choosing which of the person's own playlists that screen plays. It
  gives no settings, commands, pictures, schedules or reports. Screens are granted one by one, not by
  screen group, because every editor may put a screen into a group.

## Rules for a scoped person

| Action | Rule |
| --- | --- |
| Content list, search (`q`, `#tag`), filters, sort, paging, `envelope=1`, `focus_id` | Only content in the expanded folder set, plus platform templates. `total` and `focus_id` paging count the same set. |
| `library-summary`, legacy `/content/folders` | Counted over the same set. |
| Any `/api/content/:id...` route (get, usage, copies, audio tracks, locations, bundle preview, update, replace, subtitle, retries, delete) | Out of scope answers **404 exactly like an unknown id**. `usage` names only granted playlists (`elsewhere.other_playlists` counts the rest). |
| Upload (single, resumable, finalize), remote, YouTube, HLS, hold | Only into an in-scope folder: no folder (the root) or another folder answers 403 `scope_folder_required`. The library defaults its destination to the first granted folder. |
| Batch delete, move, tags | Every id must be in scope, or the whole batch is refused before any change. A move (and `PUT /:id` `folder_id`) must land in an in-scope folder. |
| Smart playlists they cannot reach | Anything that would put an item into, or take it out of, a smart playlist that is not granted to them (its draft or released rules, fallbacks included, now or later) is refused with 403 `scope_smart_playlist`, naming no playlist: `PUT /api/content/:id` (tags, meta, name, type, folder, expiry and "Show expired" restore), batch tags, batch move, `PUT /api/content/:id/replace` (new bytes can change the type and the capture date), `PUT /api/folders/:id` moving a folder (folder rules match subtrees, so every item below it is checked with the tree as it would be after the move), and adding NEW content: upload, resumable upload (checked at finalize, the session is discarded), remote, YouTube, live stream, hold. Nothing is kept on refusal. A date rule counts as matching (fail closed). Renaming (or anything else a playlist's sort reads: the name for "name", the upload time for "newest" and "oldest") an item the playlist selects counts too: it reorders the playlist and, with a limit, can push another item out. A file replace is judged again on the row as it is after the new bytes were measured and stored, in the same step as the write, so an edit made meanwhile cannot slip past it. A Canva sync of a link made before its owner was limited is judged for that owner. Every one of these is judged in both views of the item, and refused if either changes: the live row (what smart playlists select now), and, where a review draft is pending or the change writes one, the row as that draft would make it once an admin publishes it. So a pending type draft cannot hide a live tag change, and a live change cannot slip past a pending draft (batch tags and moves included). An admin's publish of a draft is not judged again: a scoped person's draft only holds changes that passed. The check is `lib/smart-playlist.js` `ungrantedContentChange`, the only way other modules reach it. So a limited editor can upload freely only where no smart playlist outside their reach would pick the upload up: where limited groups exist, give each smart playlist a folder rule. |
| Delete (single and batch) | Refused with 409 `scope_content_in_use`, naming nothing, when something they cannot reach uses the item, because the delete would remove, clear or leave dangling every such use: a playlist that is not granted (as an item, in its published version or composition, which hold what nested and smart playlists put there, or by its smart rules), a screen's schedule, assignment or standby image, saved screen settings, a video wall, a corporate slot's fallback, a stream output (its sound bed or pads), the brand kit, a widget or slide (draft included), a slide deck, a cloud folder sync, a data source, a content request. `lib/resource-scope.js` `CONTENT_REFERENCES` classifies every column of the schema that holds a content id, and `server/test/scoped-roles-bypass.test.js` fails on a new one that is not classified. Corporate compositions are not checked: they are rebuilt from the published versions above. A batch is refused as a whole before anything is deleted, and is judged in a fixed number of statements however many items it holds (`lib/resource-scope.js` `contentUsedOutside`). Content only granted playlists use is deleted as before. |
| Tag rename | Refused (403 `scope_restricted`): it rewrites every item and the smart rules of the workspace. Tag usage names only granted playlists. |
| Folder tree | The granted folders (the anchors) are returned as roots (`parent_id: null`, `scope_root: true`) with their subtrees. Create only under an in-scope folder; rename, move or delete folders below the anchors; never the anchors themselves, never to the root. Delete only an empty subtree: content in it (trashed included) answers 409 `scope_folder_not_empty` (deleting would move it to the root, outside every scope), and a subtree holding a folder any group is limited to answers 403 `scope_restricted`. |
| Playlists list | Only granted playlists. |
| Playlist by id (read, items, layout zone map, preview payload, item schedules) | Out of scope answers 404 like an unknown id. On a granted playlist: the preview payload is refused (403 `scope_restricted`) when the playlist holds a nested playlist, layout item or slot (the preview plays what they hold, flattened); the layout zone map for another `layout_id` is refused (layouts are not a scoped kind). |
| Playlist writes (rename, description, playback order, background, default zone; items add, edit, duplicate, selection incl. `paste`, bulk, reorder; discard; publish) | Allowed on a granted playlist as the role allows. Every content id in the body must be in scope (404 otherwise). Refused with 403 `scope_restricted`: smart rules, the playlist's layout, widget, slide, nested playlist, layout and slot items, layout zone sources; a `zone_id` or `default_zone_id` that is not a zone of a granted playlist's layout or a zone an item of a granted playlist sits in (unknown zones answer the same); duplicating a widget, nested, layout or slot item, or an item of content outside their folders. |
| A content id of workspace A in a body for a playlist of workspace B | 404 like an unknown id when they are scoped in A, in scope or not (`lib/tenancy.js` `foreignWorkspaceReachable`); never "not in this playlist's workspace". The same for nested playlists, zone sources and layouts. |
| Slide deck list and deck by id | Only granted decks; any other answers 404 like an unknown id, on every route. |
| Slide deck save, and preview of an unsaved deck | The editor sends the whole document, so what was in it already stays allowed (an admin put it there). Anything new must be theirs: a new content id outside their folders answers 404 (`Content not found`); a new data source tag (`{{ds:...}}`) and a slide naming a widget that is not this deck's own are refused (403 `scope_restricted`). Every string of the document is looked at, not a list of known fields (`deckDocRefusal`). The widget rule is what keeps a publish from writing over another deck's slide on its screens. |
| Slide deck publish | Allowed as the role allows. Refused with 403 `scope_deck_playlist` when the deck's playlist is not granted and holds unpublished changes: the publish would release somebody else's unfinished work. |
| Slide deck create, duplicate, delete | Refused (403 `scope_restricted`): a new deck would be in nobody's scope. |
| Screens (`/api/my-screens`) | `GET` lists the granted screens: id, name, online or not, whether a video wall, head office or a schedule decides what plays, and the playlist by name only when it is theirs (otherwise just that it is another one). `PUT /:id/playlist` sets a granted playlist on a granted screen, as assigning does for everyone else. Another screen or playlist answers 404 like an unknown id. A video wall panel (409 `scope_screen_wall`) and a screen head office drives (409 `scope_screen_mandated`) are refused. |
| `/api/devices` and everything else about screens | Refused (403 `scope_restricted`). `/api/my-screens` exists so that the thirty-odd routes of `/api/devices` (commands, remote control, addresses, moves) can stay shut. A person who is not limited gets 404 there. |
| Create or delete a playlist, `POST /api/playlists/:id/assign`, smart preview | Refused (403 `scope_restricted`). |
| Reviews (`/api/approvals`) | Submit, follow, withdraw, and publish once approved, for content in the folder set, granted playlists and granted decks. Any other submission (another kind, a request from outside, an item outside the scope) answers 404 and is in no list. They are never a reviewer, so approving and asking for changes are refused (403 `not_reviewer`). The settings leave out the reviewers and members, the counts cover the scope, and neither screen ids nor the pool of an "On this day" playlist are sent. |
| Version history (`/api/revisions`) | List, look at, compare and preview versions of the same items; publish or discard a content draft. Restoring is refused (403 `scope_restricted`): an old version can hold items, a layout or rules outside the scope. An old version shows the item as it was, including playlist items an admin has since taken out. |
| Publishing or discarding a content draft that is not all theirs | Refused with 403 `scope_smart_playlist` when it would change what an ungranted smart playlist picks: the draft can be an admin's restore, or the rules can have changed since the edit. |
| Every other API | 403 `scope_restricted`, reads included (see "Routers"). |
| `GET /api/status/export` (Export my data) | Refused while the person is scoped in any workspace: it would export items they created that are now outside their scope. |
| `POST /api/status/import` | Refused in a workspace where they are scoped. |
| Dashboard socket | They do not join the workspace's room; watching, screenshots, commands, remote control, talk and the terminal are refused (stopping a session they started is not). Screen share room control is refused too. A role change that makes them limited (a workspace admin demoted, an organization admin demoted, SCIM, the platform admin pages) takes their open dashboards out of the room at once, like a group change does. |
| Head office (corporate) | A person scoped in the organization's HQ workspace is not a corporate author and cannot read head office's playlists, slots, mandates or reports, whichever workspace `X-Workspace-Id` names (`lib/corporate/actor.js`, `routes/corporate.js` `canReadHq`). That includes a corporate playlist that is granted to them: they see it in the playlist editor but cannot change it (the corporate guard needs an author). What head office mandates into another workspace's screens stays as it is for that workspace. |
| Organization overview (`/api/organizations/overview`) | Leaves out every workspace where they are scoped, with its screens; its "more screens" route answers 404. |
| `/api/workspaces/:id/members`, `/api/workspaces/:id/talk` | 403 `scope_restricted` in a workspace where they are scoped (leaving it stays theirs). |
| Agency token they minted earlier | `PUT /api/tokens/:id/targets` and `/upload-folder` refuse 403 `scope_restricted` when they are scoped in the token's bound workspace, before any id is looked at. |
| Mail and background work | Not a reviewer while scoped (`lib/approvals.js`), no freshness digest for that workspace, no content request mails; a Canva link of theirs syncs only content in their folders, and a cloud folder sync they set up is paused. |

`GET /api/auth/me` returns `scope: null | { content_folders: [{ id, name }], playlists: [{ id, name }], slide_decks: [{ id, name }], screens: [{ id, name }] }`
for the active workspace, and its `hidden_pages` include every core page but Content, Playlists, Reviews, Slides (with a deck granted) and Screens (with a screen granted), so
the sidebar, the Simple view and the Manager app show only those.

The dashboard reads that `scope` (never a refusal) and does not offer what is always refused
(`frontend/js/lib/scope-limits.js`): New Playlist, Delete Playlist, Add layout, the Layout select,
smart rules editing, the lock and slot buttons; New deck, Duplicate and Delete on a deck, and the sign, AI setup and translation pages; the content picker's widget, playlist and kiosk tabs;
the camera, HDMI, document folder, stock, Canva and "From another signage system" sources; the
first-screen checklist; playlist library folders; version history and Canva sync on an item; renaming
or deleting a granted folder and new folders at the root; and in the Simple view, Add a screen, Change
what a screen shows, Share, Make a sign, news, requests and imports. Those addresses open the home
page instead. The server refuses all of them whatever the dashboard shows.

## Enforcement

Two layers, and neither alone is enough.

### Layer 1: every router is classified, and only seven let a scoped person in

`ROUTERS` in `lib/resource-scope.js` classifies every router of `server/config/api-surface.js`:

- **aware**: `/api/content`, `/api/folders`, `/api/playlists`, `/api/approvals`, `/api/revisions`, `/api/slide-decks`, `/api/my-screens`. Every handler filters by scope (layer 2).
- **refused**: every other tenant and agency router. `scopeGate` answers a person scoped in the
  request's workspace 403 `{ code: 'scope_restricted' }`, **reads included**, because their reads name
  playlists and content (screen detail, schedules, reports, activity...).
- **untenanted**: `/api/workspaces`, `/api/admin`, `/api/admin/ota-rollouts`, `/api/admin/diagnostics`,
  mounted without `resolveTenancy`; they target a workspace by id and check the role inside.

`server.js` mounts `scopeGate` on every PUBLIC and tenancy JWT router (`withPageGate`, before the page
gates), on the agency router, on the inline screenshot, web player and pairing routes, and
`lib/plugins/load.js` on every plugin router (plugin code can read any table). `APP_ROUTES` classifies
every other app-level route of `server.js` (account, device or public-by-key routes, `/mcp`, the content
file routes, status export and import).

**The row's workspace, not the header's.** `lib/tenancy.js` `reachableContext` (behind
`resourceAccess` and `workspaceReachable`) answers null for a person scoped in the ROW's workspace on any
router that is not aware, or on a request that never passed the gate (an inline route, a lib call with a
hand-made request): fail closed. So a person scoped in A and free in their own workspace B cannot read
A's screen or content by sending B in `X-Workspace-Id`.

### Layer 2: per-row checks in the aware routers

`lib/resource-scope.js` `scopeFor(db, req, workspaceId)` (memoised per request) and the row predicates
are wired into the helpers every by-id route goes through, always with the row's own workspace:

| Helper | Covers |
| --- | --- |
| `checkContentRead`, `checkContentWrite`, `contentWritable`, `contentVisible` (`routes/content.js`) | every `/:id` route and every batch |
| `scopedFolderRefused`, `bodyFolder` (`routes/content.js`) | every way of adding content |
| `accessibleFolder` (`routes/folders.js`) | folder by id and parent ids |
| `loadPlaylistAccess` + `scopedBodyRefusal` (`routes/playlists.js`) | every `/:id` route |
| `reviewItemAllowed`, `submissionSql`, `draftChangesUngranted` (`lib/resource-scope.js`) | every review and version history route |
| `requesterCanAccessContent` (`server.js`) | the signed-in and token paths of the content file routes |

Every list query appends `contentSql` / `playlistSql` / `folderSql` (bound through `json_each`, so the
number of grants never meets SQLite's variable limit).

### The tests that keep it that way

`server/test/scoped-roles-classification.test.js`:

1. every `api-surface` router is in `ROUTERS` with a reason, and only the five are aware;
2. `server.js` and the plugin loader mount the gate, and `tenancy.js` has the row hook;
3. every app-level `/api` route of `server.js` resolves to a classification, and an inline route on a
   refused router is a limiter in front of it or mounts the gate itself;
4. every handler `server/scripts/scope-inventory.js` lists (the routes that touch content, folders,
   playlists, items, library folders or slide decks) belongs to a classified router;
5. every handler of the aware routers is in `SCOPE_HANDLERS` with the check its body uses.

A new router, inline route or aware handler therefore fails CI until someone says what keeps it inside
the scope.

## API tokens, MCP, agency tokens

- An **API token** runs as the person who minted it, so the scope follows the minter at request time,
  in the token's bound workspace. A scope change applies at once to tokens minted before it. The token
  path of the content file routes (`middleware/apiToken.js` `tokenReadsWorkspace`) applies the minter's
  scope too. `/api/tokens` itself is refused to scoped people (its targets name playlists and folders),
  so they cannot mint new tokens in phase 1.
- **MCP** (`/mcp`) calls the HTTP API with the caller's token, so both layers apply: `list_content`,
  `list_playlists`, `get_playlist`, `add_to_playlist`, `publish_playlist` stay in the scope, and the
  screen, schedule and report tools come back refused.
- **Agency tokens** of a scoped person: `/api/agency` is refused (phase 2 intersects their targets with
  the scope).

## Data, migration, replication

```sql
ALTER TABLE member_groups ADD COLUMN scope_mode TEXT NOT NULL DEFAULT 'all';   -- 'all' | 'limited'
CREATE TABLE member_group_scopes (
  group_id TEXT NOT NULL REFERENCES member_groups(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('content_folder', 'playlist', 'slide_deck', 'screen')),
  resource_id TEXT NOT NULL,             -- no foreign key on purpose: fail closed
  added_by TEXT, added_at INTEGER,
  PRIMARY KEY (group_id, kind, resource_id)
);
```

- Migration `#1192 scoped roles` in `server/db/database.js`; additive, default `'all'`. `#1192 scoped slide decks and screens`
  rebuilds the table once for the two later kinds (SQLite cannot change a CHECK), keeping its rows.
- Trust export: category `members` (`lib/trust/export-tables.js`). An organization import skips it like
  the groups themselves (`lib/trust/import-tables.js`); a whole-server restore restores it.
- A replica applying copied member groups, group members, scopes, memberships or users re-applies the
  scopes to the dashboards open on it (`lib/mesh/replica.js` `applyBatch`, `scopeWorkspacesOf`), as a
  change through the API does on the primary.
- Deleting a group, or its workspace, deletes its scope rows (foreign key cascade). A person removed from
  a workspace leaves its groups (`lib/user-deletion.js`), and so its scope.
- **Scale-out replicas** answer reads of a copied workspace themselves, so `member_groups`,
  `member_group_members` and `member_group_scopes` are now replicated (`lib/mesh/replication.js`
  TABLES). This also makes hidden pages apply to reads on a replica, which they did not before. Writes
  go to the primary as before.
- Activity log: `member_group_scope_changed` with the scope before and after.

## API

`/api/member-groups` (workspace admins): `POST` and `PUT /:id` take
`scope: { mode: 'all' | 'limited', content_folders: [ids], playlists: [ids], slide_decks: [ids], screens: [ids] }` (ids of this workspace,
400 otherwise; at most 500). `GET` returns each group's `scope` with names and `not_limited` (the admins
it does not limit), and `scope_options` (the workspace's folders, playlists, slide decks and screens for the pickers).

Errors: an out-of-scope id answers 404 with the route's usual not-found body; a refused router or action
403 `{ error, code: 'scope_restricted' }`; content outside the folders 403 `{ code: 'scope_folder_required' }`;
a change a smart playlist outside the scope would see 403 `{ code: 'scope_smart_playlist' }`; deleting content a playlist outside the scope uses 409 `{ code: 'scope_content_in_use' }`; deleting a non-empty folder 409 `{ code: 'scope_folder_not_empty' }`.

## What scoping does not protect

- **Files by link.** `GET /api/content/:id/file` and its siblings serve content a playlist or widget
  uses, and `/media/proxy/:id` the remote image of any content item, to anyone who has the id, without
  signing in, because screens fetch them that way. A scoped person who already knows such an id can fetch its file. Scoping protects discovery
  (lists, search, names, metadata) and every change, not capability links.
- **Counts.** "Used in 3 playlists" counts every playlist; names are only shown for granted ones.
- **Media files by name.** `/uploads/content/<filepath>` serves the stored file to anyone who has its
  name, without signing in, because every player builds that URL. The names are random; a scoped person
  learns only the names of content in their scope (and of items of a granted playlist).
- **That a hidden rule exists.** A refusal (`scope_smart_playlist`, `scope_content_in_use`) names no
  playlist and no item, but it does tell a scoped editor that some playlist outside their reach uses
  this item, or that some smart rule matches the tag, name or type they tried. Trying values one by one
  can reveal a tag or name fragment a rule looks for. That is inherent in refusing the change.
- **The cost of a broad smart rule.** One smart playlist with a workspace-wide rule ("type is image",
  "not in folder X", "name contains .") picks up everything a limited editor could add or touch, so
  their uploads, edits and deletes in their own folders are refused while it exists. Where limited
  groups exist, give every smart playlist an "In folder" rule; the playlist editor warns about a smart
  playlist without one in such a workspace.
- **Proof of play history.** Deleting content keeps its play logs but clears their link to the item
  (`play_logs.content_id` is set to null), as for anyone's delete: the reports still count the plays,
  without the item's name.
- **Some stored documents are not scanned** when deciding whether deleted content is in use: sign
  translations (`sign_translations.doc`) and the manifests of installed templates
  (`templates_installed.manifest_json`). The slide decks and widgets made from them are scanned; these
  are copies kept for translation and for template updates.
- What a screen shows, and data the person downloaded before being scoped.

## Audited paths

The router gate and `reachableContext` cover requests on a router. What they do not see is code that
asks "is this person a member of that workspace" by itself. `server/test/scoped-roles-bypass.test.js`
lists every such call (`accessContext(`, `canAccessWorkspace(`, `accessibleWorkspaceIds(`,
`membershipOf(`, `orgMembershipOf(`, `firstAccessibleWorkspace(`, a raw `FROM` or `JOIN
workspace_members`) per file, with why a scoped person gets nothing from it, and fails on a new one. The ones that needed a fix (#1192 review):

- `routes/corporate.js` `canReadHq` and `lib/corporate/actor.js` `SETS_SQL`: HQ membership without the
  scope. Now a person scoped in HQ is neither an HQ reader nor an author.
- `routes/org-overview.js`: `accessibleWorkspaceIds` and `canAccessWorkspace`. Scoped workspaces left out.
- `routes/tokens.js`: the token's bound workspace checked with `accessContext`. Scope checked too.
- `routes/workspaces.js` members list and talk: `canAccessWorkspace`. Refused when scoped.
- `lib/approvals.js`, `services/freshness-digest.js`, `lib/content-requests.js`, `lib/canva.js`,
  `lib/cloud-folders.js`: membership roles read without the scope. Each now leaves out or stops for a
  scoped person.
- `lib/content-signing.js` (the signer's browser check): `editor()` applies role and scope to every row, so a scoped or
  view-only person is not shown, and cannot vouch for, what they may not change.
- Cross-workspace references on the aware playlists router (`routes/playlists.js`,
  `lib/playlist-nesting.js`, `lib/campaign.js`, `lib/playlist-layout.js`): `foreignWorkspaceReachable`.

Every route handler or function that inserts, deletes or changes the role of a `workspace_members` or
`organization_members` row (`routes/workspaces.js`, `routes/admin.js`, `routes/org-ownership.js`,
`routes/auth.js` invite acceptance and SSO join, `lib/scim/provision.js`) calls `lib/resource-scope.js`
`membershipChanged(userId)`, which takes the person's sockets out of every workspace room where they are
now limited (`ws/dashboardSocket.js` `applyUserScopes`). The same test judges each handler on its own
and fails on a new writer that does not, unless it is listed with a reason (new accounts, new
organizations and workspaces whose creator is their admin, restores and imports).

## Phase 2 and later

1. ~~Reviews and version history~~: built (see the rules above). Still refused: reviewing, and restoring a version.
2. Playlist library folders (`/api/library-folders/playlist` snapshot filtered), content requests
   (destinations in scope), agency tokens (targets intersected with the scope), minting tokens.
3. Export my data filtered by scope instead of refused.
4. Further kinds: ~~slide decks~~ and ~~screens~~ (built), widgets, layouts, screen groups, each converting its refused router to an aware one with its handlers
   in `SCOPE_HANDLERS`.

Refresh the inventory with `node scripts/scope-inventory.js` (in `server/`; `--summary`, `--mounts`).
