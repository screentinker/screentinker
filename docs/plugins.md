# Plugins

A self-hosted ScreenTinker node can load **trusted local plugins**: extra widget types,
data-source resolvers, optional API routes, a small set of named hooks, and pages in the dashboard
sidebar, without forking `routes/widgets.js` or `frontend/`.

> ### Trust model: this is not a sandbox
>
> A loaded plugin runs **in the server process via `require()`, with full Node privileges** — the
> same as any file under `server/lib`. There is no VM, worker, or capability confinement at runtime.
> The security of the system is therefore **gatekeeping, not isolation**: code runs only after a
> platform admin has approved that exact tree (pinned by sha256) or an operator with shell access
> has dropped it in and enabled it. Treat installing a plugin as equivalent to editing the server's
> own source. **Never** relax the approval gate to auto-run uploaded code, and do not describe this
> as a sandbox anywhere. The manifest `network` allowlist (below) narrows what a plugin's own
> `api.fetch` may reach, but it is a guardrail for honest plugins, not a boundary against hostile
> ones — a plugin that wanted to could bypass it with raw `require('http')`.

If a change appears to require breaking one of the invariants below, **stop**. It is not a judgement
call to make inside a PR.

Each invariant names the test that holds it up (`server/test/plugins-invariants.test.js`,
`server/test/plugin-submissions.test.js`).

---

## Invariants

| # | Invariant | Guard |
|---|---|---|
| **P1** | **Off by default and invisible.** Plugins do not load unless `PLUGINS_ENABLED=true`. When off, there is no Admin → Plugins section (the endpoint 404s), no `/plugins/:id` static mount, no `/plugins/_sdk.js`, no `/api/plugin-submissions`, no Plugins sidebar group (`/me` carries no `plugin_pages` flag, `/api/plugin-pages` 404s, `#/plugins/...` is not a route), no `/api/plugin-kiosk/*` door, and no `require()` of plugin code. | `test_plugins_off_by_default` |
| **P2** | **Trusted local code only.** Plugins load from two directories, never from the content library, the inbox, URLs, or npm. (1) bundled `plugins/` at the repo root. (2) `$DATA_DIR/plugins/` (survives `git pull`). Path traversal and a `main` that realpath-escapes the plugin root are refused. | `test_path_traversal_refused`, `test_content_dir_is_not_a_plugin_root`, `loader never scans the inbox directory` |
| **P3** | **Failure isolation.** A missing `plugin.json`, thrown `activate()`, or broken render must not prevent boot or blank a screen. The plugin is marked `error` and the rest continue. An unknown widget type still renders the existing placeholder page, HTTP 200. Hook handlers run on their own turn; a throw is logged, not propagated. | `test_broken_activate_does_not_prevent_load`, `test_unknown_type_is_degraded_not_thrown` |
| **P4** | **No phone home.** The loader never fetches a registry, checks a licence, or phones screentinker.com. | `test_no_phone_home` |
| **P5** | **Plugins cannot clobber core.** A widget type of `clock` / `weather` / `rss` / `text` / `webpage` / `social` / `directory-board` / `directory-search` / `diag-smoothness` / `slide` / `transition`, or a data-source type of `ical`, is refused. Plugin ids match `/^[a-z][a-z0-9-]{1,63}$/`. | `test_collision_with_clock_is_refused` |
| **P6** | **Same tenancy and auth as everything else.** `/api/admin/plugins` is JWT-only and `requirePlatformAdmin`. Plugin-contributed routers mount at `/api/plugins/:id` behind `requireAuth` + `resolveTenancy`. The one login-free plugin door, a kiosk router at `/api/plugin-kiosk/:id`, sits behind core's key check and the LAN fence, never unfenced (see "Kiosk doors"). Widget *instances* stay workspace-scoped. Uploading a zip is `canWrite`; approving it is platform admin. | `test_admin_plugins_is_platform_admin_gated` |
| **P7** | **No build step.** Server is CommonJS `require`. Dashboard is vanilla JS. Plugins do not introduce a bundler. | (review) |
| **P8** | **Players do not need a plugin runtime.** Widget plugins render server-side to HTML via the existing `GET /api/widgets/:id/render` path. Render must not do network I/O — use a data-source plugin for that. | (review — no loader in `server/player/`) |
| **P9** | **Uploaded bytes never execute without an explicit approval of that exact tree.** A dashboard zip lands in `$DATA_DIR/plugin-inbox`, is inspected against a file allowlist, and waits. The loader never scans the inbox. Approve copies the inspected tree into `$DATA_DIR/plugins/<id>` and pins its sha256. Enable + restart still required to `require()`. | `submit stores pending and never copies onto a plugin root`, `approve copies onto the data-dir plugin root and pins the hash; it does not enable` |
| **P10** | **An allowlisted tree is loadable only at the approved hash.** After approval (or a manual pin), a subsequent edit on disk is a load error, not a new payload. Revoking an upload-sourced pin does not fall back to drop-folder trust. | `loader refuses an allowlisted plugin whose files changed` |

