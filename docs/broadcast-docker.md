# Broadcast streaming in Docker (the "-av" image)

Broadcast view's **stream out** (YouTube, Facebook, Twitch, RTMP, SRT, record to a file, and showing a
running stream on screens) renders the programme in a browser on the server and encodes it with
ffmpeg. The published image (`ghcr.io/screentinker/screentinker:<version>`) has ffmpeg and the
`st-render` user the renderer runs as, but **no browser, no virtual display and no sound server**.
On the stock image the Broadcast page says:

> Streaming out needs a Chromium browser on this server. Install one and set CHROME_PATH, then restart.

The fix is a small image of your own on top of the release, which we call the **-av image**: the
release plus Chromium, Xvfb and PulseAudio. Everything else (the mixer desk, scenes, graphics,
cameras, guests) works on the stock image; only stream out and recording need this.

Broadcast is available on self-hosted servers (`SELF_HOSTED=true`), which every Docker install is.

## What each package is for

| Package | Used for | Without it |
|---|---|---|
| `chromium` | renders the programme (`CHROME_PATH`) | stream out unavailable (`no_browser`) |
| `xvfb` | a virtual display per stream, grabbed by ffmpeg's `x11grab` | falls back to the slower screencast capture |
| `pulseaudio`, `pulseaudio-utils` | the stream's sound: the renderer plays into a sink the mixer reads | streams go out silent |
| `fonts-liberation` | metric-compatible fonts for text in the programme | text in fallback fonts |
| `ffmpeg` | encoding (already in the release image) | stream out unavailable (`no_ffmpeg`) |

## 1. Build it

Make a directory next to your compose file, for example `builds/3.3.2-av/`, with this `Dockerfile`:

```dockerfile
# The ScreenTinker release image plus Chromium, Xvfb and PulseAudio for Broadcast stream out.
ARG VERSION=3.3.2
FROM ghcr.io/screentinker/screentinker:${VERSION}
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation pulseaudio pulseaudio-utils xvfb \
 && apt-get clean && find /var/lib/apt/lists -type f -delete
ENV CHROME_PATH=/usr/bin/chromium
# Keep the browser in its own st-render user: switching to it takes root, so this image runs the
# server as root (the release image's default is an unprivileged user). See "The renderer's user".
ENV ST_UID=0
```

Build and tag it with the release version and an `-av` suffix, so it never gets confused with the
published image:

```bash
docker pull ghcr.io/screentinker/screentinker:3.3.2
docker build --build-arg VERSION=3.3.2 -t screentinker:3.3.2-av builds/3.3.2-av
```

Check it before you switch to it:

```bash
docker run --rm --entrypoint sh screentinker:3.3.2-av -c \
  'cat /app/VERSION; chromium --version; pulseaudio --version; id st-render; ffmpeg -hide_banner -devices | grep x11grab'
```

You should see the version, a Chromium version, `pulseaudio 16.x`, the `st-render` user and an
`x11grab` line. The -av image is about 0.7 GB larger than the release (3.3.2: 1.39 GB, 2.07 GB with
the additions).

## 2. Switch to it

Back up first. Migrations only go forward, so the database copy is the only way back. (Run these
from the directory with your compose file; `screentinker` is the service name in
`docker-compose.example.yml`.)

```bash
cp -a docker-compose.yml docker-compose.yml.bak-pre-3.3.2
docker compose exec screentinker node -e 'new (require("better-sqlite3"))("/data/db/remote_display.db",{readonly:true}).exec("VACUUM INTO \x27/data/db/pre-3.3.2.db\x27")'
```

Then point the service at the new image. Keep `init: true` (it is in `docker-compose.example.yml`):
each stream's renderer leaves a few processes behind when it stops, and the init collects them.

```yaml
services:
  screentinker:
    image: screentinker:3.3.2-av      # was ghcr.io/screentinker/screentinker:3.3.2
    init: true
    environment:
      SELF_HOSTED: "true"
```

```bash
docker compose up -d --force-recreate screentinker
docker compose ps screentinker                                # wait for "(healthy)"
curl -s localhost:3001/api/status                             # "version":"3.3.2"
```

In the dashboard, **Broadcast → Stream out** now offers outputs instead of the "needs a Chromium
browser" note. `GET /api/stream-out` (signed in) answers `"available": true, "reason": null`; if it
still says `no_browser` or `no_ffmpeg`, the container is not running the image you built.

## 3. Upgrading

The -av image is pinned to one release, so **rebuild it for every upgrade**: change `VERSION` (and
the directory name, if you keep one per release), build, back up, switch, as above. Pulling a new
release image alone changes nothing while compose still names the old -av tag.

