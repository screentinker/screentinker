# Player parity matrix

What each player can actually do, verified against the code rather than assumed. This is the
document that says where the remaining work is, so a wrong "yes" here is worse than a missing row:
it puts a control on the dashboard that cannot work.

Capability names come from `server/lib/player-capabilities.js`. Players declare their own set at
registration; a player that declares nothing falls back to the per-platform baseline in that file.

**Vega OS** (Fire TV Stick 4K Select, Fire TV Stick HD 2026) is not a fifth column in the tables
below. The installed app loads this same web player, so the Web column is what it can render,
with one exception enforced in the page when the shell is actually present: group sync does not
warm a second decoder. That is a second CMA claim (about 236 MB on an AFTCA002), not a RAM
claim. Image→image shader transitions run, with the captured frame downscaled (long edge 960).
A transition that has to draw a `<video>` hard-cuts: that `drawImage` SIGTRAPs in the Vega
compositor, and it has done so with CMA still free. It has none of the Android-only rows.
The shell's own capability list is empty — it does not reboot, blank the panel, or install its
own package. Detail and the build steps are in [`vega-player.md`](vega-player.md). The sticks
stay not-supported on the certified-hardware page: three crashes on one stick, and a hard-cut that
has not been re-run there, is not a certification.

**Roku** (`roku/`, BrightScript + SceneGraph; client_type `roku`, platform `roku`) is not a column
either, because almost every row is a ❌ for the same reason: a Roku app has no HTML engine, no web
view and no JavaScript, and Roku OS gives an app no reboot, volume, screen-capture, input-injection,
shell, TV-power or self-update API. It plays video (files, HLS) and images natively, in native zones
with a cross-fade, with mute; everything browser-only (widgets, templates, slides, web pages, HTML
bundles, menu boards) is a **still frame** the server renders in headless Chromium
(`GET /api/player/raster`, capability `render.server_raster`), refreshed on the item's own clock — no
animation, no video inside a page, no touch. `refresh` works (the scene is rebuilt); `launch` rides
the same capability and means the same thing. The dashboard's time zone reaches it as an offset table
in the payload (`clock.tz_table`). A power window blanks the screen; it cannot switch the TV.
No YouTube, PiP, slide audio, walls, group sync, triggers or offline media cache, and no offline
proof-of-play queue (#299 was not ported): plays are emitted live only (`MainScene.brs`); the socket
task keeps unsent packets in memory across a reconnect (gone on restart), where they reach the new
session ahead of `device:register`, and a live `play_start` is stamped with the server's arrival
time, so an outage is not reported faithfully (read from the code, not run on a Roku). The baseline and the
reason for every omission are in `BASELINE.roku`; the player itself is in
[`roku-player.md`](roku-player.md). Nothing here has run on a Roku yet.

| capability | Roku baseline |
|---|---|
| `playback.video` / `playback.image` / `playback.zones` | ✅ native Video / Poster nodes |
| `playback.widget` / `playback.bundle` | ⚠️ as server-rendered still frames (`render.server_raster`) |
| `playback.transitions` | ⚠️ cross-fade only |
| `audio.mute` | ✅ |
| `system.restart_player` | ✅ `refresh` rebuilds the scene |
| `clock.tz_table` / `render.server_raster` | ✅ server-side contracts |
| `playback.hls` / `display.power_schedule` | declared by the player, in no baseline (brand new) |
| everything else | ❌ no app API, or not implemented |

**Legend** — ✅ verified in source · ⚠️ partial/conditional (reason given) · ❌ not supported (reason
given) · 💀 **dead**: the capability is declared or baselined but the control cannot work · ❓
**unverifiable from source** — needs hardware, and is marked as such rather than asserted.
🔜 **in progress** — being brought up; the mechanism is named, the status is not yet a claim.

**Raspberry Pi (native)** and **Windows (native)** are one engine (`native/screentinker_native`,
Python + Qt) with two OS backends (`platform/linux`, `platform/windows`). Where a row is the engine —
playback, zones, transitions, sync, triggers, the remote view, shell and PTY — the Windows column
reads "as Pi". Every row that is the OS (screen power, the mixer, the backlight, reboot, the clock,
installing, the display timeout, self-update, kiosk) is its own Windows work; each is marked with
what ran on a Windows 11 25H2 VM (2026-09-29) and ❓ where only real display hardware can answer.
Both native players are built on PySide6 (LGPL-3.0), never PyQt6 (GPL-3.0); the Pi needs Pi OS
Trixie (Debian 13), the first release that packages PySide6. Server and dashboard contract: [`pi-native-player.md`](pi-native-player.md),
[`windows-native-player.md`](windows-native-player.md).

BrightSign runs the *same* `server/player/index.html` as the browser, so it differs only where the
`autorun.brs` host bridge adds something the browser cannot reach. The bridge has two halves: the
JS (`brightsign/st-bridge.js`, served by us at `/player/st-bridge.js` — always current, but see the
CDN note below) and the
on-device BrightScript that must create the widget with `nodejs_enabled:true`. `BS.hasHost()` is
false unless BOTH are present, and everything host-backed hangs off it.

> **CDN note.** "Always current" was false in the hosted deployment for months. The origin sets
> `Cache-Control: no-cache` on `/player/*` deliberately (`server/server.js`), but Cloudflare's
> zone-wide **Browser Cache TTL** (14400s) rewrote it to `max-age=14400` for static extensions, so
> every player held a 4-hour-stale bridge *on device* — and purging the edge did not help, because
> the TTL was a browser directive. A new-page-against-old-bridge skew is exactly what makes
> `BS.<method>()` throw and a display self-report as crashed. Fixed 2026-08-14 by a cache rule on
> `(http.request.uri.path eq "/player") or starts_with(http.request.uri.path, "/player/")` setting
> `browser_ttl: respect_origin` — edge caching is retained (it revalidates), only the browser
> directive is corrected. If this behaviour ever returns, check that rule before debugging code.

Verified at `2237eda`. Where a row cites "the fielded build" it means `v1.9.28` — the last release
before any player declared anything, and therefore the build every baseline is describing.

---

## 🔴 Read this first: three dead controls found by this audit

These are not gaps in coverage. They are controls a customer can press today that do nothing.

### 1. The volume slider works on Android only

`frontend/js/views/device-detail.js` sends `set_volume` as **`{ level: 0..1 }`**:

```js
el?.addEventListener('change', () => sendCommand(device.id, cmd, { level: parseInt(el.value, 10) / 100 }));
```

| player | what the handler reads | result |
|---|---|---|
| Android | `payload.optDouble("level", -1.0)` | ✅ works |
| web | `payload.level` (fraction), `value` still read as a percentage | ✅ **fixed in 1.9.31** |
| Tizen | `payload.level` (fraction) | ✅ fixed in 1.9.31 — but see the note below on when the baseline may move |
| BrightSign | (the web player) | ✅ as web |

Three of the four players had a complete, working volume implementation that could not be driven,
because nobody checked the payload key against the sender. Fixed in 1.9.31: the fraction is now
canonical everywhere, and the scale is chosen by WHICH KEY arrived rather than by the magnitude of
the number (`1` is legal under both conventions, so guessing from the value is wrong for somebody).

`audio.volume` is back in the `web` and `brightsign` baselines as of 1.9.31, and **not** in the
`tizen` one. That asymmetry is the model, not an oversight — see
[When a baseline may move](#when-a-baseline-may-move).

### 2. Every #161 Tier-2 command was refused for the entire fleet — FIXED here

`lock_now`, `power_menu`, `status_bar`, `block_uninstall` and `unblock_uninstall` were gated on
`system.device_owner`. **No player declares that name** — not `PlayerCapabilities.kt`, not
`tizen/js/capabilities.js`, not `declaredCapabilities()`, not `st-bridge.js` — and no baseline
granted it. So `supports()` returned false for every device on every platform and all five commands
were refused, *including on the device-owner panels the whole feature was built for*. The dashboard
still drew the buttons, because `device-detail.js` gates that block on `device.tier === 2 ||` too,
so an operator on a real owner panel pressed "Lock now" and got a silent server-side refusal.

Fixed in `player-capabilities.js`: those five now accept `system.device_owner` **or**
`system.kiosk`. That is an exact stand-in, not a loose one — `PlayerCapabilities.kt` declares
`system.kiosk` under `if (isOwner)` and nothing else, which is precisely when `STPolicy`'s `owned()`
actions do anything, and no non-Android player declares it.

**Follow-up owned by Android:** `PlayerCapabilities.kt` should declare `system.device_owner` under
`if (isOwner)`, at which point the stand-in becomes redundant.

### 3. The capture bootstrap required the capability it creates — half FIXED here

`enable_system_capture` raises Android's MediaProjection consent dialog: it is how a panel *gains*
full-screen capture. It was gated on `remote.screenshot`, so the only panel that needs it — no
accessibility, no projection grant, therefore no declared `remote.screenshot` — was the one panel
that could not be sent it. The command is now ungated.

**Still broken, and it is a frontend change:** `device-detail.js` renders the button behind
`can('remote.screenshot')`, so it is still hidden on exactly those panels.

---

## Playback

No command routes to any `playback.*` capability and no dashboard control is gated on one, so these
describe content rendering. They are informational, and shown to the operator in the Info tab.

| capability | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| `playback.video` | ✅ ExoPlayer (`MediaPlayerManager`) | ✅ `<video>` | ✅ AVPlay | ✅ hardware plane | ✅ QtMultimedia `MediaPlayer` (GStreamer on Bookworm, FFmpeg on Trixie); needs `gstreamer1.0-libav` for H.264/AAC (a Depends) | ✅ as Pi — shared engine (QtMultimedia `MediaPlayer`, Qt's Windows media backend); H.264 decodes (PySide6 6.8.3: `QMediaFormat` lists it, a test clip played, 2026-12-05). Video **inside a slide** is QtWebEngine's, which has no H.264 here: see "Slide video as WebM" below |
| `playback.image` | ✅ `ImageLoader` | ✅ | ✅ | ✅ | ✅ QML `Image`, decoded at surface size (e2e) | ✅ as Pi — shared engine |
| `playback.widget` | ✅ WebView | ✅ iframe | ✅ iframe | ✅ iframe | ✅ `WebEngineView`, same-URL reuse like Android (e2e: clock widget in a zone) | ✅ as Pi — shared engine (`WebEngineView`) |
| `playback.youtube` | ✅ WebView embed | ✅ IFrame API | ✅ iframe embed | ✅ IFrame API | ✅ Android's embed wrapper byte-for-byte, `screentinker.com` base; live mute via the IFrame API | ✅ as Pi (shared engine); ⚠️ a YouTube **live stream** stays black (H.264 only, see `playback.web_no_h264`) |
| `playback.web_no_h264` (#1281; a limit, not an ability: nothing is gated on it) | not declared (the WebView plays H.264) | not declared (Chrome and Edge play H.264) | not declared | not declared | not declared: Debian's QtWebEngine has H.264 | ⚠️ **declared**: the QtWebEngine of the PySide6 wheels has no H.264, so web video only available as H.264 (for example YouTube live streams) does not play in a web page, HTML bundle or YouTube item; ordinary YouTube videos still play (VP9), and uploaded videos play outside the web engine. The codec probe at start (`ui/codec_probe.py`: `canPlayType` "" and `MediaSource.isTypeSupported` false, measured on the PySide6 6.8.3 wheel) declares it, and the device page shows a note. Opt-in fix: "Show web content in Microsoft Edge WebView2" on the device page (or `ST_WEB_ENGINE` / `web_engine` in the admin config) shows full-screen YouTube, bundle and web page items in WebView2, and while that is in use with H.264 the capability is not declared; zones, slides, widgets and rotated screens stay in QtWebEngine; any failure falls back ([windows-webview2.md](windows-webview2.md); ❓ not yet run on Windows). Other workarounds: the web player in Chrome or Edge on the same PC, or an Android or Pi player. The macOS build bundles the same wheels, so it most likely declares it too (not measured on a Mac; no WebView2 there). Tests: `native/tests/test_web_h264.py`, `native/tests/test_webview2.py`, `web-no-h264-note.test.js`, `webview2-setting.test.js` |
| `playback.zones` | ✅ `ZoneManager`; a zone item plays max(1, duration \|\| 10) s like the web player (`WallZones.slotMs`; was at least 3 s); zone video stall/error watchdog (`StreamHealth`, #673) | ✅ | ✅ | ✅ | ✅ `ZoneRunner` — Android's rules incl. orphan→largest-zone fallback (e2e); same item timing (`slot_ms`; was at least 3 s); a failed or frozen zone clip moves a rotating zone on and reconnects a lone one after 2/4/8/15/30 s (`logic/zone_health.py`, unit-tested; ❓ not yet on Pi hardware) | ✅ as Pi — shared engine |
| zone overrides (#1094, no capability: server-side) | ✅ the zone's items arrive as ordinary `zone_id` items; campaign steps too | ✅ (browser e2e: the dashboard Zones card and the player) | ✅ zone items as usual; campaign steps too | ✅ as web | ✅ zone items as usual; campaign steps too | ✅ as Pi (shared engine) |
| `layout.campaign` (3.0, [layouts-and-campaigns.md](layouts-and-campaigns.md) part 3) | ✅ `CampaignPlayer` through `ZoneManager`, short fade | ✅ `runCampaignStep`, 400 ms fade, next step preloaded; in a plain browser and in the webOS shell from webOS 5 (Chrome 68: 5.0 and 6.0 emulators played several cycles; on 4.0 the TV froze at the first switch to a full-screen video, so webOS 4 plays the simplified version); not inside the BrightSign / Vega / iOS shells | ✅ `js/campaign.js`: layout steps through `ZoneRenderer`, full-screen steps through `PlaylistPlayer.playStep` (AVPlay for a portrait clip), hard cut; zone plays and `layout_start` online only; an offline schedule plan plays the simplified version. vm tests (`tizen-campaign.test.js`); Tizen 4.0 and 7.0 emulators: 4 cycles each, zone video playing | ❌ simplified version | ✅ `player/campaign.py` + `logic/campaign.py` through the zone engine (`_enter_zones` / `ZoneRunner`); steps cut (no fade); every campaign item downloaded with the playlist; a full-screen clip plays to its end; a repeated layout keeps its zones running (#1094); `layout_start` and zone plays with `zone_id` + `layout_id` (online only). Unit + headless engine tests (`tests/test_campaign.py`), real `Main.qml` offscreen (PySide6 6.12); ❓ not yet on Pi hardware | ✅ as Pi (shared engine); ❓ not run on Windows |
| `playback.wall_zones` | ✅ `WallZoneRenderer` — emulator: mid-hold join, clock-aligned timecodes, cold-boot restore | ✅ two-browser wall e2e (timeline, freeze, audio per zone, seam crop) | ✅ `WallZoneRenderer` — vm tests + headless Chrome smoke; ❓ not on a TV | ⚠️ declared (it is the web player) — not run on hardware; video is a hardware plane | ✅ `wallzones` mode — Xvfb scene runs on PySide6 6.11 and on Trixie's own Qt/PySide6 6.8.2 (container); ❓ not on Pi hardware | ✅ as Pi — shared engine; ❓ not run on Windows |
| `playback.wall_slides` (a wall as one TV, [video-walls.md](video-walls.md)) | ✅ WebView 84+ — on an Android 9 TV beside a Pi; follows the leader on the LAN | ✅ ten-browser e2e, mixed sizes and a turned panel; server clock only; a mirror link shows the whole wall and plays its sound after a click | ❌ not declared: such a wall keeps playing as before | ⚠️ as web where the engine has `document.getAnimations`; not run on hardware | ✅ Pi 5 beside an Android TV; 1920 pages on ARM; LAN leader | ✅ as Pi, with the page's clock taken from the player's timer (a Windows browser's `Date.now()` wanders by 3 ms); Windows 11 VM with Linux, Android 13 and Chrome: worst 1.3 ms apart. ❓ not on a real PC |
| `playback.hold` | ✅ fullscreen, zones, wall zones | ✅ | ✅ (AVPlay freeze: stub-tested only) | ⚠️ as web, not run on hardware | ✅ single, zones, wall zones | ✅ as Pi — shared engine |
| `playback.transitions` — full screen | ✅ `TransitionCompositor` (one full-screen GL overlay): image↔image and image/local video↔local video wipe; into or out of a widget, bundle, YouTube, stream or live input it cuts | ⚠️ declared only when the bundle loads (`transitionRuntimeReady()`) — a failed load hard-cuts rather than breaking playback | ✅ `transitions.js` | ⚠️ composites DOM over video; with hwz it may be **invisible over video** and degrade to a hard cut | ✅ the shared GLSL wrapped for Qt 6 (GLSL-4.40 reserved words renamed) and baked with `qsb`: all 15 bake on Bookworm arm64, and VanEck ran on an OpenGL scene graph (e2e). On a **software** scene graph (no GPU) it crossfades instead — never the black frames ShaderEffect gives there. ❓ not yet seen on a Pi's V3D | ✅ as Pi — shared engine (the same baked shaders); ❓ not yet seen on a Windows GPU (D3D11 RHI) |
| `playback.transitions` — in layout zones | ✅ `ZoneManager` + `ZoneTransitionEngine`: every zone plays its own transition concurrently (one shared GL thread, a TextureView per zone wipe). Same media rule as full screen. Missing shader → GL crossfade; more than 4 GL zone wipes at once (2 on low-RAM / <2.5 GB devices) → a view crossfade; not started in 1.2 s → cut. Emulator: 4 concurrent wipes on a rotated stage, image↔video, layout switch mid-wipe. ❓ not yet seen on a Fire TV Stick | ❌ zones cut (the transition is ignored) | ❌ zones cut | ❌ zones cut (inherits the web player) | ✅ each zone `Surface` has its own `TransitionRunner` (live snapshots, so widgets wipe too); missing/uncompiled shader → crossfade | ✅ as Pi — shared engine |
| `playback.pip` | ✅ `PipOverlay` | ✅ `#pipContainer` | ✅ `pip-overlay.js` | ⚠️ same hwz caveat as transitions | ✅ `PipLayer.qml` (Android geometry) | ✅ as Pi — shared engine |
| `playback.bundle` | ✅ WebView, `playItem` + `ZoneManager` | ✅ `renderBundleBuffered`, server-flattened document | ✅ `renderBundle` + zone branch | ✅ inherits the web player | ✅ server-flattened render, cached on disk (24 MB) like Android's `BundleCache` | ✅ as Pi — shared engine |
| bundle skip, `screentinker:skip` (#649; no capability: nothing on the dashboard depends on it) | ⚠️ full screen only: `BundleSkip.inject` + `STBundleSkip` bridge, token per mount (JVM-tested); zone bundles load by URL and play their duration | ✅ full screen + zones (headless-Chrome e2e with real zips) | ✅ full screen + zones (`player.js` in the vm harness); ❓ not on a panel | ✅ inherits the web player; ❓ not run on hardware | ⚠️ from the cached render only (not a bundle's first, uncached play): console bridge + token (pytest) | ⚠️ as Pi — shared engine |

**Transitions in zones.** A transition is a widget placed in a zone; the server resolves it per
zone (`server/lib/transition-config.js`, #647) onto each item as `item.transition`, and the player
plays the transition of the item a zone moves into. A zone transitions only into a *different* item
after its first paint (a zone re-showing its only item does not play an effect into itself), and the
wipe counts inside the item's dwell, so a zone keeps its cadence. On Android the outgoing frame is
the zone's ImageView bitmap or its video TextureView, the incoming one the decoded image or the
clip's first frame, both fitted the way the zone frames them (cover / contain / fill) into a texture
whose long edge is at most 960. What wipes there:

| from \ to | image | local (cached) video | stream, uncached video, widget, bundle, YouTube, live input, hold |
|---|---|---|---|
| image | wipe | wipe (into frame 0, the clip starts when it lands) | cut |
| video | wipe | wipe | cut |
| widget / bundle / YouTube / live input / nothing | cut | cut | cut |

Players that ignore zone transitions simply cut, so no capability gates them: the server sends
the same payload either way.

**Video to video changes (#1240).** How a full-screen change into a clip looks, per player:

| | Android | Web player (browser, webOS) | Tizen | Pi / Windows |
|---|---|---|---|---|
| The clip coming in, during a transition | The default Crossfade (no dip to black) fades the held outgoing frame out over the clip, which is already playing. Any other effect wipes into the clip's first frame (extracted from the file), and the clip starts when the wipe lands, covered by that same frame until it renders (it used to show the outgoing frame again for a moment). A wipe that never draws hard-cuts after its length plus 1.5 s. | Plays through the wipe: the wipe draws its current frame each time (`runGlWipe` `live`). A device too slow to copy a frame in 30 ms holds that frame for the rest of the wipe. Where a video frame cannot be read (a hardware plane) a video change hard-cuts, as before. | Where the clip's picture can be read, it plays through the wipe. On the Tizen 4.0 and 7.0 emulators `<video>` is on a hardware plane and gives no picture, so a video change cuts as soon as the clip can show (about 200 to 300 ms) instead of about 800 ms of black | ✅ live snapshots of both slots (`TransitionRunner`) |
| The wait before the change | Standard: the clip is prepared at the change, the outgoing frame is held meanwhile. "Images and videos": prepared ahead on the second player. | Standard: a clip a transition leads into loads in the last 3 s of the clip before it (full screen and in a zone), where the browser reports at least 4 GB; otherwise loaded at the change (the outgoing frame stays up). "Images and videos": loaded ahead in a hidden `<video>` (this was broken: every cached clip warmed that way failed and was skipped). | loaded at the change | Standard: loaded into the back slot at the change; "Images and videos": ahead |
| What the transition leaves uncovered (a clip that does not fill the screen) | The screen's background colour (it was black during a wipe). The outgoing clip keeps the fit it was shown with, in the wipe and in the held frame (a cover clip used to get bars for the length of the change). | The screen's background colour (it was black during a wipe). | The screen's background colour (it was black during a wipe) | ❓ not checked |

A letterbox that is the item's fit (contain on a screen of another shape) is expected, before,
during and after the change; what changed is that the change itself adds nothing to it.

Loading the clip a transition goes into near the end of the clip before it, on Standard
(docs/player-preload.md, "A transition into a clip, on Standard"), is in the web player only,
where the browser reports at least 4 GB of memory (in practice Chrome or Edge on a PC or mini PC;
Safari and Firefox do not report it, and TV engines usually report less or nothing). Android,
Tizen and the Pi / Windows players still prepare it at the change on Standard; on Android and the
native players "Images and videos" prepares it ahead. A layout zone on the web player gets it too;
"Images and videos" did not load a zone's next clip ahead before.

`playback.bundle` is an uploaded HTML bundle (`.wgt` / `.zip`) played as a playlist item. It means
the player can **mount** one — today that is the server's flattened single-document render at
`/api/content/:id/bundle`, which is the widget iframe with a different URL. It deliberately does
**not** imply the player can unpack an archive locally, so a bundle is currently online-only on
every platform and `offline.cache` still answers only for media. All four mount the same
server-rendered document; none of them unpacks an archive locally.

**Offline, per platform** — the render, not the archive, is what has to survive:

| | how a bundle survives an outage | verified |
|---|---|---|
| Web / Vega / BrightSign | player fetches the render SAME-ORIGIN and mounts srcdoc, so it lands in the service worker's Cache API (one of the three stores BrightSign documents as reboot-persistent) | ✅ measured with the network cut |
| Android | `BundleCache` stores the render under `filesDir/bundle_render/<id>.<rev>.html`, warmed by the playlist sweep; `loadDataWithBaseURL(null, …)` mounts it at an opaque origin | ✅ unit-tested against a real local server, incl. server-gone |
| Tizen | `BundleStore` writes it to `wgt-private/st-bundles`; the cached copy mounts as srcdoc, the online path stays `src=` | ⚠️ **never run on a panel** |

⚠️ Tizen's offline path is unproven in two specific ways, both of which fail SILENTLY. `srcdoc`
inherits the widget's CSP and a flattened bundle is entirely `data:` URIs, so `config.xml` now
declares a policy granting `data:` to script/style/img/font — untested on real hardware. And
shipping that policy needs a **new `.wgt`**, which the fleet has no in-app OTA to receive. The
online `src=` path is deliberately left as the default so the unproven path can only ever replace
"nothing to show at all".

**Slides offline on Android (#939).** A slide is three things: its page (`/api/widgets/:id/render`, data
values already in it), the fonts that page names (`/fonts/…`, `/fonts/u/…`) and its media (`widget_media`).
Android holds all three: media in `ContentCache` (#948), page and fonts in `SlidePageCache`
(`filesDir/slide_pages`, one page per widget, rev and transparency, fonts revalidated by ETag), fetched
from the playlist sweep with the URL the WebViews load, and answered to them through
`shouldInterceptRequest`. `OfflineGate` passes over a slide only while one of the three is missing,
or when it shows remote media nothing can hold. Verified on an Android 14 TV emulator with the server
unreachable, fullscreen and in a zone, warm and after a cold start: page, Inter font and background
video served from disk, the clip looping, nothing skipped. Tizen holds them too since #939 (below).

**Slides offline on the native player (#969).** The same three, Windows, Linux and Pi alike (one engine):
media from `widget_media` through `DownloadCoordinator` into `ContentCache`, page and fonts in
`player/slide_cache.py` (`<state>/slide_pages`, per widget, rev and transparency, fonts revalidated by
ETag). Qt cannot take over `http(s)`, so a slide whose page and fonts are held is loaded from the
`st-slide` scheme (`ui/slide_scheme.py`); its relative `/fonts/` and `/uploads/content/` references land
on that scheme too and are answered from disk, or redirected to the server while a file is still
downloading. QtWebEngine 6.8.3 applies the request's Range to the whole file the handler returns
(206, `Content-Range`), so clips seek and loop. Verified on Windows against a real server, warm and
after a cold start with the server gone: page, Inter font, photo and a 5 MB background video from disk,
no request to the server, the clip playing. Not yet: skipping a slide offline while something is
missing (Android's `OfflineGate`).

**Slides offline on Tizen (#939).** The same three, on Tizen 5.0 and later (the synchronous
`tizen.filesystem` API `MediaCache` already needs; on 4.0 slides stream from the server as before).
Media from `widget_media` joins the `MediaCache` sweep (`SlideCache.withMedia`), so it is resumed,
revision-keyed and pruned like playlist media. Page and fonts live in `tizen/js/slide-cache.js`
(`wgt-private/st-slides`, one page per widget, rev and transparency, fonts stored as their `data:`
URIs, fetched again when a new page names one held for over a day, since a deploy can change a
bundled face under the same name). A page is held only when it came from the URL asked for (no
redirect), as `text/html`, and carries a marker every slide or code-template render has (the stage,
or the `st-values` block), so a captive portal or proxy login is never stored; a font only when its
bytes are a font. A page held with all its fonts is mounted as a `srcdoc` frame sandboxed to
`allow-scripts`, like a held bundle, online and offline: `<base>` points everything not held at the
server, fonts are inlined, and a held photo or clip is handed over the web player's way: its URL
becomes `about:blank`, the page's own `MEDIA_SCRIPT` asks (`st-slide-media`) and the player answers
with the file as a Blob (a sandboxed frame may not load `file://`, measured in Chrome), read
without blocking where Tizen allows it. Online only files up to 4 MB are handed over (a larger clip
streams as before); offline up to 32 MB, for what failed to load. If no answer
comes, the page puts the server URL back after 8s. `#st-end` (#976) is set by the page on its own
`location.hash`, so it is no part of any key. Slides of future intervals of an offline schedule plan
(#818) are fetched and kept too. Pruned only when the current payload has assignments, never on an
empty or suspended one; wiped when the screen is deleted. The #790 live-field-patch setting changes
the page without a rev bump, but every data change does bump it, and Tizen applies no field patches,
so a held page from before a toggle shows the same values. Tested in Node
(`tizen-slide-cache.test.js`), the composed page in desktop Chrome (blob media, `data:` font, exit
armed) and on the Tizen 7.0 TV emulator: app killed and relaunched with the server gone, the slide
came back with its headline, photo and a 24 MB background clip playing and looping. Not yet on a
panel, and not on 4.0 (no storage API there, by design). Not yet: skipping a slide offline while something
is missing (Android's `OfflineGate`), and clips over 32 MB stay on the network.

**Large slides (`SLIDE_MAX_ELEMENTS`, #1277).** Server-side only: every player gets the same
rendered page, just with more elements in it, and the offline caches above hold every picture the
slide lists (up to 480 per slide at the 400 preset). Nothing changed in any player. The cost is
the player's: the page for a 400-element slide (300 words, 100 pictures) is about 110 KB (9 KB
gzipped) and renders on the server in about 1 ms, but a 2 GB stick, an old Tizen or webOS panel or
a Pi 3 may lay it out slowly or stutter on entrance animations. Measured only on the server; ❓ not
yet run on a slow player. The default (40) is what every player has always drawn.

**A clip that cannot load offline, Tizen (QA devices-p5-3).** A 4.0 panel holds no media (above), and
an unreachable `src` raises no media error there, so a playlist video during an outage stayed black
for its length plus the 5 s net. While the socket is down, a full-screen `<video>` that shows no
progress for 5 s (no movement of `currentTime`, no new `readyState` high, no more buffered) is now
skipped like any item that cannot play (`PlaylistPlayer._armVideoStallGuard`, the web player's
`armVideoStallWatchdog` idea with an offline-only limit). Online, and for a held clip that plays,
nothing changes. A clip in a rotating layout zone gets the same watcher (`stWatchVideoOffline`, shared
by both, armed by `ZoneRenderer._armZoneVideoStallGuard`) and moves only its own zone on; a one-item
zone has nothing to skip to and is left alone, and a suspended app never counts as a stall. vm test
`tizen-video-offline-stall.test.js`; not run on a TV emulator.

**Slide fonts on the web player (#972).** The page survives in the browser's HTTP cache and the media
comes over `postMessage` (#948), but a framed slide's fonts never did: Chrome keys the HTTP cache by the
requesting frame's origin too, and the slide's opaque origin is new on every load, so its `/fonts`
fetches are never reused, and offline every face was status "error". The slide now posts the font
paths it uses (`FONT_SCRIPT`, `st-slide-fonts`); the player fetches them same-origin through the
worker, which keeps them (`rd-fonts-v1`, cache-first, spared by activate), and sends back those that
failed; the frame adds them as `FontFace`s. `slide-media-offline-e2e` asserts the Inter face offline.

**Slide video poster frame.** The server takes the first frame of each video a slide shows, at most 1920
pixels on the long side, and the slide names it as the video's `poster` ([video-poster.md](video-poster.md)). Android and native download it,
scale it once to cover their screen and keep only that copy, so it shows offline. The web player (service
worker pin, asked over `st-slide-media`) and Tizen 5.0+ (`MediaCache`) keep it as served. Every other
player loads it from the server while online. Tests: `video-poster.test.js`, `tizen-slide-cache.test.js`,
`VideoPosterTest.kt`, `native/tests/test_video_poster.py`.

**Slide video as WebM on the native desktop player.** A slide's clips play in QtWebEngine, and the
QtWebEngine of the PySide6 wheels (the Windows installer bundles them) is built without proprietary
codecs: `canPlayType('video/mp4; codecs="avc1.42E01E"')` is `""`, and an H.264 clip in a slide never
plays, with nothing in the log. Measured 2026-12-05 on the installed v3.3.0 Windows player (the clip
never started in 35 s of screenshots). Debian's QtWebEngine 6.8.2 (the `.deb`, so Linux and Pi) has
H.264 and played the same slide. The macOS build bundles the same wheels, so it most likely declares
the capability too (not measured on a Mac). The native player now probes its engine at start
(`ui/codec_probe.py`) and on "no H.264, VP9 yes" declares `playback.slide_video_webm`; the server then
makes a VP9 copy of each uploaded non-WebM slide clip for that screen through the TV-safe copy queue
(`lib/video-variants.js` kind `webm`, [tv-safe-video.md](tv-safe-video.md)) and names it in that
screen's `widget_media` and slide page. Only the native player declares it; every other player's
slide engine plays H.264 and is unchanged. Tests: `video-variants-slide-webm.test.js`,
`native/tests/test_slide_video_webm.py`.

**AV1/VP9/HEVC videos as H.264 copies (#1174).** No player change is needed: for a screen whose
"Play AV1/VP9/HEVC videos from an H.264 copy" setting is on, the payload names the server's H.264
copy (file name and revision) once it is ready, which every player already loads. The Android player
(not shipped yet) probes `MediaCodecList` at start and, when a decoder for AV1, VP9 or HEVC is
missing, declares `playback.missing_video_codecs` and reports the list as `missing_video_codecs`, so
such a box needs no setting. The web player does the same from `canPlayType` /
`MediaSource.isTypeSupported` (not inside a BrightSign host or on Samsung SSSP, where video plays
outside the page), and skips a clip that plays with no picture (videoWidth 0) as a broken one, with a
`playback_error` device event. ProRes, DNxHD, CineForm and MPEG-1/2 get the copy on every screen.
Details in [tv-safe-video.md](tv-safe-video.md). Tests: `video-variants-h264.test.js`,
`video-variants-h264-route.test.js`, `qa9-codec-copies.test.js`, `qa9-fresh-video-codec-e2e.test.js`.

**Slide element conditions ("show this element when").** No player code: the condition, the field
values and the screen's zone travel in the slide page (`/api/widgets/:id/render?device=`), which
decides the first frame on the server and then re-checks every second and on each #790 field patch
with an inlined ES5 script (`server/lib/slide-visibility.js`). So every player that frames the
page has it, offline included, since a held page keeps checking on its own clock. Engines without
`Intl.DateTimeFormat#formatToParts` (Chrome 53 era) evaluate on the panel's local clock, which is
the screen's zone on a correctly set panel. Elements with a condition get their own compositing
layer: Android 7's WebView (Chrome 53) left a black band where a hidden element had been painted
without it. Tested on the web player (headless Chrome, `slide-visibility-e2e`), Android 7.0
(WebView 53) and Android 14 (WebView 113) emulators, and the native player on Windows 11
(PySide6 6.8.3, QtWebEngine on Chromium 122) and on Debian 13 amd64 (the `.deb` installed with apt,
distro PySide6 6.8.2, Chromium 122, under WSLg); not yet on a Pi, which runs that same package. Roku and other `render.server_raster` screens get a still frame of the page in
the screen's zone, so a time condition changes there only at the frame's next refresh.

**Bundle skip (#649).** A bundle may post `{ type: 'screentinker:skip', reason? }` to its parent
and the player moves on at once without counting a play ([html-bundles.md](html-bundles.md) has the
contract). The rules — which message counts, the reason's shape, and the once-per-pass guard — are
one module per language held to `shared/bundle-skip-vectors.json` (`server/lib/bundle-skip.js` for
web and Tizen, `BundleSkip.kt`, `logic/bundle_skip.py`). Who may ask differs by mount: the web player
and Tizen frame a bundle and match the message's `source` to the registered frame; Android and the
native player load it top-level, so an injected listener accepts only the bundle's own window and
forwards a random per-mount token the player checks. Ignored on a wall, in a synced group and in
wall zones (the shared clock), and in a campaign's full-screen step (a one-item zone). Proof of play:
`play_end` with `skipped: true`, which the server turns into a DELETE of that item's open row and a
throttle wind-back.

⚠️ Baselines: `playback.bundle` is in the **web** and **brightsign** baselines only. Those two are
served from this server, so there is no such thing as a panel stuck on last release's player.
Android and Tizen ship as installed artifacts and update when somebody updates them, so their
baselines must not claim it until a release that has it is fielded.

## Audio

| capability | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| `audio.mute` | ✅ `device:mute-changed` → `setVideoMuted`, incl. YouTube via the IFrame bridge | ✅ | ✅ incl. YouTube via `postMessage` | ✅ as web | ✅ incl. YouTube via the IFrame API | ✅ as Pi — shared engine (player media mute, not the OS mixer) |
| `audio.volume` | ✅ `set_volume` reads `payload.level` | ✅ reads `payload.level` (1.9.31) | ✅ `applyVolume` reads `payload.level` (1.9.31, incl. `tizen.tvaudiocontrol`) | ✅ as web | ✅ `payload.level` → PipeWire `wpctl` / ALSA `amixer`, player output as the fallback (e2e) | ✅ Core Audio endpoint volume (pycaw), the taskbar slider's own control; player output as the fallback |
| HolidayTinker playlist audio and NORAD panel (`#st-holiday-v1`) | ✅ soundtrack: the server sends a fullscreen Christmas run as one slide-audio bed (lib/festive-audio.js), played by SlideAudioPlayer under the player's mute; the page is silent. NORAD only inside the widget's own sandbox | ✅ one radio or library bed across a contiguous fullscreen run of HolidayTinker and TimeTinker items, under player mute, wall-follower and emergency rules; NORAD as a sibling frame (plugins/holidaytinker/docs/PLAYLIST-AUDIO.md) | ✅ soundtrack as Android | ✅ as web | ✅ soundtrack as Android (ui/extras.py) | ✅ soundtrack as Android |

## Display

| capability | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| `display.rotation` | ✅ native `rootView.rotation` — the ExoPlayer surface rotates with it | ✅ CSS transform | ✅ CSS + AVPlay `setDisplayRotation` for video | ⚠️ CSS cannot turn the hardware video plane; the host would have to (`roVideoMode`), and the page never calls `BS.setVideoMode` | ✅ QML rotation, Android's `orientationRotSwap` rule (unit-tested) | ✅ as Pi — shared engine (QML rotation) |
| `display.power` | ⚠️ conditional. `screen_off` needs owner / device-admin FORCE_LOCK / accessibility; `screen_on` is a **wake lock**, which works anywhere — but only since `812e89f`. On the fielded build `screen_on` is a logged no-op, which is why the Android baseline no longer claims this | ❌ a browser tab cannot power a panel — the overlay only paints black | ✅ both halves on every build, no signing needed: `showScreenOff()` / `clearScreenOff()`, plus the real panel API where `STDeviceControl` finds one | ⚠️ needs `hasHost()`. Media teardown always blanks; ❓ **CEC is unverified** — our XT245 resolves `@brightsign/cec` while the kernel logs `failed to get cec clock` and the display never responds | ⚠️ always blanks (overlay, e2e) and mutes; the real power-down is layered — DSI `bl_power`, HDMI-CEC, `wlopm`/`xset dpms`. ❓ CEC/DPMS unverified on hardware | ⚠️ always blanks (overlay) and mutes; DDC/CI VCP D6 + SC_MONITORPOWER for the real power-down. ❓ monitor power-down unverified on hardware (the VM has no DDC) |
| `display.resolution` | ❌ needs system/root | ❌ not addressable from a browser | ❌ no web-accessible mode setting on the TV profile | ⚠️ **declared but unreachable** — `st-bridge.js` exposes `setVideoMode`, the page never calls it, and no command maps to this capability | ❌ not declared | ❌ not declared |
| `display.brightness` (per-window dim, Tier 0) | ✅ `set_brightness` → `setWindowBrightness`, no privilege needed | ❌ | ❌ | ❌ | ✅ black dim layer, capped at 90% (e2e) | ✅ as Pi — shared engine (black dim layer) |
| Native video plane (per-display `native_video`, full-screen video at the output resolution) | ✅ opt-in: full-screen video on a SurfaceView instead of the TextureView (`NativeVideoPlane.kt`), so a 4K clip reaches a 4K panel on boxes whose UI renders at 1080p (Chromecast with Google TV: screen 3840x2160, UI 1920x1080). The image-as-video feature lets large still images on high-resolution Android outputs use an on-demand server-generated looping H.264 variant through that same native video plane. The server makes it with its own still-picture encoder (`server/lib/still-video`, Constrained Baseline, fitted to 3840x2160, no ffmpeg needed) in a separate process at the lowest CPU priority, one image at a time. Android downloads variants resumably into a revision-keyed local cache and plays the local file, not a network stream; the original still displays while a variant is unavailable and remains the playback fallback. Consecutive images share one decoder: on a decoder that can change size and is rated for 4K, the first image clip sizes it for 3840x2160 (`StillClipRenderers.kt`), and clips of the same size have the same SPS and PPS, so switching between those does not even reconfigure it. Only when no view transform is in play: a rotated stage, a wall slice, a counter-turned clip, fisheye and audio items stay on the TextureView. On the plane: hard cut in and out (no wipe), screenshots show the video black. Layout zones are not covered (ZoneManager keeps TextureViews). | ➖ the browser composes video itself | ➖ AVPlay is already the hardware plane | ➖ the video plane is already native | ➖ | ➖ |
| Preload the next item (per-display `preload_mode`, docs/player-preload.md) | ✅ Standard = off (as before). `images`: next image decoded, next slide built in a hidden second WebView (its videos show the poster frame). `all`: also the next clip on the second ExoPlayer (`preloadVideo`). | ✅ Standard = images (as before). `off`: nothing ahead. `all`: also the next clip in a hidden `<video>` the boundary mounts as it is; not on a wall, in group sync, on Vega or where video plays natively (SSSP); offered on Samsung SSSP and Vega too, where `all` reports `images` | ➖ not offered | ✅ the web player, Standard = images: next image decoded and slide built ahead; `all` reports `images` (video plays natively, `BS.hasHost()`) | ✅ Standard = off (as before). `images`: the next image or slide loads in the main surface's back slot (`Surface.prepare`, the slide in hold). `all`: also the next clip, paused on its first frame. Full screen only: not on a wall, in group sync or zones | ✅ as Pi (shared engine) |

⚠️ `PlayerCapabilities.kt` **does not declare `display.brightness`**, though `MainActivity` handles
`set_brightness` unconditionally. So an *updated* Android panel loses the per-window dim slider that
an un-updated one keeps via the baseline. See gap 2.

## Remote view and control

| capability | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| `remote.screenshot` | ⚠️ `captureView` always (a real frame of the player's own view); full-screen only with accessibility or MediaProjection. Declared **only** for the full-screen path | ⚠️ canvas only — same-origin content, and the alpha probe rejects frames where no pixels arrived | ⚠️ `captureAndSend` captures **images only**; anything else (video, YouTube, a slide, an alert card) gets an honest status card naming the item ("Playing: Emergency alert: <name>") and reading "Live preview unavailable for this item on Tizen" | ⚠️ `st-bridge.js` gates host framebuffer capture on **primary storage**; without a disk it falls back to canvas, which cannot read the video plane | ✅ `grabWindow()` — the whole scene incl. video and WebEngine, JPEG q40 ≤960 px (e2e) | ✅ as Pi — shared engine (`grabWindow()`) |
| `remote.stream` | ✅ | ✅ 1fps | ✅ 1s interval over `captureAndSend`, so the same image-only limit | ⚠️ as web | ✅ Android pacing 350–1200 ms (e2e: 18 frames / 6 s) | ✅ as Pi — shared engine |
| `remote.input` | ✅ `TouchInjector` — plain `dispatchTouchEvent`, no privilege | ✅ | ✅ `elementFromPoint().click()` + D-pad/volume keys | ✅ synthesised DOM events, needs no host | ✅ Qt mouse/key events into the player window; POWER/HOME/VOLUME mapped | ✅ as Pi — shared engine (Qt events into the player window) |
| `remote.screen_share` (3.0, [screen-share.md](screen-share.md)) | ✅ `ScreenShareReceiver` (bundled libwebrtc) into a TextureView; capture shows the share; ❓ device run | ✅ in a browser and the iOS app; withheld in the webOS / Vega shells | ⚠️ Tizen 10+ only (Samsung's spec); capture is an honest card; ❓ hardware run | ❌ WebRTC behind `camera_enabled`, undocumented for receive — withheld | ✅ the server's receiver in the QtWebEngine RTC page (page run in Chromium e2e); ❓ Pi run, VP8/VP9 software decode | ✅ as Pi (macOS too) |

## Lifecycle

| capability | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| `system.restart_player` | ✅ `launch` / `refresh` | ✅ `location.reload()` | ✅ `location.reload()` via `STDeviceControl` | ⚠️ needs `hasHost()` so the host rebuilds the widget. **A page-initiated reload does not reliably bring an roHtmlWidget back** — that darkened a customer's panel on 2026-07-28, which is why neither `st-bridge.js` nor the baseline offers this without a host | ✅ `refresh` reconnects and re-pulls; `launch` raises the window | ✅ as Pi — shared engine |
| `system.reboot` | ⚠️ **device owner only** (`STPolicy.reboot()`). Off-owner it degrades to an accessibility power *dialog*, which needs someone at the screen | ❌ a browser tab cannot reboot its host | ⚠️ only on a **partner-signed** panel where `STDeviceControl.capabilities().reboot` is true | ⚠️ `RebootSystem()` via the host | ✅ via the root helper (`st-helper reboot/poweroff`), declared only when it is installed | ✅ helper verb `reboot` — verified in the Win11 VM: reboot, auto-logon, watchdog, back online unattended |
| `system.self_update` | ✅ APK OTA (`UpdateChecker`), and `update` forces a check. An APK signed by another key than the installed app is reported (`device:ota-status` `ota_failure: signature_mismatch`, and the Force update log line older players send) and shown on the device page and the Screens card until the screen runs that version (#1167, `server/lib/apk-ota-failure.js`). The device page also marks an app behind the served APK (#1165) | ❌ the server deploys the player; there is nothing for it to update | ❌ a `.wgt` is installed by the panel, not the app | 💀 **for the dashboard button.** The host really does self-update — `autorun.brs` polls `CheckPackageUpdate` every `PKG_CHECK_MS` — but that is a host-side poll on a socket it is not listening to. The page declares `system.self_update` behind `hasHost()`, the dashboard renders "Force update", and `index.html` has **no `update` branch at all**. See gap 3 | ✅ 30-min poll + `update`; the root helper re-verifies the .deb's sha256 against the server in the root-owned `/etc` config before apt runs it (a forged `screentinker-pi` package is refused); a `block_uninstall` hold is lifted for the upgrade and restored. Verified 2.2.3→2.2.4 on Trixie arm64, automatic and dashboard-triggered | ✅ `update` + 30-min poll → download → helper re-verifies sha256 with the admin-configured server → silent install; 2.2.3→2.2.4 verified in the VM |
| `system.os_update` | ❌ the OS is the TV vendor's | ❌ | ❌ | ❌ | ✅ `device:os-health` report (pending and security OS updates, reboot needed, under-voltage/throttling, last upgrade) every 6 h and on `os_health_check`; `os_update` installs through the root helper (`os-upgrade security\|all`, `apt-get upgrade --with-new-pkgs`, never a removal) and reboots only if needed. Scheduled per screen, group or workspace (lib/device-health.js) | ❌ Windows Update manages the OS |
| `system.os_health` (report only) | ✅ `device:os-health` 90 s after registering, every 6 h and on `os_health_check` (telemetry/OsHealth.kt): the security patch date (warns past 6 months, error past 12) and, as device owner on Android 8+, a pending system update. Installs nothing | ❌ | ❌ | ❌ | ✅ via `system.os_update` (Check now takes either) | ✅ pending Windows updates by KB number, security first, Defender definitions left out; reboot pending (registry). Windows Update / WSUS / Intune install; the player never does |

### Zero-touch enrollment (#1194)

Not a capability (nothing is declared or sent to the player): whether a player can start with an
enrollment key and add itself to a workspace with no pairing code. See
[`zero-touch-enrollment.md`](zero-touch-enrollment.md).

| | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| enrollment key | ❌ needs an app update (device-owner provisioning bundle or managed configuration); pair by code or `POST /api/provision/pair` meanwhile | ✅ `/player#enroll=<key>` (or `?enroll=`): exchanged once at `POST /api/enroll`, removed from the address, falls back to the pairing code when refused. `test/web-player-enroll-e2e.test.js` in Chromium | ❌ the packaged `.wgt` carries no key; the TV browser on `/player#enroll=` works as Web | ❌ the autorun package carries no key yet | ✅ `screentinker-pi setup URL --enroll KEY` / `raspberry-pi-setup.sh --native URL --enroll KEY` (key in `/etc/screentinker-pi/enroll.key`, 0640); used once, never re-presented after a refusal or a dashboard delete. Exercised against a real server; ❓ not yet on a Pi | ⚠️ as Pi (shared engine), key in `config.json` or `enroll.key` by hand: the installer takes no key yet. ❓ not run on Windows |

## Device management

Android device-owner territory. Everything here is ❌ elsewhere for the same reason — no equivalent
privilege model exists on those platforms — so the column is collapsed. Tizen and BrightSign both
decline these explicitly and in writing in their own capability modules.

| capability | Android | Web / Tizen / BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|
| `system.kiosk` | ⚠️ owner-only. Off-owner `startLockTask()` is screen pinning, which prompts — unusable on a panel with no input | ❌ no device-owner concept | ✅ the player IS the session; `kiosk_lock` hides the on-device Exit, `lock_now`/`power_menu` handled | ✅ topmost fullscreen shell window; `kiosk_lock` hides the on-device Exit; the helper watchdog relaunches the player (exit 42 = operator exit) |
| `system.brightness` | ⚠️ `WRITE_SETTINGS` **or** owner (`setSystemSetting`) | ❌ | ⚠️ declared only when a sysfs backlight or a DDC/CI monitor is detected | ⚠️ declared only when DDC/CI (dxva2 VCP 10) or WMI WmiMonitorBrightness answers. ❓ unverified on hardware |
| `system.screen_timeout` | ⚠️ same gate as above | ❌ | ⚠️ X11 sessions only (`xset s`/`dpms`) | ✅ helper verb → `powercfg /change monitor-timeout-ac/dc` (verified: 600000 ms → 600 s) |
| `system.install_apk` | ⚠️ owner **or** a foreign DPC that delegated the install scope | ❌ not an APK platform | ⚠️ `install_apk {url}` installs a **.deb**; any package other than the player itself needs `allow_package_install` at setup (maintainer scripts run as root) | ✅ .exe/.msi via the helper: the release is sha-verified; anything else needs `allow_package_install` (verified refused without it) |
| `system.shell` | ✅ declared unconditionally — it is an **app-UID** `sh -c`, not root, so it works at any tier. Handled in `WebSocketService` | ❌ | ✅ Android's output format byte-for-byte, as the service user (e2e) | ✅ as Pi — shared engine; the one-shot command runs `powershell -NoProfile -Command <cmd>` as the signed-in player user |
| `system.pty` | ❌ the app-UID shell has no PTY and never declares it | ❌ | ✅ interactive PTY over `device:pty-*` (e2e incl. resize and ordered exit) | ✅ as Pi — shared engine; PowerShell over ConPTY |
| `system.time` | ⚠️ owner-only | ❌ | ✅ via the helper; `set_time` switches NTP off (Android's owner API requires auto-time off too) | ✅ `set_timezone` IANA→Windows via tzutil (verified); `set_time` sets the clock and turns off w32time sync |
| `system.device_owner` | 💀 **declared by nobody.** See the red section above | ❌ | ❌ an Android concept | ❌ an Android concept |

## Synchronisation and resilience

| capability | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| `sync.clock` | ✅ `GroupScheduleController` | ✅ | ✅ `syncedNow()` + `schedule-eval.js` | ✅ as web | ✅ Android's clock-schedule engine: two players switched item within 2 ms of each other on every boundary (e2e, image items). ❓ video drift correction (seek/rate nudge) not yet run on hardware | ✅ as Pi — shared engine |
| `sync.native` | ❌ no native protocol | ❌ | ❌ | ⚠️ `st-sync.js` / SyncManager, gated on module presence **and** BOS 8.2.10+ (below the floor the module can resolve and silently do nothing, which on a wall means every panel reports healthy while drifting). ❓ **unverified on hardware** | ❌ | ❌ |
| `offline.cache` | ✅ `ContentCache` + `DownloadCoordinator`, resumable (Range/If-Range), revision-keyed | ✅ service worker, resumable chunked prefetch, revision-keyed; declared only when a worker is genuinely **controlling** the page | ⚠️ `js/media-cache.js` caches media to `wgt-private` — **new at HEAD**, absent from the fielded build, and declared at runtime only where the platform grants storage | ❓ **unverified.** See gap 4 | ✅ Android's cache rules — resumable Range/If-Range, revision sidecars, READY-then-USABLE; cold start from the cached playlist before the network | ✅ as Pi — shared engine |

---

## Proof of play: the rules every player follows

What a screen played reaches Reports as `play_logs` rows, from `device:play-event` messages
(`play_start`, `play_end`). The web player, Android and Tizen follow the same rules (QA pass 6,
devices-p6-1 to p6-5):

- **One row per showing, always closed.** The open play ends before the next one starts, even when
  the next item is the same one coming round again (a one-item playlist on Android used to open a
  new row each loop and close none).
- **A multi-zone layout records per zone.** Each zone sends its own `play_start` / `play_end` with
  `zone_id` (and `layout_id` in a campaign layout step); there is no whole-screen row for a zoned
  screen. Every open zone play ends when the stage is torn down. Zone plays are sent live only (the
  offline queue pairs one full-screen start with one end). Wall followers record nothing (the leader
  does).
- **An item that loops in place still logs each loop.** A zone holding one item, and on Tizen a
  one-item full-screen playlist, ends its play and starts a new one once per slot
  (`max(1, duration_sec || 10)` seconds). Without it the one row stayed open and the server's
  stale-play sweep closed it at the item's length + 60 s with `completed = 0`.
- **A campaign ends what it starts** (QA pass 7 devices-p7-1, p7-2). Its zones follow the two
  rules above (Tizen through `ZoneRenderer._zoneLogShow` with `campaignLog`, the web player through
  `zoneLogShow` with the zone's `rotates` flag, Android through `ZonePlayLog`), so a one-item zone
  logs one closed row per loop. The step leaving the screen ends its rows before the next step's
  start: its zone or full-screen plays, and its layout row with `layout_end` (`layout_id`). The
  same at a step that keeps the stage (#1094), at the idle screen and when the campaign stops
  (web `campaignEndLayout`, Tizen `CampaignPlayer.endLayout`, Android `CampaignStepLog`).
- **No loop row at the step end** (QA pass 8 devices-p8-1). A step's zones render after the fade,
  so a one-item zone's last loop can fall a few ms before the step ends. Android ends the zones'
  plays and cancels their loop timers at the step end, before the fade, and holds a loop tick that
  falls within 500 ms of the step end (`ZonePlayLog.loopDeferMs`), so a 30 s step of a 10 s item
  logs three rows, not three and a 0-1 s one.
- **Started offline, ended online.** The item on screen when the socket comes back has no row on
  the server (its start was offline), so its end queues it whole with its real start and flushes,
  instead of sending a bare `play_end` that closes nothing (QA pass 7 devices-p7-4: web
  `nextItem`, Tizen `player.onPlayEvent` in `app.js`, Android `OfflinePlayEnd`, native
  `App.play_event`). The native player also counts a play as offline until `device:registered`
  arrives on the new socket (the server refuses events before it), and an auth-error with
  `retry: true` or "Not authenticated" never clears its pairing (it registers again), as Tizen.
- **The backlog belongs to its pairing.** Reset, a change of server and a lost identity drop the
  offline play queue with the schedule plan (#825), so it is never replayed under another device
  identity (Tizen `clearOfflinePlays`). The server writes no backfill for a device with no
  workspace (an unpaired one): it acks the batch with `written: 0, unpaired: true` (devices-p7-5).
- **A backlog batch leaves the player only when a reply names it.** Every player (web and legacy,
  Tizen, native, Android) sends one `play_offline` batch at a time with a `batch_id` and keeps it
  until `device:play-offline-ack` settles it: the server echoes `batch_id` and lists in `ids` every
  `client_event_id` it stored, already had, or refused for good (`retry: true` when a database
  error stopped it part way). No reply in 30 s (a send into a dying socket, a lost reply, a refused
  write): the same batch goes again, backing off to 5 minutes; the server ignores ids it already
  holds, so a resend never double-counts. A connect or disconnect forgets the batch in flight (not
  its plays). An older server replies with counts only: that reply settles the batch in flight on
  the connection it went out on, and a second reply owed to a resend is ignored; once a connection
  has carried a reply with `ids`, a count-only reply on it is ignored (it can only be an older
  primary's, relayed late by a replica), and a replica does not relay a count-only reply at all. A
  replica settles a batch once it is in its outbox, and keeps it there until the primary has stored
  all of it: a partial store (`retry`) is not done, the same op goes again. Until 3.4.x the players dropped a batch 4 s after sending it,
  reply or not (shared rules: `server/lib/offline-play-queue.js` `nextBatch` / `onAck`; tests
  `offline-play-delivery.test.js`, native `test_offline_play_queue.py`, `OfflinePlayDeliveryTest.kt`).
- **The name** (`content_name`) is the filename, else `widget_name`, `name` or `title`; an emergency
  alert card reads "Emergency alert: <name>", where <name> is the alert's headline when the card
  carries one (`alert_headline`, the most severe live alert's, set by `lib/cap/feeds.js` `cardItem`),
  else its `widget_name` (the feed or hook name); else the widget type or MIME type, else "content";
  never a stream address. The native Pi player's `display_name` rule, on Android in `PlayName.kt`,
  on Tizen in `stPlayName` and in the web player in `playItemName`.

On the server (`ws/deviceSocket.js`, `lib/play-throttle.js`, `lib/play-backfill.js`):

- **The throttle is per item and zone.** The same item in the same zone of one screen opens at most
  one row per 2 s, and a zone opens at most 4 rows per 2 s whatever the items, which bounds a runaway
  0-second playlist. A different item is not dropped: an emergency alert that cuts in a second after
  an item started gets its row (the throttle used to be per device and dropped it).
- **The stale-play sweep is for lost ends only.** It closes a row still open past the item's length +
  60 s (1 hour for an item with no stored length) with `completed = 0`. A player that follows the
  rules above never leaves a row open that long while the item is on screen.

## Emergency alerts cut in

Every player holds an ordinary playlist change until the item on screen finishes (#157, with a
60 s backstop) — unless the OUTGOING playlist has at most one item, which has no next item to
rotate to, so its replacement lands at once (web `outgoingNeverAdvances`, Tizen `load()`, Android
`PendingSwap.shouldDefer(outgoingCount)`; many -> one still defers). Raising an emergency alert replaces the playlist with its card, which is exactly
that case, so the card used to arrive up to a minute late. The contract that fixes it:

- **Server.** The CAP alert card (`server/lib/cap/feeds.js` `cardItem`, the hidden `cap_alert`
  widget — emergency feeds, emergency-alert hooks and Zapier all show it) carries `interrupt: true`.
  So does every item of a head office "activate now" alert (`lib/corporate/emergency-live.js`,
  flagged in `buildPlaylistPayload`), so activating or ending one cuts in the same way.
  Nothing else carries it: `buildPlaylistPayload` strips the field from every other item, on the one
  path solo, group, wall and corporate payloads all leave by. A CAP feed configured with its own
  playlist sends that playlist without the flag.
- **Players.** When the SET of interrupt items (by item identity) differs between the playlist on
  screen and the one arriving — raised, cleared, or another feed taking over — the player swaps at
  once, mid-item. It also ends an interactive-page (#473) session that is holding the playlist,
  instead of parking the update behind it. An ordinary edit, the set unchanged, defers exactly as before.
- **Walls and groups.** A wall follower already applies every update at once and obeys the leader's
  index; the flag makes the leader swap immediately too, so the whole wall switches together.
  An alert payload carries no `group_sync`, so a synced group leaves sync for the alert and
  every member swaps on its own; sync resumes from the payload after the all-clear.

| | Android | Web (+ Vega, BrightSign) | Tizen | Raspberry Pi / Windows (native) |
|---|---|---|---|---|
| no deferral on an interrupt change | ✅ `PendingSwap.shouldDefer(interruptChanged)` + `Interrupt` (`PlaylistSelection.kt`), JVM-tested | ✅ `interruptChanged` in `handlePlaylistUpdate` (+ `legacy.html`) | ✅ `PlaylistPlayer.interruptChanged` in `load()` | same contract, implemented in `native/` |
| interactive hold ended, not parked | ✅ `updatePlaylist` drops the hold | ✅ page hidden, `kioskDropHold()` | ✅ `dropHold()` before `park()` | same contract |

## Idle attract loop on interactive kiosks (#1006)

An interactive webpage widget (#473) can carry `attract_idle_min`, `attract_playlist_id` and
optional `attract_quiet_start` / `attract_quiet_end`. After that many minutes without a touch on the
kiosk item the player loops the attract playlist over the stage; the first touch brings the kiosk
home back and is swallowed (it never presses what sits under the finger). The server sends the
playlist's published items top-level as `attract_playlists` (`lib/kiosk-attract.js`), only when there
is one, so it plays offline. The rules (`parseAttract`, `inQuietHours`, `AttractClock`) are held to
`shared/kiosk-attract-vectors.json`. The #473 hold is unchanged: the clock is blocked while a
visitor session holds the playlist, and the base playlist stays on the kiosk item while the loop runs.

| | Android | Web (+ webOS, Vega, BrightSign) | Tizen | Raspberry Pi / Windows (native) | Roku, embedded |
|---|---|---|---|---|---|
| rules | ✅ `KioskAttract.kt`, `KioskAttractVectorsTest` | ✅ `KioskLogic` (`lib/kiosk-logic.js`) | (copy carries them, unused) | ✅ `logic/kiosk_attract.py`, `test_kiosk_attract.py` | n/a |
| loop + wake | ✅ `KioskAttractController`: own `TriggerOverlay`, catcher view; images and videos only | ✅ `attractStart` / `#attractShield` (+ `legacy.html`); any item but YouTube | ❌ ignores the setting, stays on the kiosk | ✅ `ui/attract.py`, QML catcher `MouseArea` (no app-wide filter); images and videos only | ❌ ignore it (no interactive pages) |
| offline | ✅ media downloaded like trigger media | ✅ cached in localStorage, pinned with trigger media (`pinExtras`) | n/a | ✅ in the cached payload, kept by the download queue | n/a |
| run on hardware | ❓ JVM tests only | ❓ unit + structural tests | | ❓ offscreen tests only | |

## Where the four declaration sites disagree with each other

| | Android | Web | Tizen | BrightSign | Raspberry Pi (native) | Windows (native) |
|---|---|---|---|---|---|---|
| declaration site | `telemetry/PlayerCapabilities.kt` | `declaredCapabilities()` in `index.html` | `js/capabilities.js` | **`index.html` again** | `native/screentinker_native/capabilities.py` (`CAPABILITIES_ALWAYS` + `declared_capabilities()`) | `capabilities.py` (`CAPABILITIES_ALWAYS`) + `platform/windows/ops.py` `extra_capabilities()` |

⚠️ **`brightsign/st-bridge.js` `computeCapabilities()` IS DEAD CODE.** It is exported as
`BS.capabilities`, and nothing calls it: `grep -n "BS\.[a-zA-Z]*(" server/player/index.html` lists
23 bridge calls and `capabilities` is not among them. The BrightSign declaration actually comes
from the web player's `declaredCapabilities()`, and the two disagree substantially:

| capability | `st-bridge.js` says | `index.html` actually declares | which is right |
|---|---|---|---|
| `offline.cache` | `navigator.serviceWorker` **exists** | a worker is **controlling** the page | index.html. The bridge's version is the exact lie that shipped on the XT245 |
| `remote.screenshot` | needs `probe.storage_present` | any 2d canvas | the bridge. A canvas cannot read the video plane |
| `remote.stream` | needs `probe.storage_present` | unconditional | the bridge |
| `system.self_update` | needs `probe.storage_present` | needs `hasHost()` | the bridge — staging `autorun.zip` needs a volume |
| `display.rotation` | needs a host (`roVideoMode`) | unconditional (CSS) | the bridge, for video |
| `display.power` | needs `CecClass` | needs `hasHost()` | roughly equivalent |
| `display.resolution` | host **or** `VideoOutputClass` | needs `hasHost()` | the bridge |
| `system.restart_player` | needs a host | unconditional | the bridge — see the 2026-07-28 incident |
| `sync.native` | module **and** OS ≥ 8.2.10 | `ScreenTinkerBSSync.available()`, which is **module presence only** | the bridge. `index.html` skips the firmware floor |

**`server/test/brightsign-capabilities.test.js` is 199 lines of thorough tests for this dead
function.** Every one passes, and none of them constrains what a BrightSign actually declares. That
is worse than no coverage: it reads as proof.

The fix is small and belongs to whoever owns those files — have `declaredCapabilities()` return
`BS.capabilities()` when `BS.isBrightSign()`, and the storage/firmware gating that was already
written and tested starts being true.

---

## Real gaps worth closing

Prioritised by how visible the failure is to an operator.

**Gaps 1, 2 and 5 are closed** (gap 1 shipped in 1.9.31; 2 and 5 are on
`fix/player-parity-small-gaps` and unreleased). ⚠️ **The baselines below have deliberately NOT been
moved** — per the rule in this document a baseline entry moves when the fix *reaches displays*,
which is the release AFTER the one carrying it. Moving them together would grant a capability to
every panel still running the old build.

⚠️ **Gaps 3 and 4 were implemented, audited, and REVERTED.** Both are still open, and both are now
known to be considerably more expensive than "small". Their rows record what the audit found, so the
next attempt starts from the traps rather than rediscovering them.

| # | gap | difficulty | why it matters |
|---|---|---|---|
| 1 | ✅ **`set_volume` payload mismatch** (`server/player/index.html`, `tizen/js/app.js`) — accept `level` (0..1) alongside `value` (0..100). | **trivial** — one line each | The volume slider is dead on 3 of 4 players. Highest visibility, lowest cost in the list. **Fixed and released in 1.9.31** (`volumeLevelFromCommand()`). |
| 2 | ✅ **`PlayerCapabilities.kt` under-declares.** Add `display.brightness` (Tier 0, `setWindowBrightness`, always available) and `system.device_owner` under `if (isOwner)`. | **trivial** | Updating an Android panel currently *loses* it the per-window dim slider, and keeps the Tier-2 stand-in in `player-capabilities.js` necessary. **Fixed** — both declared; the `system.kiosk` stand-in can retire one release after this ships. **The gap was wider than written**: `remote.screenshot` and `remote.stream` were gated on the accessibility service while `captureScreen()` falls through to `ScreenshotCapture.captureView`, a plain view draw with no permission check — so a Tier-0 panel *lost live view and screenshots by updating*, and a granted MediaProjection never became a capability at all (nothing re-declares on consent, so the operator granted it, capture started, and the server went on refusing). Both are now unconditional, matching the baseline's own reasoning. `display.power` remains conditional on purpose — see the DELIBERATE list in `player-parity-baselines.test.js`. |
| 3 | ❌ **REVERTED — BrightSign "Force update" is a dead button.** `index.html` has no `update` branch; the host self-updates on its own poll. | **NOT small — needs host work first** | Wiring the button to `CheckPackageUpdate` was tried and withdrawn. The update path is **synchronous and unbounded** (no `SetTimeout` on either transfer), so a slow failing download blocks the message loop past `WATCHDOG_MS` (120s), fabricating a crash event and rebuilding the widget. Worse, `MAX_ATTEMPTS_PER_VERSION` is 3 and the counter carries **no version binding**, so three presses on a bad link refuse that panel *every future version* until someone clears the registry by hand. `cfg.self_update` is not in the probe payload either, so an opted-out fleet shows a button guaranteed to do nothing while the dashboard toasts success — and `update` is allowed as a **group broadcast**, so one click can start N synchronous downloads. Prerequisites: a transfer timeout under the watchdog, a version-bound (or manual-exempt) attempt counter, a result message so the toast can tell the truth, and `self_update` in the probe. Until then, **withdrawing the claim is the cheaper honest fix.** |
| 4 | ❌ **REVERTED — `declaredCapabilities()` should defer to `BS.capabilities()` on BrightSign.** | **NOT small — the bridge's list is not a superset** | Deferring wholesale was tried and withdrawn: the two lists disagree in **both** directions. The bridge gates `remote.screenshot`/`remote.stream` on `storage_present` alongside `system.self_update`, but that reasoning is stale — the player captures via `@brightsign/screenshot` into **RAM** (`/tmp`) and falls back to canvas, so both work with no disk and deferring *removes working controls*. Only `system.self_update` is genuinely storage-gated. The bridge also declares `playback.transitions` unconditionally, where the page checks `transitionRuntimeReady()` — an over-declare on the one platform where the UMD/`nodejs_enabled` collision silently kills transitions. And `offline.cache` gets *looser*, not stricter: the bridge omits the page's `swRegistrationFailed` check. Compounding all of it, `probeHost`'s 3s timeout sets `answered = true`, so a late `probe-result` is discarded **for the page's lifetime** — and `autorun.brs` runs a blocking update check *before* entering the message loop, making a >3s answer plausible. A correct fix is a per-capability MERGE, not a wholesale hand-off, plus fixing the probe timeout. |
| 5 | ✅ **The capture-bootstrap button is hidden where it is needed** (`device-detail.js`, `can('remote.screenshot')`). | **small** | Server-side gating is fixed; the UI half is not. **Fixed** via `isAndroidDevice()`, mirroring `platformFamily()` in `server/lib/player-capabilities.js` — all four signals in the same order, since a Tizen TV registers `android_version: 'Tizen 6.5'` and an Android-test-only helper classifies every Samsung panel as Android. ⚠️ The gate is Android-and-nothing-else, **not** "Android that lacks `remote.screenshot`": `/api/devices/:id` ships `capabilitiesFor()`, which flattens declared and baseline into one array, and the android baseline *contains* `remote.screenshot` — so that condition hides the button from all ~440 undeclared panels. The dashboard cannot currently distinguish "declared" from "baseline-filled" at all; if a future gate needs that, the API must expose the raw declaration. |
| 6 | **Tizen `remote.screenshot` is images-only.** Video and YouTube return a status card. AVPlay has no readable surface for a canvas. | **hard**, possibly impossible | Honest today, but an operator checking a video panel gets a card instead of a picture. |
| 7 | **BrightSign transitions/PiP over video.** DOM composited over a hwz hardware plane may be invisible. The likely fix is `roVideoMode.SetGraphicsZOrder("front")`, deliberately not applied blind. | **medium**, ❓ **needs hardware** | Changing z-order blind risks hiding video entirely on a player that currently works. |
| 8 | **BrightSign offline caching is unproven either way.** See below. | ❓ **needs hardware** | |

### The BrightSign `offline.cache` question, stated honestly

A real XT245 on alpha exposes `navigator.serviceWorker`, and then never even fetches `sw.js`:
registration is refused, so there is no worker, no content cache and no offline playback. That unit
runs **BSN Supervisor** (`autorun.createdby = Supervisor 2.1.18.3`) rather than our
`brightsign/autorun.brs`, and Supervisor's widget has no `storage_path` — the setting our own host
script does set (`storage_path: "/cache"`, `storage_quota: "1073741824"`) and the precondition for a
widget having persistent storage at all.

So this is *very likely* a widget CONFIG issue rather than a platform limit. **It is unverified: no
one has yet watched a player running our package register a worker.** Until someone has, this
document does not claim it, the `brightsign` baseline does not grant it, and the player declares it
only when a worker is genuinely in control — a refused registration reports
`app_error/sw_unavailable` to the server rather than a `console.warn` on a display nobody has a
console for.

## Correctly impossible — do not "fix" these

- **`system.reboot` on web.** No API exists. A browser tab rebooting its host would be a browser
  vulnerability.
- **`display.power` on web.** The overlay is the honest maximum; the panel stays lit.
- **Device management off Android.** No equivalent privilege model exists on Tizen or BrightSign,
  and a web player has no device to manage.
- **`system.self_update` on web.** The player *is* the deployment; there is nothing to update.
- **`sync.native` off BrightSign.** It is BrightSign's own protocol, and the clock-derived one is
  the cross-platform answer that already works everywhere.
- **`display.resolution` off BrightSign.** No other platform exposes mode setting to an app.

---

## Baselines: what an un-updated display is assumed to be able to do

~446 fielded displays declare nothing and fall back to `BASELINE` in
`server/lib/player-capabilities.js`. Because v1.9.29 is the first build in which *any* player
declares anything, every display reading a baseline is running **v1.9.28 or older by construction**
— so each entry below is justified against `git show v1.9.28:<player source>`, not against HEAD.

`server/test/player-parity-baselines.test.js` pins these to the player sources.

### Corrections made in this pass

| baseline | change | evidence |
|---|---|---|
| `android` | **removed `display.power`** | v1.9.28 `MainActivity`: `"screen_on" -> Log.w("no privileged wake path on a non-rooted panel — no-op")`. The ON half is dead on 100% of fielded panels, and one capability renders **both** buttons. |
| `android` | **removed `system.reboot`** | `STPolicy.reboot()` requires device owner; off-owner v1.9.28 shows the accessibility power *dialog* — which on the accessibility-enabled panels common in this fleet paints that dialog **over the signage**. Owner provisioning is unreleased (#161 / PR #168 still open), so "device owner AND pre-1.9.29" is effectively an empty set. |
| `tizen` | **added `display.power`** | v1.9.28 `app.js` implements both halves with no signing and no panel API: `showScreenOff()` / `clearScreenOff()` + `keepAwake()`. Unlike Android, neither half is privilege-gated. Withholding it hid a working control on every Tizen panel. |
| `web` | **removed `audio.volume`, then RESTORED it in 1.9.31** | Removed when v1.9.28 `index.html` contained the string `set_volume` zero times. Restored once the handler landed — this player is served by the server, so there is no fielded build to lag behind. |
| `brightsign` | **removed `display.power`, `system.reboot`, `system.restart_player`, `offline.cache`** (and `audio.volume`, restored in 1.9.31 with `web`) | All five need a host bridge (`hasHost()`) or a service worker that a Supervisor-built widget refuses. `system.restart_player` is the 2026-07-28 panel-blackout path. `offline.cache` is the documented lie this whole model exists to stop. |

### When a baseline may move

A baseline describes what an **un-updated** display can do, so the question "has this shipped?"
has two different answers depending on how the player reaches the screen.

**Served by the server — `web`, `brightsign`.** The player is a document this server hands out. A
display running against this build *is* running this build's player; there is no such thing as a
browser panel stuck on last release's. So the baseline moves the moment the server ships the fix,
and holding it back hides a control that already works. `test/player-parity-baselines.test.js`
judges these two against the working tree, in **both** directions.

**Shipped as a device artifact — `android`, `tizen`.** The player is an APK or a `.wgt` sitting on
the panel. Cutting a release puts nothing on any screen; a panel updates when somebody updates it,
and this repo cannot know how many are still back on which build. These are judged against the
**previous release**, and only in the over-claim direction: "the baseline claims it, so the shipped
player had better implement it" is always worth failing on, while "HEAD gained the handler, so add
it to the baseline" is a guess about the fleet, not a fact about it. A panel that HAS updated
declares its own capabilities and never reads the baseline at all.

The cost of the one-directional rule is that a stale entry can sit here after the artifact really
has reached the fleet. That is a judgement call about panels, so a person makes it in
`server/lib/player-capabilities.js` and records why — which is what the Tizen `audio.volume` note
there is doing right now.

> This distinction was learned the hard way. The test used to read "shipped" as *the newest tag*,
> which is HEAD on a release commit — so tagging 1.9.31 flipped every biconditional at once and
> demanded a baseline change for displays that could not possibly have the fix yet. The build went
> red naming a baseline, with nothing in the diff to explain it.

### Consequence, deliberately accepted

`server/services/scheduler.js` gates the nightly scheduled reboot on `system.reboot`. Removing it
from the Android baseline means scheduled reboots now **no-op for undeclared Android panels**
instead of logging `scheduled reboot fired` for a panel that never rebooted. That log line is the
stated reason the gate exists; skipping is the honest answer, and an owner panel on v1.9.29+
declares `system.reboot` for itself and is unaffected.

### The resulting baselines

| capability | android | tizen | brightsign | web |
|---|---|---|---|---|
| `playback.*` (all 7) | ✅ | ✅ | ✅ | ✅ |
| `audio.mute` | ✅ | ✅ | ✅ | ✅ |
| `audio.volume` | ✅ | ❌ the fielded `.wgt` has no handler | ✅ since 1.9.31 (runs the served player) | ✅ since 1.9.31 |
| `display.rotation` | ✅ | ✅ | ⚠️ graphics only | ✅ |
| `display.power` | ❌ `screen_on` is a no-op | ✅ | ❌ needs host | ❌ |
| `display.brightness` | ✅ Tier 0, since v1.9.10 | ❌ | ❌ | ❌ |
| `remote.screenshot` / `remote.stream` | ✅ view capture | ✅ images only | ✅ native capture, see note | ✅ |
| `remote.input` | ✅ | ✅ | ✅ | ✅ |
| `system.restart_player` | ✅ | ✅ | ❌ widget may not return | ✅ |
| `system.self_update` | ✅ | ❌ | ❌ needs host | ❌ |
| `system.reboot` | ❌ owner-only | ❌ | ❌ needs host | ❌ |
| `sync.clock` | ✅ | ✅ | ✅ | ✅ |
| `offline.cache` | ✅ | ❌ playlist JSON only | ❌ ❓ unverified | ✅ |

**Note on BrightSign capture.** The table used to read "❌ no video plane", on the reasoning that a
DOM canvas cannot read the hardware plane a hwz player puts video on. That is still true of the
canvas, but it is no longer the path taken: `st-bridge.js` `captureScreen()` uses the native
`@brightsign/screenshot` module, which composites both planes. Confirmed on hardware (XT245,
BrightSignOS 10.0.16); the module's API is unchanged between OS 9 and 10 — `syncCapture` /
`asyncCapture` with `destinationFileName`, and `fileName` still honoured as an alias. It needs
`require()` (i.e. `nodejs_enabled:true`) but **not** `BS.hasHost()`, so it works on widgets with no
messageport. On a widget with no node integration at all — one built by the BSN Supervisor — the
path really does fall back to canvas, and there the player now paints "Video is playing on the
hardware plane and cannot be captured" instead of a silent black frame. The **baseline** still
withholds both because it cannot tell those two widget kinds apart; every player that runs our page
declares them for itself regardless.

Everything conditional at runtime on every platform that has it at all — `system.kiosk`,
`system.brightness`, `system.screen_timeout`, `system.install_apk`, `system.shell`, `system.time`,
`system.device_owner`, `sync.native`, `display.resolution` — is absent from **every** baseline, and
a test enforces that.

## What is tested, and what cannot be

`server/test/player-parity-baselines.test.js` reads the player sources and fails when they and the
claims disagree:

- every baseline and command-map name is in the vocabulary, and no baseline has duplicates;
- **the dead-button rule** — every gated command has a branch in some player;
- **the unreachable-capability rule** — every gating capability is either declared by some player's
  source or granted by some baseline. *This is the test that would have caught the
  `system.device_owner` bug*;
- a device-owner Android panel can actually be sent all five Tier-2 commands, and an ordinary one is
  still refused them **by name**;
- `audio.volume` and `offline.cache` are **biconditional** against the player sources, so a fix in a
  player fails the test until the baseline is updated;
- no baseline claims a conditional capability, and the BrightSign baseline claims nothing behind
  `hasHost()`;
- every capability-shaped string quoted in any player is one the server knows — the server's parser
  *drops* unknown names, so a typo silently removes a control rather than raising anything.

**Not testable from source, and asserted nowhere:** whether CEC reaches a real display; whether a
widget built by our own `autorun.brs` is permitted to register a service worker; whether SyncManager
genuinely holds a wall in frame lock; whether transitions and PiP are visible over a hwz video
plane. Each is marked ❓ above and needs hardware.
