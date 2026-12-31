# ScreenTinker — Tizen TV Player (`.wgt`)

A Samsung **Tizen TV / signage** web port of the ScreenTinker player. It speaks the
**exact same `/device` socket.io protocol** as the Android player, so a Tizen
display pairs and plays from the same dashboard with no server changes.

## What it does
- Enter a server URL → connects to `{server}/device` (socket.io v4).
- Registers, shows a **6-digit pairing code**; you claim it in the dashboard
  (Devices → Pair a display). On `device:paired` it switches to playback.
- Reconnects automatically with a stored `device_id` + `device_token`.
- Renders **multi-zone layouts** (matching the Android player) when a layout is assigned —
  each zone has its own percent geometry, `z_index`, `fit_mode`, background, and rotates its
  own assignments independently — and falls back to **fullscreen single-zone** when no
  layout is set, looping:
  - **image** → shown for `duration_sec` (min 3s)
  - **video** (`/api/content/{id}/file` or `remote_url`) → plays to end, then next; single item loops
  - **YouTube** (`mime video/youtube`) → muted autoplay `<iframe>` embed
  - **widget** → `<iframe>` of `{server}/api/widgets/{id}/render`
- Sends `device:heartbeat` every 15s (with best-effort Tizen telemetry).
- Keeps the screen awake (`tizen.power` / Samsung `appcommon` screensaver-off).
- **Video walls** (mirrors the web player): when the device is a wall member the payload
  carries `wall_config`; the stage is positioned (in vw/vh) as this screen's slice of the
  wall, the leader broadcasts `wall:sync` and followers align index + drift-correct their
  video to the leader's clock. Per-tile `rotation` is not applied yet (matches the web
  player); video walls have no Android equivalent.

## Files
```
config.xml          Tizen TV web-app manifest (privileges, profile, icon)
index.html          setup / pairing / stage screens
css/style.css
js/app.js           device protocol client (register, pair, heartbeat, state)
js/device-control.js Samsung B2B/system fleet control (device:command) — #125
js/player.js        fullscreen playlist renderer + layout zones (ZoneRenderer)
js/campaign.js      3.0 campaigns: whole layouts and full-screen items as steps
js/kiosk-logic.js   #473 interactive-page rules (copied from server/lib by build-wgt.sh)
js/kiosk-session.js #473 interactive-page surface (framed iframe, idle reset, usage queue)
js/socket.io.min.js socket.io-client v4.7.5 (bundled)
icon.png
build-wgt.sh        package (signed if Tizen CLI present, else unsigned)
```

## Build
```bash
./build-wgt.sh            # -> ScreenTinker.wgt
```
Without the Tizen CLI this is an **unsigned** `.wgt`.

> **Why the released `.wgt` is unsigned:** Samsung **distributor** certificates
> are locked to the **DUID** of the signer's own TVs, so a `.wgt` we signed would
> not install on your TV anyway. Releases therefore ship it unsigned (for
> inspection only). To actually run it, use **path A** (no signing) or sign it
> yourself with your own certificate (**path B**).

### Samsung Apps TV (Seller Office) package
```bash
./build-wgt.sh --store    # -> ScreenTinker-store.wgt
```
Same app, one difference: the manifest inside is rewritten for the **consumer** store. The
Seller Office pre-test (2026-09-18) refuses the SSSP manifest on four counts that are all one thing —
`background-support="enable"` and every `developer.samsung.com` privilege other than
`network.public` (`b2bcontrol`, `systemcontrol`, and the `b2b*` family) are **partner-only**. On a
consumer TV those APIs are absent anyway and `device-control.js` reports `unsupported`, so nothing
is lost. `config.xml` itself is never edited; the copy in the staging dir is, so the SSSP build keeps
its fleet-control surface. Never tick extra privileges in a Tizen Studio project for the store
upload — that is how the rejected 2.0.8 package got fifteen of them.

Sign it with the `ScreenTinker` profile (the default) and upload the file as it comes out: the store build puts
the renewed author certificate in (`store-cert/`, valid until 2041) and checks both signatures. Do **not** re-sign
it with a Samsung certificate, the store refuses an update signed by another author. Details and the reasons:
[STORE-SUBMISSION.md](STORE-SUBMISSION.md). Your own app in the store, signed with your own key, is left as it is.
Bump `version` in `config.xml` before each upload — Seller Office rejects a version it has seen.