⚠️ The dashboard's **Update now** button (the instance updater) refuses to run on a locally built
image: it only knows how to move between published release images. Upgrade -av installs by hand
with the steps above.

To roll back, restore the compose backup and the database copy, then `docker compose up -d`.

## 4. Disk space

Every -av image is about 2 GB, and each upgrade builds a new one, so old ones pile up. After an
upgrade has run for a while, keep the image you are running and one to roll back to, and remove the
rest. Check what is in use first: `docker image rm` refuses an image a container still uses.

```bash
docker ps --format '{{.Names}} {{.Image}}'          # what is running
docker images 'screentinker'                        # the -av images you built
docker image rm screentinker:3.3.0-av               # an old one you no longer need
docker builder prune -f                             # build cache; it is rebuilt on the next build
```

The database copies you take before each switch (`/data/db/pre-<version>.db`) are about the size of
your database each. Keep the ones from recent releases and delete older ones the same way.

## 5. A build of your own (not a release)

To try a change before it is released, build the plain image from a source checkout first, then the
-av layer on top of it. The Dockerfile above only changes its `FROM` line:

```bash
git -C screentinker rev-parse --short HEAD                     # e.g. 54ee0ed4
docker build -t screentinker:main-54ee0ed4 screentinker         # the plain image, from the checkout
```

```dockerfile
FROM screentinker:main-54ee0ed4
# ...the same RUN and ENV lines as above
```

```bash
docker build -t screentinker:main-54ee0ed4-av builds/main-54ee0ed4-av
```

Name both after the commit so you can always tell what is running, back up and switch as in step 2,
and go back to a release image the same way. A source build is for testing: the instance updater
does not know it, and its migrations may not match the next release's, so keep the database copy.

## Notes

- **Licences.** ScreenTinker itself bundles no GPL code. Chromium, PulseAudio, Xvfb and ffmpeg are
  system packages you install into your own image, under their own licences; the Broadcast page
  shows the notice for the ffmpeg build it finds.
- **The renderer's user.** The image runs the server as the unprivileged `screentinker` user (see
  [docker.md](docker.md#the-user-the-server-runs-as)), and the browser then runs as that user too.
  Switching the browser to the separate `st-render` user takes root, so the -av image above sets
  `ST_UID=0`: the server runs as root in that container, and the browser, which renders whatever pages
  your streams show, runs as `st-render`. What keeps it out of the data: on every start the
  entrypoint removes other users' access to `/data` (`chmod o-rwx`, and the same for `UPLOADS_DIR`,
  `CERTS_DIR` and the `DB_PATH` folder when they are set elsewhere), so `st-render` cannot open the
  database, the keys, the uploads or anything else there. The browser is served what it shows over
  HTTP and never needs those folders. A folder that refuses `chmod` (a read-only or network mount) is
  named in the log. That keeps the most exposed process the most isolated. Remove the `ST_UID` line to run everything as `screentinker`
  instead (the browser can then read what the server can). `STREAM_RENDER_USER=""` turns the
  `st-render` switch off.
- **Capture mode.** With Xvfb and an ffmpeg that has `x11grab`, each stream gets its own virtual
  display. Set `STREAM_OUT_CAPTURE=screencast` to force the browser's screencast capture instead
  (no Xvfb needed).
- **Who can download a recording.** Everybody who may see the workspace's recordings: its members,
  viewers included, unless the Mixer page is hidden or view only for them or they are limited to some
  folders and playlists. API tokens cannot. Deleting one needs an editor.
  A recording is large, so the browser fetches it by itself with a link instead of the session. **The link
  works for one minute, only in the browser that asked for it and only from the network it was made on**,
  so a copy of it is no use to anybody else. The browser is known by a cookie of that one link; the
  network is the same IPv4 address or the same IPv6 /64. It opens that one recording and nothing else,
  names neither the file nor the workspace, and can be used more than once in its minute, so an
  interrupted download can go on. It ends early only when the recording is deleted or the server
  restarts. A download that started in time runs to its end.
  If a download is refused, start it again: some VPNs and mobile networks change your address between the
  click and the download. The browser has to accept cookies from the server. Behind a reverse proxy, the
  proxy has to pass the visitor's address on (`X-Forwarded-For`); without it the network check cannot
  tell visitors apart, and the cookie alone protects the link.
- **Resources.** Each running stream is its own browser plus an ffmpeg encoder, so size the host for
  the number of streams you run at once and watch CPU on the first one.
- **Without Docker** (systemd installs): install the same packages on the host
  (`apt-get install chromium fonts-liberation pulseaudio pulseaudio-utils xvfb ffmpeg`), set
  `CHROME_PATH=/usr/bin/chromium` in the service's environment, and restart.