Hosted screentinker.com keeps `PLUGINS_ENABLED` unset.

---

## Enable

```
PLUGINS_ENABLED=true
```

Restart. Copy a plugin folder to `$DATA_DIR/plugins/<id>/` (or use the bundled copy under `plugins/`
in a git checkout), or approve a zip. Refresh **Admin → Plugins** — the id appears disabled.
Enable it. Restart again.

Dropping a folder on disk does **not** load it. Enable is explicit, and enable does not `require()`
new code into the running process. Approve is not enable.

Optional:

| Variable | Description | Default |
|----------|-------------|---------|
| `PLUGINS_ENABLED` | Load the plugin system | unset (off) |
| `PLUGINS_DIR` | Operator-installed plugins | `$DATA_DIR/plugins` |
| `BUNDLED_PLUGINS_DIR` | Samples shipped in the repo | `<repo>/plugins` |
| `PLUGIN_INBOX_DIR` | Quarantine for uploaded zips. Not a plugin root. | `$DATA_DIR/plugin-inbox` |
| `PLUGIN_DATA_DIR` | Plugins' own storage, `api.dataDir()`. Not a plugin root. | `$DATA_DIR/plugin-data` |

---

## Upload and approve

Two install paths, on purpose:

1. **Drop-folder.** An operator with shell access copies a directory into `$DATA_DIR/plugins`. They
   already have the host. Enable is the gate. No hash pin unless they click **Pin** to lock the tree.
2. **Dashboard zip.** Anyone with workspace write can upload a `.zip` (Admin → Plugins, or
   `POST /api/plugin-submissions`). The zip is inspected and stored in the inbox. It is **not**
   a plugin. Platform admin reviews the file list and `plugin.json`, then **Approve** or **Reject**.
   Approve copies the tree into `$DATA_DIR/plugins/<id>` and pins the sha256. It does not enable.
   Refresh Admin → Plugins, enable, then restart.

The zip is refused rather than sanitised if any of these hold:

- Path traversal, absolute paths, drive letters, symlinks, encryption, non-UTF8 names
- A file not on the allowlist (`plugin.json`, `index.js`, `README.md`, `LICENSE`, `public/**` with
  `.js` `.json` `.md` `.html` `.css` `.svg` `.png` `.jpg` `.webp` `.woff2` `.txt`)
- `package.json`, `node_modules`, `.git`, shell scripts, native addons
- A reserved widget / data-source type
- Size or compression-ratio caps (2MiB archive, 8MiB inflated, 64 files)

Zipping the plugin folder itself is fine: a single wrapping directory is stripped if it contains
`plugin.json`.

After approval, an edit on disk that changes the tree hash is a load error. **Unpin** of an
upload-sourced plugin disables it and removes the data-dir copy rather than treating it as a
drop-folder. **Pin** on a drop-folder plugin locks its current hash the same way.

Approving a replacement zip (`replace: true`) for a plugin that is already loaded answers
`restart_required: true`: the old code keeps running until the server restarts.

