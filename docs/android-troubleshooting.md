# Android Player — Troubleshooting & Recovery

Practical runbook for the ScreenTinker Android player
(package `com.remotedisplay.player`, shown on the device as **ScreenTinker**, up to 3.6.0 as **RemoteDisplay**).

---

## Symptom: player stuck on "Connecting to server"

The UI sits on **"Connecting to server…"** and never pairs/plays. In `logcat`
you'll see this repeating every few seconds:

```
E WebSocketService: Connection error: io.socket.engineio.client.EngineIOException: xhr poll error
```

`xhr poll error` is a **transport-level** failure — the Socket.IO client can't
even open an HTTP connection to the configured server. It is **not** an auth
rejection and **not** a code crash (those happen *after* the socket connects).

### What it almost always means
The player's stored **server URL points at a host it can no longer reach.**
Most common causes, in order:

1. **Server moved / IP changed.** The device was provisioned against a local
   dev box (`http://192.168.x.x:3001`) and that machine's IP changed or it's
   on a different network now.
2. **Local dev server is down.** `remotedisplay.service` isn't running.
3. **No internet route.** The device's Wi-Fi genuinely can't reach the
   internet (only relevant if it points at `https://screentinker.com`).

### Quick triage (no device access needed)
```bash
# Is the intended server even up?
curl -s -m 8 -o /dev/null -w "%{http_code}\n" https://screentinker.com/   # expect 200

# Local dev server running?
systemctl is-active remotedisplay.service
```
If the target server is up and on the **same LAN** as the device, the player
*should* connect once it's pointed there — so the fix is re-pointing the device.

> An APK upgrade does **not** cause this. `adb install -r` preserves app data,
> so the stored server URL survives the upgrade. Cleartext (`http://`) is
> allowed (`usesCleartextTraffic="true"` in the manifest), so upgrading does
> not block local servers either.

---

## Fix: re-point the player to a different server

Three ways to reconfigure the server URL, from easiest to most involved:

### A. In-app settings (APK v1.9.2+) — RECOMMENDED
1. **Press BACK (or ESC) twice quickly** on the device/remote — a Settings dialog opens.
2. Options available:
   - **Change server URL** — enter new URL, clears pairing, returns to provisioning
   - **Reconfigure device** — clears credentials, returns to provisioning screen
   - **Permissions** — check Accessibility/Notification status, open system settings
   - **Device info** — device ID, APK version, connection status
   - **Exit app** — close the kiosk app (3× BACK also opens exit directly)
3. After changing server/reconfiguring, enter the pairing code from the dashboard to reconnect.

If the app is stuck on "Connecting to server…" for more than a minute, it will
show a banner: **"Can't reach the server — Press BACK twice for settings."**

### B. On the phone, no tools (most reliable)
1. **Settings → Apps → ScreenTinker → Storage → Clear data.**
   This wipes the stale server URL and pairing. (Cached content is cleared too;
   it re-downloads after pairing — no harm.)
2. Reopen **ScreenTinker** → the setup screen appears.
3. Enter the server URL, e.g. **`https://screentinker.com`** → tap **Connect**.
4. It shows a **6-digit pairing code**.
5. In the dashboard (e.g. screentinker.com), pair a device with that code.
   The phone flips to "Paired as: …" and starts playing.

> After **Clear data**, the **Accessibility** permission the app uses for
> remote power/navigation is also reset. Re-enable it if you need remote
> reboot/screen control: Settings → Accessibility → ScreenTinker → On.

### C. Via adb (if you have a working connection)
```bash
D=<ip:port>
# Option 1: reset provisioning the same way "Clear data" does
adb -s $D shell pm clear com.remotedisplay.player
adb -s $D shell monkey -p com.remotedisplay.player -c android.intent.category.LAUNCHER 1

# Option 2 (inspect first): read the currently-configured server URL
#   NOTE: release builds are NOT debuggable, so `run-as` returns nothing and
#   you cannot read /data/data/.../shared_prefs without root. Prefer Clear data.
```

---

## Connecting adb over Wi-Fi (Android 11+ Wireless Debugging)

Used to drive the device for installs/log capture. Ports here are **per-session
and change** when wireless debugging is toggled or the device reboots.

1. On device: **Developer options → Wireless debugging → On.**
2. **Pair** (one-time per host): tap *"Pair device with pairing code"*. It shows
   a **pairing port** (different from the connect port) and a **6-digit code**:
   ```bash
   adb pair <ip>:<pairing-port> <6-digit-code>
   ```
3. **Connect** using the **"IP address & Port"** from the *main* Wireless
   debugging screen (the *connect* port, not the pairing port):
   ```bash
   adb connect <ip>:<connect-port>
   ```

