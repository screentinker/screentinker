#!/bin/bash
# Upgrade a self-hosted ScreenTinker to a tagged release (default: the latest).
#
#   scripts/upgrade.sh           # upgrade to the highest vX.Y.Z tag
#   scripts/upgrade.sh v1.8.0    # upgrade to a specific tag
#
# Backs up the database first, checks out the tag (detached HEAD - you are now
# running a specific release, not a moving branch), installs production deps,
# restarts the server, and reports the running version. Schema migrations run
# automatically on the next boot.
#
# Restart: RESTART_CMD if set, else the systemd unit SERVICE_NAME if it exists, else the pm2
# process running this checkout's server/ (run the script as the user that owns it - pm2 is per
# user). If none of those applies, the script says so: the new code is installed but not running.
#
# Env overrides: SERVICE_NAME (systemd unit, default screentinker), RESTART_CMD, APP_DIR, DB,
# BACKUP_DIR, STATUS_URL.
set -Eeuo pipefail

# ⚠️ SAY WHICH STEP FAILED. Under `set -e` a failing command just ends the script, and its last
# visible line is whatever the PREVIOUS step printed. A self-hoster saw "==> Backup verified" and
# then nothing, reasonably concluded it had "crashed after the backup", and finished by hand with a
# `git pull` - which lands on main, not the release. Naming the step, and what has and has not
# changed, turns that into something they can act on.
STEP="starting"
on_error() {
  local rc=$?
  # ⚠️ ONE REPORT PER FAILURE. `set -E` hands this trap to subshells and command substitutions as
  # well, so a failing `( cd server && npm ci )` ran it twice (two "failed" lines in the history for
  # one attempt) and a probe inside $(...) printed a false "stopped while starting". Only the script
  # itself reports; the subshell's failure reaches it as the failed command.
  [ "$BASHPID" = "$$" ] || return "$rc"
  trap - ERR
  echo "" >&2
  echo "ERROR: the upgrade stopped while ${STEP} (exit ${rc}). The steps after it did not run." >&2
  [ -n "${BK:-}" ] && echo "       Your database backup is at $BK." >&2
  if [ "${CHECKED_OUT:-0}" = 1 ] && type put_back_previous >/dev/null 2>&1; then
    # The new release is on disk but was never started: put the previous one back, code AND
    # dependencies, so a restart (a crash, a reboot, an operator) runs what was running before.
    if put_back_previous; then
      echo "       $PREV_NAME and its dependencies are back in place; the server was not restarted." >&2
      echo "       Fix the error above and run this script again; it is safe to re-run." >&2
      type record >/dev/null 2>&1 && record rolled_back "stopped while ${STEP} (exit ${rc}); $PREV_NAME and its dependencies put back, not restarted"
    else
      echo "       Putting $PREV_NAME back did not finish (see above): run 'git checkout $PREV_REF' and" >&2
      echo "       'npm ci --omit=dev' in server/ before the server restarts." >&2
      type record >/dev/null 2>&1 && record failed "stopped while ${STEP} (exit ${rc}); putting $PREV_NAME back did not finish"
    fi
    echo "       Do not finish with a plain 'git pull': that moves you to main, not a release." >&2
    exit "$rc"
  fi
  echo "       Fix the error above and run this script again; it is safe to re-run." >&2
  echo "       Do not finish with a plain 'git pull': that moves you to main, not a release." >&2
  type record >/dev/null 2>&1 && record failed "stopped while ${STEP} (exit ${rc})"
}
trap on_error ERR
# APP_DIR defaults to the checkout this script lives in, but is overridable like DB and BACKUP_DIR
# already were.
#
# ⚠️ WITHOUT THE OVERRIDE THIS SCRIPT CANNOT BE RUN FROM ANYWHERE ELSE, and there is a good reason to
# want to: upgrade.sh is itself tracked, so the copy that RUNS is the one from the release you are
# leaving, not the one you are going to. A fix to this file therefore does nothing for the very next
# upgrade — it takes effect one release later — unless an operator keeps a corrected copy outside the
# tree. Installed at /usr/local/bin, `dirname $0/..` resolved APP_DIR to /usr/local and it would have
# looked for the database there.
if [ -n "${APP_DIR:-}" ]; then
  cd "$APP_DIR"
else
  cd "$(dirname "$0")/.."
fi
APP_DIR="$(pwd)"
# The unit's name: the README and scripts/install-service.sh make screentinker.service, the Debian 13
# and Raspberry Pi setup scripts make screentinker-server.service, and install-service.sh made
# remotedisplay.service before 3.x. Unset, use the first of those that exists (#1170: the setup
# scripts' name was missing here, so an upgrade on such a machine did not find its server).
if [ -z "${SERVICE_NAME:-}" ]; then
  SERVICE_NAME=screentinker
  if command -v systemctl >/dev/null 2>&1; then
    for _unit in screentinker screentinker-server remotedisplay; do
      if systemctl cat "$_unit" >/dev/null 2>&1; then SERVICE_NAME="$_unit"; break; fi
    done
  fi
