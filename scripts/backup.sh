#!/bin/bash
# ScreenTinker backup - nightly DB + content backup with point-in-time history.
#
# Install (self-hosters):
#   1. Set SCREENTINKER_DIR if your install isn't at /opt/screentinker.
#   2. Add a root (or service-user) cron entry, e.g.:
#        0 3 * * * /opt/screentinker/scripts/backup.sh
#   3. Restore (README "Backups" has the full steps): stop the server, then
#        cp backups/remote_display-<ts>.db <data>/db/remote_display.db   (remove its -wal / -shm)
#        install -m 600 backups/remote_display-<ts>.jwt_secret <data>/certs/.jwt_secret
#        rsync -a backups/content-<ts>/ <data>/uploads/
#      and start it (<data> is DATA_DIR, or server/ in a plain git checkout). The key matters:
#      two-factor secrets and every secret saved in the dashboard are encrypted with it, so a
#      database restored without it locks out every 2FA user and cannot read those secrets.
#
# Where the data is: the SAME places the server uses. Explicit DB, UPLOADS and CERTS win; otherwise
# the server's own DB_PATH, UPLOADS_DIR, CERTS_DIR and DATA_DIR, read from this environment or, when
# unset here, from the systemd unit (SERVICE_NAME, default: the first of screentinker,
# screentinker-server, remotedisplay that exists), or server/.env when the server is started by
# `npm start` (no unit, or a unit that runs npm); otherwise the in-checkout server/ folders. When
# nothing names a location but there are signs of one elsewhere (a unit value that cannot be read, a
# server/.env not in effect pointing at another database), the run fails instead of guessing. Cron
# runs with almost no environment, so an install run by pm2 or by hand with DATA_DIR elsewhere must
# put DATA_DIR (or DB/UPLOADS/CERTS) on the cron line. The log names the paths each run used.
#
# What it keeps in $BACKUP_DIR (created mode 700):
#   remote_display-<ts>.db       atomic SQLite snapshot   (kept $DB_KEEP_DAYS days)
#   remote_display-<ts>.jwt_secret  the encryption key beside it, mode 600 (same retention)
#   content-latest/              live mirror of uploads/  (current-state recovery)
#   content-<ts>/                daily point-in-time copy (kept newest $DAILY_KEEP)
#   content-monthly-<YYYYMM>/    long-horizon keep        (kept newest $MONTHLY_KEEP)
#   backup.log                   run log (errors are recorded, not swallowed)
#
# A run publishes its set (database copy, key copy, content-<ts>) only when every step succeeded;
# until then the files live in a private .partial-* folder that a failed run removes. A failed run
# keeps every earlier set, skips retention, and exits non-zero (1), with the error on stderr for
# cron's mail as well as in backup.log. A run that finds another one still going exits 75 at once.
#
# Design notes (learned the hard way):
#   - Content snapshots EXCLUDE uploads/screenshots/: per-device *_latest.jpg files
#     are rewritten 24/7, and `cp -al` aborts when a file mutates mid-copy. That race
#     silently broke snapshots in one deployment for ~8 weeks. rsync --link-dest below
#     hard-links unchanged files (cheap, like cp -al) but tolerates in-flight changes.
#   - Retention sorts by NAME, not mtime: rsync -a / cp -al preserve the source dir's
#     (often frozen) mtime, so `ls -dt` would treat a fresh snapshot as oldest and
#     prune it. The timestamp is in the dir name, so name-sort is chronological.
#   - Names carry SECONDS and one run holds a lock. With minute names, a second run in the same
#     minute found the first run's database copy, failed to write its own, and then deleted the
#     first run's good copy as "its" failed one, all with exit 0.
#   - Retention runs only after a complete run. Before, a run whose database copy failed still
#     pruned by age, so after DB_KEEP_DAYS of silent failures no database copy was left at all.
#   - Pruning passes names NUL-separated. `ls | xargs rm -rf` split a BACKUP_DIR with a space in
#     it into two paths, deleted the folder named by the part before the space, and never pruned.

set -uo pipefail
APP_DIR="${SCREENTINKER_DIR:-/opt/screentinker}"
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"
DAILY_KEEP="${DAILY_KEEP:-7}"
MONTHLY_KEEP="${MONTHLY_KEEP:-12}"
DB_KEEP_DAYS="${DB_KEEP_DAYS:-30}"

