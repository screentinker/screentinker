#!/bin/sh
# ScreenTinker container entrypoint: run the server as an unprivileged user.
#
# Started as root (the default for `docker run` / compose), it first makes sure the state the server
# writes belongs to that user, then drops to it and execs the command (node server.js). Started as
# someone else already (compose `user:`, Kubernetes runAsUser), it changes nothing and just execs.
#
# ⚠️ WHY THE OWNERSHIP REPAIR. Every image before this one ran node as root, so every existing /data
# volume (and every bind-mounted host directory) is owned by root. An upgrade that only switched user
# would boot into EACCES on the database. So an install upgrades with no manual step: the first start
# re-owns what it has to, once.
#
# ⚠️ WHY NOT A PLAIN `chown -R` ON EVERY START. /data/uploads can hold hundreds of thousands of files
# on a slow disk or a network share; walking it on every restart turns a restart into minutes. A tree
# is re-owned recursively only when its TOP is wrong (first start after the upgrade, a fresh bind
# mount). Below a top that is right, only the first two levels are looked at, which is where a root
# `docker exec` leaves things (a database backup in /data/db, a key in /data/certs).
#
# ⚠️ SYMLINKS AND HARD LINKS ARE NEVER FOLLOWED. The app user can write in these trees, and this runs
# as root: a link planted at /data/x -> /etc/shadow, re-owned by a chown that followed it, would hand
# the app user root on the next restart. So: chown -h (the link itself), find without -L, top-level
# paths that are symlinks are skipped, and a regular file with more than one link is left alone AT
# EVERY DEPTH (it may be a hard link to a file outside the tree). That is why no `chown -R` is used:
# it re-owns every file below it whatever its link count. Each tree is walked by find, entry by
# entry, and each multiply-linked file it leaves is named in the log.
#
# Entries that are not writable (a read-only bind mount inside /data, such as the documented
# `ScreenTinker.apk:ro`) are skipped rather than reported: nothing could change them, and the server
# only reads them.
#
#   ST_UID / ST_GID   the uid and gid to run as (default 1001, the image's `screentinker` user).
#                     ST_UID=0 keeps the server running as root, as images before this one did, and
#                     skips the repair (an -av image that wants the browser in its own st-render user).
#                     Ownership is left alone then, but every other user loses access to the data
#                     folders (chmod o-rwx), so that browser cannot read the database, keys or uploads.
set -eu

# Internal: `entrypoint.sh --st-walk U G TREE...`, how repair() below walks a tree (find cannot call
# a shell function, so it runs this script again). Re-owns each entry that is not already U:G, one
# entry at a time (chown -h, never through a link). Skipped: what is not writable (pruned, with
# everything below it), and a regular file with more than one link (named in the log). Exit status:
# find's, so non-zero only when a writable entry could not be re-owned. Never starts the server.
if [ "${1:-}" = --st-walk ]; then
  U="$2"; G="$3"; shift 3
  case "$U$G" in *[!0-9]*|'') exit 64 ;; esac
  find "$@" \
    \( ! -writable -prune \) \
    -o \( -type f ! -links 1 -exec sh -c 'for f; do printf "[entrypoint] left alone (more than one hard link): %s\n" "$f" >&2; done' sh {} + \) \
    -o \( ! \( -uid "$U" -gid "$G" \) -exec chown -h "$U:$G" {} + \)
  exit $?
fi

ST_UID="${ST_UID:-1001}"
ST_GID="${ST_GID:-$ST_UID}"

log() { printf '[entrypoint] %s\n' "$*" >&2; }

case "$ST_UID$ST_GID" in *[!0-9]*|'') log "ST_UID and ST_GID must be numeric (got '$ST_UID' / '$ST_GID')"; exit 64 ;; esac

if [ "$(id -u)" != 0 ]; then
  # Not root: nothing to repair and nothing to drop. A uid with no passwd entry (Kubernetes) often
  # has HOME=/, which Chromium and ffmpeg's font cache cannot write.
  if [ -z "${HOME:-}" ] || [ ! -w "${HOME}" ]; then export HOME=/tmp; fi
  exec "$@"
fi

DATA="${DATA_DIR:-/data}"
DB_DIR=""
if [ -n "${DB_PATH:-}" ]; then DB_DIR="$(dirname "$DB_PATH")"; fi

