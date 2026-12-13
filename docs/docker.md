# Running ScreenTinker with Docker

The release image, `ghcr.io/screentinker/screentinker:<version>` (amd64 and arm64), is the
simplest way to self-host. It holds the server, the dashboard, the web player, ffmpeg for video
thumbnails, and the player install files it offers at `/download`: the signed Android APK, the
Tizen `.wgt`, both LG webOS `.ipk` builds and the Raspberry Pi package. All state lives in one
volume at `/data`.

This guide covers a first install, configuration, putting it behind HTTPS, serving the Android
APK, backups and upgrades. For a git + systemd install instead, see the README's
Production Deployment section.

## 1. First start

You need Docker with the Compose plugin (`docker compose version`). Then:

```bash
mkdir -p /opt/screentinker && cd /opt/screentinker
curl -fsSLO https://raw.githubusercontent.com/screentinker/screentinker/main/docker-compose.example.yml
cp docker-compose.example.yml docker-compose.yml
```

**Pin the version.** The example says `:latest`; change it to the release you want, so the server
never changes under you on a `docker compose pull`:

```yaml
    image: ghcr.io/screentinker/screentinker:3.2.1
```

Start it:

```bash
docker compose up -d
docker compose ps          # wait for "(healthy)"; the first boot runs database migrations
curl -s localhost:3001/api/status
```

Open `http://<server>:3001` and **register**. With `SELF_HOSTED=true` (the image's default, and
set in the example) the first account is the platform admin and there is no billing.

The first account needs the **one-time setup code** the server prints in its log while it has no
accounts, so nobody who merely reaches the page first can take the server:

```bash
docker compose logs screentinker | grep -A1 "SETUP CODE"
```

A new code is printed on every start until the first account exists; use the latest one. For an
automated install, preset it with `ST_SETUP_CODE` (at least 8 letters or digits; it is never logged).

Ten wrong codes from one address lock that address out for 15 minutes. After 200 wrong codes in 15
minutes from any mix of addresses, every address that sent a wrong code waits and any other address
gets one try, so the owner can still set up from a machine that has not guessed. The address is
the connection's own unless it came through a proxy you list in `VIEW_TRUSTED_PROXIES` (for example
`127.0.0.1` for nginx on the same box): a client cannot pick its address with `X-Forwarded-For`.

## 2. Configuration

The server reads its **process environment**. In Docker that means the service's `environment:`
block, or an `env_file:` next to it. A `.env` file is not read by the server itself.

```yaml
services:
  screentinker:
    environment:
      SELF_HOSTED: "true"
      APP_URL: "https://signage.example.com"   # the public address used in emailed links
    # or keep secrets out of the compose file:
    env_file: ./screentinker.env
```

The full list, with what each does, is in [`.env.example`](../.env.example). The ones most installs
set:

| Variable | What it does |
|---|---|
| `SELF_HOSTED` | `true` (or `1`, `yes`, `on`): first user is admin (with the setup code), no billing, no hosted signup mail. **The image sets `SELF_HOSTED=true` itself**, so a bare `docker run` is self-hosted; a hosted operator overrides it with `SELF_HOSTED=false` and `HOSTED_INSTANCE=true`. A value the server does not understand is warned about at boot and counts as off, and so is a server (outside the image) where neither `SELF_HOSTED` nor `HOSTED_INSTANCE` is set at all: it then runs in hosted mode and the first account to register becomes the platform administrator. |
| `ST_SETUP_CODE` | Presets the one-time code the first account needs (otherwise a random one is printed in the log). Never logged; deleted once the first account exists. |
| `APP_URL` | The public URL. Without it, emailed links (verification, reset, invites) use whatever host a request claims. |
| `EMAIL_TRANSPORT=smtp` with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Outgoing mail (verification, password reset, invites, alerts). |
| `DISABLE_HOMEPAGE` | `true`: `/` goes straight to the app instead of the landing page. (With `SELF_HOSTED=true`, `/` and `/pricing` already go to the setup form until the first account exists, and to `/app` after it: the marketing pages advertise the hosted cloud's trial and prices.) |
| `TERMS_URL`, `PRIVACY_URL` | Self-hosted: your own terms of use and privacy policy; `/legal/terms` and `/legal/privacy` redirect there. Unset: a neutral page saying the instance is run by you (screentinker.com's terms are never shown on a self-hosted server). |
| `HIDE_BILLING` | `true`: hide the billing pages in the dashboard (display only). |
| `ST_HIDE_MIXER` | `true`: hide the Mixer page and the Broadcast view, and answer 404 on `/api/mixer` and `/api/stream-out`. The Mixer is already hidden without `SELF_HOSTED=true`. Players keep what is on air; stream outputs already running keep running, so stop them first. |
| `ST_HIDE_WALLS` | `true`: hide the Video walls page and its menu entry (`#/walls` opens the home page). Walls already on screens keep playing. |
| `ST_HIDE_QUEUE` | `true`: hide the Now serving page and its widget type for new widgets. Its customer and staff pages, `/api/public/queue/*` and `/api/queues` answer as if the feature did not exist. Queues stay in the database. |
| `ST_HIDE_CURBSIDE` | `true`: hide the Curbside pickup page and its widget type for new widgets. Its customer and staff pages, `/api/public/curbside/*` and `/api/curbside` answer as if the feature did not exist. Locations stay in the database. |
| `ST_HIDE_KIOSK` | `true`: hide the Kiosk page and the kiosk management API. `/api/kiosk/<id>/render` keeps working, so screens showing a kiosk page are not affected. |
| `ST_HIDE_QR_CODES` | `true`: hide the QR codes page and its menu entry. Printed tracked QR codes keep redirecting. |
| `ST_HIDE_PAIRING_QR` | `true`: hide the QR code shown next to a screen's 6-digit pairing code (and answer 404 on `/api/pair-qr.png`), so unpaired screens show the 6-digit code alone. |

The `ST_HIDE_*` switches act on the node that receives a request. With [scale-out](scale-out.md) (a primary and replicas), set the same switches on every node.
| `OUTBOUND_ALLOW_HOSTS` | LAN addresses the server may fetch (calendars, data sources, webhooks). Private ranges are refused by default; see [outbound-requests.md](outbound-requests.md). |
| `JWT_SECRET` | Leave unset. One is generated on first boot and kept in the volume; changing it later signs everyone out and makes saved secrets unreadable. |

Restart after a change: `docker compose up -d` (Compose recreates the container when its
configuration changed).

## 3. What is in `/data`

The `st-data` named volume holds everything that must survive an upgrade:

| Path | Contents |
|---|---|
| `/data/db/remote_display.db` | the SQLite database (WAL mode: also `-wal` and `-shm` files) |
| `/data/uploads/` | uploaded content and screenshots |
| `/data/certs/` | the generated JWT secret and other keys |
| `/data/plugins/` | your own plugins, if you enable them |

Recreating or upgrading the container never touches the volume. `docker compose down -v` **deletes
it**; never use `-v` on a real install.

### The user the server runs as

The server runs as the unprivileged user `screentinker` (uid and gid **1001**), not as root, so a
bug in ffmpeg or a dependency reached through an uploaded file is not root in the container. The
container still starts as root for a moment: its entrypoint makes sure `/data` belongs to 1001, then
drops to that user and starts the server.

- **Upgrading from an image that ran as root needs nothing from you.** The first start sees a volume
  owned by root and re-owns it, entry by entry, once (on a large library that first start takes a
  little longer and logs `re-owning /data`). Later starts only look at the top two levels of `/data`.
  Links are never followed, and a file with more than one hard link is never re-owned (it may be a
  link to a file outside `/data`); each one is named in the log as `left alone`. Read-only entries,
  such as a `ScreenTinker.apk` mounted `:ro`, are skipped without a warning.
- **Bind mounts** (`./data:/data`) are re-owned the same way, so the host directory becomes owned by
  uid 1001.
- **Your own uid instead:** run the container as that user (`user: "1234:1234"` in compose, or
  `runAsUser` in Kubernetes) and make `/data` writable by it. Started that way, the entrypoint
  changes nothing. Or keep the start as root and set `ST_UID` / `ST_GID`: the entrypoint re-owns
  `/data` to them and runs the server as them.
- **A `/data` the server cannot write** stops it at once with exit code 73 and one line such as
  `[boot] FATAL: cannot write /data/db (EACCES). The server runs as 1234:1234; /data is owned by
  1001:1001, mode 755. Fix: ...`, naming the folder to fix.
- **A filesystem that refuses `chown`** (an NFS export with root squash, a CIFS mount) is left as it
  is and logged; give it to uid 1001 with its mount options, or run as its owner with `user:`.
- `ST_UID=0` runs the server as root, as earlier images did. Only for the [-av image](broadcast-docker.md)
  if you want its browser in the separate `st-render` user. Owners are not changed then, but the
  entrypoint removes other users' access to `/data` (and to `UPLOADS_DIR`, `CERTS_DIR` and the
  `DB_PATH` folder when they are set elsewhere) on every start, so that browser cannot read them.
- `docker compose exec` runs as root by default. Anything such a command creates under `/data` (a
  `VACUUM INTO` backup, say) is re-owned at the next start; add `--user screentinker` to avoid it.

## 4. HTTPS and a reverse proxy

The container serves plain HTTP on 3001. In production put a TLS-terminating proxy in front of it.
Two things matter:

- **WebSockets.** Screens and the dashboard keep a Socket.IO connection open. The proxy must pass
  `Upgrade` and `Connection` headers and allow long-lived connections.
- **Upload size.** Raise the proxy's body limit, or large videos fail to upload.

nginx:

```nginx
server {
    listen 443 ssl http2;
    server_name signage.example.com;
    ssl_certificate     /etc/ssl/signage.pem;
    ssl_certificate_key /etc/ssl/signage.key;
    client_max_body_size 500M;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 86400;
    }
}
```

Caddy (certificates included):

```
signage.example.com {
    request_body {
        max_size 500MB
    }
    reverse_proxy 127.0.0.1:3001
}
```

The server trusts `X-Forwarded-For` from loopback, link-local and private (LAN) addresses, including
Docker's bridge networks, and from Cloudflare's
published ranges, so client IPs in logs and rate limits are right behind any of those. With the
proxy on the same host you can publish the port on loopback only: `ports: ["127.0.0.1:3001:3001"]`.

### Behind a login proxy

You can put a login proxy in front of the whole instance (Authentik, oauth2-proxy, Authelia or any
forward-auth setup that lets a request through only after sign-in).

- **The dashboard works behind it.** Previews of slides, widgets, kiosk pages and templates run in
  sandboxed frames, and the browser sends no proxy cookie with their requests. The dashboard
  fetches the media, fonts and API data such a frame needs with its own signed-in session and
  hands them to the frame. The same applies to the web player opened in a signed-in browser
  tab as a preview. Nothing needs to be configured for this.
- **Screens need a way to the server that does not go through the proxy.** A player cannot sign
  in to the proxy, so paired screens must reach the server directly, for example over a VPN or
  on the LAN, with a server URL that points at that address.

## 5. Serving the Android APK (and the other players)

The release image already holds the players for its own version, in `/app/player-dist`:
`ScreenTinker.apk` (with its `.version`), `ScreenTinker.wgt`, `ScreenTinker.ipk` and
`com.lg.app.signage.ipk`. `/download`, `/download/apk`, `/tizen` and `/webos` serve them with
nothing to mount, and Android screens update themselves from `/download/apk` when you move to a
newer image. Check what your image holds:

```bash
docker run --rm --entrypoint ls ghcr.io/screentinker/screentinker:<version> -l /app/player-dist
```

(Images published before this was added have no `/app/player-dist`; mount the files as below.)

To serve a different build, mount it under `/data`. A file at `/data/<name>` always wins over the
bundled one (for the `.ipk` builds, the newer version inside the file wins, and `/data` wins a
tie). For example, your own APK:

```yaml
    volumes:
      - st-data:/data
      - ./ScreenTinker.apk:/data/ScreenTinker.apk:ro
```

The server reads the APK's version out of the file itself, and screens on an older version are
offered the update.

⚠️ **Replace it in place** when you upgrade, never with `mv` or `cp` over it: the container holds
the bind-mounted file's inode and keeps serving the old bytes after a replace, with nothing in any
log. Then restart:

```bash
cat ~/Downloads/ScreenTinker.apk > /opt/screentinker/ScreenTinker.apk   # same inode
docker compose restart screentinker
curl -s 'localhost:3001/api/update/check?version=1.0.0'   # "latest_version" is the new APK
```

Remove the mount to go back to the bundled APK. The Raspberry Pi player package (`/download/pi`)
is also inside the image; there is nothing to mount for it. The bundled `.wgt` is the CI build,
which is unsigned: a retail Samsung panel needs a partner-signed one at `/data/ScreenTinker.wgt`
(see [tizen/README.md](../tizen/README.md)).

## 6. Backups

A complete backup is three things, all in the volume: the database (`/data/db/`), the encryption
key (`/data/certs/.jwt_secret`, or your `JWT_SECRET` if you set one) and the media
(`/data/uploads/`). Two-factor secrets and every secret saved in the dashboard are encrypted with
the key: a database restored without it signs everyone out, refuses every two-factor code (only
recovery codes work) and cannot read those secrets. The dashboard's **Download DB Backup** is the
database only, on purpose; keep the key and the media as well.

The database is the one thing to back up carefully: copying the file while the server writes to it
can give a broken copy. Let SQLite make a consistent one:

```bash
docker compose exec screentinker node ../scripts/db-tool.js snapshot /data/db/remote_display.db /data/db/backup-$(date +%F).db
```

That is `VACUUM INTO` through the server's own SQLite, with its WAL checkpointer paused while it
reads, and it prints `ok` once the copy passes `quick_check` (the same as `scripts/backup.sh`). It writes the copy into the volume. To take everything off the host (database copy, uploads,
keys), archive the volume:

```bash
docker run --rm -v screentinker_st-data:/data:ro -v "$PWD":/out debian:12-slim \
  tar czf /out/st-data-$(date +%F).tgz -C /data .
```

The volume's full name is `<project>_st-data`, where the project is the compose directory's name
(`screentinker` for `/opt/screentinker`); `docker volume ls` shows it. The archive holds the key, so
keep it as private as the key itself.

**Restore** into an empty volume (a new host, or after `docker compose down -v`):

```bash
docker compose down
docker run --rm -v screentinker_st-data:/data -v "$PWD":/in debian:12-slim \
  sh -c 'cd /data && tar xzf /in/st-data-<date>.tgz && rm -f db/remote_display.db-wal db/remote_display.db-shm'
docker compose up -d
```

To restore only a database copy taken with `db-tool.js snapshot`, stop the container, put the copy
back as `/data/db/remote_display.db` (removing its `-wal` and `-shm` files), keep
`/data/certs/.jwt_secret` from the same server, and start it. If the log shows
`[secrets] ⚠️ The encryption key does not match this database`, the key is not the one that
database was used with.

## 7. Upgrading

Read the release notes first, then:

```bash
cd /opt/screentinker
cp -a docker-compose.yml docker-compose.yml.bak-pre-3.2.2
docker compose exec screentinker node ../scripts/db-tool.js snapshot /data/db/remote_display.db /data/db/pre-3.2.2.db
sed -i 's|screentinker/screentinker:3.2.1|screentinker/screentinker:3.2.2|' docker-compose.yml
docker compose pull && docker compose up -d
docker compose ps && curl -s localhost:3001/api/status
```

Migrations run at boot and only go forward, so the database copy is your way back. To roll back,
restore the compose backup, stop the container, put the copy back as `remote_display.db` (removing
its `-wal` and `-shm` files), and `docker compose up -d`. The bundled players move with the image;
if you mount your own APK, update it as in section 5.

**One-click upgrades.** The optional `updater` service in the example compose file lets a platform
admin upgrade from **Platform → System → Update now**: it backs up the database, pins the new
release, recreates the app and rolls back if it does not come up healthy. It never upgrades on its
own. It holds `docker.sock`, which is root on the host; read
[instance-updater.md](instance-updater.md) before enabling it.

## 8. Optional pieces

- **Live video** (sub-second camera and screen view): the `go2rtc` sidecar in the example compose
  file. See [live-video.md](live-video.md).
- **Broadcast stream out and recording** need Chromium, Xvfb and PulseAudio, which the release
  image does not include. See [broadcast-docker.md](broadcast-docker.md) for the small image that
  adds them.
- **Media from a Windows (SMB) file share**: mount it on the host, bind it into the container
  read-only and set `SERVER_FOLDER_ROOTS`. See [onprem-smb-share.md](onprem-smb-share.md).
- **BrightSign players** provisioned from this server: mount the BrightSign archives from the
  release into `/app/scripts/` (`autorun.zip`, `autorun-server.zip`, `server-payload.zip`,
  `server-payload.json`). They are served at `/scripts/<name>`.

## 9. Day-to-day

```bash
docker compose logs -f screentinker              # logs (add ACCESS_LOG: "true" for HTTP access lines)
docker compose exec screentinker node ../scripts/reset-admin.js   # locked out: a single-use admin token (it prints how to use it)
docker compose restart screentinker
```

**Troubleshooting**

- *Unhealthy right after an upgrade:* `docker compose logs screentinker` shows migrations and any
  error. The first boot after an upgrade can take longer than `start_period` on a large database.
- *Screens connect, then drop every few seconds:* the proxy is not passing WebSocket upgrades, or
  its read timeout is short (section 4).
- *Emailed links point at the wrong address:* set `APP_URL`.
- *Calendars or data sources on your LAN say "The address is not allowed":* set
  `OUTBOUND_ALLOW_HOSTS`.
- *A setting has no effect:* check it reached the container with
  `docker compose exec screentinker printenv | grep <NAME>`. A `.env` file is not read by the server.