**Disable** and **Unpin** of a plugin whose widget is in use answer `409` with `code: PLUGIN_IN_USE`
and the number of widgets and screens; the dashboard shows the counts and asks before sending the
request again with `confirm: true`. After the restart, a screen whose widget type is gone shows a
blank in that spot (no text), until the plugin is back.

---

## Layout

```
plugins/<id>/
  plugin.json     required
  index.js        required (CommonJS). `exports.activate = function (api) { ... }`
  README.md       required for bundled plugins
  public/         optional static files, served at /plugins/<id>/* when the plugin is loaded
                  (dashboard page entries live here too)
```

Same id in both roots: **data-dir wins**.

`activate()` **must be synchronous**. Register capabilities and return. If it returns a Promise,
the load is refused and anything it registered is rolled back — boot cannot wait on a plugin that
never settles. Kick off background work from a hook or from `resolve()`, not from `activate()`.

`plugin.json` may set `"screentinker": ">=2.0.0"`. Only `>=x.y.z` is understood; any other string
is a warning and a pass.

### Network egress (optional)

A plugin may declare the hosts its fetches are allowed to reach:

```json
"network": { "allow": ["api.weather.com", "*.example.com"] }
```

When declared, every fetch the plugin makes (`api.fetch`, and the `fetch` handed to a data-source
`resolve()`) is checked against the list before the SSRF guard runs; a host not on the list is
refused with `egress-not-allowed`. A `*.` prefix matches one-or-more leading labels
(`*.example.com` matches `a.example.com`, not the bare `example.com`). When **absent**, egress is
unrestricted (still SSRF-guarded: loopback / link-local / cloud-metadata are always refused) —
because plugins like `json-api` and `webhook` fetch an operator-supplied URL at any host, which a
static list cannot express. So the allowlist is an opt-in guardrail an honest plugin uses to
constrain itself, visible in the manifest a platform admin reviews at approval. It is **not** a
boundary against a hostile plugin (see the trust-model note at the top).

### Dashboard pages (optional)

A plugin may add pages to the dashboard. They are **declared** in `plugin.json`; nothing is registered
at runtime, and `activate()` cannot add one.

```json
"dashboard": {
  "pages": [
    {
      "id": "tools",
      "title": "Tools",
      "icon": "wrench",
      "entry": "public/tools.html",
      "minRole": "editor",
      "platformAdminOnly": false
    }
  ]
}
```

| Field | Rule |
|---|---|
| `id` | Required. A slug, `^[a-z][a-z0-9-]{0,63}$`, unique within the plugin. Namespaced under the plugin id, so it cannot take over a core route (P5). |
| `title` | Required. Text, up to 64 characters. Always shown as text, never as markup. |
| `icon` | Optional. A name from a fixed set: `puzzle` (default), `wrench`, `chart`, `table`, `list`, `calendar`, `clock`, `bell`, `map`, `users`, `settings`, `file`, `link`, `box`, `terminal`, `star`. The dashboard draws it; a manifest can never supply SVG or HTML. An unknown name falls back to `puzzle` with a log line. |
| `entry` | Required. A relative path under the plugin's `public/` to an `.html` file, e.g. `public/tools.html`. No `..`, no `.`, no absolute path, no URL or scheme, no query or fragment; letters, digits, `-`, `_` and `.` only. It must exist as a file inside `public/` when the plugin loads. |
| `minRole` | Optional, default `viewer`. One of `viewer`, `editor`, `admin`: the person's band in the active workspace (any member, workspace editor or admin, workspace admin; org owners and admins count as admin, as everywhere else). |
| `platformAdminOnly` | Optional, default `false`. `true` shows the page to platform admins only. |

Unknown keys are ignored. Validation is **per page** (P3): a page that breaks a rule is dropped with
a log line (`[plugins] <id>: dashboard page "tools" dropped: ...`) and the plugin, with its other
pages, still loads. At most 20 pages per plugin.