fi
# ⚠️ THE DATABASE IS NOT ALWAYS IN THE CHECKOUT. An install with DATA_DIR elsewhere (studiolab:
# /var/lib/screentinker, set in an EnvironmentFile) left this pointing at a file that does not
# exist, so the backup step said "fresh install" and the upgrade ran with no way back. Ask the
# running unit where its data is before falling back to the in-checkout default.
unit_env() {
  local key="$1" v="" f
  command -v systemctl >/dev/null 2>&1 || return 0
  v="$(systemctl show -p Environment --value "$SERVICE_NAME" 2>/dev/null | tr ' ' '\n' | sed -n "s/^$key=//p" | tail -1)"
  for f in $(systemctl show -p EnvironmentFiles --value "$SERVICE_NAME" 2>/dev/null | sed 's/ (ignore_errors=[a-z]*)//g'); do
    if [ -r "$f" ]; then
      local fv
      fv="$(sed -n "s/^[[:space:]]*$key=//p" "$f" | tail -1 | tr -d "\"'")"
      [ -n "$fv" ] && v="$fv"
    fi
  done
  printf '%s' "$v"
}
if [ -z "${DB:-}" ]; then
  DB="$(unit_env DB_PATH)"
  if [ -z "$DB" ]; then
    _data="${DATA_DIR:-$(unit_env DATA_DIR)}"
    DB="${_data:-$APP_DIR/server}/db/remote_display.db"
  fi
fi
BACKUP_DIR="${BACKUP_DIR:-$APP_DIR/backups}"

# ---------- the upgrade history: what every run came from, went to, and changed ----------
#
# One JSON line per run in $BACKUP_DIR/upgrade-history.jsonl, whatever the outcome (refused,
# rolled back, failed, done), so "it was fine yesterday" can be answered: which release and commit
# it came from, the Node before and after, anything this run installed on the host, and where the
# database backup is. Written before every exit; never allowed to fail the upgrade itself.
PREV_REF="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
PREV_NAME="$(git describe --tags --exact-match HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null || echo unknown)"
NODE_BEFORE="$(node -v 2>/dev/null || echo none)"
HOST_CHANGES=""   # what this run changed on the HOST (Node, packages), with where the old state was saved
HISTORY="$BACKUP_DIR/upgrade-history.jsonl"
json_str() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n\t' '  '; }
record() { # result detail
  mkdir -p "$BACKUP_DIR" 2>/dev/null || return 0
  printf '{"at":"%s","by":"%s","result":"%s","from":"%s","from_commit":"%s","to":"%s","node_before":"%s","node_after":"%s","host_changes":"%s","backup":"%s","detail":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(json_str "$(id -un 2>/dev/null)")" "$1" "$(json_str "$PREV_NAME")" "$PREV_REF" \
    "$(json_str "${TARGET:-}")" "$NODE_BEFORE" "$(node -v 2>/dev/null || echo none)" "$(json_str "$HOST_CHANGES")" \
    "$(json_str "${BK:-}")" "$(json_str "$2")" >> "$HISTORY" 2>/dev/null || true
}

STEP="fetching release tags"
echo "==> Fetching tags"
git fetch --tags origin

# Target tag: explicit arg, or the highest semver v* tag. #80: exclude pre-release
# tags (-rc/-beta/-alpha) from the default - GNU `sort -V` ranks 1.9.0-rc1 ABOVE the
# final 1.9.0, so an unfiltered default would silently pick an RC. An explicit arg
# still lets you target a pre-release deliberately (scripts/upgrade.sh v1.9.0-rc1).
TARGET="${1:-$(git tag -l 'v*' | grep -vE -- '-(rc|beta|alpha|pre)' | sort -V | tail -1)}"
if [ -z "$TARGET" ] || ! git rev-parse -q --verify "refs/tags/$TARGET^{commit}" >/dev/null; then
  echo "ERROR: no such release tag: '${TARGET:-<none found>}'" >&2
  record refused "no such release tag"
  exit 1
fi
echo "==> Target release: $TARGET"

# ⚠️ LOCAL EDITS STOP THE CHECKOUT, so find them before the backup rather than after it. `git
# checkout` refuses to overwrite a modified tracked file, and with the check here the operator is
# told which files and nothing has been touched yet.
STEP="checking for local changes"
DIRTY="$(git status --porcelain --untracked-files=no)"
if [ -n "$DIRTY" ]; then
  echo "ERROR: these tracked files have local changes, and checking out $TARGET would overwrite them:" >&2
  printf '%s\n' "$DIRTY" | sed 's/^/         /' >&2
  echo "       Keep them with 'git stash' (and 'git stash pop' afterwards), or discard them with" >&2
  echo "       'git checkout -- <file>'. Then run this script again. Nothing has been changed." >&2
  record refused "local changes to tracked files"
  trap - ERR
  exit 1
fi

SUDO=""; [ "$(id -u)" != 0 ] && SUDO="sudo"
# ⚠️ apt NEVER READS THE TERMINAL. Left attached it swallowed the keystroke meant for the next
# prompt (which then waited for ever), and dpkg can stop on a config-file question mid-upgrade.
# ⚠️ NEEDRESTART MUST NOT RESTART THE SERVER MID-UPGRADE. On Debian/Ubuntu, apt's needrestart hook
# restarts every service whose binary apt just replaced. Installing Node 22 restarted ScreenTinker
# while this script was still checking out and installing: the half-installed server's dependency
# preflight then ran its own npm alongside our `npm ci`, and the two left files out of node_modules
# (prod, 2026-10-15: stripe and apache-arrow, so billing broke). List-only mode, and suspended for
# this apt run. The restart at the end of this script is the one that is meant to happen.
apt_get() { $SUDO env DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l NEEDRESTART_SUSPEND=1 apt-get "$@" < /dev/null; }
confirm() { # question
  [ "${ST_AUTO_INSTALL_PREREQS:-0}" = "1" ] && { echo "    $1 yes (ST_AUTO_INSTALL_PREREQS=1)"; return 0; }
  [ -t 0 ] && [ -r /dev/tty ] || return 1
  local ans=""
  printf '%s [Y/n] ' "$1" > /dev/tty
  read -r ans < /dev/tty || return 1
  case "$ans" in ""|y|Y|yes|Yes|YES) return 0 ;; *) return 1 ;; esac
}