### Finding the ports when the UI/mDNS won't tell you
mDNS discovery (`adb mdns services`) **only works on the same L2 subnet**; it
won't cross a router. If the device is a hop away, scan for the open ports:
```bash
nmap -p 30000-50000 --open -T4 <ip> | grep open
```
The **connect** and **pairing** ports are random in the high range and churn;
the pairing port only exists while the pairing dialog is open.

### Gotchas learned the hard way
- **Be on the same subnet.** A wireless-debug *connect* port that is TCP-open
  from across a router can still refuse the adb/TLS handshake. Pairing tolerates
  routing; connecting often does not. Put your machine on the **same /24** as
  the device.
- **Do NOT run `adb root` over a wireless connection.** It restarts `adbd` in
  root mode, which **drops the TLS connection and stops re-binding the connect
  port** — the phone keeps *displaying* the old port but it's refused. Recovery
  is a **phone reboot** (or `adb unroot`, which you can't reach because you're
  disconnected). Release builds aren't debuggable anyway, so root buys you
  little here — prefer **Clear data** for config resets.
- After a reboot or a wireless-debugging toggle, the connect port **changes** —
  re-read it from the device and reconnect (pairing usually persists).

---

## Reference: where things live

| Thing | Location |
|---|---|
| Package id | `com.remotedisplay.player` |
| Display name | ScreenTinker (RemoteDisplay up to 3.6.0) |
| Server URL entry | `ProvisioningActivity` (`R.id.serverUrlInput`) |
| Routing to setup | `MainActivity` → `if (!isProvisioned || !isPaired)` |
| Connection client | `service/WebSocketService.kt` (Socket.IO) |
| Cleartext allowed | `AndroidManifest.xml` → `usesCleartextTraffic="true"` |
| Build a signed APK | `KEYSTORE_PASSWORD=… KEY_PASSWORD=… ./gradlew assembleRelease` |
| APK output | `android/app/build/outputs/apk/release/app-release.apk` |

---

## Symptom: "Low disk space" on an Android screen

The player already cleans up after itself: media that no playlist uses any more is deleted 7 days
after it stopped being used, and at once when free space drops below 10% of the disk or 500 MB.
So a disk that stays full is almost always one of two things, and the screen's page now tells you
which (with the updated Android player):

- **The Storage card** on the Info tab shows what ScreenTinker's media takes on the TV and what the
  content assigned to the screen adds up to, for example `ScreenTinker media: 2.8 GB · assigned: 2.9 GB`.
- **"The content assigned to this screen is bigger than the space it can use"** (Health tab) means
  the playlist can never fit, however often the TV is cleaned or the app reinstalled: a reinstall
  empties the cache, the player downloads the same playlist again, and the disk fills again. Use
  smaller files (re-encode long or 4K videos to 1080p), fewer items, or put the media on a drive
  (below).
- If **ScreenTinker's media is small** and the disk is still full, another app is using the space:
  check Settings, Storage on the TV.

### Keeping media on a USB drive or SD card

Device Info tab (Advanced view), **Media storage**, next to Clear Update Cache: *Internal storage* (the default) or *USB drive or SD card*. On the
drive the player uses its own private folder (`Android/data/<package>/files/content_cache`), which
needs no storage permission.

- Switching **empties the old location** and downloads the assigned content again into the new one,
  so expect a re-download. The screen keeps playing what it has while that happens.
- With *USB drive or SD card* chosen and **no drive mounted**, the player uses internal storage and
  says so on the Storage card ("chosen but not found"). It moves the media to the drive by itself
  when one is plugged in, and back to internal storage if the drive is pulled out.
- **Not every TV lets apps use a USB drive.** Many Android TVs mount USB drives for their own media
  player only, and the app is never told about them. If the Storage card still says "not found"
  with a drive plugged in, that TV is one of them. Some of those TVs can instead format the drive as
  internal storage (Settings, Storage, the drive, "set up as device storage"); after that the TV's
  own storage is simply bigger and nothing in ScreenTinker needs to change.
- Use a drive that stays plugged in. A drive that comes and goes makes the player download
  everything again each time it moves.

## Scheduled screen off vs device off

These are different things and the difference is the whole design. A **display power schedule** blanks
the **panel** on a weekly clock. It does **not** power the device down, and ScreenTinker deliberately
offers no way to schedule that — see "Why there is no scheduled device power-off" below.

During a scheduled-off window the player is still running:

| Still happening | Not happening |
|---|---|
| Socket.IO connection, heartbeats, telemetry | The backlight |
| Playlist sync and content downloads | |
| OTA update checks and installs | |
| `screen_on` from the dashboard (wakes instantly) | |

So a screen that is dark on schedule is **still a healthy screen** in the dashboard, which is the point:
it reports `display_power: scheduled_off` on every heartbeat, so a deliberately dark panel is
distinguishable from a dead one. Without that they look identical from the office, and the operator
drives out to check.

