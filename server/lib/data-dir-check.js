'use strict';

/*
 * At boot: can this process write the folders it keeps its state in (the database's, uploads,
 * keys)? If not, one line that names the folder, who the server runs as and who owns it, and an
 * exit with EX_CANTCREAT (73), instead of an EACCES stack trace from deep inside a require.
 *
 * ⚠️ WHY. `docker run --user 1234:1234` on a fresh named volume, or an NFS root_squash / CIFS share
 * that refuses chown, ended in `Error: EACCES: permission denied, mkdir '/data/db'` and a Node stack,
 * while docker/entrypoint.sh promises that the server "says precisely what it cannot write".
 */

const fs = require('fs');
const path = require('path');

const EXIT_CANTCREAT = 73;

/** The nearest folder at or above `dir` that exists. */
function nearestExisting(dir) {
  let d = path.resolve(dir);
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  return d;
}

/**
 * Null when `dir` is writable, else the one-line message. `create`: make it if missing (the
 * database folder, as before); otherwise a missing folder only needs a writable parent, since the
 * server makes it later.
 */
function problemWith(dir, { create = false } = {}) {
  try {
    if (create) fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(fs.existsSync(dir) ? dir : nearestExisting(dir), fs.constants.W_OK);
    return null;
  } catch (e) {
    const at = nearestExisting(dir);
    let owner = 'unknown', ownUid = null;
    try { const st = fs.statSync(at); ownUid = st.uid; owner = `${st.uid}:${st.gid}, mode ${(st.mode & 0o777).toString(8)}`; } catch { /* unreadable */ }
    const posix = typeof process.getuid === 'function';
    const me = posix ? `${process.getuid()}:${process.getgid()}` : 'this user';
    let fix = 'make it writable by the user the server runs as';
    if (posix && ownUid === process.getuid()) fix = `give its owner write access (chmod u+w ${at})`;
    else if (posix) fix = `make it writable by uid ${process.getuid()} (for example: chown -R ${me} ${at}), or start the container as root so its entrypoint re-owns it`;
    return `[boot] FATAL: cannot write ${dir} (${e.code || e.message}). The server runs as ${me}; ${at} is owned by ${owner}. Fix: ${fix}.`;
  }
}

/** Checks every folder (the first is made if missing); on the first that fails, logs one line and exits 73. */
function ensureWritable(dirs, { log = console.error, exit = (c) => process.exit(c) } = {}) {
  const list = [...new Set(dirs.filter(Boolean))];
  for (const d of list) {
    const msg = problemWith(d, { create: d === list[0] });
    if (msg) { log(msg); exit(EXIT_CANTCREAT); return false; }
  }
  return true;
}

module.exports = { ensureWritable, problemWith, EXIT_CANTCREAT };