# ⚠️ THE BACKUP NEEDS THE sqlite3 COMMAND-LINE TOOL, AND THE SERVER DOES NOT: it has its own SQLite
# built in, so a host can run ScreenTinker for years without the shell installed. Without this check
# the version probe below was the first thing to run it, inside an assignment under `set -e`, with
# its stderr discarded: the script ended straight after "==> Backing up db" with no message at all,
# and the self-hoster who hit it reasonably reported the upgrade as "stops after the backup".
#
# 2026-11-04: the backup is now taken through the server's own SQLite (scripts/db-tool.js) whenever
# node can load it, so the sqlite3 tool is only needed on a host where that fails. db-tool.js says
# why: the host's sqlite3 can predate SQLite's WAL-reset fix and corrupt a live WAL database.
DB_TOOL="$APP_DIR/scripts/db-tool.js"
db_tool_ok() {
  command -v node >/dev/null 2>&1 && [ -f "$DB_TOOL" ] \
    && node -e 'new (require(process.argv[1]).Database)(":memory:").close()' "$APP_DIR/server/db/sqlite-driver.js" >/dev/null 2>&1
}
USE_DB_TOOL=0
if [ -f "$DB" ] && db_tool_ok; then USE_DB_TOOL=1; fi

STEP="checking for the sqlite3 tool"
if [ -f "$DB" ] && [ "$USE_DB_TOOL" != 1 ] && ! command -v sqlite3 >/dev/null 2>&1; then
  echo "==> The sqlite3 command-line tool is not installed, and the database backup needs it."
  if command -v apt-get >/dev/null 2>&1 && confirm "    Install the sqlite3 package now?"; then
    apt_get install -y -qq sqlite3 >/dev/null || true
    command -v sqlite3 >/dev/null 2>&1 && HOST_CHANGES="${HOST_CHANGES}installed the sqlite3 package; "
  fi
  if ! command -v sqlite3 >/dev/null 2>&1; then
    echo "ERROR: sqlite3 is not installed, so the database cannot be backed up before the upgrade." >&2
    echo "       Install it (Debian/Ubuntu: sudo apt install sqlite3) and run this again." >&2
    echo "       Nothing has been changed." >&2
    record refused "sqlite3 is not installed"
    trap - ERR
    exit 1
  fi
fi

# Back up the db first. This copy is the ONLY way back from a bad upgrade, so it is taken with a
# method that finishes, and it is verified before anything is changed.
#
# ⚠️ NOT `.backup`. The sqlite3 shell copies every page in ONE step while holding a read lock, so a
# single write from the running server aborts it with SQLITE_BUSY and it begins again at page one.
# On a busy database that never converges. Observed on production 2026-09-26: a 1.4 GB database with
# 33 displays heartbeating, sqlite3 at 94% CPU for over eight minutes with the destination frozen at
# 1227 MB. There is no error and no progress output, so the upgrade simply appears to hang — which
# is the worst way for a backup to fail, because the obvious response is to kill it and skip it.
#
# ⚠️ AND IT FAILS BY LOAD, NOT BY SIZE, so it passes every quiet-hour test. The nightly backup of
# that same database at 03:00 finishes in about 80 seconds. The upgrade you run at lunchtime does
# not finish at all.
#
# VACUUM INTO writes a fresh database from a single read transaction and completes on a busy WAL
# database. The same 1.4 GB production database took under a minute.
STEP="backing up the database"
if [ -f "$DB" ]; then
  mkdir -p "$BACKUP_DIR"
  BK="$BACKUP_DIR/remote_display-pre-${TARGET}-$(date +%Y%m%d-%H%M%S).db"
  echo "==> Backing up db -> $BK"
  # VACUUM INTO refuses to write a destination that already exists.
  rm -f "$BK"

  # ⚠️ DECIDE ON THE VERSION, NOT ON THE FAILURE. Treating any VACUUM INTO error as "your sqlite is
  # too old" printed "VACUUM INTO unavailable (sqlite3 3.45.1)" when the real fault was an unreadable
  # source database — blaming the tool, naming a version that supports it perfectly well, and hiding
  # the actual error. A check that cannot tell "this is broken" from "I could not do it" sends you
  # to the wrong place with confidence.
  SQLITE_VER="$(sqlite3 --version 2>/dev/null | cut -d' ' -f1 || true)"
  if [ "$USE_DB_TOOL" = 1 ]; then
    # VACUUM INTO through the server's own SQLite; any failure is real: let it abort and show why.
    node "$DB_TOOL" snapshot "$DB" "$BK" >/dev/null
  elif [ -n "$SQLITE_VER" ] && [ "$(printf '%s\n3.27.0\n' "$SQLITE_VER" | sort -V | head -1)" = "3.27.0" ]; then
    sqlite3 "$DB" "VACUUM INTO '$BK'"   # any failure here is real: let it abort and show why
  else
    echo "    sqlite3 ${SQLITE_VER:-unknown} predates VACUUM INTO (3.27, 2019); using .backup,"
    echo "    which may stall on a busy database. Upgrading sqlite3 avoids that."
    sqlite3 "$DB" ".backup '$BK'"
  fi

  # ⚠️ THE COPY IS COMPACTED, so it is SMALLER than the source — 1405 MB -> 1004 MB on that run.
  # That is a complete database, not a truncated one. Judge it with integrity_check, never by size.
  if [ "$USE_DB_TOOL" = 1 ]; then
    INTEG="$(node "$DB_TOOL" check "$BK" integrity 2>/dev/null | head -1 || true)"
  else
    INTEG="$(sqlite3 "$BK" 'PRAGMA integrity_check' 2>/dev/null | head -1)"
  fi
  if [ "$INTEG" != "ok" ]; then
    echo "ERROR: the backup failed its integrity check (${INTEG:-no answer})." >&2
    echo "       Refusing to upgrade: an unverified backup is not a way back." >&2
    record failed "backup failed its integrity check"
    exit 1
  fi
  echo "==> Backup verified ($(du -h "$BK" | cut -f1), integrity ok)"