### What "off" actually is, precisely

⚠️ **It is the existing `screen_off` path — a device LOCK — not a backlight or HDMI control, and
not a shutdown.** The player asks device owner / device admin (`FORCE_LOCK`) or its accessibility
service to lock the device, and on a panel that is its own display the screen goes dark as a
consequence of locking. That is the same mechanism the dashboard's "screen off" button uses, which
is deliberate: a second way to make a panel dark would drift from the one operators already press.

What it needs is therefore what `screen_off` needs: **device owner, device admin with `FORCE_LOCK`,
or the ScreenTinker accessibility service**. It does **not** use `WRITE_SETTINGS` — that one is for
system brightness and the screen-off timeout, which are separate controls — and it never calls
shutdown or reboot.

⚠️ **Verify the result on your actual hardware before relying on it.** On an integrated panel
(tablet, commercial display running Android) locking blanks the screen, which is what you want. On
a **consumer HDMI stick or set-top box** the lock may simply show a keyguard rather than cut the
video signal, so the attached TV keeps its backlight on and displays a lock screen instead of your
content. That is a property of the box, not of the schedule — ScreenTinker has no way to cut HDMI
from an app. If a stick behaves that way, drive the TV itself instead (its own on/off timer, or
CEC), and leave this schedule off for those screens.

### What the player actually does at the edges

- **Going off** — releases `FLAG_KEEP_SCREEN_ON`, then locks via device owner / device admin
  (`FORCE_LOCK`) or the accessibility service, exactly as a remote `screen_off` does.
  ⚠️ Releasing the flag is the part that is easy to miss: `MainActivity` holds it unconditionally so a
  kiosk never sleeps mid-playback, and if it is still held, the first person who touches the panel at
  23:00 relights it **for the rest of the night** — the OS will not sleep a window asking to stay awake.
- **Coming on** — re-adds the flag, takes a wake lock, and **starts the player's screen again** with
  "turn screen on" set, exactly as a remote `screen_on` does. The relaunch is what actually turns the
  screen on: on Android 14 Google TV the wake lock alone is ignored, and "turn screen on" only acts when
  the player is launched, not on a player the lock has stopped. About 4 seconds later the player checks
  the screen really is on; if not, the screen's event log shows `display_off` / `wake_failed`.
- **A manual `screen_on` inside a window** wins until the window **ends**, then the schedule resumes on
  its own. Not permanent (the operator would silently lose the schedule) and not ignored (the panel
  would fight them, going dark again within 60 seconds).
- **Evaluation is local**, once a minute, against the device's own timezone. The schedule survives
  reboots in `SharedPreferences` and is re-applied before any socket exists, so a panel that restarts at
  02:00 with no network comes back dark and stays dark until its window ends.

### Requirements

As above, the panel needs a way to lock itself — the same requirement `screen_off` has:

- **device owner** (see the provisioning notes above), **or**
- **device admin** with `FORCE_LOCK`, **or**
- the ScreenTinker **accessibility service** enabled.

With none of those the player declares neither `display.power` nor `display.power_schedule`, the server
refuses `set_power_schedule` for that device, and the dashboard says so instead of saving a schedule
that would never run. `WRITE_SETTINGS` is **not** required — that one is for system brightness and the
screen-off timeout, which are separate controls.

### Why there is no scheduled device power-off

Turning an Android device fully off on a timer is OEM-specific and unreliable, and — more to the point —
a device that is off cannot be told to come back on. A schedule that can only run in one direction is a
schedule that strands screens, and recovering one means someone walking to it. Blanking the panel gets
essentially the same backlight saving and is reversible from the dashboard at any moment.

### Google TV (and other Android TVs with Low Power Standby)

- **Low Power Standby.** Google TV's "Optimized" energy mode turns on Android's Low Power Standby: a few
  seconds after the panel sleeps, every app the TV maker did not allow-list loses its network. The screen
  drops off the dashboard overnight and nothing sent to it arrives until it wakes. The schedule itself
  still runs (it is local), but switch this off on signage screens. The device page shows a health
  warning when it is on. Turn it off in the TV's energy settings, or with adb:

  ```bash
  adb shell settings put global low_power_standby_enabled 0
  ```

- **The launcher after a wake.** Woken with the remote, Google TV shows its own home screen. If the player
  was on screen when the TV went to sleep, it brings itself back once, a few seconds after the wake.
  Home and the remote's Settings button still work afterwards; the player only comes back after the next
  sleep. Do not disable or replace the Google TV launcher on a device-owner TV: the remote's Settings
  button belongs to it.
- **TURN_SCREEN_ON.** The player declares it, so where a build does enforce it you can allow it with
  `adb shell appops set com.remotedisplay.player TURN_SCREEN_ON allow`. The scheduled wake does not need it.

### If a screen does not sleep when it should

