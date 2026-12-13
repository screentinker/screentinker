#!/bin/sh
# ScreenTinker instance updater — the host-side half of Platform → System → "Update Now".
# See docs/instance-updater.md.
#
# The server never upgrades itself. It drops a request file into a spool it can write, and THIS
# script — root-owned, installed outside the app's reach — validates it and does the work: back
# up the database, fetch/pull the release, restart, verify, and roll back if the new version does
# not come up. Nothing here runs unless an admin pressed the button: there is no schedule and no
# "latest" lookup of its own.
#
#   UPDATER_MODE=git    systemd install (prod / studiolab shape). Run once per request by
#                       screentinker-updater.path -> screentinker-updater.service.
#   UPDATER_MODE=docker the updater sidecar in docker-compose. `st-updater.sh watch` polls.
#
# ⚠️ THE REQUEST FILE IS UNTRUSTED. It is written by the (less privileged) app, so a compromised
# app controls its contents. The only thing taken from it is a version number, and that must match
# a strict X.Y.Z pattern and be NEWER than the installed release. Image repository, paths, service
# names and the git remote all come from this script's own environment, never from the request.
#
# ⚠️ SO IS THE SPOOL DIRECTORY, AND SO IS WHAT THE APP SAYS IT RUNS. The app can replace the
# request directory with a symlink, so this script works only inside the directory's real path
# and never deletes anything that is not a request. And "newer than what is running" is measured
# against the release this script finds installed (the checkout's VERSION, or the running image's),
# never against the version the app reports, which a compromised app could lower to get a
# downgrade.
#
# ⚠️ OUTPUT GOES TO A DIRECTORY THE APP CANNOT WRITE ($UPDATER_STATUS_DIR). The request spool is
# app-writable, so a root process appending a log there would follow any symlink the app planted.
#
# ⚠️ SO IS THE CHECKOUT, THE DATABASE DIRECTORY AND THE BACKUP DIRECTORY (git mode). Root never
# runs code from them (db-tool.js, sqlite-driver.js, better-sqlite3, an app-owned node) and never
# writes, copies or chowns inside them: every such step goes through as_owner, so a link the app
# planted can only reach what the app could already write.
#
# POSIX sh on purpose: the docker sidecar is busybox (docker:cli), the systemd host is dash/bash.

set -u

MODE="${UPDATER_MODE:-}"
REQ_DIR="${UPDATER_REQUEST_DIR:-}"
OUT_DIR="${UPDATER_STATUS_DIR:-}"
VERIFY_TIMEOUT="${VERIFY_TIMEOUT:-240}"
POLL_SEC="${POLL_SEC:-5}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"

die() { echo "st-updater: $*" >&2; exit 2; }
[ "$MODE" = git ] || [ "$MODE" = docker ] || die "UPDATER_MODE must be git or docker"
[ -n "$REQ_DIR" ] || die "UPDATER_REQUEST_DIR is required"
[ -n "$OUT_DIR" ] || die "UPDATER_STATUS_DIR is required"
mkdir -p "$OUT_DIR" || die "cannot create $OUT_DIR"

if [ "$MODE" = docker ]; then
  COMPOSE_FILE="${COMPOSE_FILE:?COMPOSE_FILE is required in docker mode}"
  APP_SERVICE="${APP_SERVICE:-screentinker}"
  IMAGE_REPO="${IMAGE_REPO:-ghcr.io/screentinker/screentinker}"
  DB_IN_CONTAINER="${DB_IN_CONTAINER:-/data/db/remote_display.db}"
  BACKUP_DIR_IN_CONTAINER="${BACKUP_DIR_IN_CONTAINER:-/data/db}"
  STATUS_URL="${STATUS_URL:-http://$APP_SERVICE:3001/api/status}"
else
  APP_DIR="${APP_DIR:?APP_DIR is required in git mode}"
  SERVICE_NAME="${SERVICE_NAME:-screentinker}"
  DB="${DB:?DB is required in git mode}"
  BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
  APP_USER="${APP_USER:-$(stat -c %U "$APP_DIR" 2>/dev/null)}"
  STATUS_URL="${STATUS_URL:-http://localhost:3001/api/status}"
  [ -n "${NODE_BIN_DIR:-}" ] && PATH="$NODE_BIN_DIR:$PATH" && export PATH
fi

# ---------- output ----------