elif command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$SERVICE_NAME"; then
  # A RUNNING service has a database somewhere; "fresh install" would be a guess, and a wrong one
  # means upgrading with no backup.
  echo "ERROR: no database at $DB, but $SERVICE_NAME is running." >&2
  echo "       Set DB=/path/to/remote_display.db (or DATA_DIR) and run again." >&2
  record refused "no database found while the service is running"
  exit 1
else
  echo "==> No db at $DB yet (fresh install) - skipping backup"
fi

# ---------- what the TARGET needs from this host: checked, and fixed with the operator's yes ----------
#
# Painless where it can be: when the host is missing something the release needs, the operator at
# the terminal is asked, and a yes installs it and carries on. Nobody is asked when there is no
# terminal (cron, CI, a pipe): then it stops exactly as before, unless ST_AUTO_INSTALL_PREREQS=1
# says yes in advance. Only what apt manages is touched; anything else is described, not guessed at.
# (SUDO, apt_get and confirm are defined above the backup, which uses them for sqlite3.)

# Node <major>.x from NodeSource's apt repository: what setup_<major>.x sets up, without running a
# downloaded script. Refuses a node that apt does not own (nvm, a tarball, a custom path): upgrading
# a different node than the one the service runs would change nothing, or the wrong thing.
upgrade_node() { # major
  local major="$1" real
  command -v apt-get >/dev/null 2>&1 || { echo "    No apt-get on this host: install Node $major.x yourself (https://nodejs.org), then run this again." >&2; return 1; }
  real="$(readlink -f "$(command -v node 2>/dev/null || echo /nonexistent)" 2>/dev/null || true)"
  if [ -e "$real" ] && ! dpkg -S "$real" >/dev/null 2>&1; then
    echo "    Node here is $real, which apt does not manage (nvm, a tarball...). Upgrade that install" >&2
    echo "    to Node $major.x yourself, make sure the service runs it, then run this again." >&2
    return 1
  fi
  # Saved BEFORE anything changes, and named in the history, so Node can be put back exactly.
  local saved; saved="$BACKUP_DIR/node-apt-before-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$saved" || return 1
  for f in /etc/apt/sources.list.d/nodesource.list /etc/apt/sources.list.d/nodesource.sources /etc/apt/preferences.d/nodejs; do
    [ -e "$f" ] && cp -p "$f" "$saved/"
  done
  printf '%s\n' "$NODE_BEFORE" > "$saved/node-version"
  HOST_CHANGES="${HOST_CHANGES}Node $NODE_BEFORE -> NodeSource node_${major}.x (previous apt files and version in $saved); "
  echo "==> Installing Node $major.x from NodeSource's apt repository (previous setup saved in $saved)"
  apt_get install -y -qq ca-certificates curl gnupg >/dev/null || return 1
  $SUDO install -d -m 0755 /etc/apt/keyrings || return 1
  [ -s /etc/apt/keyrings/nodesource.gpg ] || curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | $SUDO gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg || return 1
  # Replaces the list an older setup_<N>.x wrote (either format), pinned over the distribution's own.
  $SUDO rm -f /etc/apt/sources.list.d/nodesource.sources
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${major}.x nodistro main" \
    | $SUDO tee /etc/apt/sources.list.d/nodesource.list >/dev/null || return 1
  printf 'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n' | $SUDO tee /etc/apt/preferences.d/nodejs >/dev/null || return 1
  apt_get update -qq && apt_get install -y -qq nodejs
}

node_ok() { [ -z "$NODE_FLOOR" ] || [ "$(printf '%s\n%s\n' "$NODE_FLOOR" "$(node -p 'process.versions.node' 2>/dev/null || echo 0)" | sort -V | head -1)" = "$NODE_FLOOR" ]; }

