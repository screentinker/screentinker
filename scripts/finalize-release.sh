#!/bin/bash
# Finalize a release with the artifacts that need the LOCAL signing keystore
# (which never goes into CI). After the release workflow has published the tag's
# GitHub Release (source tarball + unsigned .wgt + docker image), run this to:
#   1. build the SIGNED Android APK locally,
#   2. pull the CI-built unsigned .wgt back down from the release,
#   3. assemble a COMPLETE source tarball that bundles BOTH binaries
#      (extract it and ScreenTinker.apk sits at the root, ready for /download/apk),
#   4. build the Roku sideload zip (roku/, packaged by bsc),
#   5. build the native Raspberry Pi player .deb (#634) and bundle it in the tarball at native/dist/,
#   6. SIGN the player packages with the offline release key (it asks for the passphrase once),
#   7. upload the APK + the complete tarball + the Roku zip + the Pi .deb + the signatures to the release
#      (replacing the source-only tarball CI uploaded),
#   8. push a players layer over the release's image tags (docker/Dockerfile.players), so the published
#      image serves the APK, .wgt and .ipk builds out of the box. FINALIZE_SKIP_IMAGE=1 skips it; it
#      also skips itself (with a message) without docker buildx or a registry login.
#
#   KEYSTORE_PASSWORD=... KEY_PASSWORD=... scripts/finalize-release.sh
#
# Or keep the two passwords in a file only you can read, and run it with no variables set:
#
#   ~/.config/screentinker/release.env   (chmod 600; ST_RELEASE_ENV points elsewhere)
#     KEYSTORE_PASSWORD=...
#     KEY_PASSWORD=...
#
# The file is read for those two names only, never run as shell, and refused if anyone but its
# owner can read it. Variables already set in the environment win over the file.
#
# Requires: Android SDK + the release keystore (android/release-key.jks), the
# Tizen .wgt already on the release, and an authenticated gh CLI.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$(cat VERSION)"
TAG="v$VERSION"

# First of all, before a password or a key is touched: this checkout is the tag, with nothing changed, deleted or
# added; the tag on GitHub is this commit; and the tag's own release run passed Release Verification.
node scripts/release-gate.js

