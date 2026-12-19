# HolidayTinker architecture

Status: experimental 0.9. Date: 2026-12-19.

## What the repository offers a plugin, and what HolidayTinker does with it

| Need | What exists (read from `docs/plugins.md`, `server/lib/plugins/*`, the bundled `family-apps`, TimeTinker read-only) | Decision |
| --- | --- | --- |
| Off by default | `PLUGINS_ENABLED` plus per-plugin enable (P1) | Bundled plugin under `plugins/holidaytinker`. **No core change.** |
| Storage | `api.dataDir()`, no `db` handle | One JSON document per workspace in the plugin data dir (the family-apps store discipline: memory first, atomic coalesced writes, bounded lists), an id index, a photos folder, a 0600 secret. |
| Dashboard | Declared pages framed at `/plugins/<id>/...`, `_sdk.js` handshake | One page, "HolidayTinker", with twelve tabs and a first-run wizard. |
| Dashboard API | `registerRouter` at `/api/plugins/holidaytinker` behind `requireAuth` + `resolveTenancy` | Every route takes the workspace from `req.workspaceId` and checks `api.access` itself. |
| Screens and phones | `registerKioskRouter` at `/api/plugin-kiosk/holidaytinker`: rate limit, 16 KiB body, LAN fence, key check, workspace must exist | Screens use a **display code**, phones a **participation code**. Each reaches only its own routes. Internet-facing ingress is not built; the fence is not weakened. |
| Screen pages | Widget render is server-side, synchronous, no network I/O (P8), cached by players for a year when rev-pinned | Fourteen widget types. A page carries settings and the pack's own content only; guest content arrives at run time from the fenced door. |
| Images | `qrcode` is a server dependency; core's `lib/image-ops` runs jimp on a worker thread | QR as SVG; photos decoded, oriented, resized and re-encoded (EXIF and GPS gone) on core's worker. Both are found at run time and optional. |
| Workspace deletion | `workspace.deleted` hook plus `api.workspaceExists()` | Delete on the hook, sweep for deletions made while off. |
| Scheduling | ScreenTinker schedules decide which playlist plays when | HolidayTinker does **not** run a second scheduler. The "whole experience" widget picks its scene from the experience's own Christmas timeline with a pure function (below), evaluated on the screen once a second. No server job, nothing to reconcile after a restart. |

## Modules

```
index.js                 the only file that knows the plugin API
lib/model.js             validation, limits, constants
lib/timeline.js          time rules, ES5, shared by server AND screens
lib/pack-loader.js       declarative packs, validated and frozen
lib/storage.js           per-workspace JSON documents, index, photo files
lib/codes.js             HMAC display and participation codes, claim codes, session hashes
lib/service.js           experiences, moderation, photos, overrides, demo, memories, backup
lib/activities.js        trivia, polls, roulette, bingo, Guess Who, Secret Santa
lib/feed.js              THE filter: what a screen or phone may receive
lib/render.js            widget pages (CSS, baked settings, inlined engine)
lib/client/core.js       screen engine: feed polling, clock, quality, one frame loop, teardown
lib/client/draw.js       procedural art: snow, bokeh, four theme backgrounds, fireplace, tree, night
lib/client/scenes.js     scenes and the controller that picks one each second
lib/photos.js            upload checks and re-encoding through core's worker
lib/qr.js, lib/host.js   QR codes; finding optional core modules
lib/integrations.js      TimeTinker public-archive import, printable bingo
lib/routes.js            the two doors
packs/christmas/         the Christmas 2026 pack (JSON only)
public/                  dashboard page and the guest phone page
```

## Decisions

1. **One time implementation, two places.** `lib/timeline.js` is ES5 and inlined into every widget
   page. The server computes the experience's UTC offset with Intl and sends it with every feed, so a
   screen needs no time zone database. Rules are local wall-clock "MM-DDTHH:MM", yearly; Feb 29 falls
   on Feb 28 in common years; a range ending before it starts crosses New Year. Priority: running or
   paused demo, unexpired override, first enabled timeline segment, default scene.
2. **Restart reconciliation by construction.** What a screen shows is a pure function of stored
   state and the clock. The demo stores `started_at` or a pause position, overrides store an end
   time, Christmas morning stores when it began (its timeline start, an override, or a replay). After
   a restart, or when a screen boots mid-sequence, each picks up where it should be. A screen that
   joins the morning after its animation has finished goes straight to the greeting.
3. **Guest content is never baked.** A rendered page is cached by players for up to a year. Hiding a
   message, rotating a code, or disabling an experience therefore acts through the live feed: a
   screen drops live content on 401/403/404/410 and keeps its last good feed on transient errors.
   Before its first answer it shows the baked settings snapshot, so a screen that boots during an
   outage still shows its decorative scene.
4. **One display filter.** `lib/feed.js` builds every screen and phone answer: approved items of
   that experience only; nicknames only when the guest chose to show theirs and the experience shows
   nicknames; first names only when personal greetings are on; game answers only after the host
   reveals them; Secret Santa only as "drawn: yes or no". The participation code is never in a feed:
   screens load the QR as an image from the door.
5. **Codes are derived, not stored.** `HMAC(secret, purpose|experience|rotation)`. Rotation revokes
   every printed QR or configured widget at once; display and participation codes rotate separately.
6. **Bounded everything.** Lists capped, guest messages expire after a retention period, a photo byte
   budget per workspace, an audit log of 300 entries that never holds message text, names or codes.
7. **Failure isolation.** A broken pack is skipped; a renderer error stops the canvas and leaves the
   text scene; a scene error is caught per call; a missing photo is an empty frame; a missing optional
   core module disables only its feature. `activate()` touches no disk.

## Screen engine

ES5, checked by the tests with acorn. One `requestAnimationFrame` loop, one feed timer, one second
timer; every timer, listener and the audio element are registered and released on `pagehide`. The
loop stops while the page is hidden. Quality: high, standard, low, static, and automatic (starts at
standard, steps down when frames are slow, never up). Reduced motion (widget, experience or the
device's preference) is static backgrounds and plain cuts. Canvas backing stores are capped at 3840
pixels wide. Without canvas, scenes fall back to CSS gradients.