**Sidebar.** For every loaded and enabled plugin, the pages the person may see are listed under a
**Plugins** group. Which pages are listed is decided by the server (`GET /api/plugin-pages`, JWT only,
role-filtered against the active workspace), not by the dashboard. With `PLUGINS_ENABLED` unset
there is no group in the document at all, and the dashboard never asks.

**Route.** `#/plugins/<pluginId>/<pageId>` shows the page inside the dashboard shell, in an
`<iframe>` at `/plugins/<pluginId>/<entry without "public/">`. The plugin's markup and scripts stay
out of the dashboard document, so the dashboard's CSP is unchanged. A missing or broken entry file
shows its error inside the frame; the dashboard keeps working.

> #### The frame is not a sandbox
>
> The page is a **same-origin** frame. It can reach `window.parent`, the dashboard's DOM, and the
> dashboard's storage, including the signed-in session. **A plugin page runs with the same trust as
> the plugin's server code**, which an operator already has to trust to install it (see the trust
> model at the top). That is why the frame has no `sandbox` attribute: a sandbox that keeps
> `allow-same-origin` (which the page needs to call its own API with the session) does not stop any
> of the above, and one without it breaks the page while protecting nothing the plugin's server code
> could not already reach. Review a plugin's `public/` the same way you review its `index.js`.

Visibility is a convenience, not the security check (P6). The entry is a static file under `/plugins/<id>/`,
which (like every plugin `public/` file) is served without a session to anyone who can reach the
server, so put nothing secret in it. Data belongs behind the plugin's router at `/api/plugins/<id>`
(`requireAuth` + `resolveTenancy`), and that router must check roles itself.

**Context.** The dashboard sends the page a small context by `postMessage`:

```js
{ type: 'st-plugin:context', v: 1,
  context: { workspace_id, role, theme, locale } }   // role: viewer | editor | admin
```

It is sent when the frame loads, in answer to the page's `{ type: 'st-plugin:hello', v: 1 }`, and
again when the theme changes (switching workspace reloads the dashboard, and the page with it). Both
sides check `event.origin` (the dashboard's own origin) and `event.source` (the dashboard only
answers its own frame; the page only listens to `window.parent`). The message **never carries a
token**. To call its API, a page uses the session the same way the dashboard does.

**Helper.** `/plugins/_sdk.js` (served only when plugins are on) does the handshake and the theme for
you:

```html
<script src="/plugins/_sdk.js"></script>
<script>
  ScreenTinker.onContext((ctx) => { /* ctx.workspace_id, ctx.role, ctx.theme, ctx.locale */ });
  ScreenTinker.api('/api/plugins/my-plugin/things').then((r) => r.json());
</script>
```

It links the dashboard's `/css/variables.css` and sets `data-theme`, so `var(--bg-primary)`,
`var(--text-primary)`, `var(--accent)` and the other tokens match the dashboard without copying its
styles. `ScreenTinker.api()` only reaches paths under `/api/plugins/` on this origin: the address is
checked after the browser resolves it, and encoded dots or slashes (`%2e`, `%2f`, `%5c`) and backslashes
are refused, so `/api/plugins/%2e%2e/...` cannot climb out to another API.

The bundled `plugins/hello-page` is a complete example.

### Storage (optional)