# ---------- where the server keeps its data (see the header) ----------
if [ -z "${SERVICE_NAME:-}" ]; then
  SERVICE_NAME=screentinker
  if command -v systemctl >/dev/null 2>&1; then
    for _unit in screentinker screentinker-server remotedisplay; do
      if systemctl cat "$_unit" >/dev/null 2>&1; then SERVICE_NAME="$_unit"; break; fi
    done
  fi
fi
UNIT_FOUND=0
command -v systemctl >/dev/null 2>&1 && systemctl cat "$SERVICE_NAME" >/dev/null 2>&1 && UNIT_FOUND=1
# One assignment per line from Environment= as `systemctl show` prints it. ⚠️ An assignment holding a
# space comes back QUOTED ("DATA_DIR=/srv/st data"), so splitting on spaces lost it and the run fell
# back to the stale in-checkout database; xargs reads that quoting the way the shell does.
env_words() {
  local w
  w="$(printf '%s\n' "$1" | xargs -r -n1 printf '%s\n' 2>/dev/null)" || w="$(printf '%s\n' "$1" | tr ' ' '\n')"
  printf '%s\n' "$w"
}
# KEY's value in an environment file (systemd EnvironmentFile=, or server/.env for `npm start`): the
# last assignment wins, surrounding quotes go, and an unquoted value ends at " #".
file_env() { # file key
  local line v
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=" "$1" 2>/dev/null | tail -1)" || true
  [ -n "$line" ] || return 0
  v="${line#*=}"; v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"
  case "$v" in
    \"*\") v="${v#\"}"; v="${v%\"}" ;;
    \'*\') v="${v#\'}"; v="${v%\'}" ;;
    *) v="${v%% #*}"; v="${v%"${v##*[![:space:]]}"}" ;;
  esac
  printf '%s' "$v"
}
# The unit's EnvironmentFile= paths, one per line (a path may hold spaces).
unit_env_files() {
  systemctl show -p EnvironmentFiles --value "$SERVICE_NAME" 2>/dev/null | sed 's/ (ignore_errors=[a-z]*)/\n/g' \
    | sed 's/^[[:space:]]*//' | grep -v '^$' || true
}
# The value of KEY in the unit's Environment= or EnvironmentFile= (the files win, as in systemd).
unit_env() {
  local key="$1" v="" f fv
  [ "$UNIT_FOUND" = 1 ] || return 0
  v="$(env_words "$(systemctl show -p Environment --value "$SERVICE_NAME" 2>/dev/null)" | sed -n "s/^$key=//p" | tail -1)"
  while IFS= read -r f; do
    [ -n "$f" ] && [ -r "$f" ] || continue
    fv="$(file_env "$f" "$key")"
    [ -n "$fv" ] && v="$fv"
  done < <(unit_env_files)
  printf '%s' "$v"
}
# Does the unit mention KEY at all, whether or not its value could be read?
# Only a word that IS a non-empty KEY assignment counts (a leading quote allowed: that is what makes
# it unreadable). ⚠️ Not a substring: PLUGIN_DATA_DIR= contains DATA_DIR=, and an empty DATA_DIR= is
# unset to the server; both used to fail every nightly run of a plain in-checkout install.
# EnvironmentFile= lines need no check here: file_env reads them (anchored, comments skipped), so
# one that sets KEY has already been used.
unit_mentions() {
  [ "$UNIT_FOUND" = 1 ] || return 1
  systemctl show -p Environment --value "$SERVICE_NAME" 2>/dev/null | tr ' ' '\n' \
    | grep -qE "^[\"']?(export[[:space:]]+)?$1=[^\"'[:space:]]"
}
# server/.env is read only by `npm start` (node --env-file-if-exists=.env): in effect with no unit
# (the README quick start, pm2 running npm start) or with a unit that starts the server through npm.
DOTENV="$APP_DIR/server/.env"
DOTENV_ACTIVE=0
if [ -r "$DOTENV" ]; then
  if [ "$UNIT_FOUND" = 0 ]; then DOTENV_ACTIVE=1
  elif systemctl show -p ExecStart --value "$SERVICE_NAME" 2>/dev/null | grep -qE 'npm|env-file'; then DOTENV_ACTIVE=1
  fi
fi
# KEY from this environment, else the unit, else server/.env when it is in effect: sets SV (value)
# and SS (where it came from, for the log).
setting() { # KEY
  SV="${!1:-}"; SS="$1 (environment)"
  [ -n "$SV" ] && return 0
  SV="$(unit_env "$1")"; SS="$1 (unit $SERVICE_NAME)"
  [ -n "$SV" ] && return 0
  if [ "$DOTENV_ACTIVE" = 1 ]; then
    SV="$(file_env "$DOTENV" "$1")"; SS="$1 (server/.env)"
    [ -n "$SV" ] && return 0
  fi
  SV=""; SS=""
}
# A relative server path is relative to server/, the service's working directory.
abs() { case "$1" in /*) printf '%s' "$1" ;; *) printf '%s' "$APP_DIR/server/$1" ;; esac; }

setting DATA_DIR
if [ -n "$SV" ]; then DATA="$(abs "$SV")"; DATA_SRC="$SS"; else DATA="$APP_DIR/server"; DATA_SRC="in-checkout default"; fi
resolve() { # explicit-var server-var default -> sets R and R_SRC
  if [ -n "${!1:-}" ]; then R="${!1}"; R_SRC="$1 (backup.sh override)"; return 0; fi
  setting "$2"
  if [ -n "$SV" ]; then R="$(abs "$SV")"; R_SRC="$SS"; else R="$3"; R_SRC="$DATA_SRC"; fi
}
resolve DB DB_PATH "$DATA/db/remote_display.db"; DB="$R"; DB_SRC="$R_SRC"
resolve UPLOADS UPLOADS_DIR "$DATA/uploads"; UPLOADS="$R"; UPLOADS_SRC="$R_SRC"
resolve CERTS CERTS_DIR "$DATA/certs"; CERTS="$R"; CERTS_SRC="$R_SRC"
setting JWT_SECRET; EXTERNAL_KEY="$SV"; EXTERNAL_KEY_SRC="$SS"; SV=""

# ⚠️ NEVER FALL BACK TO THE IN-CHECKOUT DATABASE ON A GUESS. When nothing named a data location but
# there are signs of one elsewhere, stop and say so: a backup of a stale copy looks like a backup.
RESOLVE_ERR=""
if [ "$DB_SRC" = "in-checkout default" ]; then
  for _k in DATA_DIR DB_PATH; do
    if unit_mentions "$_k"; then
      RESOLVE_ERR="the $SERVICE_NAME unit sets $_k, but its value could not be read"
    elif [ -r "$DOTENV" ] && [ "$DOTENV_ACTIVE" = 0 ]; then
      _v="$(file_env "$DOTENV" "$_k")"
      [ -n "$_v" ] && _v="$(abs "$_v")"
      [ "$_k" = DATA_DIR ] && [ -n "$_v" ] && _v="$_v/db/remote_display.db"
      if [ -n "$_v" ] && [ -f "$_v" ] && [ "$_v" != "$DB" ]; then
        RESOLVE_ERR="server/.env sets $_k (database $_v), but the $SERVICE_NAME unit does not start the server with it"
      fi
    fi
  done
fi

case "$DAILY_KEEP$MONTHLY_KEEP$DB_KEEP_DAYS" in *[!0-9]*) BAD_KEEP=1 ;; *) BAD_KEEP=0 ;; esac
[ "$BAD_KEEP" = 0 ] && [ "$DAILY_KEEP" -ge 1 ] && [ "$MONTHLY_KEEP" -ge 1 ] && [ "$DB_KEEP_DAYS" -ge 1 ] || BAD_KEEP=1

LOG="$BACKUP_DIR/backup.log"
if ! mkdir -p "$BACKUP_DIR"; then
  echo "backup.sh: ERROR: cannot create $BACKUP_DIR" >&2
  exit 1
fi
# The key copies below make this folder as sensitive as the key itself.
chmod 700 "$BACKUP_DIR" 2>/dev/null || true
log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
err() { log "ERROR: $*"; echo "backup.sh: ERROR: $*" >&2; }

# ---------- one run at a time ----------
LOCK="$BACKUP_DIR/.backup.lock"
if command -v flock >/dev/null 2>&1; then
  exec 9>>"$LOCK"
  if ! flock -n 9; then
    err "another backup.sh is still running in $BACKUP_DIR; this run did nothing"
    exit 75
  fi
else
  if ! mkdir "$LOCK.d" 2>/dev/null; then
    err "another backup.sh is still running in $BACKUP_DIR (or a killed run left $LOCK.d: remove it if no backup is running); this run did nothing"
    exit 75
  fi
  LOCK_DIR="$LOCK.d"
fi

# A unique name for this run's set: seconds, and a suffix if a set of that second exists.
TS0="$(date +%Y%m%d-%H%M%S)"
TIMESTAMP="$TS0"; n=1
while [ -e "$BACKUP_DIR/remote_display-$TIMESTAMP.db" ] || [ -e "$BACKUP_DIR/content-$TIMESTAMP" ] \
   || [ -e "$BACKUP_DIR/remote_display-$TIMESTAMP.jwt_secret" ]; do
  n=$((n + 1)); TIMESTAMP="$TS0-$n"
done
MONTH="$(date +%Y%m)"

# Anything left in a .partial-* folder belongs to a run that was killed (we hold the lock).
find "$BACKUP_DIR" -maxdepth 1 -name '.partial-*' -type d -exec rm -rf -- {} + 2>>"$LOG"
STAGE="$BACKUP_DIR/.partial-$TIMESTAMP-$$"
cleanup() {
  [ -n "${STAGE:-}" ] && rm -rf -- "$STAGE"
  [ -n "${LOCK_DIR:-}" ] && rmdir -- "$LOCK_DIR" 2>/dev/null
  return 0
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
FAILED=""
fail() { err "$*"; FAILED="${FAILED}${FAILED:+; }$*"; }

log "=== backup start $TIMESTAMP (app=$APP_DIR) ==="
log "db=$DB [$DB_SRC] uploads=$UPLOADS [$UPLOADS_SRC] certs=$CERTS [$CERTS_SRC]"
[ "$BAD_KEEP" = 1 ] && fail "DAILY_KEEP, MONTHLY_KEEP and DB_KEEP_DAYS must be whole numbers of at least 1"
[ -n "$RESOLVE_ERR" ] && fail "cannot tell which database the server uses: $RESOLVE_ERR. Set DATA_DIR (or DB, UPLOADS and CERTS) for this script"
mkdir -m 700 "$STAGE" || fail "cannot create $STAGE"

# 1) Atomic DB backup (safe while the server is running), verified before it is kept.
#
# ⚠️ Taken through the SERVER'S OWN SQLite (scripts/db-tool.js), not the host's sqlite3 tool, which is
# only a fallback for a host without node. The sqlite3 package on Ubuntu 24.04 (3.45.1) predates the
# fix for SQLite's WAL-reset bug (3.51.3): a second process joining the live WAL database with it can
# corrupt the database while the server writes and checkpoints. Production was corrupted twice in
# nine days, both times inside this backup window (2026-10-26, 2026-11-03). db-tool.js explains more.
DB_TOOL="$APP_DIR/scripts/db-tool.js"
RAW="$STAGE/remote_display-$TIMESTAMP.db"
if [ -z "$FAILED" ]; then
  if [ ! -f "$DB" ]; then
    fail "no database at $DB [$DB_SRC]. If the server keeps its data elsewhere, set DATA_DIR (or DB) for this script"
  else
    if command -v node >/dev/null 2>&1 && [ -f "$DB_TOOL" ]; then
      # VACUUM INTO + quick_check of the copy; prints "ok", or what SQLite said.
      node "$DB_TOOL" snapshot "$DB" "$RAW" >>"$LOG" 2>&1
    else
      log "WARN: node or $DB_TOOL not found - using the host sqlite3 tool for the snapshot"
      sqlite3 "$DB" ".backup '$RAW'" 2>>"$LOG"
    fi
    rc=$?
    if [ "$rc" -eq 0 ] && [ -s "$RAW" ]; then
      log "db snapshot ok"
    else
      rm -f "$RAW"   # never keep a copy that failed its check
      fail "db backup failed (exit $rc) - see the lines above"
    fi
  fi
fi

# 1b) The encryption key, beside the database copy it belongs to. Without it a restored database
# cannot decrypt two-factor secrets or anything saved in the dashboard (lib/secretbox.js derives its
# key from JWT_SECRET, which the server generates into certs/.jwt_secret when it is not set).
KEY_SRC="$CERTS/.jwt_secret"
if [ -z "$FAILED" ]; then
  if [ -e "$KEY_SRC" ]; then
    if install -m 600 "$KEY_SRC" "$STAGE/remote_display-$TIMESTAMP.jwt_secret" 2>>"$LOG"; then
      log "key copy ok"
    else
      fail "could not copy the encryption key $KEY_SRC - a database copy without it cannot restore 2FA or saved secrets"
    fi
  fi
  if [ -n "$EXTERNAL_KEY" ]; then
    # The server uses JWT_SECRET over any key file, so that value is the key to keep.
    log "WARN: the server takes its key from JWT_SECRET [$EXTERNAL_KEY_SRC]; keep that value with these backups, or 2FA and saved secrets cannot be restored"
  elif [ ! -e "$KEY_SRC" ]; then
    log "WARN: no $KEY_SRC - this server takes its key from JWT_SECRET in its environment; keep that value with these backups, or 2FA and saved secrets cannot be restored"
  fi
fi

# 2) Refresh the live content mirror (full, incl. screenshots - current-state DR).
if [ -z "$FAILED" ]; then
  if [ ! -d "$UPLOADS" ]; then
    fail "no uploads folder at $UPLOADS [$UPLOADS_SRC]"
  elif rsync -a --delete "$UPLOADS/" "$BACKUP_DIR/content-latest/" 2>>"$LOG"; then
    touch "$BACKUP_DIR/content-latest"   # rsync -a leaves the dir mtime frozen; correct it
    log "content-latest mirror refreshed"
  else
    fail "content-latest rsync failed (exit $?)"
  fi
fi

# 3) Point-in-time content snapshot (hard-linked, screenshots excluded - see notes).
SNAP="$STAGE/content-$TIMESTAMP"
if [ -z "$FAILED" ]; then
  rsync -a --link-dest="$BACKUP_DIR/content-latest" --exclude='/screenshots/' \
    "$BACKUP_DIR/content-latest/" "$SNAP/" 2>>"$LOG"
  rc=$?
  if { [ "$rc" -eq 0 ] || [ "$rc" -eq 24 ]; } && [ -d "$SNAP" ]; then
    touch "$SNAP"
    log "content snapshot ok ($(find "$SNAP" -type f | wc -l) files, rc=$rc)"
  else
    fail "content snapshot failed (rsync exit $rc) - see above"
  fi
fi

if [ -n "$FAILED" ]; then
  log "=== backup FAILED $TIMESTAMP: nothing from this run was kept; earlier backups are untouched ==="
  exit 1
fi

# 4) Publish: content and key first, the database copy last (it is what retention counts).
if ! mv -- "$SNAP" "$BACKUP_DIR/content-$TIMESTAMP" 2>>"$LOG" \
   || { [ -e "$STAGE/remote_display-$TIMESTAMP.jwt_secret" ] \
        && ! mv -- "$STAGE/remote_display-$TIMESTAMP.jwt_secret" "$BACKUP_DIR/" 2>>"$LOG"; } \
   || ! mv -- "$RAW" "$BACKUP_DIR/remote_display-$TIMESTAMP.db" 2>>"$LOG"; then
  rm -rf -- "$BACKUP_DIR/content-$TIMESTAMP" "$BACKUP_DIR/remote_display-$TIMESTAMP.jwt_secret"
  err "could not move the finished set into $BACKUP_DIR; nothing from this run was kept"
  exit 1
fi
log "db backup ok: remote_display-$TIMESTAMP.db"
[ -e "$BACKUP_DIR/remote_display-$TIMESTAMP.jwt_secret" ] && log "key backup ok: remote_display-$TIMESTAMP.jwt_secret"
log "content snapshot published: content-$TIMESTAMP"
MONTHLY="$BACKUP_DIR/content-monthly-$MONTH"
if [ ! -d "$MONTHLY" ]; then
  cp -al "$BACKUP_DIR/content-$TIMESTAMP" "$MONTHLY" 2>>"$LOG" && touch "$MONTHLY" && log "monthly keep created: content-monthly-$MONTH"
fi

# 5) Retention, only after a complete run (name-sorted = chronological; see notes). The set just
# published is never older than DB_KEEP_DAYS nor outside the newest DAILY_KEEP, so it always stays.
# Only this script's own copies (remote_display-<timestamp>): upgrade.sh's remote_display-pre-<tag>-*.db
# rollback copies are kept until the operator deletes them.
find "$BACKUP_DIR" -maxdepth 1 -type f -name "remote_display-2*.db" -mtime +"$DB_KEEP_DAYS" -delete 2>>"$LOG"
find "$BACKUP_DIR" -maxdepth 1 -type f -name "remote_display-2*.jwt_secret" -mtime +"$DB_KEEP_DAYS" -delete 2>>"$LOG"
prune() { # glob keep
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name "$1" -print0 | sort -z | head -z -n -"$2" \
    | xargs -0 -r rm -rf -- 2>>"$LOG"
}
prune 'content-2*' "$DAILY_KEEP"
prune 'content-monthly-*' "$MONTHLY_KEEP"

log "=== backup done $TIMESTAMP ==="
exit 0