# The Node the TARGET release declares. Read from the tag with git show, because the copy of this
# script that runs is the one from the release being LEFT: a check that only looked at the checkout
# would see the old floor.
#
# ⚠️ BELOW THE FLOOR THE NEW RELEASE DOES NOT START (better-sqlite3 13 needs Node-API 10; the server
# stops at boot with "upgrade Node"), so this never just warns and carries on. ST_ALLOW_OLD_NODE=1
# proceeds anyway (and skips the driver check after the install), for an operator who runs the
# built-in driver on purpose (ST_SQLITE_DRIVER=node on Node 22.13+).
#
# Upgrading Node first is safe for the release being left: 2.6.x runs on Node 22 too, so a rollback
# after this point still has a server that starts.
# While this script changes Node or node_modules, anything that starts the server anyway (needrestart
# on an apt we did not run, a crash restart, an operator) must not run npm too. The marker tells
# the server's dependency preflight that an upgrade owns node_modules (server/lib/preflight-deps.js);
# it holds the start instead, and this script's own restart comes after the install is finished.
UPGRADE_MARKER="$APP_DIR/server/.upgrade-in-progress"
printf '%s %s %s\n' "$$" "$(date +%s)" "$TARGET" > "$UPGRADE_MARKER" 2>/dev/null || UPGRADE_MARKER=""
trap '[ -n "${UPGRADE_MARKER:-}" ] && rm -f "$UPGRADE_MARKER"' EXIT

STEP="checking the Node version $TARGET needs"
TARGET_PKG="$(git show "$TARGET:server/package.json" 2>/dev/null || true)"
NODE_FLOOR="$(printf '%s' "$TARGET_PKG" | sed -n 's/.*"node": *">= *v\{0,1\}\([0-9][0-9.]*\)".*/\1/p' | head -1)"
if ! node_ok; then
  NODE_HAVE="$(node -p 'process.versions.node' 2>/dev/null || echo none)"
  if [ "${ST_ALLOW_OLD_NODE:-0}" = "1" ]; then
    echo "WARNING: $TARGET needs Node >= $NODE_FLOOR; this host has Node $NODE_HAVE. Going ahead (ST_ALLOW_OLD_NODE=1)." >&2
  else
    echo "ERROR: $TARGET needs Node >= $NODE_FLOOR; this host has Node $NODE_HAVE, and the new release would not start on it." >&2
    STEP="upgrading Node"
    if confirm "Upgrade Node to ${NODE_FLOOR%%.*}.x now?" && upgrade_node "${NODE_FLOOR%%.*}" && node_ok; then
      echo "==> Node is now $(node -v)"
    else
      echo "       Upgrade Node to >= $NODE_FLOOR (see \"Upgrading Node.js\" in docs/operations.md), then run" >&2
      echo "       this script again. Your server and its release have not been changed." >&2
      record refused "needs Node >= $NODE_FLOOR, host has $NODE_HAVE"
      trap - ERR; exit 1
    fi
  fi
fi

# ⚠️ THE NODE ON PATH IS NOT NECESSARILY THE NODE THE SERVICE RUNS. A unit with an nvm path in
# ExecStart (the 2.x remotedisplay.service template shipped one for Node 20) passed every check
# above on a host whose PATH node was 22, then restarted onto Node 20 and stopped at boot. Ask the
# unit which binary it starts and hold THAT to the floor too. (Since 3.0 the server refuses to start
# below the floor with exit 78 rather than crash-looping, so this is the friendlier, earlier copy.)
service_node() {
  command -v systemctl >/dev/null 2>&1 || return 0
  systemctl cat "$SERVICE_NAME" >/dev/null 2>&1 || return 0
  systemctl show -p ExecStart --value "$SERVICE_NAME" 2>/dev/null | sed -n 's/.*path=\([^ ;]*\).*/\1/p' | head -1
}
SVC_NODE="$(service_node)"
if [ -n "$SVC_NODE" ] && [ -n "$NODE_FLOOR" ] && [ "$(basename "$SVC_NODE")" = "node" ] && [ "${ST_ALLOW_OLD_NODE:-0}" != "1" ]; then
  STEP="checking the Node the $SERVICE_NAME service runs"
  SVC_HAVE="$("$SVC_NODE" -p 'process.versions.node' 2>/dev/null || echo none)"
  if [ "$(printf '%s\n%s\n' "$NODE_FLOOR" "$SVC_HAVE" | sort -V | head -1)" != "$NODE_FLOOR" ]; then
    echo "ERROR: the $SERVICE_NAME service starts $SVC_NODE (Node $SVC_HAVE), but $TARGET needs Node >= $NODE_FLOOR." >&2
    echo "       Point ExecStart at a Node >= $NODE_FLOOR (e.g. $(command -v node 2>/dev/null || echo /usr/bin/node), which is $(node -v 2>/dev/null || echo missing))" >&2
    echo "       with 'sudo systemctl edit --full $SERVICE_NAME', then run this script again." >&2
    record refused "service $SERVICE_NAME runs $SVC_NODE (Node $SVC_HAVE), needs >= $NODE_FLOOR"
    trap - ERR; exit 1
  fi
fi