1. Check the dashboard shows `Scheduled off` for it. If it shows `Screen on`, the player has not been
   given the schedule — confirm the device reports `display.power_schedule` (device page → capabilities).
2. Confirm the **timezone**. Windows are local wall-clock in the device's zone, not the server's.
   A screen in another country sleeps on its own clock, which is nearly always what you want and
   occasionally a surprise.
3. Check nobody pressed **screen on** during the window — that is an intentional exemption and it lasts
   until the window ends.
4. `adb logcat -s PowerSchedule:I` shows the restore, every state change, and whether an override is active.

---

## Device-side REST (`http_request`)

The **panel** performs the HTTP request, from its own network. That is the whole point: the
ScreenTinker server is frequently in another country and has no route to the shop's `192.168.x.x`,
so a LAN target — a PLC, a sensor, a local Home Assistant — is only reachable from the screen
standing next to it. Nothing is proxied through the server.

### What is allowed, and what is not

⚠️ **Only `http://` and `https://`.** This is the whole security boundary and it is not a
formality. The operator sending the command already holds a `full` token and, on a device-owner
panel, can already run `shell` — so reaching a LAN host is not an escalation for them, it is what
they asked for. What the guard stops is a change of *kind*: turning "fetch a URL and return 64 KiB
of the answer" into "read a file off this device and return 64 KiB of it". On Android that means
`file://` and, worse, `content://`, which reads through content providers — the mechanism by which
one app's private data is exposed to another.

| Target | Allowed | Why |
|---|---|---|
| `http://192.168.1.50/api` | ✅ | RFC1918 is the **feature**, not a risk to be blocked |
| `https://api.example.com` | ✅ | ordinary public API |
| `http://127.0.0.1:1880` | ✅ | a service running on the panel itself |
| `file://…`, `content://…` | ❌ | would turn a fetch into a local file read |
| `http://169.254.169.254` | ❌ | cloud metadata; link-local only exists when DHCP has failed |
| `ws://`, `ftp://`, `data:` | ❌ | not in the scheme allowlist |

A **hostname** that resolves to a refused address is caught too: the player resolves, re-checks
every address, and then **pins** the vetted address into the connection, so the address it approved
is the address it connects to. Without that pin a hostile resolver could answer differently between
the check and the socket, and the vetting would be decorative.

**Redirects are not followed.** A 302 is a second target the guard never saw. The operator gets the
302 and its `Location` header in the snippet and can decide for themselves.

### Limits

- **64 KiB** of the response comes back, as `snippet`, with a `truncated` flag. It is a **read
  limit, not a Content-Length check** — a broken or hostile endpoint can declare 10 bytes and send
  gigabytes. A panel must spend 64 KiB on that, not an OOM in the middle of playback.
- The request runs on a **worker thread**. A request to an unreachable PLC blocks for the full
  timeout, and doing that on the main looper would freeze playback, the heartbeat and the display
  power tick with it.
- Default timeout **15 s**, maximum 120 s.
- Methods are allowlisted: `GET POST PUT PATCH DELETE HEAD`. `TRACE` would reflect request headers
  (including any `Authorization`) into a body we store and display; `CONNECT` asks the panel to open
  a tunnel. Neither has a signage use.

### ⚠️ It is not a mesh command

A hub in a Node Mesh **cannot** send `http_request` to a peer's screens, and that is deliberate.
The mesh consent sentence is "Reboot, reload, change settings on screens." Making someone else's
panel issue arbitrary requests from inside their LAN is not a setting — it is using their screen as
a foothold on a network the hub cannot otherwise reach. The panel is by design the one thing on the
private side of the customer's firewall, which is exactly why a third party must not get to aim it.

### Reading the result

Every request answers, including the failures — silence would be indistinguishable from a command
that never arrived.

- `ok` is the **HTTP verdict**, not "did the call happen". A 500 is a completed request that failed,
  and that is different from a timeout: a timeout reports `status: 0` with an `error`.
- `error` carries the exception *message* ("connect timed out"), not the class name — the former
  tells an installer to check the cable.

`adb logcat -s DeviceHttp:I` shows each request, its status and its duration.

## Hisense: Screen Off does nothing

On some Hisense commercial displays (seen on a DM66D) Android accepts "go to sleep" and stays awake. The player then uses the
display's own **IP Control** app (`com.xbh.ipcontrol`), on the display itself: it asks for the panel's status, switches it, and asks
again. No extra permission is needed, the network stays up while the panel is dark, and it works with power schedules too.

- It is only tried on a Hisense, or where that app is installed, and only on `127.0.0.1` port 8000 with monitor id 01 (the
  defaults). Keep IP Control on in the display's menu, with those values.
- If it does not answer, the player does what it does on any other Android screen.
- While the panel is dark the player keeps running behind it, so its plays are still counted.
