# Member groups: hidden and view-only pages

The first part of #1153 (custom workspace roles). Code: `server/lib/page-access.js` (the rules),
`server/routes/member-groups.js` (`/api/member-groups`), `frontend/js/components/member-groups.js`
(the card on the Members page), `frontend/js/lib/hidden-pages.js` (the sidebar and the route guard).
Tests: `server/test/page-access.test.js`, `server/test/member-groups-e2e.test.js`, and for view only
`server/test/page-access-readonly.test.js`, `server/test/member-groups-readonly-e2e.test.js`.

## What a group is

A workspace admin makes a group with a name, who it applies to (chosen members, or everyone in the
workspace, including people added later), and the pages it hides. A person's hidden pages are the
union of every group that applies to them in the active workspace, plus the pages the instance hides
for everyone (`ST_HIDE_*`). Someone in several groups sees only what none of them hides.

- Only workspace admins (and org owners and admins) can read and change groups.
- Workspace admins always keep **Members** and **Settings**, even when an everyone-group hides them,
  so whoever can change the groups can always reach them. Platform staff are never limited.
- Someone removed from the workspace is taken out of its groups.

## Page ids

| Kind | Id | Notes |
| --- | --- | --- |
| A dashboard page | its nav id, e.g. `content`, `os-updates`, `dashboard` (the Screens home) | `CORE_PAGES` in `lib/page-access.js`. Platform, billing, help and personal pages cannot be hidden. |
| One plugin page | `plugin:<pluginId>/<pageId>` | |
| Every page of a plugin | `plugin:<pluginId>/*` | Also covers pages the plugin adds later. |

Plugin page ids are checked by **shape only**, never against the plugins installed now. A group can name
a page of a plugin that is not installed yet, is turned off or failed to load; the rule applies the
moment the page appears.

Plugin pages a group does not name follow its **plugin pages default**: `show` (the default) or `hide`.
With `hide`, `plugin_pages_shown` lists the exceptions (pages or `plugin:<id>/*`). So a group can keep
every plugin page away, including ones installed next year, except the few it allows. An exception
only applies within its own group: another group that hides the page still hides it.

## What hiding does

- **Settings is the exception.** It is also where a person changes their own password, two-factor,
  passkeys, signed-in devices and language. A group that hides Settings hides the workspace part
  only: the page and its sidebar entry stay, with just the personal sections (Appearance, Language,
  Account, Your data, Leave an organization, Delete account, About).
- The sidebar entry goes, and the page's address opens the person's home instead. If the Screens home
  itself is hidden, home is the first of Content, Playlists, Slides, Schedule, Layouts, Templates,
  Widgets and Reports they can see.
- A hidden plugin page is left out of `GET /api/plugin-pages`, which both the sidebar and the
  `#/plugins/<id>/<page>` route read.
- The API that belongs to one page and nothing else answers **404** to the person, like a path that
  does not exist: Site caches, Mixer (and stream out), Queue, Curbside, Alerts (alert channels),
  Emergency feeds, Automation, Audience, Experiments and OS updates.
- An API another visible page also uses is **not** gated (content, playlists, devices, walls and so
  on), because hiding a page must never break one the person can still see. For the same reason one
  read under a gated mount stays open: `GET /api/automation/emergency`, the live-emergency status the
  Screens page banner shows (`HIDDEN_READ_OPEN` in `lib/page-access.js`).

So hiding is a way to declutter the dashboard and keep people on the pages they need. It is not a
permission boundary for shared data: what someone may change is decided by their role, and per area
by view only (below).

An API token follows the person who minted it: on every request the server works out that person's
groups in the token's bound workspace, so a page hidden for them answers 404 to their tokens too, and
a group change applies at once to tokens minted before it. Tokens minted by someone no group restricts
are not affected. Screens never are.

## View only

The third part of #1153. For each dashboard page a group chooses **Can edit** (the default), **View
only** or **Hidden**. A view-only page stays in the sidebar and opens as usual, with a banner saying
the group can look but not change anything. The server is the boundary, not the buttons:

- Every write (any method but `GET`, `HEAD`, `OPTIONS`) to an API mount that belongs to the page's
  area answers **403** `{ "error": "This area is view-only for you.", "code": "area_read_only", "area": "<page id>" }`.
  Reading is never blocked, and neither are the few POSTs that only read (`READ_POSTS` in
  `lib/page-access.js`): live view of a screen (`/api/devices/:id/live/webrtc`), the bundle preview
  (`/api/content/:id/bundle-preview`), widget previews and the cloud document check
  (`/api/widgets/preview`, `/preview-session`, `/cloud-doc/check`), the smart playlist preview
  (`/api/playlists/smart-preview`) and the accessibility check of a sign
  (`/api/accessibility/check/sign`). Which mounts belong to which area is `CORE_PAGES[id].write` in
  `lib/page-access.js`; for example Content owns `/api/content`, `/api/folders`, Canva, Microsoft 365,
  stock media, ONVIF cameras and the import from another CMS, and Screens (`dashboard`) owns
  `/api/devices`, `/api/groups`, assignments, picture in picture, power schedules, Wi-Fi, LED settings,
  pairing, screen verification and screen share.
- These mounts are split by their first path segment (`WRITE_BY_SEGMENT`; the segment is decoded and
  lower-cased first, so `%63ontent` and `Content` count as `content`): version history
  (`/api/revisions/<type>/...`, so restoring a playlist is Playlists and restoring content is Content),
  library folders (`/api/library-folders/<kind>/...`) and the private AI (`/api/ai/private`: translating
  signs and approving, editing or deleting translations is Slides, a screen's language under `screens/`
  is Screens). A segment that is not listed is not gated; on the private AI those are its admin-only
  settings, test, allowed hosts and policy, and `starter`, which only returns proposals. On `/api/ai` and
  `/api/ai/hosted` the tools that save a picture to the library (`generate-background`,
  `generate-layered`, hosted `generate`) are Content; the others answer with a design and save nothing.
- The workspace import (`POST /api/status/import`) is mounted at app level, outside the tenant
  routers, so the write gate never sees it. It checks for itself: when any area it writes (Screens,
  Content, Kiosk, Widgets, Layouts, Playlists, Schedule, Walls, Alerts, Settings) is view only or
  hidden for the member, it answers the same 403 `area_read_only` with that area.
- The dashboard socket refuses what changes a screen when Screens is view only: device commands
  (reboot, volume and so on), remote control (start, keys, taps), talk and group talk, and the
  terminal. The refusal's ack is `{ delivered: false, reason: 'area_read_only', area: 'dashboard' }`.
  Stopping a remote or talk session is always allowed, so a session started before the change can be
  closed. Watching a screen and asking for screenshots are reads and stay allowed.
- A **hidden** core page refuses writes too: the mounts its area owns answer the same 403
  `area_read_only`. Most areas have no API of their own to answer 404, so without this a hidden page
  would stay writable through its API. In the dashboard a page in both lists is simply hidden (hidden
  wins: it redirects, no banner), and `GET /api/auth/me` `readonly_pages` carries the view-only core
  pages for the active workspace, never one that is hidden.

Who is not affected:

- **Platform staff**, as with hiding (and their tokens).

An **API token**'s writes are refused with the same 403 `area_read_only` in the areas that are view
only (or hidden) for the person who minted it, in the token's bound workspace, worked out at request
time. An **agency token** (`/api/agency`) is judged the same way: an upload is a write to Content and
adding an item to a designated playlist is a write to Playlists.
- **Workspace admins keep Members and Settings**, even in an everyone-group that makes them view only
  or hides them.
  Every other area can be view only for an admin too.