# ⚠️ A BUILD TOOLCHAIN, EVEN WHERE A PREBUILT BINARY EXISTS. npm runs better-sqlite3's `node-gyp
# rebuild` install step regardless, node-gyp cannot start without python3, make and g++, and npm
# then drops the module SILENTLY as a failed optional dependency: the install "succeeds" and the
# server comes up on the experimental built-in driver, or not at all.
NATIVE_DRIVER=0
missing_tools() { local m=""; for t in python3 make g++; do command -v "$t" >/dev/null 2>&1 || m="$m $t"; done; printf '%s' "$m"; }
if printf '%s' "$TARGET_PKG" | grep -q '"better-sqlite3"' && [ "${ST_SQLITE_DRIVER:-}" != "node" ] && [ "${ST_ALLOW_OLD_NODE:-0}" != "1" ]; then
  NATIVE_DRIVER=1
  STEP="checking the build toolchain"
  MISSING="$(missing_tools)"
  if [ -n "$MISSING" ] && [ "${ST_SKIP_TOOLCHAIN_CHECK:-0}" != "1" ]; then
    echo "ERROR: missing:$MISSING. npm needs them to install the database driver (even prebuilt)," >&2
    echo "       and without them it skips the driver without saying so." >&2
    STEP="installing the build toolchain"
    if command -v apt-get >/dev/null 2>&1 && confirm "Install python3, make and g++ now?" \
       && apt_get install -y -qq python3 make g++ && [ -z "$(missing_tools)" ]; then
      HOST_CHANGES="${HOST_CHANGES}apt-get installed python3 make g++ (was missing:$MISSING); "
      echo "==> Build toolchain installed"
    else
      echo "       Install them (e.g. sudo apt-get install -y python3 make g++), then run this script" >&2
      echo "       again. Your server and its release have not been changed." >&2
      record refused "missing build toolchain:$MISSING"
      trap - ERR; exit 1
    fi
  fi
fi

# ⚠️ KEEP THE RUNNING RELEASE'S DEPENDENCIES UNTIL THE NEW ONES ARE PROVEN. `npm ci` deletes
# node_modules before it installs, so an install that failed half way (a registry timeout) left the
# new release checked out over a half tree: the old process kept serving from memory, and the next
# restart, whatever caused it, could not find express. The tree is moved aside (a rename: no copy, no
# network) and moved back if anything fails before the restart, with the previous commit.
NM="$APP_DIR/server/node_modules"
NM_SAVED="$APP_DIR/server/node_modules.pre-upgrade"
# Which attempt the saved tree belongs to, BESIDE it (not inside: node_modules may be a symlink):
# from=<commit it belongs to>, to=<commit being installed>, booted=<DB's .last-boot-version then>.
NM_SAVED_INFO="$NM_SAVED.from"
BOOT_SIDECAR="$(dirname "$DB")/.last-boot-version"
put_back_previous() {
  local ok=0
  git checkout -q -f "$PREV_REF" || ok=1
  if [ -d "$NM_SAVED" ]; then
    rm -rf "$NM" && mv "$NM_SAVED" "$NM" || ok=1
    rm -f "$NM/.st-upgrade-from" "$NM_SAVED_INFO"
  elif [ "${HAD_NM:-1}" = 0 ]; then
    rm -rf "$NM"   # there was none before this run
  else
    ok=1
  fi
  return "$ok"
}
# Is the tree in server/node_modules whole for the release checked out? 0: every production package
# its package-lock.json installs is there; 1: some are missing (an install died part way); 2: cannot
# tell (no lockfile, no node). Offline: it only reads the lockfile and the tree.
tree_state() {
  local rc=0
  [ -d "$NM" ] || return 1
  [ -f "$APP_DIR/server/package-lock.json" ] || return 2
  node -e '
    const fs = require("fs"), path = require("path"), dir = process.argv[1];
    let lock; try { lock = JSON.parse(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8")); } catch { process.exit(2); }
    const pk = lock.packages; if (!pk) process.exit(2);
    const missing = Object.keys(pk).filter((k) => k.startsWith("node_modules/") && !pk[k].dev && !pk[k].devOptional
      && !pk[k].optional && !fs.existsSync(path.join(dir, k, "package.json")));
    process.exit(missing.length ? 1 : 0);' "$APP_DIR/server" >/dev/null 2>&1 || rc=$?
  case "$rc" in 0|1) return "$rc" ;; *) return 2 ;; esac
}
# A run killed while the new tree was installing (power, SIGKILL) left the saved tree behind. It is put
# back ONLY for the attempt that saved it, untouched since: HEAD still at the commit that attempt was
# installing, no other release started on the database since (the server writes its version to
# .last-boot-version when a different one starts), and the tree in place not whole (a finished
# install, by hand or by a retry, is). Then the tree in place is that attempt's HALF tree and must
# never become this run's "previous" one (V-13: with equal versions it once did, and a failed retry
# then left a server that could not start).
# ⚠️ Anything else means the install moved on (fixed by hand, the dashboard updater, another tag):
# restoring then would put an older release on a database a newer one may have migrated. Such a tree
# is discarded (it is only a reinstallable node_modules).
if [ -e "$NM_SAVED" ] || [ -e "$NM_SAVED_INFO" ]; then
  STEP="checking the dependencies an interrupted upgrade left"
  _info() { sed -n "s/^$1=//p" "$NM_SAVED_INFO" 2>/dev/null | tail -1 || true; }
  _from="$(_info from)"; _to="$(_info to)"; _booted="$(_info booted)"
  _head="$(git rev-parse HEAD)"
  _now_booted="$(cat "$BOOT_SIDECAR" 2>/dev/null | tr -d '[:space:]' || true)"
  _tree=0; tree_state || _tree=$?
  _why=""
  if [ ! -d "$NM_SAVED" ] || [ -z "$_from" ] || [ -z "$_to" ] || ! git rev-parse -q --verify "$_from^{commit}" >/dev/null; then
    _why="it does not say which release it belongs to"
  elif [ "$_head" != "$_to" ]; then
    _why="the checkout is now at $(git rev-parse --short HEAD), not the ${_to:0:12} that upgrade was installing"
  elif [ "$_now_booted" != "$_booted" ]; then
    _why="$_now_booted has started on this database since"
  elif [ "$_tree" = 0 ]; then
    _why="the dependencies of the release in place were installed since"
  fi
  if [ -z "$_why" ]; then
    echo "==> An earlier upgrade was interrupted: putting $_from and its dependencies back first"
    PREV_REF="$_from"
    PREV_NAME="$(git describe --tags --exact-match "$_from" 2>/dev/null || git rev-parse --short "$_from")"
    put_back_previous
  else
    echo "==> Discarding $NM_SAVED, left by an interrupted upgrade: the install has moved on since" >&2
    echo "    ($_why), so it is not the running release's tree." >&2
    rm -rf "$NM_SAVED" "$NM_SAVED_INFO"
  fi
