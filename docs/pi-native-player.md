# Raspberry Pi native player — server contract

The native Pi player (`native/`, Python + PySide6, shipped as `screentinker-pi_<ver>_all.deb`) talks to the
server exactly like the Android APK: Socket.IO on `<server>/device`, `device:register`, heartbeats,
`device:command`. This page records only what is **new or different** for it. It is not the
Chromium-kiosk install that `scripts/raspberry-pi-setup.sh` sets up — that one is a browser and
registers as the web player.

Install and run modes (`scripts/raspberry-pi-setup.sh --native URL [--native-mode lite|desktop] [--enroll KEY]`).
`--enroll KEY` (also `screentinker-pi setup URL --enroll KEY`) is zero-touch enrollment: the key goes
to `/etc/screentinker-pi/enroll.key` (root:screentinker 0640) and an unpaired player exchanges it once
at `POST /api/enroll` before its first register, so it comes up paired with no code
([`zero-touch-enrollment.md`](zero-touch-enrollment.md)).


| mode | chosen when | runs as | log |
|---|---|---|---|
| `lite` | no display manager boots (`display-manager.service` absent, or default target not `graphical.target`) | `screentinker-pi.service`, user `screentinker`, eglfs/KMS on the display; `getty@tty1` disabled | `journalctl -u screentinker-pi` |
| `desktop` | a display manager is enabled **and** the default target is `graphical.target` | `/etc/xdg/autostart` in the login session of the lightdm autologin user (else the sudo user); the service is disabled | `~/.local/state/screentinker-pi/player.log` |

⚠️ The mode is NOT taken from installed packages: the Chromium-kiosk install puts `xserver-xorg` on
Lite, and reading that as "desktop" left the service disabled while the kiosk's X server held the
screen (`Could not set DRM mode … Permission denied`). The native install removes the kiosk's
launchers (`screentinker-kiosk.service`, and `~/.config/autostart/screentinker.desktop` when it runs
`screentinker-kiosk.sh`); the All-in-One server unit is left alone.

### Desktop mode: staying up, and one player per TV

`screentinker-pi autostart` stays running and minds the player: one that dies is started again after
3 s, with a longer wait (up to a minute) while it keeps dying. A player closed from its own menu
(exit code 42) stays closed until the next login, and everything stops when the desktop does. The
minder's own lines are in `player.log`. In desktop mode `screentinker-pi.service` refuses to start
(`ExecCondition`), because it would bring up a second player with its own pairing code.

One Pi can drive a TV on each output (up to 4 players), each its own screen in the dashboard:

```
sudo screentinker-pi screens add                 # the connected TV that has no player yet
sudo screentinker-pi screens add HDMI-A-2 --main HDMI-A-1      # or say which is which
screentinker-pi screens                          # which player is on which output
sudo screentinker-pi screens remove 2
```

- The new TV shows a pairing code within seconds; no reboot. Coming from a version before this one,
  log in again (or reboot) once first, so that the new `autostart` is the one running.
- To stretch one picture over both TVs, pair both and arrange them in a [video wall](video-walls.md).
- Screen off, on a schedule or from the dashboard, acts on the player's own output (`wlopm`, and the
  HDMI-CEC adapter of that port). On X11, which has one switch for all, the TV shows black instead.
- Reboot, volume, OS updates and the clock belong to the Pi, so they affect every TV on it. Both
  players send sound to every output: mute one if both have sound.