`api.dataDir()` returns `$PLUGIN_DATA_DIR/<id>/` (default `$DATA_DIR/plugin-data/<id>/`), created
`0700` on first call. It is the plugin's to use; core never reads it, scans it or `require()`s from
it. `api` still has no `db`: a plugin keeps its records in its own files. Anything per workspace
must be keyed by the workspace core hands over (`req.workspaceId`, `req.kioskWorkspaceId`, the data
source's `ctx.workspaceId`), never by one the request names. `api.getSettings()` stays the place for
small instance-wide settings.

**Lifecycle is the plugin's job.** A plugin that stores per-workspace data must delete it when the
workspace goes:

- Listen to the `workspace.deleted` hook (fired after COMMIT for a single workspace delete, an
  organization delete, and an account delete that takes the organizations its owner alone held).
- Sweep for workspaces deleted while the plugin was off: `api.workspaceExists(id)` answers `true`,
  `false`, or `null` when the database cannot say. Delete only on a definite `false`.
- Store no account identifiers if you can avoid it (the bundled `family-apps` writes "parent" or
  "wall", never a user id), so deleting an account leaves nothing to anonymise.

**Plugin data is not in the organization export** (Trust > Export). The export streams core tables
with per-table redaction, and plugin storage is opaque to core. A plugin that keeps people's data
should offer its own download (the bundled `family-apps` has a "Download family data" button for
workspace editors) and say so in its README.

### Kiosk doors (optional)

A wall tablet or a touch screen cannot hold a dashboard session. A plugin that wants one to write
(tick a chore, add a grocery item) declares the `kiosk` capability and registers a kiosk router:

```js
api.registerKioskRouter({
  router,                              // (req, res, next) => ..., mounted at /api/plugin-kiosk/<id>
  authenticate(req) { return wsId; },  // the plugin's own credential -> workspace id, or null
  trustedNetworks() { return 'private'; },  // optional; see below
});
```

The door is **outside `requireAuth`**, so core, not the plugin, runs these before every request, in
this order (`lib/plugins/kiosk.js`):

1. **Rate limit**, per sender: the address the LAN fence resolves (`VIEW_TRUSTED_PROXIES` honoured,
   a caller-written `X-Forwarded-For` is not), IPv6 bucketed by /64. A sender over the limit is never
   evicted from the table inside its window.
2. **Body**: the global 12 MB JSON parser skips `/api/plugin-kiosk/*`; the door parses its own body
   with a **16 KiB** limit, chunked bodies included (`413`).
3. **Fence, first pass**: the server fence and the plugin's trusted networks. A sender outside them
   gets the same `403 { code: "network_not_allowed" }` for a good key, a bad key or no key, so a key
   cannot be tested from off the network.
4. **`authenticate(req)`**, then core checks that the workspace and its organization **still
   exist**. A key of a deleted workspace is dead whatever the plugin's files say. No workspace (or a
   throw) is `401` on the network. (Suspension does not apply: it is per screen, on the hosted
   service, where plugins are off.)
5. **Fence, full**: the server fence and the workspace fence (`lib/lan-fence.js`,
   [docs/lan-fence.md](lan-fence.md)), scope `screens`, with the activity log. **Never unfenced**:
   when neither covers `screens`, the plugin's `trustedNetworks()` decide.

The router then reads `req.kioskWorkspaceId`, the only workspace the request reaches.

**`trustedNetworks()`** uses fence syntax but may only name **private, link-local or loopback**
ranges (`private` by default; loopback only when named). One entry that reaches a public address
(`8.8.8.8`, `0.0.0.0/1` with `128.0.0.0/1`, ...) refuses everything and logs why. A site that must
admit a public address (a home connection's IP, say) puts it in the **workspace** LAN fence, which a
workspace admin sets and the activity log records.

> **Where every client looks local.** The fence trusts the address the server sees. If something in
> front of the server rewrites it to a private one, every client is "on the LAN": rootless Docker or
> Podman with the userland proxy (`slirp4netns` / `pasta` without source-address forwarding), a
> reverse proxy or tunnel that is not listed in `VIEW_TRUSTED_PROXIES`, or NAT on the server's own
> host. To check, turn on a workspace fence that leaves your network out and make one wall request
> from a phone on mobile data: the activity log's `lan_fence:refused` line shows the address the
> server saw. If it is a private one, the real address is being hidden. Publish the port
> with host networking or a rootful port mapping, and list your proxy in `VIEW_TRUSTED_PROXIES` so the
> real client address is used.

The credential is the plugin's to design (the bundled `family-apps` mints one key per workspace and
keeps only its hash). Treat it as a secret that will leak; the fence is the second factor.