LOG="$OUT_DIR/log.txt"
JOB_ID=""; JOB_TARGET=""; JOB_FROM=""; JOB_STARTED=0; JOB_BACKUP=""
NEW_STARTED=0   # set once the new release has been started: from then on it may have migrated the DB

jstr() { printf '%s' "$1" | tr -d '[:cntrl:]' | sed 's/\\/\\\\/g; s/"/\\"/g'; }

log() {
  printf '%s %s\n' "$(date -u +%H:%M:%S)" "$*" >> "$LOG"
  echo "$*"
}

# Run a command with its output in the job log (the dashboard shows the tail).
run_logged() {
  "$@" >> "$LOG" 2>&1
}

write_json() { # file, json — atomic, world-readable
  printf '%s\n' "$2" > "$1.tmp.$$" && chmod 644 "$1.tmp.$$" && mv -f "$1.tmp.$$" "$1"
}

set_status() { # state, message
  write_json "$OUT_DIR/status.json" "{\"id\":\"$(jstr "$JOB_ID")\",\"mode\":\"$MODE\",\"state\":\"$1\",\"target\":\"$(jstr "$JOB_TARGET")\",\"from\":\"$(jstr "$JOB_FROM")\",\"message\":\"$(jstr "$2")\",\"backup\":\"$(jstr "$JOB_BACKUP")\",\"started_at\":$JOB_STARTED,\"updated_at\":$(date +%s)}"
  log "[$1] $2"
  case "$1" in done|failed|rolled_back) record_history "$1" "$2" ;; esac
}

# The same upgrade history scripts/upgrade.sh keeps (one JSON line per run, beside the database
# backups), so a dashboard upgrade and a hand-run one read as one timeline of what came from what.
# In git mode the backups directory is the app's, so the line is appended AS THE APP'S USER (as
# upgrade.sh does), never by root: a symlink planted there must not make root write or chown through
# it. A history file that is a symlink is skipped outright. Docker mode writes to $OUT_DIR, root's own.
record_history() { # result, message
  _hdir="${BACKUP_DIR:-$OUT_DIR}"
  [ -d "$_hdir" ] || return 0
  _hist="$_hdir/upgrade-history.jsonl"
  [ -L "$_hist" ] && return 0
  if [ "$MODE" = git ]; then _nv="$(as_owner node -v 2>/dev/null || echo none)"; else _nv="$(node -v 2>/dev/null || echo none)"; fi
  _line="$(printf '{"at":"%s","by":"dashboard updater (job %s)","result":"%s","from":"%s","to":"v%s","node":"%s","mode":"%s","backup":"%s","detail":"%s"}' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(jstr "$JOB_ID")" "$1" "$(jstr "$JOB_FROM")" "$(jstr "$JOB_TARGET")" \
    "$(jstr "$_nv")" "$MODE" "$(jstr "$JOB_BACKUP")" "$(jstr "$2")")"
  if [ "$MODE" = git ]; then
    printf '%s\n' "$_line" | as_owner sh -c '[ -L "$1" ] || cat >> "$1"' sh "$_hist" 2>/dev/null || true
  else
    printf '%s\n' "$_line" >> "$_hist" 2>/dev/null || true
  fi
}

heartbeat() {
  write_json "$OUT_DIR/updater.json" "{\"kind\":\"$MODE\",\"version\":1,\"heartbeat_at\":$(date +%s)}"
}

# ---------- helpers ----------

valid_ver() { printf '%s' "$1" | grep -Eq '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,6}$'; }

# a > b, both X.Y.Z
ver_gt() {
  [ "$1" != "$2" ] || return 1
  [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)" = "$1" ]
}

http_get() {
  if command -v curl >/dev/null 2>&1; then curl -skf --max-time 5 "$1" 2>/dev/null
  else wget -qO- -T 5 "$1" 2>/dev/null; fi
}

running_version() {
  http_get "$STATUS_URL" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1
}

# The release that is INSTALLED, read by this script, not reported by the app.
installed_version() {
  if [ "$MODE" = git ]; then
    as_owner git -C "$APP_DIR" show HEAD:VERSION 2>/dev/null | tr -d '[:space:]'
  else
    # A fresh container from the running container's image, with no network: the app cannot have
    # changed what is inside it.
    _img="$(docker inspect -f '{{.Image}}' "$(app_cid)" 2>/dev/null)"
    [ -n "$_img" ] && docker run --rm --network none --entrypoint cat "$_img" /app/VERSION 2>/dev/null | tr -d '[:space:]'
  fi
}

