# WebView2 for web content on the native Windows player (#1281)

Status: **built, opt-in, off by default.** Every part that does not need Windows is unit-tested on
Linux (below). Seen on a Windows 11 VM (no GPU, no sound card) on 2026-12-30; what was and was not
looked at is under "Tested, and not".

## Why

The native Windows player shows web pages, HTML bundles, slides and YouTube items in the QtWebEngine
of the PySide6 wheels (`PySide6-Addons==6.8.3`). Qt builds that QtWebEngine without proprietary
codecs: `canPlayType('video/mp4; codecs="avc1.42E01E"')` is `""` and `MediaSource.isTypeSupported`
is false (measured on the 6.8.3 wheel). Ordinary YouTube videos still play (VP9), but a YouTube
**live stream** is offered only as H.264 and stays a black box. Uploaded videos are not affected
(QtMultimedia), and slide clips get WebM copies (#1105).

Microsoft Edge WebView2 uses Windows' own media stack, so H.264 and AAC play with no codec licensing
on our side. Building QtWebEngine with `-webengine-proprietary-codecs` was ruled out: a very large
build to maintain, and the H.264 licensing would fall on us as the distributor.

## Switching it on

Off unless one of these says otherwise; the first that says anything wins:

1. The environment variable `ST_WEB_ENGINE` of the player process: `webview2` or `qtwebengine`.
2. The admin config `%ProgramData%\ScreenTinker\config.json`: `"web_engine": "webview2"` (or
   `"qtwebengine"` to keep a PC off whatever the dashboard says).
3. The dashboard: device page, Device Info tab, Settings, **Show web content in Microsoft Edge WebView2** (Windows
   players only). Stored as `devices.webview2`; the payload then carries `web_engine: "webview2"`,
   and only for that screen.

The rules are `logic/web_engine.py` `wanted()`.

## What goes to WebView2, and what stays

Routed (`logic/web_engine.py` `routable()`), only on the **main surface in single mode** (full
screen, not zones, campaign layouts, wall zones or the trigger overlay, and not while a
picture-in-picture is up), not on a wall or in a
sync group, and only with the screen **not rotated**:

- YouTube items (the same `youtube_html()` page QtWebEngine gets),
- HTML bundles (the cached, flattened render, or its server URL before it is cached),
- web page widgets (`widget_type` `webpage`, the server's render page).

Everything else stays in QtWebEngine exactly as before: slides (their offline `st-slide` scheme is
QtWebEngine's, and their clips already get WebM copies), every other widget (the queue chime, room
panel and other bridges live in `Slot.qml`), interactive kiosk pages (#473, their own profiles and
wipe rules), zones and walls.

## How it works

| Piece | File |
|---|---|
| The rules (switch, route, overlays, console bridge, capability) | `native/screentinker_native/logic/web_engine.py` |
| Window, state machine, fallback | `native/screentinker_native/ui/webview2_host.py` |
| COM through comtypes | `native/screentinker_native/platform/windows/webview2.py` |
| The vtable table, generated from the SDK header | `native/screentinker_native/platform/windows/webview2_abi.py` |
| Its generator and check | `native/packaging/windows/webview2_abi_gen.py` |
| Engine hook | `player/engine.py` `webview2_spec()`, `render()`, `_external_ready/_event/_failed` |
| Scene | `Slot.qml` kind `external` (an empty slot), `Surface.qml` `externalReady()`, `Main.qml` |

1. When the switch is on, the host loads `WebView2Loader.dll`, asks for the installed runtime
   (`GetAvailableCoreWebView2BrowserVersionString`), creates one environment (user data folder
   `<state dir>\webview2`, per player instance; browser argument
   `--autoplay-policy=no-user-gesture-required` through `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`), and
   one controller in its own window: frameless, never activated, owned by the player window, the
   player window's size and place.
2. It navigates to `about:blank` and runs the same codec probe QtWebEngine gets
   (`ui/codec_probe.py` `PROBE_JS`). Only when WebView2 says H.264 plays does it become usable.
3. For a routed item the engine gives the main Surface an `external` item (an empty slot) and the
   host loads the page, hidden and muted. HTML items (a YouTube page, a cached bundle) are answered
   by the host itself for a fixed URL next to the base URL QtWebEngine would have used
   (`https://screentinker.com/st-wv2-doc-N.html`, `<server>/st-wv2-doc-N.html`) through
   `WebResourceRequested`, so the page's origin and relative URLs are the same as before and
   YouTube sees the referrer it needs. Every request for such a URL is answered by the host (the
   page, or a 404), so none reaches the network: nothing contacts screentinker.com. URL items are
   simply navigated to.
4. When the page has loaded (`NavigationCompleted`, then 250 ms), or after 8 s in any case, the
   slot is marked ready, the Surface reveals it as any item, and its `shown` event shows the window
   and applies the item's sound.
5. The page's console lines the player listens for (YouTube play to end #624, bundle skip #649)
   reach the engine through a script injected into every top-level document
   (`AddScriptToExecuteOnDocumentCreated`, `chrome.webview.postMessage`), as the same slot events
   `Slot.qml` produces.
6. Another item shown on the main surface, a cleared surface, or a switch to zones hides the window
   and navigates to `about:blank`.
7. When WebView2 becomes ready (at start, or when the switch is turned on by a new playlist), the
   item already on screen is rendered again if WebView2 may take it
   (`engine.handover_to_webview2()`). Without this, a lone item from the cached playlist, rendered in
   QtWebEngine a few seconds before WebView2 was ready, stayed there (black, for a live stream);
   found in the first Windows VM run.
8. Each time an item's verdict changes the player log says so: `WebView2: showing <name>`,
   `WebView2: <name> stays in QtWebEngine (<reason>)` (for example `WebView2 is starting`, `screen
   rotated 90`, `layout mode zones`, `picture-in-picture is up`), and `WebView2: handed the item on
   screen over (<name>)`.

### Fallbacks

Any of these leaves `usable` false for the rest of the session (or until the switch is turned off
and on), logs one line to the device log, and puts an item that was showing back in QtWebEngine:
no comtypes or not Windows, no `WebView2Loader.dll`, no runtime, a COM error or a failed creation,
no answer within 20 s, the runtime's own probe saying no H.264 (a Windows "N" edition without the
Media Feature Pack). A browser process that died (`ProcessFailed`) does the same, but WebView2 is
started again after 10 s, then 1, 5 and every 30 minutes, and takes the item on screen back when it
works; helper processes WebView2 repairs itself (kinds 4 to 6) change nothing. A single page that fails to
load goes back to QtWebEngine (which retries it with its own back-off) while WebView2 stays usable
for the next item; that item is not offered to WebView2 again until the next playlist. A rotation of
the screen or a picture-in-picture appearing hands the current page back as well (and the item goes
back to WebView2 as soon as that has passed).

### Capability

`playback.web_no_h264` is declared when QtWebEngine has no H.264 **and** WebView2 is not in use with
H.264 (`declare_no_h264()`). So with the switch on and a working runtime the dashboard's note goes
away; with the runtime missing it stays, which is also how an operator sees that the switch did not
take. The new declaration is sent with a fresh register at once and again 15 s later: a register
asked for while the socket is not up is dropped (`net/link.py`), and the register on connect then
carries the current answer anyway.

## Limits (by design, documented)

- **Drawn above the Qt scene.** The window hides whenever something full screen must be seen: the
  settings menu and PIN pad, the status or suspended card, Identify, an active screen share, Talk, a
  trigger overlay, screen off (blank), the attract loop and the kiosk layer (`covered()`). The page
  keeps playing, silent, behind them and comes back after. Persistent things are never a cover (the
  screen would stay black for as long as they stay): a **picture-in-picture** sends the item back to
  QtWebEngine instead, and the **meeting-room share code badge** is not visible over a WebView2
  page.
- **Sound**: the two engines never play the same item at once. The WebView2 page loads muted and
  is unmuted only when its slot is revealed, which is the moment the Surface unloads the
  QtWebEngine slot it replaces; a back slot in QtWebEngine is always muted; a hidden or covered
  WebView2 page is muted, and leaving it navigates to `about:blank`.
- **Window brightness (dim) is not applied** to a WebView2 page. Use the panel's own brightness.
- **No transitions** into or out of it (web items already cut on this player). A **freeze** hold
  item right after a WebView2 page cannot pause it: the page keeps running for the hold.
- **Screenshots and the live stream** read the screen's own pixels for the window (`QScreen
  .grabWindow(0, ...)`), because `grabWindow()` of the scene cannot see a native window. Video that
  Windows puts on a hardware overlay plane may come out black in those pictures.
- **Volume**: mute and unmute only (`ICoreWebView2_8.IsMuted`). The volume slider already sets the
  Windows endpoint volume on this player, which applies to WebView2 too. A runtime older than
  `ICoreWebView2_8` plays with sound and cannot be muted per item.
- **Touch and mouse** on a routed page go to the page (the window takes clicks, never the keyboard
  focus). The settings menu still opens with Esc twice and from the dashboard. Remote touch from
  the dashboard (`remote.input`) reaches the Qt scene, not a WebView2 page.
- **Cookies and storage** are WebView2's own, separate from QtWebEngine's.
- **Memory**: WebView2 starts its own Edge processes (about 100 to 200 MB) next to QtWebEngine.

## Licences

- **WebView2 Runtime** (Microsoft, Evergreen): not bundled. Preinstalled on Windows 11, installed
  with Edge and Windows Update on Windows 10. Missing runtime = QtWebEngine.
- **WebView2 SDK** `Microsoft.Web.WebView2` 1.0.4402.50: only `WebView2Loader.dll` (x64) is
  bundled. Its `LICENSE.txt` is BSD-3-Clause (redistribution in binary form allowed with the
  notice); `build.ps1` appends it to `THIRD-PARTY-NOTICES.txt`, which the installer shows and
  installs. The package's `NOTICE.txt` covers its build tools (wv2winrt), which are not shipped.
- **comtypes** (MIT) and **pywin32** (PSF) were already Windows dependencies. No new Python package,
  nothing GPL, AGPL or SSPL.
- **Codecs**: Windows' own Media Foundation. We distribute none.

## The COM table and how it is kept right

A COM call goes through a vtable slot; one method out of order calls the wrong function. So
`webview2_abi.py` is never written by hand. `webview2_abi_gen.py` reads the C vtable structs
(`typedef struct <I>Vtbl`) of `WebView2.h` from the SDK package, which list every slot in order with
the interface that declares it, and writes each needed interface's IID, base, slot count and own
methods with their parameters. The committed table came from SDK **1.0.4402.50** (header sha256
`048394849ecbb20f1c60f1f6adfe08d0b78bf9ab17d22193f8876d911db2b17d`). `build.ps1` downloads that exact
package (pinned version and nupkg sha256), runs the generator with `--check` against its header,
and refuses to build on any difference. `webview2.py` builds comtypes interfaces from the table;
handler callbacks take interface arguments as raw addresses and AddRef them explicitly, and
`LPWSTR` outputs are freed with `CoTaskMemFree`.

To move to a newer SDK: download it, run
`python native/packaging/windows/webview2_abi_gen.py <WebView2.h> --version <new>`, update
`$wv2Version` and `$wv2Sha256` in `build.ps1`, and run `native/tests/test_webview2.py`.

## Tested, and not

Tested on Linux (`native/tests/test_webview2.py`, `server/test/webview2-setting.test.js`,
`server/test/web-no-h264-note.test.js`):

- the switch: off by default; environment over admin config over dashboard;
- the route: which items, only full screen, single mode, upright, no wall or group;
- the table: every vtable is its base plus its own methods; known IIDs and slot numbers; every
  method the backend calls exists; the generator parses a header excerpt;
- the comtypes build, with a stand-in for comtypes: slot counts and the C types of every call made;
- the host with a fake backend: off = QtWebEngine; on with a runtime = WebView2; runtime missing,
  COM failure, an exception on start, timeout, no H.264 and a dead browser process = fallback; a
  page loads hidden and muted and shows on reveal; overlays hide it; console events; a page that
  fails goes back alone; switching off hands the item back; the same page is not reloaded;
- the engine: a YouTube item and a cached bundle go to WebView2; zones, rotation, other surfaces, a
  host that is not usable, or an item refused this payload stay in QtWebEngine; a failed page is
  shown again in QtWebEngine;
- the startup race found on the Windows VM, with the real engine, the real host (fake backend) and
  the app's glue: a cached item shown before WebView2 was ready is handed over when it becomes
  ready, and its next showing stays there; the switch turned on by a payload hands over the item on
  screen; the switch turned off puts it back in QtWebEngine; an item WebView2 may not take is left
  alone; only a page that failed is refused until the next playlist;
- the capability, the stage's overlay and screenshot hooks;
- the external slot through the real `Surface.qml` and `Slot.qml` (offscreen Qt, a child process):
  nothing is revealed until Python says ready, then `ready` and `shown` come back; the host window
  (offscreen) follows the player window, is owned by it and never takes focus;
- the server: column, payload only when on, route, activity log, dashboard toggle, never copied.

Seen on a Windows 11 VM on 2026-12-30 (installer built from this code, a YouTube live stream, a bundle
that embeds one, an MP4 and a slide in a playlist; step numbers from the script below):

- the loader, the COM calls, H.264 and the live stream (1, 3, 3a, 4 without sound), the bundle (5);
- the whole playlist turning for several rounds from a cold start, photographed every 3 s: no black
  web item, nothing left over from the one before (6);
- Identify covers the stream, which comes back after it; the dashboard's screenshot shows it (7, 8);
- rotating to portrait and back (9), and killing WebView2's browser process (11): the item goes to
  QtWebEngine and WebView2 has it again after 10 s.

The VM found two faults no unit test could. A player started without the focus had the taskbar over
the picture, because Windows shows it for a flashing taskbar button; and putting the player back on
top with `SWP_NOOWNERZORDER` left the WebView2 window behind it, so web items were black. The player
now checks whether a taskbar is over it at start and whenever the WebView2 window comes or goes.

**Not looked at on Windows:** a real graphics card (hardware video overlays), sound, the settings menu
and a screen share over the stream (7), zones (10), a missing loader DLL (12), the config and
environment overrides (13), two monitors (14), and a run of several hours (15).

## Windows VM test script

Running from source instead of the installer: the Windows entry point is
`native\packaging\windows\player_main.py` (`python -m screentinker_native` runs the Linux
`__main__`, which imports `fcntl`); with the embeddable Python, add the `native` source folder to
`python312._pth`; set `ST_WEBVIEW2_LOADER` to the SDK's `build\native\x64\WebView2Loader.dll`.

Prerequisites: Windows 10 22H2 or 11 x64 VM, a build from this branch (`build.ps1`), a test server
with a screen paired, and a playlist with (a) a YouTube **live** stream item, (b) an HTML bundle
that embeds a live stream (`https://www.youtube.com/embed/<live id>`), (c) an uploaded MP4, (d) a
slide, (e) a web page widget. Mute the VM's audio output.

1. Build: `build.ps1` prints "webview2_abi.py matches ...", and `WebView2Loader.dll` sits in
   `C:\Program Files\ScreenTinker\_internal\`. `THIRD-PARTY-NOTICES.txt` ends with the WebView2 SDK
   licence.
2. Switch off (default): the live items are black, as today. The device page shows the
   "cannot play H.264" note. `player.log` has no "WebView2" lines.
3. Turn the dashboard toggle on and save. Within a few seconds `player.log` shows
   "WebView2 ready: H.264 plays", the device log shows "WebView2 in use", and after the next
   register the device page note is gone (`playback.web_no_h264` no longer listed).
   3a. Restart the player with the toggle on and the live item as the only item: it starts black
   in QtWebEngine, and within a second of "WebView2 ready" the log shows "WebView2: handed the item
   on screen over" and the stream plays. If it does not, the log line
   "WebView2: <name> stays in QtWebEngine (<reason>)" names why.
4. The live stream item (a) plays with picture and sound. Mute and unmute from the dashboard.
5. The bundle (b) plays its embedded live stream.
6. The MP4 (c) and the slide (d) still play as before, and the switch between them and (a) or (b)
   shows no stuck window: the WebView2 page disappears when the next item is revealed.
7. Open the settings menu, Identify, and a screen share over (a): each is visible, and (a) comes
   back afterwards.
8. Take a screenshot and start the live stream from the dashboard while (a) plays: the page is in
   the picture (note whether the video area is black: hardware overlay).
9. Rotate the screen in the dashboard to portrait: (a) goes back to QtWebEngine (black), nothing is
   left floating. Rotate back.
10. Assign a layout with zones: zones play in QtWebEngine, no WebView2 window is left on screen.
11. Kill `msedgewebview2.exe` in Task Manager while (a) plays: the player logs the failure, (a)
    shows again in QtWebEngine, the note returns after the next register.
12. Uninstall or block the runtime (rename the loader DLL in `_internal`): the player starts,
    logs "WebView2 not used", items play in QtWebEngine.
13. Set `"web_engine": "qtwebengine"` in `%ProgramData%\ScreenTinker\config.json` with the toggle
    on, restart the player: WebView2 stays off. Then `ST_WEB_ENGINE=webview2` for the process wins
    over the config.
14. Two instances on two monitors (#927), both switched on: each page stays on its own monitor,
    also after a reboot.
15. Leave it running for a few hours: no growing number of `msedgewebview2.exe` processes, memory
    flat.