- **Viewers** are refused by their role exactly as before (the role's own 403, not `area_read_only`).

Mounts no area owns the writes of (`WRITE_UNGATED`, each with its reason in the code):

| Mount | Why |
| --- | --- |
| `/api/member-groups` | the groups themselves: workspace admins only, and an admin always keeps Members |
| `/api/teams` | disabled, every method answers 503 |
| `/api/news-feeds` | its POSTs are previews that change nothing |
| `/api/plugin-submissions`, `/api/plugin-pages` | plugins (see below); the pages list is read only |
| `/api/zapier` | its actions change several areas, so each one checks its own: the data action is Data sources, the emergency and playlist actions are Screens, the trigger action is Triggers, subscribing and unsubscribing is Automation (403 `area_read_only` with that area) |

Mounts outside the tenant lists (`/api/workspaces`, `/api/admin`, `/api/auth` and the personal pages)
are not areas: they target a workspace by id and are gated by role inside. A new tenant mount must be
classified before the tests pass (`page-access-readonly.test.js`).

Not covered yet: **plugin pages** can only be shown or hidden, not made view only (a plugin's own API
is not gated). Some actions that start in one page are owned by the area of the API they call.
A group can also limit its members to some content folders, playlists, slide decks and screens of the workspace (#1192,
the **What they can reach** section of the group editor): see [scoped-roles.md](scoped-roles.md).
Unlike hiding, that is a permission boundary: everything outside the scope answers 404, and every API
but content, folders, playlists, slide decks, reviews and history answers 403 `scope_restricted`.

Reviews (`/api/approvals`): **Submit for review**, **Withdraw** and **Publish approved version** are
writes to the item's own area (Playlists, Content, Slides, Widgets or Layouts), so a group that hides
Reviews (a cafeteria editor who only needs Content and Playlists) can still get its work reviewed and
published in a workspace that requires approval. Approving, requesting changes and the approval
settings are writes to Reviews: a reviewer whose group hides Reviews cannot decide. A refused write
names the area in the dashboard ("Playlists is view-only for you...").

## Simple view and the Manager app

The Simple view (and so the ScreenTinker Manager app, which is the Simple view in an app) follows the
same groups. Each Simple task counts as the page that owns its work (`SIMPLE_TASKS` in
`frontend/js/lib/hidden-pages.js`):

| Simple task | Page |
| --- | --- |
| Change what's on a screen | `playlists` |
| Upload photos, Import | `content` |
| Make a sign, Set up with AI, Brand | `slides` |
| Show news headlines | `widgets` |
| Requests | `requests` |
| Team | `members` |
| Share my screen, Add a screen | `dashboard` |
| Help, Passkey | never hidden |

A hidden task's tile and menu entries are not shown, and its address opens the Simple home. The Simple
home itself is never hidden: with Screens hidden it simply has no screen list. In the Manager app,
sharing photos from the Gallery checks `hidden_pages` first, and with Content hidden it says uploading
is turned off instead of uploading.

## API

`/api/member-groups`, JWT only, active workspace, workspace admins:

| | |
| --- | --- |
| `GET /` | `{ groups, members, core_pages: [{ id, api_gated, write_gated }], plugin_pages, locked_for_admins }`. `plugin_pages` lists every page of every plugin the server knows, loaded or not. |
| `POST /` | `{ name, description?, everyone?, hidden_pages?, readonly_pages?, plugin_pages_default?, plugin_pages_shown?, member_ids?, scope? }` (`scope`: see [scoped-roles.md](scoped-roles.md)) |
| `PUT /:id` | the same fields, each optional; `member_ids` replaces the list |
| `DELETE /:id` | |

An unknown core page id or a malformed plugin id is a 400, so a typo is caught when it is saved instead
of silently hiding nothing. `readonly_pages` takes core page ids only: a plugin page id there is a 400. `member_ids` must be members of the workspace. A group of another workspace
answers 404. Every change is in the activity log. `GET /api/auth/me` `hidden_pages` carries the hidden
core pages for the active workspace, and `readonly_pages` the view-only ones.

## Data

`member_groups` (with `readonly_pages`, a JSON list of core page ids, and `scope_mode`), `member_group_members` and
`member_group_scopes` (#1192), workspace-scoped. A scale-out replica receives all three (lib/mesh/replication.js TABLES), so
it hides pages and keeps scopes for the reads it answers. A trust export
carries them (category `members`); an organization import skips them (they name people, who arrive as
invites), and a whole-server restore restores them.