## Deploy: three paths

### A) Built-in web browser (easiest, no signing)
No package, no Tizen Studio. Open your server's built-in web player,
`https://<your-instance>/player`, in the TV's **Internet** browser or the signage
panel's **Web Browser** (under Home, Features or Source depending on the model; usually an
input source on SBB boxes) and set it as the home page (HomePage: Custom). Set **Refresh
Interval** to Off, or the browser reloads the player every few minutes. It pairs with a
6-digit code and plays. Video is muted on this path.

> ⚠️ **URL Launcher is NOT a browser.** Samsung's **URL Launcher / Custom App** (SSSP
> panels and SBB boxes) takes the URL you enter, fetches `<url>/sssp_config.xml` and
> installs the `.wgt` it names. Pointed at `/player` it gets a web page and fails
> ("unable to load the player" on an SBB, reported 2026-12). Earlier versions of this
> README said URL Launcher could open `/player`; that was wrong. URL Launcher is path C
> and needs a partner-signed build.

### B) Signed `.wgt` (installed app)
A signing profile is already set up on the build box (Tizen Studio CLI 6.1):
- **Profile `ScreenTinker`** = a self-signed **author** cert
  (`~/tizen-studio-data/keystore/author/st_author.p12`) + the default Tizen
  **distributor** cert. `./build-wgt.sh` auto-detects the CLI and signs with it,
  producing a `.wgt` with `author-signature.xml` + `signature1.xml`.
- This installs on **developer-mode** Samsung TVs and the **Tizen emulator** —
  the right path for a **self-hosted fleet you control** (enable Developer Mode
  on each TV once: Apps → enter `12345` → set the host IP).

Install onto a dev-mode TV:
```bash
sdb connect <tv-ip>
tizen install -n ScreenTinker.wgt -t <tv-device>
```

**Production / retail (no developer mode):** re-sign with a Samsung **Partner**
or **Public** distributor certificate from the Tizen **Certificate Manager**
(free Samsung account; distributor cert tied to each TV's **DUID**), then
`./build-wgt.sh <thatProfile>`. The author key is not committed (it
lives in `~/tizen-studio-data`).

### C) SSSP URL-Launcher native install (one URL, like Fusion `fus.app/tizen`)
The slick "add the screen to Wi-Fi → **URL Launcher / Custom App** → type a URL → you're in"
flow. The panel fetches `<url>/sssp_config.xml`, reads the version + byte size, downloads
`ScreenTinker.wgt` from the same folder, and **installs it as a native app** — auto-reinstalling
whenever `<ver>` bumps on the next release.

**The ScreenTinker server hosts this for you.** Drop a signed build at `/data/ScreenTinker.wgt`
(same convention as `/data/ScreenTinker.apk`; it wins over the unsigned CI build the release Docker
image bundles in `/app/player-dist`) and it's served at:
- `GET /tizen/sssp_config.xml` — manifest, generated dynamically so `<size>` always matches the
  exact `.wgt` bytes (a mismatch fails the install).
- `GET /tizen/ScreenTinker.wgt` — the package.
- `GET /tizen` — a human landing page with the install steps.

On the panel, under **URL Launcher / Custom App**, enter: `https://<your-instance>/tizen`

To host on a **CDN/bucket** instead (not the ST server), `./build-wgt.sh` also drops a static
`sssp_config.xml` next to the `.wgt`; upload both to one folder and point the panel at that folder.
Env `TIZEN_WGT_VER` overrides the reported version; the default is the version inside the served `.wgt`.

> **Signing (the one real prerequisite):** the URL-Launcher / `sssp_config.xml` path **always**
> requires a **Samsung Partner distributor certificate** — a public/self-signed build fails here
> with `error -3: invalid certificate chain`, `error -4: invalid signature`, or
> `install failed[118012]`, and a normal distributor cert is DUID-locked. Get the Partner cert via
> **TV Seller Office** (developer side; your Samsung **Ascend** channel/B2B contact is the fastest
> route to approval), re-sign `build-wgt.sh` with that profile, and one URL installs on every panel.
>
> **Developer Mode does NOT bypass this.** Dev Mode only enables the **SDB** install path
> (`sdb connect` + `tizen install`), a separate, manual path, not the URL flow. So without the
> Partner cert you can (a) open `/player` in the panel's Web Browser app (path A), or
> (b) for a pilot on a few panels, install over SDB in developer mode (below). The
> `sssp_config.xml` native install specifically waits on the Partner cert.

#### Testing on a few real panels before the Partner cert
Unverified on SBB hardware so far; one public write-up reports that signage panels reject
anything below Partner level even in developer mode, so treat this as an experiment.
1. On the panel, turn **Developer Mode** on, enter the PC's IP and reboot. The menu depends on
   firmware: Tizen 7+ **Home → Features → Apps**, then `12345`; Tizen 4 to 6.5 **Home → URL
   Launcher Settings → Developer Mode**; some firmware **Menu → App Management → Developer Mode**.
2. On the PC: `sdb connect <panel-ip>:26101`. Tizen Studio's Device Manager shows the panel;
   right-click it and choose **Permit to install apps** (this pushes the DUID-bound cert).
3. In Certificate Manager, make a Samsung certificate profile whose distributor cert lists the
   panel's DUID (Device Manager fills it in; it is the UUID-style ID, not the "Unique Device ID"
   in the menu). Choose **Partner** privilege if your Samsung account has it; Public privilege is
   reported to fail on signage with `-3`.