fi

STEP="checking out $TARGET"
HAD_NM=0
if [ -d "$NM" ]; then
  rm -rf "$NM_SAVED"
  mv "$NM" "$NM_SAVED"
  printf 'from=%s\nto=%s\nbooted=%s\n' "$PREV_REF" "$(git rev-parse "$TARGET^{commit}")" \
    "$(cat "$BOOT_SIDECAR" 2>/dev/null | tr -d '[:space:]' || true)" > "$NM_SAVED_INFO"
  HAD_NM=1
fi
CHECKED_OUT=1   # from here a failure puts the previous release back (on_error)
echo "==> Checking out $TARGET (from $PREV_NAME)"
git checkout -q "$TARGET"

STEP="installing server dependencies (npm ci)"
echo "==> Installing server deps (npm ci --omit=dev)"
( cd server && npm ci --omit=dev )

# ⚠️ PROVE THE DRIVER LOADS BEFORE RESTARTING. Opening a database, not just requiring it: the binary
# is loaded lazily. The old server is still the one running, so a failure here costs nothing: put
# the previous release back on disk and stop, instead of restarting into a server that cannot start.
if [ "$NATIVE_DRIVER" = 1 ]; then
  STEP="checking the database driver loads"
  if ! ( cd server && node -e "const D = require('better-sqlite3'); new D(':memory:').close()" ) >/dev/null 2>&1; then
    echo "ERROR: better-sqlite3 is missing or will not load after the install." >&2
    echo "       Putting $PREV_NAME back so the running server's code stays consistent..." >&2
    STEP="rolling back to $PREV_NAME"
    trap - ERR
    if put_back_previous; then
      echo "       Rolled back to $PREV_NAME and its dependencies; the server was not restarted. Check the npm output above." >&2
      record rolled_back "better-sqlite3 missing or not loading after npm ci; $PREV_NAME and its dependencies put back, not restarted"
    else
      echo "       Putting $PREV_NAME back did not finish: run 'git checkout $PREV_REF' and 'npm ci --omit=dev' in server/" >&2
      echo "       before the server restarts." >&2
      record failed "better-sqlite3 missing or not loading after npm ci; putting $PREV_NAME back did not finish"
    fi
    exit 1
  fi
  echo "==> Database driver loads"
fi

# #634: the player packages /download/* offers: the Raspberry Pi .deb built from this checkout, and
# the packages attached to the GitHub release (APK, webOS, Tizen, installers), checksum-verified.
# scripts/lib/player-packages.sh does both; the admin "Update Now" updater runs the same script
# (#1171). Best effort: the server runs fine without them, so nothing here fails the upgrade.
# UPGRADE_SKIP_PLAYERS=1 leaves every downloaded package as it is (e.g. to stage the APK by hand).
if [ ! -f scripts/lib/player-packages.sh ]; then
  echo "NOTE: $TARGET predates scripts/lib/player-packages.sh; player packages left as they are." >&2
else
STEP="building the Raspberry Pi player package"
sh scripts/lib/player-packages.sh build || true
STEP="downloading the player packages for $TARGET"
if [ "${UPGRADE_SKIP_PLAYERS:-0}" = 1 ]; then
  echo "==> Player packages: left as they are (UPGRADE_SKIP_PLAYERS=1)"
else
  sh scripts/lib/player-packages.sh fetch "$TARGET" || true
fi
fi

