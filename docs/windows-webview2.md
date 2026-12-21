# WebView2 for web content on the native Windows player (#1281): assessment and design

Status: **design only, no code.** Written 2026-12-21 after the smaller steps of #1281 landed (the
player declares `playback.web_no_h264`, the device page and the Windows guide explain the limit and
the workaround). Nothing below has been run on Windows.

## The problem

The native Windows player shows web pages, HTML bundles, slides and YouTube items in the QtWebEngine
of the PySide6 wheels (`PySide6-Addons==6.8.3`, `native/packaging/windows/requirements.txt`). Qt
builds that QtWebEngine without proprietary codecs, so it has no H.264 and no AAC:
`canPlayType('video/mp4; codecs="avc1.42E01E"')` is `""` and `MediaSource.isTypeSupported` is false
(measured on the 6.8.3 wheel with `ui/codec_probe.py`). YouTube serves ordinary videos as VP9 too,
so they play. A YouTube **live stream** is offered only as H.264 and stays a black box, and so does
any third-party web video that is only offered as H.264. Uploaded videos are unaffected
(QtMultimedia, Windows' own decoders), and slide clips already get WebM copies (#1105).

## Options

| | option | H.264 | verdict |
|---|---|---|---|
| A | QtWebEngine built with `-webengine-proprietary-codecs` | yes | **No.** A multi-hour Chromium build to maintain per Qt release, and the H.264/AAC patent licensing then falls on whoever distributes the binary (us). Newer PySide6 Windows wheels no longer ship QtWebEngine at all (#1104), so this path is getting more expensive, not less. |
| B | Microsoft Edge WebView2 in a separate borderless top-level window, owned by the player window and placed over the slot | yes (Windows Media Foundation) | **Feasible**, recommended for a first, opt-in step with a narrow scope (below). |
| C | WebView2 as a child HWND inside the Qt scene, through `QWindow.fromWinId()` and Qt Quick's `WindowContainer` (Qt 6.7+) | yes | Possible, but no better than B where it matters: a native child window is still drawn above the whole scene graph (the "airspace" problem), so it cannot rotate, fade or sit under an overlay. It ties the hard part to Qt's foreign-window support, which differs between Qt releases. Revisit only if B's window management turns out to be fragile. |
| D | WebView2 composition hosting (`CoreWebView2CompositionController`) rendered into a texture Qt can draw | yes | **No** for now. WebView2 renders into a DirectComposition visual, not into a texture. Getting its frames into Qt's D3D11 RHI means Windows.Graphics.Capture of that visual or `CapturePreview` (a PNG per frame): far too slow for video, and a lot of untestable native code. |
| E | Leave the app and use the web player in Chrome or Edge on that PC | yes | **Already the documented workaround** (`/guides/windows-digital-signage.html#youtube-live`). Loses the native player's extras (helper, self-update, PTY, OS health) on that screen. |

## Licences

The project is MIT and ships no GPL, AGPL or SSPL code (AGENTS.md); `scripts/license-check.js` is
the gate for the server, and `native/packaging/windows/requirements.txt` lists the licence of every
Windows dependency.

- **WebView2 Runtime** (Microsoft, Evergreen). Not shipped by us in the recommended design: it is
  preinstalled on Windows 11 and arrives on Windows 10 through Edge and Windows Update. Microsoft's
  terms allow redistributing the Evergreen Bootstrapper or Standalone Installer with an application,
  should the installer ever need to add it. The player must treat a missing runtime as "fall back to
  QtWebEngine", never as an error. Check the current distribution terms before bundling an installer.
- **WebView2 SDK** (`Microsoft.Web.WebView2` NuGet). Needed for `WebView2Loader.dll` (about 150 KB,
  the documented entry point `CreateCoreWebView2EnvironmentWithOptions`) and for the interface
  definitions. The package carries its own licence file, a permissive BSD-style text at the versions
  we looked at; **verify the exact text of the pinned version** before shipping and copy it into the
  installer's notices.
- **Python side.** `comtypes` (MIT) and `pywin32` (PSF) are already Windows dependencies (pycaw,
  the helper), so a raw COM host adds no new Python package. The alternative, **pywebview**
  (BSD-3-Clause) with `pythonnet` (MIT) and `clr-loader` (MIT), works but brings the .NET runtime
  bridge, WinForms and several packages into the installer, and AGENTS.md asks for a discussion before
  any new dependency. Neither route involves GPL code. Do not use the `webview` bindings that wrap
  GTK on Linux; they are irrelevant here and pull in LGPL stacks.
- **Codecs.** H.264 and AAC come from Windows' own Media Foundation, licensed with Windows. We
  distribute no codec. On Windows "N" editions without the Media Feature Pack, WebView2 has no H.264
  either; the probe below covers that.

## Recommended design (option B, opt-in, Windows only)

### Switch and fallback

- A setting, default **off**: `web_engine: "webview2"` in the per-instance config
  (`%ProgramData%\ScreenTinker\config.json`, the file that already holds `display` per instance),
  later perhaps a per-device dashboard setting once it has been proven on real screens.
- At start, with the switch on, the player loads `WebView2Loader.dll`, calls
  `GetAvailableCoreWebView2BrowserVersionString`, and creates one environment. Any failure (no DLL,
  no runtime, `HRESULT` error, timeout) logs once and leaves every item on QtWebEngine, exactly as
  today. Not Windows, switch off, or a failed start: the existing code path, byte for byte.
- Then it runs the same codec probe in WebView2. Only if WebView2 says H.264 is playable does the
  route below apply; the player then stops declaring `playback.web_no_h264`. On an N edition the probe
  says no, and the player keeps QtWebEngine and the declaration.

### Scope of the first step

Routed to WebView2 only when **all** of these hold, otherwise QtWebEngine as today:

1. The item is a **YouTube item** (`kind="youtube"` in `player/engine.py`) or a **remote web page**
   item (`kind="web"` with an `http(s)` source that is not one of our own widget renders).
2. It plays **full screen** (single mode): not in a zone, a campaign layout step, a wall zone or PiP.
3. The stage rotation is 0 (a native window cannot be turned by the QML rotor).
4. No interactive kiosk session (`ui/kiosk.py` keeps its own QtWebEngine profiles and wipe rules).

Bundles, slides and widgets stay on QtWebEngine: they depend on `setHtml` with a base URL, the
`st-slide` scheme (`ui/slide_scheme.py`) and console bridges, and slides already get WebM copies.

### Mechanics

- One borderless, non-activating, owned top-level window (`WS_POPUP`, owner = the player's
  `QQuickWindow` HWND, `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` so it never takes focus or shows in the
  taskbar), sized to the stage's screen geometry, hidden until used.
- One `ICoreWebView2Controller` in it, created once and reused, with its own user data folder per
  instance (`%LOCALAPPDATA%\ScreenTinker\webview2\<instance>`), since two players on one PC (#927)
  must not share one. `AdditionalBrowserArguments`:
  `--autoplay-policy=no-user-gesture-required`, as the guide already uses for Chrome and Edge.
- **YouTube origin.** QtWebEngine loads `youtube_html()` with a `screentinker.com` base URL so the
  embed has a valid origin (a bare embed gives YouTube's Error 153). WebView2's `NavigateToString`
  has no base URL, so the page is answered for a fixed URL on that origin through
  `AddWebResourceRequestedFilter` + `WebResourceRequested` (only that one URL; everything else goes
  to the network). This is the first thing to prove on Windows.
- **Bridges.** The play-to-end shim (`YT_CONSOLE_SHIM`, #624) reports through `console.log`, which
  Slot.qml reads. In WebView2 the shim posts the same lines with `window.chrome.webview.postMessage`,
  read in `WebMessageReceived` and handed to the engine with the slot's token, the same token check
  every slot event gets.
- **Show and hide.** The engine keeps driving the QML slot as it does now, but for a routed item the
  slot reports ready when WebView2's `NavigationCompleted` fires, and the window is shown at the
  moment the slot would be revealed. Leaving the item hides the window and navigates to
  `about:blank` (stops the video and its audio). Transitions into and out of web items already cut
  (`docs/player-parity.md`, transitions table), so nothing is lost there.
- **Mute and volume.** `ICoreWebView2_8.IsMuted` for the player's mute; the IFrame API for live
  mute changes, as now.
- **Overlays.** The native window is drawn above the whole Qt scene. Identify, the status screen,
  the settings menu, screen share, Talk video and the suspended card must
  hide it while they are up (one `overlay_active` signal the stage already knows how to compute is
  enough), or they would be invisible on a screen showing a routed item.
- **Remote screenshot and stream.** `stage.grab()` uses `QQuickWindow.grabWindow()`, which cannot see
  a native window: a routed item would show black in the dashboard. Fill the slot's area with
  `ICoreWebView2.CapturePreview` (PNG) for screenshots; for the live stream, show a "web content
  (WebView2)" placeholder frame rather than black, and say so in the parity table.
- **Threading.** WebView2 needs an STA thread with a message pump. The Qt UI thread on Windows is STA
  and pumps messages, so everything WebView2 runs on the UI thread through `comtypes` COM objects for
  the completion handlers. Never from the asyncio network thread.
- **Crashes.** `ProcessFailed` (browser or renderer gone) tears the controller down and falls back to
  QtWebEngine for the rest of the session, with one `log_remote` line.

### Where it would live

- `native/screentinker_native/platform/windows/webview2.py`: loader, environment, controller,
  window, handlers. Imported only on Windows, only with the switch on.
- `native/screentinker_native/logic/web_engine_route.py`: the pure decision (item kind, mode,
  rotation, kiosk, switch, runtime state) so it can be unit-tested on Linux.
- `player/engine.py`: one call to the route at the point where it builds `kind="youtube"` /
  `kind="web"` (`PlaybackEngine.item_dict`), and the show/hide calls where the slot is revealed.
- `app.py` `capabilities()`: no `playback.web_no_h264` when WebView2 is active and its probe says
  H.264.
- `packaging/windows/screentinker.spec` and `ScreenTinker.iss`: ship `WebView2Loader.dll` (x64) and
  its licence text.

## Risks

- **Untestable here.** None of this runs on Linux or in CI; WebView2 needs Windows. The COM
  interface definitions must match the SDK's vtable order exactly; a wrong slot is a crash, not an
  error. Generating them from `WebView2.tlb` with `comtypes.client.GetModule` avoids hand-written
  vtables.
- **Airspace.** Every overlay that is added later must remember to hide the native window. A test
  that lists the overlays in `Main.qml` and checks each one is wired to `overlay_active` keeps that
  honest.
- **Focus and z-order.** An owned popup follows its owner, but Windows may still reorder it after a
  display change, a UAC prompt or a session switch. Re-assert position and z-order on
  `screenChanged` and on show.
- **Evergreen updates.** The runtime updates itself; a WebView2 update can change behaviour under a
  fielded player. The fallback on any failure keeps the screen playing.
- **Two engines, two caches.** Cookies and storage are not shared between WebView2 and QtWebEngine;
  a site that needs a login works in one and not the other.
- **Memory.** WebView2 starts its own Edge processes (about 100 to 200 MB) next to QtWebEngine's.
  On a 4 GB mini PC that matters; create the environment lazily, on the first routed item.

## Test plan

On Linux, in `native/tests` (pytest, mocked):

1. `logic/web_engine_route.py`: every rule above (kind, zone, campaign, wall, PiP, rotation, kiosk,
   switch off, runtime missing, runtime probe says no H.264) as a table test.
2. `platform/windows/webview2.py` with `ctypes.WinDLL` and `comtypes` replaced by fakes: a missing
   DLL, a failing `CreateCoreWebView2EnvironmentWithOptions`, a timeout, and `ProcessFailed` all end
   in "QtWebEngine for this session" with one log line; the user data folder is per instance.
3. `app.capabilities()`: `playback.web_no_h264` is declared exactly when no engine in use plays H.264.
4. The YouTube page for WebView2 posts with `chrome.webview.postMessage` and is served only for the
   one fixed URL.

On Windows (manual, then a scripted check on the reporter's machine, who offered to test):

1. Windows 11 and Windows 10 22H2 x64 with the Evergreen runtime: a YouTube live stream item and a
   web page embedding one play, with sound, muted and unmuted from the dashboard.
2. Runtime removed (or the loader DLL renamed): the player starts, plays the same items on
   QtWebEngine (black live stream, as today), and still declares `playback.web_no_h264`.
3. Windows 10 N without the Media Feature Pack: the WebView2 probe says no H.264 and the player
   stays on QtWebEngine.
4. Identify, settings menu, screen share and Talk over a routed item: each one is
   visible.
5. Remote screenshot of a routed item shows the page (CapturePreview); the live stream shows the
   placeholder.
6. Two instances on two monitors (#927): each plays its own routed item on its own monitor, after a
   reboot too.
7. A 24-hour soak with a playlist alternating a live stream, an uploaded video and a slide: no
   leaked Edge processes, memory flat.

## Open questions for the owner

- Is the scope above (YouTube and remote web pages, full screen only) enough for the reporter's case?
  Their content is an HTML **bundle** that embeds a live stream, which this first step does not
  cover. Bundles in WebView2 need the bundle served for a fixed URL (as for YouTube) and the bundle
  skip bridge (#649) moved to `postMessage`: a second step.
- comtypes raw COM (no new Python package, more of our own code) or pywebview with pythonnet (less
  code, a .NET bridge and several new packages in the installer)? This design assumes comtypes.
