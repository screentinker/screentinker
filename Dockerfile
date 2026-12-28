# ScreenTinker server image: serves the dashboard, the web player, and the
# device API. All mutable state (db, uploads, jwt secret) lives under /data so it
# survives container restarts - mount a volume there. The PUBLISHED image also holds the
# player install files in /app/player-dist, added after this build by scripts/finalize-release.sh
# (docker/Dockerfile.players; the APK is signed locally, never in CI). A file mounted at
# /data/<name> (e.g. /data/ScreenTinker.apk) wins over the bundled one.
#
# No TLS in the image: it listens on plain HTTP :3001. Front it with a
# TLS-terminating reverse proxy / Cloudflare in production.

# --- builder: install production deps (better-sqlite3 is the only native one left; image
# decoding is pure JS + WASM since sharp was dropped, and sharp is now a devDependency that
# --omit=dev leaves out entirely) ---
FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS builder
WORKDIR /app/server
# build toolchain in case a native prebuild is missing for the target arch
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 build-essential \
    && rm -rf /var/lib/apt/lists/*
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

# --- runtime ---
# --- pi-deb: the native Raspberry Pi player this server offers at /download/pi (#634). It is not in
# git (native/dist/ is ignored), so an image without this stage answered 404 there. Architecture
# "all" (Python + QML), so one build serves the amd64 and arm64 images alike.
FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS pi-deb
RUN apt-get update \
    && apt-get install -y --no-install-recommends rsync python3-minimal \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY VERSION /build/VERSION
COPY shared/Transitions/ /build/shared/Transitions/
COPY native/ /build/native/
COPY ops/check-player-keys.py /build/ops/check-player-keys.py
RUN rm -rf native/dist && native/packaging/linux/build-deb.sh

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
# ffmpeg (ships ffprobe) powers video thumbnails + duration extraction at upload.
# Without it videos still upload and play, but arrive with no thumbnail or duration.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
# The image is for running your own server: self-hosted mode (the first account needs the one-time
# setup code from the log, no billing). A hosted operator overrides it with SELF_HOSTED=false and
# HOSTED_INSTANCE=true. Without it a bare `docker run` was the hosted mode, where the first
# stranger to register becomes the platform administrator.
ENV SELF_HOSTED=true
# Relocate all state onto the volume (config.js reads DATA_DIR; unset would use
# the in-repo paths, which we do not want in a container).
ENV DATA_DIR=/data
WORKDIR /app/server
# App source (node_modules/test/db/uploads/certs are excluded via .dockerignore),
# then the built deps, the frontend the server serves, and the VERSION file it
# reads as ../VERSION.
COPY server/ /app/server/
COPY --from=builder /app/server/node_modules /app/server/node_modules
COPY frontend/ /app/frontend/
# shared/Transitions is a RUNTIME dependency: server/lib/transition-config.js + transition-bundle.js
# require the shader manifest/params/sources from ../../shared at load time (the server won't boot
# without it). Small, and keeps the .glsl files the single source across server + player + Tizen.
COPY shared/ /app/shared/
COPY VERSION /app/VERSION
# ⚠️ AND THE RELEASE NOTES, which the server reads from the repo ROOT at runtime
# (server/lib/release-notes.js). Missing here, the API answers `current: null` and the "what's new"
# panel is empty on every containerised install — while the unit tests pass, because they read the
# file out of the source tree. Found on alpha, on the release that introduced the panel.
COPY release-notes.json /app/release-notes.json
# the /openapi.yaml route serves ../docs/openapi.yaml (the spec Redoc on /docs fetches);
# without this it 404s in the image even though it serves fine from a dev checkout.
COPY docs/openapi.yaml /app/docs/openapi.yaml
# ⚠️ AND THE CERTIFIED HARDWARE DATA, read from the repo ROOT at runtime by lib/certified-hardware.js.
# The SAME bug as release-notes.json above, missed when this file was added — and worse, because it
# fails INVISIBLY: routes/certified-hardware.js catches the ENOENT and serves the committed static
# page, which looks completely correct. What it silently drops is every approved community submission,
# since those are merged in at render time. So on every containerised install — which is the
# documented self-hosting path — the approve link in the email worked, the row went to 'approved',
# and the report never appeared. Found by submitting one on alpha and watching it not show up.
COPY certified-hardware.json /app/certified-hardware.json
# database.js requires scripts/migrate-multitenancy at boot
COPY scripts/ /app/scripts/
# The BrightSign bridge and sync modules are served to the player from ../brightsign so the copy
# the player loads can never drift from the one on the player's own storage. That RUNTIME path
# does not exist unless the directory is in the image: without this the routes 404 in a container
# while working perfectly from a dev checkout — and a missing player asset fails silently, because
# the SPA fallback answers 200 with HTML where JavaScript was expected.
COPY brightsign/ /app/brightsign/
# The BrightSign package carries the player with its signature checks (scripts/build-signed-player.js).
COPY tizen/js/trust.js /app/tizen/js/trust.js
# The SSSP3 ZIP is an operator-built, versioned release artifact mounted under
# /data.  Do not copy its source into this image: this Dockerfile does not run
# the SSSP3 build, so a source fallback would advertise a package that cannot
# exist in a fresh container.
# Bundled plugins (countdown sample, etc.). Loaded only when PLUGINS_ENABLED=true;
# operator-installed copies live on the /data volume at $DATA_DIR/plugins.
COPY plugins/ /app/plugins/
# #634: the native Raspberry Pi player for /download/pi (lib/deb-cache.js reads /app/native/dist).
COPY --from=pi-deb /build/native/dist/ /app/native/dist/
# Stream outputs (lib/stream-out.js): an image that adds Chromium runs its renderer as this user, but
# only while node itself is root (it needs root to switch to it), so with ST_UID=0 (see below).
RUN useradd --system --no-create-home --shell /usr/sbin/nologin st-render
# ⚠️ THE SERVER RUNS AS `screentinker` (1001:1001), NOT ROOT. node, and everything it starts (ffmpeg on
# uploaded media, image and zip workers, plugin code), used to run as uid 0, so one bug in a demuxer
# was root in the container with the whole image and /data writable. There is deliberately no USER
# line: the entrypoint starts as root, re-owns /data (and the render caches below) the first time it
# sees them owned by someone else, which is every volume an earlier image wrote, then drops to 1001
# with setpriv. So an existing install upgrades with no manual step. Started as another user already
# (compose `user:`, Kubernetes runAsUser) it just runs. And a derived image (docs/broadcast-docker.md)
# can still `RUN apt-get` without a `USER root`. /app stays root-owned and read-only to the server.
#
# /data and /app/server/data are made the user's here so a NEW named volume starts out right (Docker
# copies the image's /data, owner included, into an empty named volume) and the e-paper and player
# raster caches (lib/embedded-cache.js, routes/player-raster.js write under /app/server/data) work.
RUN groupadd --system --gid 1001 screentinker \
    && useradd --system --uid 1001 --gid 1001 --create-home --home-dir /home/screentinker --shell /usr/sbin/nologin screentinker \
    && mkdir -p /data /app/server/data \
    && chown 1001:1001 /data /app/server/data
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/screentinker-entrypoint.sh
VOLUME ["/data"]
EXPOSE 3001
ENTRYPOINT ["/usr/local/bin/screentinker-entrypoint.sh"]
CMD ["node", "server.js"]