> **What this guarantees.** Core puts these checks in front of a plugin that forgets them: it
> protects against a **careless** plugin, not a **malicious** one. A plugin is trusted server code
> (see the trust model at the top) and could open its own listener or bypass all of this.

### Role checks

`api.access.canRead(req)`, `canWrite(req)` and `canAdmin(req)` are core's own predicates
(`lib/permissions.js`) for a request that came through `requireAuth` + `resolveTenancy`. Use them in a
plugin router instead of reading `req.workspaceRole` yourself.

### Secrets at rest

Secret fields (type `password`, `secret: true`, or a credential-looking name) in a data source's
config and in a plugin's saved settings are **encrypted at rest** (AES-256-GCM via `lib/secretbox`,
key derived from the instance JWT secret). Non-secret config stays readable. Rotating `JWT_SECRET`
makes stored secrets undecryptable — they read back empty and must be re-entered. Existing plaintext
rows are encrypted in place by a one-time migration at boot.

### `activate(api)`

```js
module.exports = {
  activate(api) {
    api.registerWidget({
      type: 'countdown',
      render(config, ctx) {
        // Full HTML page. Use ctx.escapeHtml / ctx.safeCss / ctx.safeUrl / ctx.safeNumber.
        // ctx.interpolate(str) resolves {{ds:slug.key}} against cached data sources.
        // No network I/O — render is on the player-facing path.
        // ctx.playerAudio is true when this screen's player plays the widget's playlistAudio
        // itself: the page should then play nothing.
      },
      // Optional. What the widget plays as a playlist soundtrack (lib/festive-audio.js): null to
      // inherit, { stop: true }, { id, url (https), volume 0..1 }, or { content_id, volume } (an
      // audio item in the widget's own workspace). App and native players keep one bed across a
      // fullscreen run of holidaytinker-* / timetinker-* items.
      playlistAudio(config) { return null; },
    });
    api.registerDataSource({
      type: 'json-api',
      async resolve(config, ctx) {
        // ctx.fetch(url, opts) is the SSRF-guarded request (same guard as iCal).
        // Return a flat object of keys matching [a-zA-Z0-9_]+ for {{ds:slug.key}}.
        // Return null to keep the previous cache (HTTP 304).
      }
    });
    api.on('playlist.published', ({ id, name, workspace_id }) => { /* fire-and-forget */ });
    api.on('device.offline', ({ device_id, reason }) => {});
    api.on('device.online', ({ device_id, reason }) => {});
    api.on('content.uploaded', ({ content_id, workspace_id, mime }) => {});
    api.on('plugin.submitted', ({ submission_id, plugin_id, submitted_by }) => {});
    api.on('plugin.approved', ({ submission_id, plugin_id, sha256, approved_by }) => {});
    api.on('plugin.rejected', ({ submission_id, plugin_id, decided_by }) => {});
    api.on('workspace.deleted', ({ workspace_id }) => {});   // delete what you stored for it
    // api.fetch(url, { method, headers, body }) — SSRF-guarded, 2xx accepted. Same private-IP
    // refusal as iCal. For hook handlers and data-source resolve, not widget render.
    // api.registerRouter(express.Router())  // mounted at /api/plugins/<id>
    // api.registerKioskRouter({ router, authenticate, trustedNetworks })  // "kiosk" capability
    // api.access.canRead(req) / canWrite(req) / canAdmin(req)
    // api.dataDir()  : this plugin's own storage directory
    // api.workspaceExists(id)  : true / false / null (cannot tell)
    // api.onShutdown(fn)  : run on SIGTERM / SIGINT (may return a Promise; 3 s for all plugins)
    // api.getSettings() / api.saveSettings(obj)  — instance-global JSON, 32KiB cap
    // api.log(...)
  }
};
```

`api` is a frozen, narrow object. It does **not** include `app`, `db`, or `io`.

### Hooks

An allowlist, not a bus. Unknown names throw at register time.