# Wait until the server answers with version $1. Docker additionally waits for the healthcheck.
wait_for_version() {
  _deadline=$(( $(date +%s) + VERIFY_TIMEOUT ))
  while [ "$(date +%s)" -lt "$_deadline" ]; do
    _v="$(running_version)"
    if [ "$_v" = "$1" ]; then
      [ "$MODE" = git ] && return 0
      _h="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$(app_cid)" 2>/dev/null)"
      [ "$_h" = healthy ] || [ "$_h" = none ] && return 0
    fi
    sleep 3
  done
  return 1
}

# ---------- git mode ----------

# ⚠️ npm NEEDS A HOME IT CAN WRITE. The documented install makes the service user with
# `useradd -r`, which records /home/<user> in passwd but does not create it. npm ci run with that
# HOME has nowhere for its cache and fails part-way through unpacking ("TAR_ENTRY_ERROR ENOENT ...
# node_modules/...", exit 243), leaving node_modules half-installed. The rollback runs the same npm
# ci, so it failed too and left the server unable to start (reported by a self-hoster on 3.2.1).
# Use the passwd home only when the user can write it; otherwise a private one the updater owns.
owner_home() {
  _home="$(getent passwd "$APP_USER" | cut -d: -f6)"
  if [ -n "$_home" ] && [ -d "$_home" ] && runuser -u "$APP_USER" -- test -w "$_home" 2>/dev/null; then
    printf '%s' "$_home"; return 0
  fi
  _home="${UPDATER_OWNER_HOME:-/var/cache/screentinker-updater/home-$APP_USER}"
  install -d -m 700 -o "$APP_USER" -g "$(id -gn "$APP_USER")" "$_home" 2>/dev/null || { printf '%s' /tmp; return 0; }
  printf '%s' "$_home"
}

as_owner() {
  if [ "$(id -u)" = 0 ] && [ -n "$APP_USER" ] && [ "$APP_USER" != root ]; then
    [ -n "${OWNER_HOME:-}" ] || OWNER_HOME="$(owner_home)"
    runuser -u "$APP_USER" -- env PATH="$PATH" HOME="$OWNER_HOME" "$@"
  else
    "$@"
  fi
}

git_backup() {
  if [ ! -f "$DB" ]; then
    # The studiolab trap: a DATA_DIR outside the checkout made upgrade.sh look in the wrong place,
    # say "fresh install" and upgrade with no backup. A running service HAS a database somewhere.
    set_status failed "No database at $DB. Set DB in the updater env to the live database."
    return 1
  fi
  # Through the server's own SQLite when node can load it (scripts/db-tool.js says why: the host's
  # sqlite3 can predate SQLite's WAL-reset fix and corrupt a live WAL database). The sqlite3 tool is
  # the fallback for a checkout that predates db-tool.js or a host where the driver will not load.
  # ⚠️ ALL OF IT AS THE APP'S USER: db-tool.js and the driver are in the checkout, and the backups
  # directory is the app's (see the trust notes at the top). The database is the app's file anyway.
  _dbtool="$APP_DIR/scripts/db-tool.js"
  _use_tool=0
  if command -v node >/dev/null 2>&1 && [ -f "$_dbtool" ] \
     && as_owner node -e 'new (require(process.argv[1]).Database)(":memory:").close()' "$APP_DIR/server/db/sqlite-driver.js" >/dev/null 2>&1; then
    _use_tool=1
  fi
  [ "$_use_tool" = 1 ] || command -v sqlite3 >/dev/null 2>&1 || { set_status failed "sqlite3 is not installed on the host (needed for the backup)."; return 1; }
  as_owner mkdir -p "$BACKUP_DIR" || { set_status failed "Cannot create $BACKUP_DIR"; return 1; }
  JOB_BACKUP="$BACKUP_DIR/remote_display-pre-v$JOB_TARGET-$(date +%Y%m%d-%H%M%S).db"
  set_status backup "Backing up the database to $JOB_BACKUP"
  as_owner rm -f "$JOB_BACKUP"
  # VACUUM INTO, not .backup: it converges on a busy WAL database (see scripts/upgrade.sh).
  if [ "$_use_tool" = 1 ]; then
    run_logged as_owner node "$_dbtool" snapshot "$DB" "$JOB_BACKUP" || { set_status failed "Database backup failed - nothing was changed."; return 1; }
    _integ="$(as_owner node "$_dbtool" check "$JOB_BACKUP" integrity 2>/dev/null | head -1)"
  else
    run_logged as_owner sqlite3 "$DB" "VACUUM INTO '$JOB_BACKUP'" || { set_status failed "Database backup failed - nothing was changed."; return 1; }
    _integ="$(as_owner sqlite3 "$JOB_BACKUP" 'PRAGMA integrity_check' 2>/dev/null | head -1)"
  fi
  [ "$_integ" = ok ] || { set_status failed "Backup failed its integrity check (${_integ:-no answer}) - nothing was changed."; return 1; }
}