# ⚠️ A PACKAGE IN DATA_DIR PINS ITS FAMILY (lib/package-cache.js: the first directory holding ANY
# match wins, so an operator's copy beats the checkout's native/dist). That is right for a deliberate
# pin, and silently wrong for a copy an older upgrade or a hand install left there: prod offered Pi
# players 3.0.0 for six releases while every upgrade built a newer .deb into native/dist. Say so
# whenever DATA_DIR's newest copy is OLDER than native/dist's, and how to un-pin; never move files.
warn_pinned_packages() {
  local data dist label re dnew snew
  data="${DATA_DIR:-$(unit_env DATA_DIR)}"; data="${data:-$APP_DIR/server}"
  dist="$APP_DIR/native/dist"
  [ -d "$data" ] && [ -d "$dist" ] || return 0
  [ "$(cd "$data" && pwd -P)" = "$(cd "$dist" && pwd -P)" ] && return 0
  newest() { # dir regex -> the highest version among matching file names (release over prerelease)
    ls -1 "$1" 2>/dev/null | sed -nE "s#$2#\1#p" | sed 's/-/~/' | sort -V | awk '!/~/ {r=$0} /~/ {p=$0} END {print (r != "" ? r : p)}'
  }
  while IFS='|' read -r label re; do
    dnew="$(newest "$data" "$re")"; snew="$(newest "$dist" "$re")"
    [ -n "$dnew" ] && [ -n "$snew" ] || continue
    [ "$dnew" = "$snew" ] && continue
    [ "$(printf '%s\n%s\n' "$dnew" "$snew" | sort -V | tail -1)" = "$snew" ] || continue
    echo "WARNING: $label: $data holds $dnew, which PINS it: the newer $snew in native/dist is not offered." >&2
    echo "         Unless that pin is deliberate, move the old copies out of $data (e.g. into $APP_DIR/backups/)." >&2
  done <<'PKGS'
Raspberry Pi player (/download/pi)|^screentinker-pi_([0-9][^_]*)_all\.deb$
Windows player (/download/win)|^ScreenTinker-Setup-([0-9][^/]*)\.exe$
macOS player (/download/mac)|^ScreenTinker-([0-9][^/]*)\.dmg$
PKGS
}
warn_pinned_packages || true

# ⚠️ NOT EVERY INSTALL IS A SYSTEMD UNIT CALLED screentinker. The README's quick start is
# `npm start`, and people put that under pm2; a hard-coded `systemctl restart` then failed at the
# very end, leaving the new code on disk and the old process serving it. Find how this server is
# actually run, and when that cannot be found, say plainly that it is not restarted.
pm2_id_for_checkout() {
  command -v pm2 >/dev/null 2>&1 || return 0
  command -v node >/dev/null 2>&1 || return 0
  pm2 jlist 2>/dev/null | APP_SERVER="$APP_DIR/server" node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      let list = []; try { list = JSON.parse(s); } catch { return; }
      const dir = process.env.APP_SERVER;
      const p = list.find((x) => x.pm2_env && (x.pm2_env.pm_cwd === dir || x.pm2_env.pm_exec_path === dir + "/server.js"));
      if (p) process.stdout.write(String(p.pm_id));
    });' || true
}

# node_modules is final: the restart below, and any other start from here on, may run the preflight.
CHECKED_OUT=0
rm -rf "$NM_SAVED" "$NM_SAVED_INFO"
[ -n "${UPGRADE_MARKER:-}" ] && rm -f "$UPGRADE_MARKER"

STEP="restarting the server"
RESTARTED="" LOGS_HINT="the server's log"
if [ -n "${RESTART_CMD:-}" ]; then
  echo "==> Restarting: $RESTART_CMD"
  sh -c "$RESTART_CMD"
  RESTARTED=1
elif command -v systemctl >/dev/null 2>&1 && systemctl cat "$SERVICE_NAME" >/dev/null 2>&1; then
  echo "==> Restarting $SERVICE_NAME (systemd)"
  sudo systemctl restart "$SERVICE_NAME"
  RESTARTED=1 LOGS_HINT="journalctl -u $SERVICE_NAME"
else
  PM2_ID="$(pm2_id_for_checkout)"
  if [ -n "$PM2_ID" ]; then
    # Plain restart, not --update-env: the process keeps the environment pm2 saved for it.
    echo "==> Restarting pm2 process $PM2_ID"
    pm2 restart "$PM2_ID"
    RESTARTED=1 LOGS_HINT="pm2 logs $PM2_ID"
  fi
fi
if [ -z "$RESTARTED" ]; then
  trap - ERR
  echo "" >&2
  echo "WARNING: $TARGET is installed, but the server was NOT restarted, so the old version is still" >&2
  echo "         running. No systemd unit '$SERVICE_NAME' and no pm2 process for $APP_DIR/server was" >&2
  echo "         found (pm2 is per user: run this script as the user that owns the process)." >&2
  echo "         Restart the server yourself now; migrations run when it starts. Next time, set" >&2
  echo "         SERVICE_NAME, or RESTART_CMD='<your restart command>', to do this automatically." >&2
  record installed_not_restarted "no systemd unit or pm2 process found to restart"
  exit 2
fi

# Best-effort: report the running version. Tries HTTP :3001 then HTTPS :3443.
echo "==> Waiting for the service to answer..."
OUT=""
for i in $(seq 1 30); do
  for URL in "${STATUS_URL:-}" http://localhost:3001/api/status https://localhost:3443/api/status; do
    [ -z "$URL" ] && continue
    OUT="$(curl -skf "$URL" 2>/dev/null || true)"
    [ -n "$OUT" ] && break
  done
  [ -n "$OUT" ] && break
  sleep 1
done
trap - ERR
echo "==> /api/status: ${OUT:-<no response - check: $LOGS_HINT>}"
record "$([ -n "$OUT" ] && echo done || echo restarted_no_answer)" "status: $(printf '%s' "${OUT:-no response}" | head -c 300)"
echo "==> Upgrade to $TARGET complete. (Back to bleeding edge anytime: git checkout main)"
echo "==> Recorded in $HISTORY (from $PREV_NAME, Node $NODE_BEFORE -> $(node -v 2>/dev/null))"