| Name | Fired from | Payload |
|------|------------|---------|
| `device.offline` | Heartbeat timeout, and `logDeviceStatus` on a genuine disconnect | `{ device_id, reason }` |
| `device.online` | `logDeviceStatus` on a genuine reconnect/register | `{ device_id, reason }` |
| `playlist.published` | The shared `publishPlaylist` path, only when the snapshot actually changed | `{ id, name, workspace_id }` |
| `content.uploaded` | Shared ingest (`lib/content-ingest.js`), dashboard and agency | `{ content_id, workspace_id, mime }` |
| `plugin.submitted` | Workspace or admin zip upload, after inspect, still pending | `{ submission_id, plugin_id, name, version, sha256, submitted_by, workspace_id }` |
| `plugin.approved` | Platform admin approve — tree copied and hash pinned | `{ submission_id, plugin_id, name, version, sha256, approved_by }` |
| `plugin.rejected` | Platform admin reject — archive deleted | `{ submission_id, plugin_id, decided_by }` |
| `workspace.deleted` | A workspace delete, an organization delete, or an account delete that takes workspaces with it; after COMMIT | `{ workspace_id }` |

Handlers run on `setImmediate`. A throw is logged. Payloads are identifiers — never tokens, never
secrets, never the request object. Telemetry packets do **not** fire these (that path is a flood).
Unknown hook names throw at `api.on` and are a no-op at `emit`.

### Settings and secrets

`plugin.json` may include `settings.fields` using the same field types as widgets, plus `password`.
Platform admin edits them on Admin → Plugins. **Settings apply immediately** (hook handlers re-read
`getSettings()`). Enable/disable still needs a restart.

`password` fields (and anything named `authorization`) are never returned by GET. A blank PUT keeps
the stored value. Widget/data-source config of type `password` behaves the same.

---

## Samples

- `plugins/countdown` — widget. Drop-folder → enable → create widget → `/player` ticks.
- `plugins/json-api` — data source. Poll JSON through the SSRF guard, flatten, bind with
  `{{ds:slug.weather_temp}}`. Authorization is a password field: GET never returns it, blank PUT keeps it.
- `plugins/webhook` — hooks. POST `device.offline` / `device.online` / `playlist.published` /
  `content.uploaded` / `plugin.submitted` / `plugin.approved` / `plugin.rejected` to an HTTPS URL.
  Settings (URL, token, which events) apply immediately, no restart. Tick "When someone submits a
  plugin zip" if you want Discord/ntfy when an editor queues a package for you.
- `plugins/family-apps` - home kit: chores with reward coins, groceries and a dinner planner, and a
  notes board. Dashboard pages, a data source for slides, its own storage, and a fenced kiosk door
  for a touch wall.
- `plugins/holidaytinker` - experimental seasonal experiences (Christmas 2026 first): fourteen widget
  types drawn by an ES5 scene engine, declarative experience packs, a fenced kiosk door for screens
  and guests' phones, its own storage. Split into `lib/` modules, so it installs bundled or as a
  drop-folder, not as a zip.
- `plugins/hello-page` - dashboard page. A Plugins sidebar link that opens a page in the dashboard and
  shows the context it was sent.
- `plugins/timetinker` - experimental digital time capsules: QR submissions through a fenced kiosk
  door, moderation, scheduled reveals, six screen widgets, its own SQLite database in its data
  directory, and versioned export. Its business logic lives in `lib/`, so it installs by bundling or
  drop-folder, not by zip upload. See its README and `docs/`.

---

## Explicitly not in this version

No stubs, no dormant paths, no disabled-in-UI versions.

- Plugin marketplace, remote install, signed-package verify
- Hot reload without process restart
- Plugins changing existing dashboard views, or plugin code running inside the dashboard document
  (plugin pages are frames, see "Dashboard pages")
- WebSocket namespaces contributed by plugins
- Android / Tizen / webOS / BrightSign native plugins
- Replacing built-in widgets with plugin copies
- A generic "any event" bus (the allowlist is the feature)
- Sandboxing untrusted code — approval is the human gate, not a VM
- Per-workspace plugin enablement (instance-level only; widget instances are still workspace-scoped)