# What the TARGET needs from this host, checked before anything changes (same rules as
# scripts/upgrade.sh, which explains them). Read from the tag: this copy of the updater predates it.
git_preflight() { # ref
  _pkg="$(as_owner git -C "$APP_DIR" show "$1:server/package.json" 2>/dev/null || true)"
  _floor="$(printf '%s' "$_pkg" | sed -n 's/.*"node": *">= *v\{0,1\}\([0-9][0-9.]*\)".*/\1/p' | head -1)"
  _have="$(as_owner node -p 'process.versions.node' 2>/dev/null || echo 0)"
  if [ -n "$_floor" ] && [ "$(printf '%s\n%s\n' "$_floor" "$_have" | sort -V | head -1)" != "$_floor" ]; then
    set_status failed "$1 needs Node >= $_floor; $SERVICE_NAME runs Node $_have, and the new release would not start on it. Upgrade Node first: run scripts/upgrade.sh on the host once, which offers to (docs/operations.md, \"Upgrading Node.js\") - nothing was changed."
    return 1
  fi
  NATIVE_DRIVER=0
  if printf '%s' "$_pkg" | grep -q '"better-sqlite3"'; then
    NATIVE_DRIVER=1
    _missing=""
    for _t in python3 make g++; do command -v "$_t" >/dev/null 2>&1 || _missing="$_missing $_t"; done
    if [ -n "$_missing" ]; then
      set_status failed "Missing on the host:$_missing. npm needs them to install the database driver and skips it silently without them. Install them (apt-get install -y python3 make g++), or run scripts/upgrade.sh on the host once, which offers to - nothing was changed."
      return 1
    fi
  fi
}

# The driver loads under THIS Node, proven before the restart (a database opened, not a require).
git_verify_driver() {
  [ "$NATIVE_DRIVER" = 1 ] || return 0
  ( cd "$APP_DIR/server" && as_owner node -e "const D = require('better-sqlite3'); new D(':memory:').close()" ) >> "$LOG" 2>&1
}

git_install() { # ref
  as_owner git -C "$APP_DIR" checkout -q "$1" >> "$LOG" 2>&1 || return 1
  ( cd "$APP_DIR/server" && as_owner npm ci --omit=dev --no-audit --no-fund ) >> "$LOG" 2>&1
}

# Put the pre-upgrade backup back as the live database. Only after the new release has run: it may
# have migrated the schema, and the old code is not promised to read a newer one. The database the
# new release left is kept beside it (with its WAL), so nothing written since the backup is lost
# for good. The service is stopped first, so nothing holds the file open.
# The moves and the copy run AS THE APP'S USER (the same RESTORE_SH docker mode runs): the database
# and backup directories are the app's, and root copying there would follow a link the app planted.
git_restore_db() {
  _tag="v$JOB_TARGET-$(date +%Y%m%d-%H%M%S)"
  _failed="$DB.failed-$_tag"
  run_logged "$SYSTEMCTL" stop "$SERVICE_NAME" || return 1
  run_logged as_owner env SRC="$JOB_BACKUP" DST="$DB" TAG="$_tag" sh -c "$RESTORE_SH
chmod --reference=\"\$DST.failed-\$TAG\" \"\$DST\" 2>/dev/null || true" || return 1
  RESTORED_NOTE=" The database was restored from the backup; the one v$JOB_TARGET left is at $_failed."
}

git_rollback() { # why
  set_status rollback "$1 Rolling back to $JOB_FROM."
  RESTORED_NOTE=""
  if [ "$NEW_STARTED" = 1 ] && ! git_restore_db; then
    set_status failed "$1 Could not restore the database from $JOB_BACKUP - the service is stopped. Restore it by hand, check out $PREV and start $SERVICE_NAME."
    return
  fi
  if git_install "$PREV" && run_logged "$SYSTEMCTL" restart "$SERVICE_NAME" && wait_for_version "$JOB_FROM"; then
    set_status rolled_back "$1 Rolled back: $JOB_FROM is running again.$RESTORED_NOTE Backup: $JOB_BACKUP"
  else
    set_status failed "$1 The rollback did not come back either - check: journalctl -u $SERVICE_NAME. Backup: $JOB_BACKUP"
  fi
}