- Not in Lite mode, where one process owns the whole display.
- The config is `display` (the first player's output) and `screens` in `/etc/screentinker-pi/config.json`.
  Each further player keeps its state and log in `~/.local/state/screentinker-pi/players/<name>/`.

Anything marked ❓ is a question for the device side.

## 1. Identity (`device:register`)

| field | value | server use |
|---|---|---|
| `client_type` | `'pi'` | `platformFamily()` → `'linux'` (either this **or** `platform`) |
| `platform` | `'Linux/<distro> (<model>)'`, e.g. `Linux/Debian 12 (Raspberry Pi 5 Model B Rev 1.0)` | `platformFamily()` → `'linux'` (prefix `Linux/`, case-insensitive) |
| `contract_version` | `'v4'` | liveness |
| `capabilities` | always sent | replaces the baseline (`parseDeclared`) — unknown names are dropped silently |
| `device_info.android_version` | `''` | ⚠️ must stay empty or absent; the Android fallback claims any other non-`Web/` value (the `linux` arm is matched first, so it would not misclassify today — but keep it empty) |
| `device_info.hardware_model` / `hardware_serial` / `hardware_os_version` / `hardware_edid` | model, CPU serial, `Debian GNU/Linux 12 (bookworm)`, base64 EDID | COALESCE'd into the device row (64-char cap on the strings); shown on the Info tab |
| `device_info.capture_mode` | `'view'` | the remote-view notice |
| heartbeat `telemetry.temperature_c` | SoC °C (number) | the Temperature card; RAM/CPU/storage cards render whenever their fields arrive |

`BASELINE.linux` (for a row with a NULL capability column) is deliberately the floor: playback,
audio, rotation/power/brightness, screenshot/stream/input, reboot/restart/self-update, clock sync,
offline cache. It grants **no** `system.shell`, `system.pty`, `system.kiosk`, `system.time`,
`system.install_apk`, and none of the "brand new — in no baseline" names (`playback.hls`,
`playback.rtsp`, `net.http_request`, `display.power_schedule`, `remote.set_server_url`). A Pi that can
do those must declare them.

The server tests read `native/screentinker_native/capabilities.py` when present (skipped otherwise):
`CAPABILITIES_ALWAYS = [ '...', ... ]` must contain only names in `CAPABILITIES`
(`server/lib/player-capabilities.js`), and every `BASELINE.linux` entry must be named somewhere in
that file **or** in `platform/linux/*.py` (where the privilege/hardware-dependent names —
`system.reboot`, `system.time`, `system.install_apk`, … — moved when the engine gained a Windows
backend; see [`windows-native-player.md`](windows-native-player.md)). Only quoted `group.name` strings are read, so keep them as plain literals.

## 2. Commands the dashboard now sends a Pi

Unchanged wire format (`device:command {type, payload}`), gated by capability as for every player:

| command | capability | note |
|---|---|---|
| `shell {cmd}` | `system.shell` | one-shot; answer with `device:shell-result {cmd, output, exit}` (output capped at 8000 chars server-side) |
| `install_apk {url}` | `system.install_apk` | the dashboard labels it "Install package (.deb URL)" for a Pi; the Pi hands the URL to dpkg |
| `kiosk_lock` / `kiosk_unlock` / `lock_now` / `power_menu` | `system.kiosk` (stand-in for `system.device_owner`) | the dashboard shows these for a Pi that declares `system.kiosk` |
| `set_time` / `set_timezone` | `system.time` | no dashboard control yet; pairing sends `set_timezone` (the pairing browser's zone) to a screen still on a default zone (UTC, Europe/London) with no override |
| `set_server_url {url}` | `remote.set_server_url` | no enrol key is minted for `client_type 'pi'` (that is for browser players only) |

## 3. Interactive terminal (PTY) — `system.pty`

A real PTY on the device, relayed byte-for-byte by `server/lib/pty-relay.js`. `data` is always
**base64 of raw bytes**, in both directions.

```
dashboard → server   dashboard:pty-open   {device_id, cols, rows}
                     dashboard:pty-input  {session_id, data}
                     dashboard:pty-resize {session_id, cols, rows}
                     dashboard:pty-close  {session_id}
server → device      device:pty-open   {session_id, cols, rows}
                     device:pty-input  {session_id, data}
                     device:pty-resize {session_id, cols, rows}
                     device:pty-close  {session_id}
device → server      device:pty-data {session_id, data}
                     device:pty-exit {session_id, code, reason?}
server → dashboard   dashboard:pty-opened {device_id, session_id}        (opener's socket only)
                     dashboard:pty-data   {device_id, session_id, data}  (opener's socket only)
                     dashboard:pty-exit   {device_id, session_id, code, reason}
                     dashboard:pty-error  {device_id, error}
```

Server rules:

- **Authorisation** is exactly the `shell` command's: write tier on the device's workspace
  (`canActOnDevice(…, 'write')`), plus `supports(device, 'system.pty')`, plus a device socket
  attached to **this** process. `pty-error` values: `invalid`, `forbidden` (also for an unknown
  device), `unsupported`, `offline`, `replica` (copied workspace — never tunnelled),
  `too_many_sessions_device`, `too_many_sessions_user`.
- **Session ids** are 128-bit random hex. Input/resize/close are honoured only from the dashboard
  socket that opened the session; `device:pty-data`/`-exit` only from the socket-authenticated
  device the session is on. Everything else is dropped **silently**.
- **Caps:** ≤ 2 open sessions per device, ≤ 4 per user, frames ≤ 64 KiB of base64 (larger frames
  are dropped, the session survives — the dashboard sends ≤ 32 KiB raw per frame). `cols` ≤ 500,
  `rows` ≤ 300; invalid values become 80×24.
- **Lifetime:** 30 min without input or output closes both sides (`reason: 'idle_timeout'`). The
  dashboard socket disconnecting sends `device:pty-close` for its sessions. The device socket
  disconnecting ends its sessions with `dashboard:pty-exit {reason: 'device_offline'}` and also
  emits `device:pty-close` to the device room, in case the PTY survived a reconnect.
  Server-originated `pty-exit` reasons: `closed_by_user`, `idle_timeout`, `device_offline`; a
  device-originated one carries the device's `reason` (default `'exited'`).
- **Audit:** `activity_log` rows `device_pty_open` / `device_pty_close` (user, device, ip, duration,
  reason). Keystrokes are **not** recorded.
- **Never a mesh command** and never relayed across one.

Device side (what the server expects): spawn the PTY on `device:pty-open`, stream output as
`device:pty-data`, send `device:pty-exit` when the child exits, and kill the child on
`device:pty-close` **and** when its own socket disconnects.

## 4. Self-update

```
GET /api/pi/update/check?version=<current>&device_id=<id>[&forced=1]
→ { update_available, latest_version, current_version, download_url: '/download/pi',
    sha256, size, reason, retry_after_seconds? }
GET /download/pi   → the .deb (Content-Disposition carries the real filename; X-Package-Sha256, X-Package-Version)
```

- Package source: the newest `screentinker-pi_<ver>_all.deb` in `DATA_DIR`, else `<repo>/native/dist/`
  (first directory with any match wins). `<ver>` is `X.Y.Z` or `X.Y.Z~pre` / `X.Y.Z-pre`; `~` is
  normalised to `-` in `latest_version`.
- ⚠️ A release always beats a prerelease in the same directory (there is no Pi beta channel yet), so
  a test build beside a release is never offered to the fleet.
- Same rules as the Android check: `OTA_ENABLED=false` → `ota_disabled_global`;
  `devices.ota_enabled = 0` → `ota_disabled_device`; then `otaBreaker.decide()` (reasons
  `up-to-date`, `client-newer`, `superseded-prerelease`, `rate-backoff`, `no-progress`,
  `forced-override`, `unrecognized-version`, `no-version`, `offer`). Also `deb-missing` (nothing
  hosted) and `deb-hashing` (hash not computed yet — retry). `sha256`/`size` are only set on an offer.
- The download shares the global OTA admission guard with `/download/apk` (503 + `Retry-After` under
  load).
- The device should verify `sha256` before installing and report the new version on its next
  register; the no-progress breaker stops offering a version the device keeps failing to install.

## 5. Device health and OS updates (`system.os_update`)

The Windows player and the Android app send the same health report but install nothing; they declare
`system.os_health` instead (see docs/player-parity.md).

A packaged player on an apt system declares `system.os_update` and reports `device:os-health`
(system/os_health.py, parsing in logic/os_health.py) about 90 seconds after it starts, every 6 hours,
and when the dashboard sends `os_health_check`:

- pending OS updates and how many are security updates (`apt list --upgradable`; the package lists
  are refreshed through the helper's `apt-refresh` verb at most once a day);
- whether the OS needs a reboot. Raspberry Pi OS does not create `/run/reboot-required` when it
  installs a kernel, so a newer installed kernel of the running flavour (`/lib/modules`) counts too;
- the firmware's power flags (`vcgencmd get_throttled`): under-voltage now or since boot, throttling;
- how the last OS upgrade went (`/var/lib/screentinker-pi-os/last-upgrade.json`, written by the helper).

The server keeps a sanitised copy (`devices.os_health`) and turns it, with disk and temperature from
telemetry, into the warnings on the screen page and the badge on the screens list.

`os_update` (`mode` = `security` | `all`, admin-only) runs `st-helper os-upgrade <mode> reboot` as a
detached systemd unit: `apt-get upgrade --with-new-pkgs` (never `full-upgrade`, which may remove a
package) or, for `security`, only the packages from a security suite, chosen by the helper. It
reboots afterwards only if the OS needs it. The screen keeps playing while packages install.

**Policy.** Each screen follows `notify` (warn only), `security` or `all`, at a device-local
maintenance time. The policy and the time each resolve along the same chain
(`effectiveOsUpdate` in lib/device-health.js): the screen's own, else its first group (by creation)
that sets one, else the workspace default (`workspaces.os_update_policy` / `os_update_time`), else
`notify` at 03:00. The scheduler sends `os_update` once a day at that time to an online screen whose
latest report (no older than three days) has something to install for its policy. Try `all` on one
screen before a whole fleet.

Where each is set:

- **Screen:** the policy select on the screen's page (`PUT /api/devices/:id`).
- **Group:** the **OS updates** button on the group's row on the Screens page, shown when a member
  declares `system.os_update`, or the Groups list on the OS updates page (`PUT /api/groups/:id`).
- **Workspace:** the OS updates page (`#/os-updates`, `PUT /api/os-updates/workspace`, dashboard
  session only, not an API token).

Turning automatic installs on at any level takes a workspace admin, and an API token also needs the
`full` scope. Clearing a screen's or a group's policy counts as turning installs on, because what it
then follows may install. Any change to the workspace default takes a workspace admin.

**OS updates page** (`#/os-updates`, `GET /api/os-updates`). For the active workspace: tiles for the
screens that can update their OS, those with updates, with security updates, needing a reboot, and
whose last update failed (counted from reports no older than three days); the workspace default;
a table of every capable screen with pending and security updates, reboot needed, the last upgrade,
and the policy in effect with where it comes from (this screen, a group, the workspace, the default);
per-screen **Check now** / **Install security** / **Install all** and bulk **Check all now** /
**Install security updates on N screens**, which go to online capable screens only; and each group's
policy with an Edit control. Screens that cannot update their OS from here are listed, collapsed.

## ❓ Open questions for the device side

1. **Version string.** The check compares with semver (`ota-breaker`). A Debian revision
   (`1.2.0-1`) would parse as a *prerelease* of 1.2.0. Report and name builds as `X.Y.Z` (or
   `X.Y.Z~rcN`), and send exactly that as `version`.
2. **`install_apk` for a .deb** — is the Pi declaring `system.install_apk`? Without it the server
   refuses the command and the dashboard hides the field.
3. **`system.kiosk`** — the dashboard now sends `lock_now` and `power_menu` to a Pi that declares it
   (they share its gate). Does the Pi handle both, or should it not declare `system.kiosk`?
4. **Settings PIN** — the Info tab shows the settings PIN card for a Pi. Does the Pi have an on-device
   settings menu behind that PIN?

## Self-update trust model (st-helper `install-deb`)

The player downloads the .deb (size + sha256 checked against the update check), but the root helper
does not trust that: it copies the file to a root-only directory, and installs a `screentinker-pi`
package only if its sha256 equals what `GET <server_url>/api/pi/update/check?version=0.0.0&forced=1`
returns, with `server_url` read from the ROOT-owned `/etc/screentinker-pi/config.json` (written by
`screentinker-pi setup`). The package name alone proves nothing — the player user can build a .deb
called screentinker-pi. Any other package still needs `allow_package_install`. The check route answers
a device-less lookup for this (`anonymousLookup` in routes/pi-update.js), never charged to the OTA
breaker. A package held by `block_uninstall` is un-held for the upgrade and held again afterwards.

⚠️ After `set_server_url`, the helper still verifies against the server in `/etc` (by design — the
player's own state is not trusted); re-run `screentinker-pi setup <new-url>` on panels that move.

## Audience counting (optional add-on)

The player declares `audience.camera` only when the optional audience-counting add-on is installed
and a USB webcam is present. The add-on is OpenCV and the YuNet face model, chosen at install time
and off by default. It counts with the same rules and wire format as Android (`device:audience`,
acked by `device:audience-ack`). See [audience-counting.md](audience-counting.md#the-add-on-for-raspberry-pi-and-windows).

## Presence sensor (#1311)

A sensor with a digital output, on the 40-pin header: 3.3 V or 5 V, ground, and its output on a free GPIO. **The output must not be
above 3.3 V** (the common HC-SR501 PIR and LD2410 mmWave modules give 3.3 V, also when fed with 5 V). Then choose the pin and the
minutes on the screen's **Controls** tab.

- The minutes start when the sensor says the room is empty. An mmWave sensor keeps its output on for somebody who sits still; a PIR
  only gives pulses, so give it more minutes.
- Nothing lights the screen in an "off" window of its power schedule, or after somebody switched it off by hand (until it is switched
  on again, or the schedule does).
- An alert, a call or a shared screen counts as somebody being there.
- If the sensor cannot be read the screen stays on, and the Controls tab says why. The pin can belong to one program only: with a
  player on each of two TVs, wire the sensor's output to two pins and give each player its own.
- The status screen uses GPIO 8, 9, 10, 11, 18, 24 and 25.
- The setting is kept on the player and works with the network down. Command: `set_presence_sensor`, capability
  `display.presence_sensor`.