RELEASE_ENV="${ST_RELEASE_ENV:-$HOME/.config/screentinker/release.env}"
if { [ -z "${KEYSTORE_PASSWORD:-}" ] || [ -z "${KEY_PASSWORD:-}" ]; } && [ -f "$RELEASE_ENV" ]; then
  mode="$(stat -c '%a' "$RELEASE_ENV" 2>/dev/null || stat -f '%Lp' "$RELEASE_ENV")"
  if [ $(( 8#$mode & 077 )) -ne 0 ]; then
    echo "Refusing $RELEASE_ENV: mode $mode lets others read it. Run: chmod 600 $RELEASE_ENV" >&2
    exit 1
  fi
  read_release_env() {   # the value after NAME=, with one layer of matching quotes removed
    local v
    v="$(grep -E "^(export )?$1=" "$RELEASE_ENV" | tail -n 1 | sed -E "s/^(export )?$1=//")" || true
    v="${v%$'\r'}"
    case "$v" in \"*\") v="${v#\"}"; v="${v%\"}" ;; \'*\') v="${v#\'}"; v="${v%\'}" ;; esac
    printf '%s' "$v"
  }
  [ -n "${KEYSTORE_PASSWORD:-}" ] || KEYSTORE_PASSWORD="$(read_release_env KEYSTORE_PASSWORD)"
  [ -n "${KEY_PASSWORD:-}" ] || KEY_PASSWORD="$(read_release_env KEY_PASSWORD)"
  echo "==> Keystore passwords read from $RELEASE_ENV"
fi
: "${KEYSTORE_PASSWORD:?set KEYSTORE_PASSWORD (or put it in $RELEASE_ENV)}"
: "${KEY_PASSWORD:?set KEY_PASSWORD (or put it in $RELEASE_ENV)}"

# Screens that block unsigned content install only signed releases, so a release without signatures leaves them behind.
RELEASE_KEY="${KEY_DIR:-$HOME/.config/screentinker/emergency}/release.key.age"
[ "${SPARE:-}" = 1 ] && RELEASE_KEY="${RELEASE_KEY%/release.key.age}/spare-release.key.age"
[ -f "$RELEASE_KEY" ] || { echo "ERROR: no release key at $RELEASE_KEY. Set KEY_DIR to the folder that holds it." >&2; exit 1; }

cleanup() { rm -rf "${SIGN_DIR:-}" "${SRC_DIR:-}"; rm -f "screentinker-$VERSION.built-from.json" ScreenTinker.apk ScreenTinker.apk.version ScreenTinker.wgt "screentinker-$VERSION.tar.gz" screentinker-roku.zip; }
trap cleanup EXIT

echo "==> Building signed APK $VERSION"
( cd android && ./gradlew clean && KEYSTORE_PASSWORD="$KEYSTORE_PASSWORD" KEY_PASSWORD="$KEY_PASSWORD" ./gradlew assembleRelease )   # clean: nothing from an earlier build
cp android/app/build/outputs/apk/release/app-release.apk ScreenTinker.apk
# #341: the APK declares its own version beside it, so a server never advertises a version it
# cannot actually serve. lib/apk-cache.js reads this; without it the server falls back to its own
# VERSION, which is only correct while server and APK ship together. An operator who mounts an
# older APK at /data/ScreenTinker.apk without a sidecar puts their displays in a reinstall loop.
printf '%s\n' "$VERSION" > ScreenTinker.apk.version

echo "==> Pulling the CI-built unsigned .wgt from release $TAG"
gh release download "$TAG" -p ScreenTinker.wgt --clobber

# #634: the native Raspberry Pi player, which a server offers at /download/pi. It is not in git, so
# without it here a server installed from this tarball answered 404 there.
echo "==> Building the Raspberry Pi player package $VERSION"
rm -f native/dist/screentinker-pi_*_all.deb
PI_DEB="native/dist/screentinker-pi_${VERSION}_all.deb"
native/packaging/linux/build-deb.sh "$VERSION" >/dev/null
[ -s "$PI_DEB" ] || { echo "ERROR: $PI_DEB was not built" >&2; exit 1; }
# What CI built is compared with this tag's source before it is signed: the signature says "this is ours".
echo "==> Checking what CI built against the source of $TAG"
SIGN_DIR="$(mktemp -d)"
gh release download "$TAG" -p ScreenTinker.ipk -p com.lg.app.signage.ipk -p autorun.zip -D "$SIGN_DIR" --clobber
# Its own build must have succeeded and be the one that made these files: commit, tag, run and attempt are read from GitHub's
# signed provenance. The Docker job is not asked here: it makes other files, and can be re-run by itself.
node scripts/release-gate.js --artifact ScreenTinker.wgt "$SIGN_DIR/ScreenTinker.ipk" "$SIGN_DIR/com.lg.app.signage.ipk" "$SIGN_DIR/autorun.zip"
scripts/lib/same-packages.sh "$TAG" "$SIGN_DIR"
SIGN_FILES=("$PI_DEB" "$SIGN_DIR/ScreenTinker.ipk" "$SIGN_DIR/com.lg.app.signage.ipk" "$SIGN_DIR/autorun.zip")
# The Windows installer is built on a Windows PC. Put it in native/dist/ first; made later, sign it by itself (RELEASING.md).
WIN_EXE="native/dist/ScreenTinker-Setup-$VERSION.exe"
if [ -s "$WIN_EXE" ]; then SIGN_FILES+=("$WIN_EXE"); else echo "NOTE: no $WIN_EXE, so Windows screens get no signed update from this release yet."; WIN_EXE=""; fi
echo "==> Signing the player packages"
ops/release-key.sh packages "$VERSION" "${SIGN_FILES[@]}"
SIGNATURES=("${SIGN_FILES[@]/%/.sig.json}")
echo "==> Assembling complete tarball (source + apk + wgt + Pi package)"
OUT="screentinker-$VERSION.tar.gz"
# NOTE: `tar` archives DOTFILES too, so anything secret sitting under server/ ships
# unless it is excluded by name. server/.env (Graph credentials) is gitignored, which
# is precisely why it never showed up in a diff - the exclude list is the only thing
# standing between it and a public release asset. Keep .env* and the local tooling
# configs here, and see the audit gate below, which is the real backstop.
# Exclude EVERY .env* / key-shaped file, then explicitly re-add the single legitimate
# one (.env.example, the config template self-hosters need). Doing it in that order
# means a new secret file is excluded by default rather than shipped by default - the
# exclusion is broad and the allowance is a named exception, not a glob that has to be
# gotten exactly right.
#
# The source part comes out of the tag, not out of this folder, so a file git ignores (or one made while this
# script ran) cannot get in. The excludes below still apply to it.
TMPTAR="${OUT%.gz}"
SRC_DIR="$(mktemp -d)"
git archive "$TAG" server frontend scripts VERSION README.md LICENSE .env.example | tar x -C "$SRC_DIR"
tar cf "$TMPTAR" \
  --exclude='node_modules' --exclude='.git' --exclude='.github' \
  --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' --exclude='*.db.*' \
  --exclude='server/uploads' --exclude='server/certs' --exclude='server/test' \
  --exclude='.env*' --exclude='*/.env*' \
  --exclude='.mcp.json' --exclude='*/.mcp.json' \
  --exclude='*.jks' --exclude='*.keystore' --exclude='*.pem' --exclude='*.key' \
  --exclude='.jwt_secret' --exclude='*/.jwt_secret' \
  --exclude='.claude' --exclude='.cc-writes' \
  --exclude='brightsign/*.zip' --exclude='brightsign/server-payload.json' \
  -C "$SRC_DIR" server frontend scripts VERSION README.md LICENSE \
  -C "$PWD" ScreenTinker.apk ScreenTinker.apk.version ScreenTinker.wgt "$PI_DEB"
tar rf "$TMPTAR" "$PI_DEB.sig.json"
tar rf "$TMPTAR" -C "$SRC_DIR" .env.example      # the one .env* that is meant to ship
gzip -f "$TMPTAR"                  # -> $OUT

# Secret gate. The exclude list above fails OPEN - a new secret file added under
# server/ ships unless someone remembers to add it. This gate fails CLOSED: it
# inspects what is actually IN the archive and refuses to upload if anything
# credential-shaped made it in. .env.example is deliberately shipped and allowed.
echo "==> Auditing $OUT for credential-shaped files"
# Match broadly, then subtract the single documented exception. Anything new that looks
# like a credential is caught by default; only .env.example is allowed through.
#
# ⚠️ `.claude/` JOINED THE LIST AFTER IT ACTUALLY SHIPPED. Every release tarball up to and
# including v2.0.0-alpha5 carried server/.claude/{settings.json,settings.local.json,hooks,skills,
# launch.json,loop.md,...} plus stray .cc-writes/ dirs. They were all ZERO BYTES - local tooling
# placeholders, nothing leaked - which is exactly why nobody noticed for months. The shape is the
# problem, not this instance of it: those are the filenames that hold real local configuration the
# moment the tooling writes any, and they sit inside a PUBLIC archive. Excluded above and caught
# here, because the exclude list fails open and this does not.
BAD="$(tar tzf "$OUT" \
  | grep -E '(^|/)(\.env|\.env\..*|\.mcp\.json|\.jwt_secret)$|\.(jks|keystore|pem|key|p12|pfx)$|(^|/)\.(claude|cc-writes)/' \
  | grep -vE '(^|/)\.env\.example$' || true)"
if [ -n "$BAD" ]; then
  echo "ERROR: refusing to upload - the archive contains credential-shaped files:" >&2
  printf '  %s\n' $BAD >&2
  echo "       Add an --exclude for each, then re-run." >&2
  exit 1
fi
# The template MUST be present - its absence is a silent regression for self-hosters.
if ! tar tzf "$OUT" | grep -qx '.env.example'; then
  echo "ERROR: .env.example is missing from the archive (over-broad exclude?)." >&2
  exit 1
fi
echo "    clean ($(tar tzf "$OUT" | wc -l) files, .env.example present)"

# ---------------------------------------------------------------------------
# The Vega .vpkg. bump-version.sh already built it as a pre-tag guard (it refuses to tag a
# package with no JS bundle), so on the machine that cut the tag it is sitting right here.
#
# ⚠️ IT LIVES IN A GITIGNORED DIRECTORY AND NOTHING EVER CLEARS IT. `vega/build/` survives a
# checkout, a branch switch and a failed bump, so the file present is not necessarily THIS
# release's - and a .vpkg for the previous version installs happily and then reports the wrong
# version to the dashboard forever. Trust vpkg-info.json, not the filename or the mtime.
VPKG_DIR=vega/build/armv7-release
VPKG="$VPKG_DIR/screentinker-vega_armv7.vpkg"
VPKG_INFO="$VPKG_DIR/vpkg-info.json"
if [ ! -f "$VPKG" ]; then
  echo "ERROR: $VPKG is missing, so $TAG would ship without the Vega package." >&2
  echo "       bump-version.sh builds it when the SDK is present; if the tag was cut on a" >&2
  echo "       machine without it, build it here and re-run:" >&2
  echo "           source ~/vega/env && cd vega && npm run build:release" >&2
  exit 1
fi
VPKG_VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$VPKG_INFO" 2>/dev/null | head -1)"
if [ "$VPKG_VERSION" != "$VERSION" ]; then
  echo "ERROR: $VPKG declares version '${VPKG_VERSION:-<none>}', not $VERSION - it is a STALE build." >&2
  echo "       Rebuild it, do not upload it:" >&2
  echo "           source ~/vega/env && cd vega && npm run build:release" >&2
  exit 1
fi
echo "==> Vega package OK: $(du -h "$VPKG" | cut -f1), declares $VPKG_VERSION"

# ---------------------------------------------------------------------------
# The Roku sideload zip. Roku installs from the Roku Channel Store, but until the store build is
# published (and for anyone testing a newer one) the app is sideloaded in developer mode, and that
# takes this zip. It is built here from the tagged tree, like the APK, so it always matches the tag.
# The Roku app keeps its OWN version (roku/manifest major/minor/build), which is what the store and
# the dashboard see; it does not follow VERSION.
echo "==> Building the Roku sideload zip"
ROKU_ZIP=screentinker-roku.zip
( cd roku && npm ci --no-audit --no-fund >/dev/null && node tests/check-threads.js \
    && npx bsc --project bsconfig.json --createPackage --outFile "../.roku-build/$ROKU_ZIP" >/dev/null )
cp ".roku-build/$ROKU_ZIP" "$ROKU_ZIP"
# It must be the app, not an empty or half-built package: a manifest at the root that names it.
ROKU_TITLE="$(python3 -c "import zipfile,sys;m=zipfile.ZipFile(sys.argv[1]).read('manifest').decode();print(next((l.split('=',1)[1] for l in m.splitlines() if l.startswith('title=')),''))" "$ROKU_ZIP")"
ROKU_VER="$(python3 -c "import zipfile,sys;d=dict(l.split('=',1) for l in zipfile.ZipFile(sys.argv[1]).read('manifest').decode().splitlines() if '=' in l and not l.startswith('#'));print('%s.%s.%s'%(d.get('major_version'),d.get('minor_version'),d.get('build_version')))" "$ROKU_ZIP")"
if [ "$ROKU_TITLE" != "ScreenTinker" ]; then
  echo "ERROR: $ROKU_ZIP has no ScreenTinker manifest at its root (title='$ROKU_TITLE')." >&2
  exit 1
fi
echo "==> Roku zip OK: $(du -h "$ROKU_ZIP" | cut -f1), app $ROKU_VER"

# Asked again: the builds above take minutes, and what is uploaded must still be that commit. The answer is written down with
# the digest of every file made here. The Vega package and the Windows installer are built elsewhere, so
# for those it says that only the version was checked. It is a record, not a signature.
BUILT_FROM="screentinker-$VERSION.built-from.json"
node scripts/release-gate.js --record "$BUILT_FROM" ScreenTinker.apk "$PI_DEB" "$ROKU_ZIP" "$OUT" --version-only "$VPKG" ${WIN_EXE:+"$WIN_EXE"}
echo "==> Uploading APK + complete tarball + Vega package + Roku zip + Pi package to $TAG"
gh release upload "$TAG" "$OUT" ScreenTinker.apk ScreenTinker.apk.version "$VPKG" "$ROKU_ZIP" "$BUILT_FROM" "$PI_DEB" --clobber
gh release upload "$TAG" "${SIGNATURES[@]}" ${WIN_EXE:+"$WIN_EXE"} --clobber

echo "==> Done: $TAG now carries the standalone APK, the Vega .vpkg, the Roku zip and a tarball bundling apk + wgt."

# ---------------------------------------------------------------------------
# COMPLETENESS GATE. This is the last step of a release, so it is the right and
# only place to answer "did we actually ship everything?".
#
# ⚠️ A MISSING ASSET IS SILENT. Nothing fails, no log says anything, the release page
# simply comes out short - and you find out when a customer's player downloads an
# artifact that is not there. v2.0.0-alpha4 and the first cut of alpha5 both shipped
# without autorun-server.zip and server-payload.zip because CI never built them; alpha5's
# had to be built and uploaded by hand after the fact. CI builds them now, and this
# refuses to call a release done if any expected asset is absent.
#
# ⚠️ THE LIST IS EXPLICIT, NOT DERIVED. Deriving it from what is present would make the
# check agree with whatever happened, which is precisely the failure being guarded.
# Adding an artifact means adding it here, deliberately.
EXPECTED="
autorun.zip
autorun-server.zip
server-payload.zip
server-payload.json
ScreenTinker.apk
ScreenTinker.wgt
ScreenTinker.ipk
com.lg.app.signage.ipk
screentinker-$VERSION.tar.gz
screentinker-sbom-$VERSION.cdx.json
screentinker-vega_armv7.vpkg
screentinker-roku.zip
screentinker-pi_${VERSION}_all.deb
screentinker-pi_${VERSION}_all.deb.sig.json
ScreenTinker.ipk.sig.json
com.lg.app.signage.ipk.sig.json
autorun.zip.sig.json
screentinker-$VERSION.built-from.json
${WIN_EXE:+ScreenTinker-Setup-$VERSION.exe.sig.json}
"
echo "==> Checking $TAG carries every expected asset"
PRESENT="$(gh release view "$TAG" --json assets -q '.assets[].name')"
MISSING=""
for a in $EXPECTED; do
  printf '%s\n' "$PRESENT" | grep -qxF "$a" || MISSING="$MISSING $a"
done
if [ -n "$MISSING" ]; then
  echo "ERROR: $TAG is missing expected release asset(s):" >&2
  for a in $MISSING; do echo "  $a" >&2; done
  echo "       The BrightSign server-mode artifacts come from .github/workflows/release.yml" >&2
  echo "       (build-server-boot-zip.sh + build-server-zip.sh --payload). Build and upload the" >&2
  echo "       missing ones with 'gh release upload $TAG <file> --clobber', then re-run." >&2
  exit 1
fi
echo "    all $(printf '%s' "$EXPECTED" | wc -w) expected assets present"

# ⚠️ AND THE PAYLOAD MANIFEST MUST DESCRIBE THE PAYLOAD IT SHIPS WITH. The launcher reads
# the .json to decide whether to install the .zip, so a mismatched pair tells every
# player a version is available that the archive does not contain - and the install
# then fails its own checksum verification, on the device, in the field.
echo "==> Verifying the payload manifest matches the payload"
TMPD="$(mktemp -d)"
gh release download "$TAG" -p server-payload.json -p server-payload.zip -D "$TMPD" --clobber
M_SHA="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['sha256'])" "$TMPD/server-payload.json")"
M_VER="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$TMPD/server-payload.json")"
Z_SHA="$(sha256sum "$TMPD/server-payload.zip" | awk '{print $1}')"
rm -rf "$TMPD"
if [ "$M_SHA" != "$Z_SHA" ]; then
  echo "ERROR: server-payload.json sha256 ($M_SHA)" >&2
  echo "       does not match server-payload.zip ($Z_SHA)." >&2
  exit 1
fi
if [ "$M_VER" != "$VERSION" ]; then
  echo "ERROR: server-payload.json says version $M_VER, this release is $VERSION." >&2
  exit 1
fi
echo "    manifest and payload agree ($M_VER, ${M_SHA%"${M_SHA#????????}"}...)"

# ---------------------------------------------------------------------------
# THE PLAYERS IMAGE LAYER. CI pushed ghcr.io/screentinker/screentinker:<version> (and :latest for a
# final release) before the signed APK existed, so the published image served no players: /download
# said "APK Not Available ... mount a built APK at /data/ScreenTinker.apk" on every Docker install.
# This adds ONE layer holding the files the server serves (docker/Dockerfile.players, into
# /app/player-dist, which every player cache checks LAST) and pushes it over the SAME tags CI pushed,
# for the same platforms. The keystore never leaves this machine: only the signed output goes in.
#
# Runs LAST, after every upload and check above passed, so an image is never published with files
# the release itself does not carry.
#
# Base = the CI image BY DIGEST. On a re-run the tag already points at a players image, whose label
# io.screentinker.players.base names the CI image it was built on, so the layer is rebuilt on that
# rather than stacked on itself.
#
# The -av image (docs/broadcast-docker.md) is built by the operator FROM the release tag, so it
# inherits these files with no step here. Dockerfile.embedded is not published by CI, so neither.
#
# Skip with FINALIZE_SKIP_IMAGE=1. A missing docker/buildx or registry login skips with a message
# rather than failing: the release assets above are already complete and correct.
IMAGE="${FINALIZE_IMAGE_REPO:-ghcr.io/screentinker/screentinker}"
IMAGE_REGISTRY="${IMAGE%%/*}"
IMAGE_PLATFORMS="linux/amd64,linux/arm64"    # keep equal to the docker job in release.yml
PLAYER_FILES="ScreenTinker.apk ScreenTinker.apk.version ScreenTinker.wgt ScreenTinker.ipk com.lg.app.signage.ipk
  screentinker-pi_${VERSION}_all.deb autorun.zip screentinker-pi_${VERSION}_all.deb.sig.json ScreenTinker.ipk.sig.json
  com.lg.app.signage.ipk.sig.json autorun.zip.sig.json"
[ -n "$WIN_EXE" ] && PLAYER_FILES="$PLAYER_FILES $(basename "$WIN_EXE") $(basename "$WIN_EXE").sig.json"
PLAYER_FILES="$(echo $PLAYER_FILES)"    # one line: it is also used inside a container
IMAGE_TAGS="$IMAGE:$VERSION"
case "$VERSION" in *-*) ;; *) IMAGE_TAGS="$IMAGE_TAGS $IMAGE:latest" ;; esac   # #80, as release.yml: a pre-release never moves :latest

image_skip() {
  echo "==> SKIPPING the players image layer: $1"
  echo "    Until this runs, screens on a Docker install that block unsigned content take no Pi update from it."
  echo "    $IMAGE:$VERSION serves no players until this runs. Fix the above and re-run this script"
  echo "    (every step before this one is safe to repeat), or see RELEASING.md."
}

# Logged in? Looks for an entry for the registry in the docker client config (or a credential
# store, which cannot be asked without using it). Prints nothing from the file.
registry_logged_in() {
  python3 - "$IMAGE_REGISTRY" <<'PY'
import json, os, sys
p = os.path.join(os.environ.get('DOCKER_CONFIG') or os.path.expanduser('~/.docker'), 'config.json')
try:
    c = json.load(open(p))
except Exception:
    sys.exit(1)
host = sys.argv[1]
ok = host in (c.get('auths') or {}) or host in (c.get('credHelpers') or {}) or bool(c.get('credsStore'))
sys.exit(0 if ok else 1)
PY
}

if [ "${FINALIZE_SKIP_IMAGE:-}" = "1" ]; then
  image_skip "FINALIZE_SKIP_IMAGE=1"
elif ! command -v docker >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1; then
  image_skip "docker with the buildx plugin is not available on this machine"
elif ! registry_logged_in; then
  image_skip "not logged in to $IMAGE_REGISTRY (docker login $IMAGE_REGISTRY, with a token that has write:packages)"
elif ! docker buildx imagetools inspect "$IMAGE:$VERSION" >/dev/null 2>&1; then
  image_skip "cannot read $IMAGE:$VERSION (has the release workflow's docker job finished?)"
else
  echo "==> Building the players image layer over $IMAGE_TAGS ($IMAGE_PLATFORMS)"
  STAGE="$(mktemp -d)"
  trap 'cleanup; rm -rf "$STAGE"' EXIT
  cp "${SIGN_FILES[@]}" "${SIGNATURES[@]}" "$STAGE/"      # exactly the files that were signed
  cp ScreenTinker.apk ScreenTinker.apk.version ScreenTinker.wgt "$STAGE/"
  for f in $PLAYER_FILES; do
    [ -s "$STAGE/$f" ] || { echo "ERROR: $f is missing or empty, refusing to build the players layer." >&2; exit 1; }
  done
  chmod 0644 "$STAGE"/*

  # The CI image to build on: the label of an earlier players layer if there is one, else the tag.
  INSPECT_JSON="$(docker buildx imagetools inspect "$IMAGE:$VERSION" --format '{{json .}}')"
  PREV_BASE="$(printf '%s' "$INSPECT_JSON" | python3 -c '
import json, sys
d = json.load(sys.stdin); img = d.get("image") or {}
imgs = [img] if "config" in img else list(img.values())
for i in imgs:
    b = ((i.get("config") or {}).get("Labels") or {}).get("io.screentinker.players.base")
    if b:
        print(b); break
')"
  if [ -n "$PREV_BASE" ]; then
    BASE_REF="$PREV_BASE"
    echo "    $IMAGE:$VERSION already carries a players layer; rebuilding it on $BASE_REF"
  else
    BASE_DIGEST="$(printf '%s' "$INSPECT_JSON" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("manifest",{}).get("digest",""))')"
    # Fallback: the digest of the raw index bytes is the index digest by definition.
    [ -n "$BASE_DIGEST" ] || BASE_DIGEST="sha256:$(docker buildx imagetools inspect --raw "$IMAGE:$VERSION" | sha256sum | awk '{print $1}')"
    BASE_REF="$IMAGE@$BASE_DIGEST"
  fi
  case "$BASE_REF" in "$IMAGE"@sha256:*) ;; *) echo "ERROR: could not resolve the CI image digest (got '$BASE_REF')." >&2; exit 1 ;; esac
  # The Docker job of this tag's run must have succeeded and be the one that made this image. If it failed, everything above is
  # still published and right: re-run that job, then this script.
  node scripts/release-gate.js --image "$BASE_REF"

  # A multi-platform push needs a docker-container builder; the default docker driver cannot do it.
  BUILDER=st-finalize-players
  docker buildx inspect "$BUILDER" >/dev/null 2>&1 || docker buildx create --name "$BUILDER" --driver docker-container >/dev/null
  TAG_ARGS=()
  for t in $IMAGE_TAGS; do TAG_ARGS+=(-t "$t"); done
  docker buildx build --builder "$BUILDER" --platform "$IMAGE_PLATFORMS" \
    --build-arg BASE_IMAGE="$BASE_REF" --build-arg VERSION="$VERSION" \
    -f docker/Dockerfile.players "${TAG_ARGS[@]}" --push "$STAGE"

  # Verify what was PUSHED, not what was built: every tag lists both platforms, and the files sit in
  # the image at the sizes staged here (apk_size on /api/update/check is the size of that file).
  echo "==> Verifying the pushed players image"
  for t in $IMAGE_TAGS; do
    PLATS="$(docker buildx imagetools inspect "$t" --format '{{json .Manifest}}' | python3 -c '
import json, sys
m = json.load(sys.stdin)
print(" ".join(sorted("%s/%s" % (x["platform"]["os"], x["platform"]["architecture"])
                      for x in m.get("manifests", []) if x.get("platform", {}).get("os") not in (None, "unknown"))))')"
    [ "$PLATS" = "linux/amd64 linux/arm64" ] || { echo "ERROR: $t lists platforms '$PLATS', expected linux/amd64 linux/arm64." >&2; exit 1; }
  done
  EXPECT_SIZES="$(cd "$STAGE" && for f in $PLAYER_FILES; do printf '%s %s\n' "$(wc -c < "$f" | tr -d ' ')" "$f"; done)"
  LIST_CMD="cd /app/player-dist && for f in $PLAYER_FILES; do printf '%s %s\n' \"\$(wc -c < \"\$f\" | tr -d ' ')\" \"\$f\"; done"
  for plat in linux/amd64 linux/arm64; do
    if ! GOT_SIZES="$(docker run --rm --pull always --platform "$plat" --entrypoint sh "$IMAGE:$VERSION" -c "$LIST_CMD" 2>/dev/null)"; then
      # A host without binfmt emulation cannot start the other architecture. The platform list above
      # already proved the tag carries it; say how to finish the check instead of failing the release.
      echo "    WARNING: could not run the $plat image here. Check it on a $plat host with:"
      echo "      docker run --rm --entrypoint ls $IMAGE:$VERSION -l /app/player-dist"
      continue
    fi
    if [ "$GOT_SIZES" != "$EXPECT_SIZES" ]; then
      echo "ERROR: $IMAGE:$VERSION ($plat) /app/player-dist does not match the staged files." >&2
      echo "  expected:" >&2; printf '    %s\n' "$EXPECT_SIZES" >&2
      echo "  got:" >&2; printf '    %s\n' "${GOT_SIZES:-<nothing>}" >&2
      exit 1
    fi
    echo "    $plat: /app/player-dist matches"
  done
  echo "==> $IMAGE_TAGS now serve the players (/download, /download/apk, /tizen, /webos) out of the box:"
  printf '      %s\n' "$EXPECT_SIZES"
fi