if [ "$ST_UID" = 0 ]; then
  log "ST_UID=0: running as root, as earlier images did. Ownership is not changed."
  # The browser of an -av image runs as st-render, a different user (lib/stream-out.js). It is
  # served what it shows over HTTP and never needs these folders, so other users get no access to
  # them: not the database, the keys, the uploads or anything else under /data. Directory modes
  # are enough (a file cannot be opened without passing through its folder) and the server, as
  # root, is not affected. A folder that refuses chmod (read-only, some network shares) is named.
  for d in "$DATA" "${UPLOADS_DIR:-}" "${CERTS_DIR:-}" "$DB_DIR"; do
    case "$d" in /?*) ;; *) continue ;; esac
    [ -d "$d" ] && [ ! -L "$d" ] || continue
    chmod o-rwx "$d" 2>/dev/null || log "could not remove other users' access to $d; the stream renderer may be able to read it"
  done
  exec "$@"
fi

U="$ST_UID"; G="$ST_GID"

# Walk the trees given as arguments by the --st-walk rules at the top of this file.
walk() { sh "$0" --st-walk "$U" "$G" "$@"; }

# Re-own one tree (see the header for the rules). Never fails the start: a read-only mount, an NFS
# share with root_squash or an SMB mount that refuses chown is reported, and the server then says
# precisely what it cannot write.
repair() {
  d="$1"
  case "$d" in /?*) ;; *) return 0 ;; esac      # absolute, and never / itself
  [ -d "$d" ] && [ ! -L "$d" ] || return 0
  [ -w "$d" ] || return 0                        # a read-only mount: nothing we could change
  if [ "$(stat -c %u:%g "$d")" != "$U:$G" ]; then
    # The top first: a filesystem that refuses chown (CIFS, NFS root_squash) refuses it here, and
    # then the tree is not walked at all, which on a big share would happen on every start.
    if ! chown -h "$U:$G" "$d" 2>/dev/null; then
      log "cannot change the owner of $d (this filesystem refuses chown); leaving it as it is"
      return 0
    fi
    log "re-owning $d to $U:$G (first start as an unprivileged user, or a new mount)"
    walk "$d" || log "could not re-own all of $d; the server may not be able to write it"
    return 0
  fi
  # The top is right: look at the first two levels only. A wrong directory there is walked in full
  # (its whole subtree came from the same root `docker exec` or copy), by the same rules.
  find "$d" -mindepth 1 -maxdepth 2 \
    \( -type l -o \( -uid "$U" -gid "$G" \) \) \
    -o \( ! -writable -prune \) \
    -o \( -type d -prune \) \
    -o \( -type f ! -links 1 -exec sh -c 'for f; do printf "[entrypoint] left alone (more than one hard link): %s\n" "$f" >&2; done' sh {} + \) \
    -o \( -type f -exec chown -h "$U:$G" {} + \) \
    || log "could not re-own everything under $d; the server may not be able to write it"
  find "$d" -mindepth 1 -maxdepth 2 -type d ! \( -uid "$U" -gid "$G" \) -writable -prune \
    -exec sh "$0" --st-walk "$U" "$G" {} + \
    || log "could not re-own everything under $d; the server may not be able to write it"
}

case "$DATA" in /?*) [ -e "$DATA" ] || mkdir -p "$DATA" ;; esac

# Every directory the server writes outside the system temp dir: the volume, the per-path overrides
# config.js and the caches honour (only when set; unset they are under DATA_DIR or the image), and the
# render caches that live in the image at /app/server/data.
for d in "$DATA" "${UPLOADS_DIR:-}" "${CERTS_DIR:-}" "$DB_DIR" \
    "${PLUGINS_DIR:-}" "${PLUGIN_INBOX_DIR:-}" "${PLUGIN_DATA_DIR:-}" "${AI_JOBS_DIR:-}" \
    "${SITE_CACHE_DIR:-}" "${EMBEDDED_CACHE_DIR:-}" "${PLAYER_RASTER_CACHE_DIR:-}" \
    /app/server/data; do
  if [ -n "$d" ]; then repair "$d"; fi
done

command -v setpriv >/dev/null 2>&1 || { log "setpriv (util-linux) is missing; refusing to run the server as root. Set ST_UID=0 to do so on purpose."; exit 70; }

# HOME=/root (what Docker sets for root) is not writable by the app user; Chromium and fontconfig want one.
if [ -d /home/screentinker ]; then export HOME=/home/screentinker; else export HOME=/tmp; fi
exec setpriv --reuid="$U" --regid="$G" --clear-groups --no-new-privs -- "$@"
