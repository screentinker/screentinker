# Member groups that hide pages

The first part of #1153 (custom workspace roles). Code: `server/lib/page-access.js` (the rules),
`server/routes/member-groups.js` (`/api/member-groups`), `frontend/js/components/member-groups.js`
(the card on the Members page), `frontend/js/lib/hidden-pages.js` (the sidebar and the route guard).
Tests: `server/test/page-access.test.js`, `server/test/member-groups-e2e.test.js`.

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

- The sidebar entry goes, and the page's address opens the person's home instead. If the Screens home
  itself is hidden, home is the first of Content, Playlists, Slides, Schedule, Layouts, Templates,
  Widgets and Reports they can see.
- A hidden plugin page is left out of `GET /api/plugin-pages`, which both the sidebar and the
  `#/plugins/<id>/<page>` route read.
- The API that belongs to one page and nothing else answers **404** to the person, like a path that
  does not exist: Site caches, Mixer (and stream out), Queue, Curbside, Alerts (alert channels),
  Emergency feeds, Automation, Audience, Experiments and OS updates.
- An API another visible page also uses is **not** gated (content, playlists, devices, walls and so
  on), because hiding a page must never break one the person can still see.

So hiding is a way to declutter the dashboard and keep people on the pages they need. It is not a
permission boundary for shared data: what someone may change is still decided by their role.
Per-area edit rights are the roles part of #1153.

API tokens are not people and are never affected. Screens never are either.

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
| `GET /` | `{ groups, members, core_pages: [{ id, api_gated }], plugin_pages, locked_for_admins }`. `plugin_pages` lists every page of every plugin the server knows, loaded or not. |
| `POST /` | `{ name, description?, everyone?, hidden_pages?, plugin_pages_default?, plugin_pages_shown?, member_ids? }` |
| `PUT /:id` | the same fields, each optional; `member_ids` replaces the list |
| `DELETE /:id` | |

An unknown core page id or a malformed plugin id is a 400, so a typo is caught when it is saved instead
of silently hiding nothing. `member_ids` must be members of the workspace. A group of another workspace
answers 404. Every change is in the activity log. `GET /api/auth/me` `hidden_pages` carries the hidden
core pages for the active workspace.

## Data

`member_groups` and `member_group_members`, workspace-scoped, not replicated by the mesh. A trust export
carries them (category `members`); an organization import skips them (they name people, who arrive as
invites), and a whole-server restore restores them.
