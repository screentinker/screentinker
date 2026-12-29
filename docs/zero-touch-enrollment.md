# Zero-touch enrollment

Normally a new screen shows a six-digit pairing code and someone types it into the dashboard. For
a rollout of tens or hundreds of screens, reading codes off screens is the slow part, and it cannot
be baked into a disk image or pushed by an MDM. An **enrollment key** removes that step: a player
that starts with the key adds itself to your workspace on first boot, with no code on screen.

Issue #1194. Server: `server/lib/enrollment-keys.js`, `server/routes/enrollment-keys.js`,
`server/routes/enroll.js`. Dashboard: `frontend/js/components/enrollment-keys-settings.js`.

## Make a key

**Settings > Zero-touch enrollment** (workspace admins, and organization owners and admins). Give
the key a name and, optionally:

| Option | What it does |
| --- | --- |
| Screens it may add | `max_uses`. The key stops working after that many screens. Blank for no limit. |
| Expires | 1 day to 1 year, or never. Default in the dashboard: 30 days. |
| Add screens to group | Each new screen joins this group (and so plays its playlist). Rules-based groups cannot be chosen: they fill themselves. |
| Play playlist | Set on each new screen itself, so it wins over the group's playlist. |
| Name screens | A prefix: screens are named "Lobby 1", "Lobby 2", ... (the number counts the key's uses). A name the player suggests wins: the native player's installer `--name`. |

The key (`ste_` and 43 more characters) is shown **once**, with ready-made snippets for the web
player and the Raspberry Pi installer. The server keeps only its SHA-256 and a 12-character prefix
to tell keys apart. Lost it? Revoke it and make a new one.

The same is available to scripts through the API, with an API token of scope `full` whose owner is
a workspace admin: `POST /api/enrollment-keys`, `GET /api/enrollment-keys`,
`DELETE /api/enrollment-keys/{id}` (revoke). See `docs/openapi.yaml`.

## Start a player with it

### Web player (any kiosk browser)

Open:

```
https://your-server/player#enroll=ste_...
```

The page exchanges the key for the screen's own identity, stores it as pairing would, takes the key
out of the address, and restarts as a paired screen. A refused key falls back to the normal pairing
code, with a note under it saying the key was not accepted.

**Use the `#` form.** Everything after `#` stays in the browser: it is never sent to the server, so
it never lands in a reverse proxy's or CDN's access log, and it is not in the `Referer` of anything
the page loads. `https://your-server/player?enroll=ste_...` works too, for kiosk tools that drop
fragments, but then the key is in the first request's URL and in any access log in front of the
server (ScreenTinker's own access log records route templates only, never query strings). Either
way, the key also sits in whatever file or setting holds the kiosk's start address; set a use limit
and an expiry for that reason.

Once a screen is paired, the key in its address is ignored (and still removed from the address).
If the browser's storage is wiped, the screen enrolls again as a **new** screen, using another of
the key's uses. A browser that loses its storage on every restart (a vMix browser input) should use
a display link instead (`?k=`, docs/web-player.md), which names one existing display.

### Raspberry Pi and Debian (native player)

```
curl -sSL https://your-server/scripts/raspberry-pi-setup.sh | sudo bash -s -- --native https://your-server --enroll ste_...
```

or, on a Pi that already has the package:

```
sudo screentinker-pi setup https://your-server --enroll ste_...
```

The key is written to `/etc/screentinker-pi/enroll.key`, owned `root:screentinker`, mode `0640`, so
only root and the player read it; it is never put in `config.json` (which is world readable) and
`screentinker-pi status` does not print it. On start, an unpaired player exchanges the key once and
comes up paired. The command line puts the key in the shell history (`history -d`, or let the key
expire).

For a disk image: put `server_url` in `/etc/screentinker-pi/config.json` and the key in
`/etc/screentinker-pi/enroll.key` (same owner and mode) on the master image. Every card written from
it enrolls as its own screen on first boot, up to the key's limit.

The player remembers the SHA-256 of the key it presented (`enrollment_key_used` in its state), so:

- a screen you **delete from the dashboard** shows a pairing code next time; it does not add itself back;
- a key the server **refuses** is not tried again;
- `sudo screentinker-pi unpair` forgets the used key, so a panel you unpair on purpose enrolls again
  if its key is still valid.

If the server cannot be reached, or answers with a limit (rate limit, the plan's device limit), the
player shows its pairing code meanwhile and keeps retrying the key in the background (15 seconds,
doubling to 5 minutes); when it succeeds, it reconnects as the enrolled screen.

### Windows and macOS (native player)

The same engine. Put `"enrollment_key": "ste_..."` in the admin-only `config.json`
(`C:\ProgramData\ScreenTinker\config.json`, `/Library/Application Support/ScreenTinker/config.json`)
next to `server_url`, or an `enroll.key` file beside it. The installers do not take a key yet.

### Not yet

- **Android** (TV boxes, tablets, Fire TV): needs an app update to read a key from the device-owner
  provisioning bundle or from managed configuration (MDM app restrictions). Until then, pair Android
  screens with the code, or with `POST /api/provision/pair` from a script.
- **BrightSign, Tizen, webOS, Roku, Vega, iOS**: their packaged apps do not carry a key yet. A
  BrightSign or TV browser that opens the web player URL can use `#enroll=` as above.

## Security

A leaked key lets anyone add screens to the workspace until it expires, runs out or is revoked.
What bounds it:

- **Shown once, stored hashed.** Only the SHA-256 is in the database. Exports never carry it, and an
  organization import cannot bring one across (make new keys on the new server).
- **One workspace.** The key's workspace is fixed when it is made (the creator's active workspace).
  Nothing the enrolling player sends can choose another one.
- **Limits and revocation.** Optional expiry and use limit; the use is counted in the same database
  transaction that creates the screen, so concurrent players cannot overrun the limit. Revoking
  takes effect on the next enrollment. Screens already enrolled stay.
- **Tied to its creator.** A key works only while the person who made it is still an admin of the
  workspace (workspace admin, or organization owner or admin). Removing or demoting them stops
  their keys.
- **The plan's device limit** applies as it does to pairing; a refusal does not use up the key.
- **One generic refusal.** A wrong, expired, revoked or used-up key, and a key whose creator lost
  access, all get the same `403 {"code": "ENROLL_REFUSED"}`, so the endpoint does not reveal which
  keys exist or what state they are in.
- **Rate limits** on `POST /api/enroll`: 60 requests a minute per client network (IPv6 folded to its
  /64), 60 enrollments a minute per key, and a 15-minute pause for a network after 20 refused keys.
  Keys are 256 bits, so this bounds load rather than guessing. It is separate from the pairing-code
  lockout on purpose: a screen stranded with a dead key must not lock a building out of pairing.
- **Audited.** Creating and revoking a key, every enrollment, and every refusal of a key the server
  knows (with the reason: expired, revoked, used up, device limit...) are in the workspace's
  activity log. They name the key by its prefix; the key itself is never logged, there or in the
  server log.
- **The player keeps no key.** It exchanges the key for an ordinary device id and token and from
  then on is a normally paired screen: block it, move it or delete it like any other.

Not in this version: an "enroll into a holding state, an admin approves" mode (each enrolled screen
is live at once), and recognising re-imaged hardware (a reflashed Pi enrolls as a new screen).

## API: POST /api/enroll

For players. Unauthenticated (the key is the credential), outside the token API.

```
POST /api/enroll
Content-Type: application/json

{ "enrollment_key": "ste_...", "name": "optional suggested name" }
```

| Answer | Meaning |
| --- | --- |
| `201 {device_id, device_token, name, settings_pin}` | Enrolled. Register on the `/device` socket with `device_id` and `device_token` like any paired player, and forget the key. |
| `403 {code: "ENROLL_REFUSED"}` | The key is not usable. Do not retry it. |
| `403 {code: "DEVICE_LIMIT"}` | The plan has no room. The key was not used; retry later. |
| `429 {code: "ENROLL_RATE_LIMITED" or "ENROLL_KEY_RATE_LIMITED", retry_after}` | Wait `retry_after` seconds (also in `Retry-After`). |

The answer carries `Cache-Control: no-store`.
