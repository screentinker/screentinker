# Prompts for building on ScreenTinker with an AI agent

Copy-paste prompts for a coding agent (Claude Code, Codex, Cursor, Copilot and the like). Each one
points the agent at the docs and code that define the format, states the rules it must not break,
and asks for something you can check. Fill in the `<angle brackets>` and paste.

Run them in a checkout of this repository so the agent can read the files it is pointed at. The
agent also reads [AGENTS.md](../AGENTS.md) at the repo root, which covers the architecture, test
commands and security rules; the prompts below do not repeat it.

- [Build a plugin](#build-a-plugin)
- [Build a slide or template pack](#build-a-slide-or-template-pack)
- [Add a data source](#add-a-data-source)
- [Set up a kitchen or family wall](#set-up-a-kitchen-or-family-wall)
- [Customise branding](#customise-branding)

Plugins load only on a self-hosted server with `PLUGINS_ENABLED=true`. Templates, slides, data
sources and branding work on any server, hosted or self-hosted.

---

## Build a plugin

A plugin adds a widget type, a data-source type, hooks, API routes or static pages, as trusted
server code. Read [plugins.md](plugins.md) first if you have not: a plugin runs with full server
privileges, so treat it like a change to the server itself.

```text
Build a ScreenTinker plugin called <plugin-id> that <what it should do>.

Read first: docs/plugins.md (the contract, invariants P1-P10, the activate(api) API), the bundled
samples plugins/countdown (widget), plugins/json-api (data source) and plugins/webhook (hooks and
settings), and server/lib/plugins/validate-manifest.js and server/lib/plugins/reserved.js (what
plugin.json may contain and which names are reserved).

Layout: plugins/<plugin-id>/ with plugin.json, index.js (CommonJS), README.md, and optionally
public/ for static files. The folder name must equal the id; the id matches ^[a-z][a-z0-9-]{1,63}$.

plugin.json: id, name, version, description, "screentinker": ">=<x.y.z>", main (default index.js),
capabilities (any of "widget", "data-source", "routes", "hooks"), and as needed a widget or
dataSource block ({ type, label, icon, fields }), settings.fields, and network.allow (the hosts its
fetches may reach; declare it if the hosts are known). Field types: text, textarea, number,
checkbox, select, color, url, datetime, password. Field names match ^[a-z][a-z0-9_]{0,63}$.
"routes" and "hooks" must be listed in capabilities explicitly or the plugin is refused.

Rules:
- exports.activate(api) is synchronous. Register and return; no Promise.
- A widget render(config, ctx) returns a whole HTML page and does no network I/O. Escape every
  value with ctx.escapeHtml / ctx.safeCss / ctx.safeUrl / ctx.safeNumber, including the result of
  ctx.interpolate(). Scripts inlined into the page are ES5 (var, function; no const, let, arrow
  functions or template literals), because old TV players run them.
- Outbound requests go through api.fetch (or the fetch handed to a data source's resolve()). Never
  require('http'), 'https' or a fetch library.
- API routes (capability "routes"): api.registerRouter(handler) mounts at /api/plugins/<plugin-id>
  behind sign-in and resolveTenancy, so req.user and req.workspaceId are set. A plugin ships no
  node_modules, so register a plain (req, res, next) function that switches on req.method and
  req.path rather than requiring express. Scope every read and write to req.workspaceId, refuse
  writes from read-only members (req.workspaceRole === 'workspace_viewer' && !req.actingAs), and
  answer 404 for anything outside the caller's workspace.
- Static pages go in public/ and are served at /plugins/<plugin-id>/<file> (give the full file
  name; there is no directory index). Build the DOM with textContent, never innerHTML with data.
  A plugin cannot add pages or sidebar items to the dashboard; link to the static page instead.
- Secrets are fields of type password: they are encrypted at rest and never returned by GET.
- No dependencies, no package.json, no build step.

Deliver: the plugin folder, a README.md that says what it does and how to configure it, and the
steps to try it: PLUGINS_ENABLED=true, restart, Platform -> Plugins, enable, restart. Then show me a
request or a screen that proves each capability works.
```

To install it on a server you do not have a shell on, zip the folder and upload it in
**Platform → Plugins** (or `POST /api/plugin-submissions`); a platform admin approves it, enables it
and restarts. Details: [plugins.md, "Upload and approve"](plugins.md#upload-and-approve).

---

## Build a slide or template pack

A **slide template** is data: a slide layout with `{{param:…}}` placeholders that the server fills
in and draws with its own renderer. No code of yours runs. Prefer it over an html template unless
you need animation or a layout a slide cannot express. The format is defined in
[catalog/CONTRIBUTING.md](../catalog/CONTRIBUTING.md); installing and using templates is in
[templates.md](templates.md).

```text
Build a pack of <n> ScreenTinker slide templates for <business or use, e.g. "a gym front desk">:
<list the screens you want, e.g. "class timetable, member of the month, opening hours">.

Read first: catalog/CONTRIBUTING.md (the manifest, parameter types, the slide document and the
acceptance rules), the examples in catalog/templates/lobby-welcome and
catalog/templates/weather-forecast, and docs/templates.md ("Translating a template", and the
data keys under "Data in code templates").

For each template make a folder <root>/<template-id>/ (the folder name is the id) with:
- manifest.json: id, name, version (x.y.z), kind "slide", license (MIT, Apache-2.0, BSD-2-Clause,
  BSD-3-Clause, ISC, 0BSD, CC0-1.0 or Unlicense), description, tags, orientation, params. An
  unknown manifest key is an error, so use only the documented fields.
- template.json: the slide document ({ "template": {...}, "fields": {...} }). Elements are head,
  body, stat, image, rule, box, qr, clock, date, countdown; positions in percent of the stage, type
  size in size_cqw; fonts inter, archivo, oswald, bitter, jetbrains-mono.
- A locale param on any template that shows a date, time or countdown, passed to those elements.
- LICENSE with the licence text, README.md explaining every setting, thumbnail.png (16:9, at most
  200 KB). Only bundle images and fonts you are allowed to (CC0, CC-BY or your own; fonts SIL OFL),
  listed in NOTICE.
- Live data, if any, through a data_source param ("{{ds:{{param:<name>}}.<key>}}"), marked
  required. No param may ask for an API key, password or private URL.

Check: run `node scripts/template-catalog.js build <root> -o <tmp>/dist` from the repository root
and fix every error until it passes. Then tell me how to try one on my server.
```

To try a template on your own server, zip its folder and use **Templates → Import…** (platform
admin). It installs as *Unverified import*; slide templates need no further setting. To share it
with everyone, open a pull request on the template catalog repository
([github.com/screentinker/templates](https://github.com/screentinker/templates)), following its
`CONTRIBUTING.md`.

**A one-off deck instead of a reusable template?** Slide decks use the same slide document. With an
API token (**Settings → API Tokens**), an agent can create one with `POST /api/slide-decks`
(`{ "name": ..., "doc": { "slides": [ { "name", "dwell_sec", "template", "fields" } ] } }`) and
publish it with `POST /api/slide-decks/<id>/publish`, which makes a playlist named after the deck.
The shape it accepts is `normalizeDeck` in `server/lib/slide-deck.js`; see also
[docs/openapi.yaml](openapi.yaml).

---

## Add a data source

Data sources fetch data on the server on a schedule and expose it as flat keys that slides bind
with `{{ds:<slug>.<key>}}` and code templates read as `ST.data`. The built-in types are listed in
`server/lib/data-sources/builtin-types.js` (plus `ical` and `weather`); the user guide is
[frontend/guides/digital-signage-data-sources.html](../frontend/guides/digital-signage-data-sources.html).

Choose the route first. **As a plugin** (self-hosted only, no change to ScreenTinker itself) is
the quick one. **As a built-in type** is a change to the product, for a pull request.

```text
Add a ScreenTinker data source of type <type-name> that reads <service or feed, with a link to its
API docs> and exposes <the values I want on screen>.

Build it as <a plugin | a built-in type>.

Read first: docs/plugins.md and plugins/json-api (the data-source plugin sample),
server/lib/data-sources/builtin-types.js (the resolve contract: a flat object whose keys match
[a-zA-Z0-9_]+), server/lib/data-sources/http.js and server/lib/ssrf-guard.js (how fetches are
guarded), and the "Data in code templates" section of docs/templates.md (key limits and the
row<N>_ / item<N>_ naming that keeps summary keys when data is cut).

Rules for both:
- Every request goes through the SSRF guard: ctx.fetch in a plugin, the helpers in
  server/lib/data-sources/http.js in core. Redirects included, no bypass.
- Credentials are config fields of type password: encrypted at rest, never returned by the API.
- Keys are flat and stable. Put summary keys (count, status, totals) first and per-row keys as
  <prefix><N>_<field>.
- Errors shown to the user say what is wrong with their input or the remote answer, never which
  internal address or DNS lookup failed.

If a plugin: plugins/<type-name>/ with a dataSource block in plugin.json, network.allow set to the
service's hosts, and the type not in RESERVED_DATA_SOURCE_TYPES (server/lib/plugins/reserved.js).
resolve(config, ctx) returns the flat object, or null to keep the previous data (HTTP 304).

If a built-in type: a resolver in server/lib/data-sources/<type-name>-resolver.js, an entry in
TYPES in builtin-types.js (validate, resolve, password fields, interval floor), the type added to
RESERVED_DATA_SOURCE_TYPES, the form in frontend/js/views/data-sources.js with every string in
frontend/js/i18n/en.js, tests in server/test/ alongside data-sources-builtin.test.js, and the user
guide updated.

Deliver the code, tests (for a built-in type), and an example slide line using
{{ds:<slug>.<key>}} that shows the new data.
```

---

## Set up a kitchen or family wall

A wall screen for home: clock and date, today's weather, the family calendar, and photos. This uses
features that already exist: a Weather data source (keyless, from Open-Meteo), an iCal data source
for the calendar, a slide with live `{{ds:…}}` values, and a layout that puts photos beside it.

```text
Help me set up a ScreenTinker screen as a kitchen wall for my family. I want: <e.g. a large clock
and date, today's weather and the next 3 days for <town>, the next 5 events from our shared
calendar, a photo slideshow, and the screen dark from 23:00 to 06:30>.

Read first: frontend/guides/digital-signage-data-sources.html, digital-signage-slides.html and
digital-signage-layouts-zones.html in frontend/guides/, docs/templates.md (the calendar keys:
next_title, next_time, event_<N>_title, event_<N>_date, event_<N>_time, agenda_text), and the
weather keys in catalog/CONTRIBUTING.md (temperature, condition, icon, day<N>_high, day<N>_low,
day<N>_name).

Plan it as steps I can follow in the dashboard, in this order:
1. Data Sources -> New -> Weather for <town>, and an iCal source from our calendar's private iCal
   address. Tell me where to find that address for <Google Calendar | iCloud | Outlook | Nextcloud>.
   If the calendar is on my home network, tell me about OUTBOUND_ALLOW_HOSTS (docs/outbound-requests.md).
2. A slide deck with one slide: clock, date, weather and the agenda, using {{ds:<slug>.<key>}}.
   Give me the slide as JSON I can check against server/lib/slide-deck.js, and say what to type
   where if I build it by hand in the editor.
3. A playlist of photos from the content library, a layout with two zones (photos large, the slide
   beside or below), and the playlist assigned to the screen.
4. The display power schedule for the night hours.

If I give you an API token, you may do steps 1 to 3 through the API (POST /api/data-sources,
POST /api/slide-decks and /api/slide-decks/<id>/publish, the layouts and playlists routes), or
through the MCP endpoint at /mcp. Show me each request before you send it. Never put the calendar
address or any token in a slide, a widget or a code template.
```

Countdowns ("days until the holidays") are a slide element (`countdown`); on a self-hosted server
the bundled `countdown` plugin is a widget for the same thing.

---

## Customise branding

There are three layers, each with its own place:

| Layer | What it changes | Where | Who |
| --- | --- | --- | --- |
| Brand kit | Business name, logo, three colours and a headline font for new signs made with Make a sign ([make-a-sign.md](make-a-sign.md)) | Settings → Brand kit | workspace editors and admins |
| White label | The dashboard and player look for one workspace: brand name, logo URL, favicon URL, primary, secondary and background colours, hide platform branding. Custom domain and custom CSS are accepted only from a platform admin | Settings → White Label / Branding | workspace admins on the Enterprise plan, or a platform admin |
| Default branding | The same look for every workspace that has no white label of its own, and for the login page | Platform → Branding | platform admin |

The user guide is
[frontend/guides/white-label-digital-signage.html](../frontend/guides/white-label-digital-signage.html).

```text
Help me brand my ScreenTinker server for <company or product name>. Our colours are <hex values>,
our logo is <URL or file>, and I want <e.g. the dashboard in our colours, our name on the login
page, and new signs on-brand>.

Read first: frontend/guides/white-label-digital-signage.html, docs/make-a-sign.md ("Your brand
(brand kit)"), server/routes/white-label.js and server/lib/branding.js (the fields and who may set
them), server/lib/brand-kit.js, and frontend/css/variables.css (the dashboard's CSS variables).

Tell me which layer each wish belongs to (brand kit, workspace white label, or the platform
default) and exactly what to enter in each field. Check every colour pair for WCAG AA contrast
(4.5:1 for text) and suggest an adjusted shade where it fails. If custom CSS is needed, keep it to
overriding the variables in frontend/css/variables.css, explain each rule, and do not use
@import, url() to other hosts or anything that hides a security warning.

Do not edit ScreenTinker's own files to do this. Everything here is settings.
```