4. Build without the partner-only privileges (`b2bcontrol`, `systemcontrol`; remote power and
   reboot then report "unsupported"), sign with that profile, and
   `tizen install -n ScreenTinker.wgt -s <panel-ip>:26101`.
5. Errors: `-3` invalid certificate chain (cert privilege too low, or **Permit to install apps**
   not done), `-4` invalid signature (DUID not in the cert). An SDB-installed app does not start on boot by itself.

## Validated (2026-06-09)
- **Protocol**: headless test against the live server passed end-to-end —
  `register(pairing_code) → device:registered → pair → reconnect(device_id+token)
  → device:playlist-update(2 items) → GET /api/content/{id}/file = 200`.
- **Runtime**: loads + renders in Chromium with no JS errors (setup screen verified).
- Not yet on real Tizen hardware: needs signing + a TV (or the panel's web browser).

## Remote control & preview (#120 / #121 / #125)
The Tizen player listens for the same dashboard events as the web/Android player.
`device:command` is handled by `js/device-control.js`, which drives the real Samsung
fleet-control surface (`webapis.systemcontrol` on Tizen 6.5/7, else `b2bapis.b2bcontrol`
on SSSP/Tizen 4) and reports each outcome back via `device:log` (tag `command`, shown
live on the device-detail screen) plus a structured `device:command-result`:

| Command (`device:command` type)   | Tizen behaviour                                                        |
|-----------------------------------|------------------------------------------------------------------------|
| `refresh` / `reload`              | `location.reload()`                                                    |
| `launch` / `screen_on`            | clears the screen-off overlay + re-asserts wake; `setPanelMute("OFF")` when the B2B surface is present |
| `screen_off`                      | `setPanelMute("ON")` (backlight off) on a B2B panel; **black overlay fallback** otherwise |
| `update`                          | reload to re-pull /player content on the browser path (no in-app OTA, see **Updates**) |
| `reboot`                          | `rebootDevice()` on a B2B panel; `unsupported` otherwise               |
| `shutdown`                        | `setPanelMute("ON")` + note (SSSP web API has no true power-off)        |
| _unknown_                         | reported as `unsupported`                                              |
| `device:screenshot-request`       | best-effort capture (see note)                                         |
| `device:remote-start` / `-stop`   | start/stop ~1 fps preview streaming                                    |

> **Partner-signing caveat (#125):** the `b2bcontrol` / `systemcontrol` privileges in
> `config.xml` only take effect on a **partner-signed `.wgt` on a real SSSP panel**. On
> a dev-mode, non-partner or browser (/player) build (or a consumer TV) those surfaces are absent, so reboot
> returns `unsupported`, `screen_off` uses the black overlay, and the startup capability
> log reports `backend=none`. Only a partner-signed build on real hardware fully
> validates reboot / panel power.

> **Screenshot/preview note:** the TV decodes `<video>` onto a hardware overlay plane
> and plays YouTube in a cross-origin `<iframe>`, neither of which can be read back into
> a `<canvas>`. So **images capture for real; video/YouTube fall back to a status card**
> (device + timestamp). The dashboard preview shows a truthful frame rather than a dead
> button. Full-fidelity video preview isn't feasible on the sideloaded Tizen runtime.

## Interactive web pages (#473) — framed, best effort

A webpage widget with **Interactive** on plays the site itself in an `<iframe>` the player owns
(`js/kiosk-session.js`, rules from `js/kiosk-logic.js` = byte copy of `server/lib/kiosk-logic.js`),
fullscreen only (zones, walls and synced groups render it passively). It declares
`playback.web_interactive_framed`, never `playback.web_interactive`, because a Tizen web app cannot
show a site top-level under its own control, and from an iframe:

- **No navigation allowlist.** A cross-origin frame's navigations can't be read or vetoed
  (`<tizen:allow-navigation>` in config.xml is one static list for the whole package).
- **Partial wipe.** `tizen.websetting.removeAllCookies()` clears the app's cookie jar (the framed
  site's cookies live there). Nothing on Tizen clears the framed site's localStorage, IndexedDB,
  cache or service workers. No privilege needed: `http://tizen.org/privilege/websetting` must NOT be
  declared since 2.4.
- **Keep consent cookies: unsupported** — the site's cookies can't be read by name; all are removed.
- **Activity:** the first tap into the frame (focus moves into it) and each navigation inside it
  are visible; further taps on a page that never navigates are not, so "Still there?" can come
  early on a single-page site (one tap resumes). Media inside the page is not visible.
  Focus the PAGE takes by script is not a tap: with `navigator.userActivation` (Tizen 6.0+) only a
  focus carrying user activation starts a session; older engines ignore focus within 1.5 s of a
  frame load (a page that focuses itself later still starts one there).
- **Wipe ordering:** `removeAllCookies` is async, so the release, the next mount (even of the same
  page on a one-item playlist) and clearing the dirty flag all wait for its callback (5 s timeout,
  then move on and retry at the next start).
- **Errors:** network failures (a `no-cors` probe) and no `load` in 30 s report `load_error`;
  HTTP status and renderer crashes are invisible from here. Sites that refuse framing stay blank.
- While a visitor is using it: playlist held (updates parked), screenshots blank, dashboard remote
  touch/key refused. While the frame has focus a remote's keys (Return included) most likely go to
  the page, not to the player — unverified on a panel; focus is reclaimed after each navigation.

## Updates (#122)
There is **no in-app OTA** for a sideloaded, signed `.wgt`. Updating a screen means
**re-building and re-sideloading** the `.wgt` (path B above), or — on Samsung B2B
signage — pushing it through the **URL Launcher refresh / MDM (MagicINFO / SSSP)**
channel. The dashboard `update` command therefore just tells the screen an update is
pending; it cannot self-apply. If you run the **browser path (A)**, a plain
TV reboot re-fetches `…/player` and you're current with the server with no `.wgt` step.

## Auto-launch on boot (#122)
Boot auto-start for a **sideloaded** consumer TV web app is a **display setting, not an
app setting** — there's no `config.xml` autostart for the TV profile. Configure it on
the panel:
- **Browser path (A):** set `/player` as the browser's home page and, where the firmware
  offers it, the browser as the startup source.
- **URL Launcher path (C, Partner-signed):** set URL Launcher / Custom App as the boot app
  (Play Via / Player Selection, depending on firmware); it relaunches the installed app on
  power-up. This is the recommended unattended setup once a Partner-signed build exists.
- **Signed-app path (B):** use the TV's **kiosk / auto-start app** setting (B2B/SSSP
  firmware) to launch ScreenTinker on boot; on dev-mode TVs and SDB installs there's no
  guaranteed boot-launch.

## Version reporting (#119)
`app_version` is sourced from `config.xml`'s `version=""` — read at runtime via the
Tizen application API, with a build-stamped constant fallback (`build-wgt.sh` stamps it
from `config.xml`). The dashboard always shows the version actually installed.