do_git() {
  git_backup || return 0
  set_status fetch "Fetching release v$JOB_TARGET"
  run_logged as_owner git -C "$APP_DIR" fetch --tags --quiet origin || { set_status failed "git fetch failed - nothing was changed."; return 0; }
  as_owner git -C "$APP_DIR" rev-parse -q --verify "refs/tags/v$JOB_TARGET^{commit}" >/dev/null 2>&1 \
    || { set_status failed "There is no release tag v$JOB_TARGET - nothing was changed."; return 0; }
  # A checkout with local edits (a hot-deployed file) would either refuse or carry them along.
  if [ -n "$(as_owner git -C "$APP_DIR" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
    set_status failed "The checkout at $APP_DIR has local changes. Commit or discard them, then try again - nothing was changed."
    return 0
  fi
  git_preflight "v$JOB_TARGET" || return 0
  PREV="$(as_owner git -C "$APP_DIR" rev-parse HEAD)"
  set_status install "Installing v$JOB_TARGET (checkout + npm ci)"
  git_install "v$JOB_TARGET" || { git_rollback "Installing v$JOB_TARGET failed."; return 0; }
  # NEW_STARTED is still unset here, so this rollback only puts the old code back: no DB restore.
  git_verify_driver || { git_rollback "v$JOB_TARGET installed, but its database driver (better-sqlite3) will not load."; return 0; }
  set_status restart "Restarting $SERVICE_NAME"
  NEW_STARTED=1
  run_logged "$SYSTEMCTL" restart "$SERVICE_NAME" || { git_rollback "The service would not restart."; return 0; }
  set_status verify "Waiting for v$JOB_TARGET to answer"
  wait_for_version "$JOB_TARGET" || { git_rollback "v$JOB_TARGET did not come up within ${VERIFY_TIMEOUT}s."; return 0; }
  git_players "v$JOB_TARGET"
  set_status done "Now running v$JOB_TARGET.$PLAYERS_NOTE Backup: $JOB_BACKUP"
}

# #1171: the player packages /download/* offers (Pi .deb, APK, webOS, Tizen, installers), the same
# step scripts/upgrade.sh runs, from the same script. Only once the new release is up, so a rollback
# never leaves the old server offering the new release's players; the server picks the files up on
# its next package scan, without a restart. Best effort: a failure here never fails the update.
# ⚠️ RUN AS THE APP'S USER, NEVER AS ROOT, AND NEVER SOURCED: scripts/lib/player-packages.sh is in
# the checkout, which the app's user can write (see the trust notes at the top).
PLAYERS_NOTE=""
git_players() { # tag
  _pp="$APP_DIR/scripts/lib/player-packages.sh"
  [ -f "$_pp" ] || return 0
  if [ "${UPGRADE_SKIP_PLAYERS:-0}" = 1 ]; then PLAYERS_NOTE=" Player packages left as they are (UPGRADE_SKIP_PLAYERS=1)."; return 0; fi
  set_status players "Updating the player packages for $1"
  if ( cd "$APP_DIR" && as_owner sh "$_pp" build && as_owner sh "$_pp" fetch "$1" ) >> "$LOG" 2>&1; then
    PLAYERS_NOTE=" Player packages updated (details in the log)."
  else
    PLAYERS_NOTE=" Player packages were not all updated (details in the log)."
  fi
}

# ---------- docker mode ----------

compose() { docker compose -f "$COMPOSE_FILE" "$@"; }
app_cid() { compose ps -q "$APP_SERVICE" 2>/dev/null | head -1; }

# Runs inside the app container, so the database is read with the app's own better-sqlite3 (the
# image has no sqlite3). Paths arrive through env, never spliced into the script.
BACKUP_JS='
const D = require("better-sqlite3");
const q = (s) => "\x27" + s.replace(/\x27/g, "\x27\x27") + "\x27";
new D(process.env.SRC, { readonly: true }).exec("VACUUM INTO " + q(process.env.DST));
const r = new D(process.env.DST, { readonly: true }).pragma("integrity_check", { simple: true });
process.stdout.write(String(r));
'

# Same rule as git_restore_db, inside the app's volume: with the app stopped, a one-off container
# of the OLD release (the compose file is already restored) moves the new release's database
# aside and copies the backup in. Paths arrive through env, never spliced into the script.
RESTORE_SH='set -e
for s in "" -wal -shm; do if [ -e "$DST$s" ]; then mv -f "$DST$s" "$DST.failed-$TAG$s"; fi; done
cp "$SRC" "$DST"'

docker_restore_db() {
  _tag="v$JOB_TARGET-$(date +%Y%m%d-%H%M%S)"
  run_logged compose stop "$APP_SERVICE" || return 1
  run_logged compose run --rm --no-deps -T -e SRC="$JOB_BACKUP" -e DST="$DB_IN_CONTAINER" -e TAG="$_tag" \
    --entrypoint sh "$APP_SERVICE" -c "$RESTORE_SH" || return 1
  RESTORED_NOTE=" The database was restored from the backup; the one v$JOB_TARGET left is at $DB_IN_CONTAINER.failed-$_tag."
}

docker_rollback() { # why
  set_status rollback "$1 Rolling back to $JOB_FROM."
  RESTORED_NOTE=""
  cp "$COMPOSE_BAK" "$COMPOSE_FILE" || { set_status failed "$1 Could not put back $COMPOSE_BAK - restore it by hand. Backup: $JOB_BACKUP"; return; }
  if [ "$NEW_STARTED" = 1 ] && ! docker_restore_db; then
    set_status failed "$1 Could not restore the database from $JOB_BACKUP - $APP_SERVICE is stopped on the old compose file. Restore it by hand, then docker compose up -d $APP_SERVICE."
    return
  fi
  if run_logged compose up -d --no-deps --force-recreate "$APP_SERVICE" && wait_for_version "$JOB_FROM"; then
    set_status rolled_back "$1 Rolled back: $JOB_FROM is running again.$RESTORED_NOTE Backup: $JOB_BACKUP"
  else
    set_status failed "$1 The rollback did not come back either - check: docker compose logs $APP_SERVICE. Backup: $JOB_BACKUP"
  fi
}

do_docker() {
  _cid="$(app_cid)"
  [ -n "$_cid" ] || { set_status failed "No running '$APP_SERVICE' container in $COMPOSE_FILE - nothing was changed."; return 0; }

  # The compose file must run the published image, exactly once, or there is nothing safe to edit.
  _re="$(printf '%s' "$IMAGE_REPO" | sed 's/[].[*^$\/]/\\&/g')"
  _n="$(grep -cE "^[[:space:]]*image:[[:space:]]*[\"']?$_re:" "$COMPOSE_FILE")"
  if [ "$_n" != 1 ]; then
    set_status failed "$COMPOSE_FILE does not run $IMAGE_REPO:<version> exactly once (found $_n) - update it by hand. Nothing was changed."
    return 0
  fi

  JOB_BACKUP="$BACKUP_DIR_IN_CONTAINER/pre-v$JOB_TARGET-$(date +%Y%m%d-%H%M%S).db"
  set_status backup "Backing up the database to $JOB_BACKUP (inside the container)"
  _integ="$(docker exec -e SRC="$DB_IN_CONTAINER" -e DST="$JOB_BACKUP" "$_cid" node -e "$BACKUP_JS" 2>>"$LOG")"
  [ "$_integ" = ok ] || { set_status failed "Database backup failed (${_integ:-no answer}) - nothing was changed."; return 0; }

  set_status pull "Pulling $IMAGE_REPO:$JOB_TARGET"
  run_logged docker pull "$IMAGE_REPO:$JOB_TARGET" || { set_status failed "Could not pull $IMAGE_REPO:$JOB_TARGET - nothing was changed."; return 0; }

  COMPOSE_BAK="$COMPOSE_FILE.bak-pre-v$JOB_TARGET"
  cp -p "$COMPOSE_FILE" "$COMPOSE_BAK" || { set_status failed "Could not back up $COMPOSE_FILE - nothing was changed."; return 0; }
  # Rewrite in place (cp, not sed -i/mv) so the file keeps its inode and owner.
  sed -E "s|^([[:space:]]*image:[[:space:]]*[\"']?)$_re:[^\"'[:space:]]+|\\1$IMAGE_REPO:$JOB_TARGET|" "$COMPOSE_BAK" > "$OUT_DIR/compose.new" \
    && cp "$OUT_DIR/compose.new" "$COMPOSE_FILE" && rm -f "$OUT_DIR/compose.new" \
    || { set_status failed "Could not rewrite $COMPOSE_FILE - nothing was changed."; cp "$COMPOSE_BAK" "$COMPOSE_FILE"; return 0; }

  set_status restart "Recreating $APP_SERVICE on $IMAGE_REPO:$JOB_TARGET"
  NEW_STARTED=1
  run_logged compose up -d --no-deps --force-recreate "$APP_SERVICE" || { docker_rollback "docker compose up failed."; return 0; }
  set_status verify "Waiting for v$JOB_TARGET to answer and pass its healthcheck"
  wait_for_version "$JOB_TARGET" || { docker_rollback "v$JOB_TARGET did not become healthy within ${VERIFY_TIMEOUT}s."; return 0; }
  set_status done "Now running v$JOB_TARGET. Backup: $JOB_BACKUP. Previous compose file: $COMPOSE_BAK"
}

# ---------- requests ----------

process_one() { # request file
  _f="$1"; _base="$(basename "$_f")"
  JOB_ID="${_base%.json}"; JOB_TARGET=""; JOB_FROM=""; JOB_BACKUP=""; JOB_STARTED="$(date +%s)"; NEW_STARTED=0
  # Read it, then remove it, before anything else: a request is consumed exactly once even if
  # this job dies, so the path unit cannot loop on it.
  _raw=""
  if [ -f "$_f" ] && [ ! -L "$_f" ]; then _raw="$(head -c 4096 "$_f" 2>/dev/null)"; fi
  rm -f "$_f"
  : > "$LOG"; chmod 644 "$LOG"

  _t="$(printf '%s' "$_raw" | sed -n 's/.*"target"[[:space:]]*:[[:space:]]*"v\{0,1\}\([0-9.]*\)".*/\1/p' | head -1)"
  if ! valid_ver "$_t"; then set_status failed "The request did not name a valid X.Y.Z version."; return; fi
  JOB_TARGET="$_t"

  JOB_FROM="$(installed_version)"
  if ! valid_ver "$JOB_FROM"; then set_status failed "Could not read the installed release (${JOB_FROM:-nothing found}) - nothing was changed."; return; fi
  _reported="$(running_version)"
  if [ "$_reported" != "$JOB_FROM" ]; then
    set_status failed "The server reports v${_reported:-?} but v$JOB_FROM is installed. Restart it, or check the install - nothing was changed."
    return
  fi
  if ! ver_gt "$JOB_TARGET" "$JOB_FROM"; then set_status failed "v$JOB_TARGET is not newer than the installed v$JOB_FROM - nothing was changed."; return; fi

  set_status starting "Upgrade v$JOB_FROM -> v$JOB_TARGET requested"
  if [ "$MODE" = git ]; then do_git; else do_docker; fi
}

process_all() {
  [ -d "$REQ_DIR" ] || return 0
  # Work INSIDE the spool's real directory, by relative names: once there, the app swapping the
  # path for a symlink cannot move us. The spool path must contain no symlink at all, or the app
  # (which owns it) could point it at any directory root would then act in.
  _real="$(cd "$REQ_DIR" 2>/dev/null && pwd -P)"
  if [ "$_real" != "${REQ_DIR%/}" ]; then
    log "Refusing the request directory $REQ_DIR: its real path is ${_real:-unreadable}. Set UPDATER_REQUEST_DIR to a path with no symlinks."
    return 0
  fi
  cd "$_real" || return 0
  [ "$(pwd -P)" = "$_real" ] || return 0
  # One at a time, oldest first. Only a well-named request is ever read or removed; anything else
  # is left exactly where it is.
  for _n in *; do
    [ -e "$_n" ] || [ -L "$_n" ] || continue
    printf '%s' "$_n" | grep -Eq '^[A-Za-z0-9-]{8,64}\.json$' || continue
    process_one "./$_n"
    heartbeat
  done
}

# One updater at a time, whichever way it was started.
exec 9>"$OUT_DIR/.lock"
flock -n 9 || { echo "st-updater: another run holds the lock"; exit 0; }

case "${1:-once}" in
  once)  heartbeat; process_all ;;
  watch) while :; do heartbeat; process_all; sleep "$POLL_SEC"; done ;;
  *)     die "usage: st-updater.sh [once|watch]" ;;
esac
