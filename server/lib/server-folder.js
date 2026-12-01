'use strict';

/*
 * Server folders: a folder on THIS machine's disk, usually a Windows/SMB share the operator mounted
 * with cifs-utils, synced into a workspace library by lib/cloud-folders.js (provider 'local'). The
 * kernel does the SMB and its authentication; nothing here speaks SMB. Same three calls as
 * lib/m365.js and lib/gdrive.js (resolveFolder, listFolder, downloadFile), plus browse() for the
 * folder picker. docs/onprem-smb-share.md is the operator guide.
 *
 * OPT-IN: the provider exists only when SERVER_FOLDER_ROOTS names at least one usable root
 * (config.serverFolderRoots). Every workspace on the server may pick folders under those roots, so
 * a hosted or multi-tenant server never sets it.
 *
 * How a folder is stored: drive_id = the root's LABEL, item_id = the folder's path under the root
 * ('' for the root itself), share_url = "Label/that/path". Never an absolute host path, so neither
 * the API nor the UI shows where the share is mounted. A file's id is its path under the root, its
 * tag is size + mtime + ctime + inode (tagOf): overwriting a file under the same name is a CHANGE
 * (the library item is replaced, keeps its id, revision bumps). A rename is the old name leaving and
 * a new one arriving.
 *
 * ⚠️ PATH SAFETY. Every path is re-resolved with realpath and must land inside the root's realpath,
 * at every sync and every file read, not only when the folder is added (a link on the share can
 * change at any time). Symbolic links under a root are never followed, in or out of the root: they
 * are skipped and counted. A root that is, contains or is inside the data dir, uploads, content,
 * certs or database is refused at load, so a workspace can never read the server's own state.
 *
 * ⚠️ AN UNMOUNTED SHARE IS AN EMPTY DIRECTORY. A listing of it is "complete" and would remove every
 * synced file. Three guards: (1) a root must be a mount point (its device differs from its
 * parent's) unless SERVER_FOLDER_REQUIRE_MOUNT=false; (2) any error reaching the root or the folder
 * (ENOENT, EIO, EHOSTDOWN, ...) fails the sync and removes nothing; (3) a listing with no files
 * ANYWHERE in the tree while files were synced from it fails the sync (cloud-folders checks
 * EMPTY_IS_SUSPECT). Tree-wide, because an unmounted mount point can still hold the empty folders
 * the share once had. Guard 3 also catches a Docker bind mount of a host directory whose share was
 * not mounted yet, which guard 1 cannot see from inside the container.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const config = require('../config');

const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/;
// Windows and macOS litter, recycle bins and lock files. Dotfiles are skipped as a rule.
const SKIP_NAMES = new Set(['thumbs.db', 'desktop.ini', '$recycle.bin', 'system volume information', '#recycle', '@eadir', 'ehthumbs.db']);
const MEDIA_EXT_RE = /\.(jpe?g|png|gif|webp|bmp|svg|mp4|m4v|webm|mov|mkv|mp3|m4a|aac|ogg|wav)$/i;
// Errors that mean "the share is not there right now", not "the folder is empty".
const UNREACHABLE = new Set(['EIO', 'EHOSTDOWN', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTCONN', 'ESTALE', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENODEV', 'ENXIO', 'ECONNABORTED', 'EREMOTEIO']);
const MAX_BROWSE = 500;

class ServerFolderError extends Error {
  constructor(message, { status = 400, code = 'server_folder_error' } = {}) { super(message); this.status = status; this.code = code; }
}

// lib/cloud-folders.js: an empty listing is not believed (see the header), and this provider's
// syncs run one at a time (a dead share blocks a threadpool thread per call in flight).
const EMPTY_IS_SUSPECT = true;
const SERIAL = true;

/* ============================== roots ============================== */

const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
function realOr(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }

// The server's own state. A root may not be, contain or sit inside any of these.
function protectedPaths() {
  return [config.dataDir, config.uploadsDir, config.contentDir, config.certsDir, path.dirname(config.dbPath), config.dbPath]
    .filter(Boolean).map(realOr);
}

const warned = new Set();
function warnOnce(msg) { if (!warned.has(msg)) { warned.add(msg); console.warn(`[server-folder] ${msg}`); } }

/**
 * The usable roots: [{ label, path (as configured), real }]. Recomputed per call (config can change
 * in tests; a root can be (re)mounted at any time). A root refused here is logged once and left out.
 */
function roots() {
  const out = [];
  const labels = new Set();
  for (const entry of config.serverFolderRoots || []) {
    const m = /^([^=/]+)=(.+)$/.exec(entry);
    let label = m ? m[1].trim() : null;
    const p = (m ? m[2] : entry).trim();
    if (!path.isAbsolute(p) || p.includes('\0')) { warnOnce(`SERVER_FOLDER_ROOTS: "${entry}" is not an absolute path; ignored.`); continue; }
    const abs = path.resolve(p);
    if (!label) label = path.basename(abs);
    if (!LABEL_RE.test(label)) { warnOnce(`SERVER_FOLDER_ROOTS: the label "${label}" may use letters, digits, space, _ . - (up to 64); ignored.`); continue; }
    if (labels.has(label.toLowerCase())) { warnOnce(`SERVER_FOLDER_ROOTS: the label "${label}" is used twice; give one a label (Name=/path). Ignored.`); continue; }
    const real = realOr(abs);
    const clash = protectedPaths().find((s) => isInside(real, s) || isInside(s, real));
    if (clash) { warnOnce(`SERVER_FOLDER_ROOTS: "${abs}" overlaps the server's own data (data dir, uploads, certs or database); ignored.`); continue; }
    labels.add(label.toLowerCase());
    out.push({ label, path: abs, real });
  }
  return out;
}

function available() { return roots().length > 0; }

function rootByLabel(label) {
  const r = roots().find((x) => x.label === String(label));
  if (!r) throw new ServerFolderError(`The server folder "${String(label).slice(0, 64)}" is not configured on this server (SERVER_FOLDER_ROOTS). Nothing was removed.`, { status: 409, code: 'server_folder_not_configured' });
  return r;
}

/* ============================== paths ============================== */

/** Split "Label/a/b" into { label, rel: 'a/b' }. Refuses absolute paths, .., NUL and backslashes. */
function parseRef(input) {
  const s = String(input == null ? '' : input).trim();
  if (!s) throw new ServerFolderError('Choose a folder.');
  if (s.includes('\0') || s.includes('\\')) throw new ServerFolderError('That is not a valid folder path.');
  if (s.startsWith('/')) throw new ServerFolderError('Choose a folder under one of the server folders, not an absolute path.');
  if (s.length > 1024) throw new ServerFolderError('That folder path is too long.');
  // Trailing slashes trimmed by hand: a /\/+$/ on user input is a polynomial-time regex (CodeQL js/polynomial-redos).
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47) end--;
  const parts = s.slice(0, end).split('/');
  for (const p of parts) if (!p || p === '.' || p === '..') throw new ServerFolderError('That is not a valid folder path.');
  return { label: parts[0], rel: parts.slice(1).join('/') };
}
function relParts(rel) {
  const s = String(rel || '');
  if (!s) return [];
  if (s.includes('\0') || s.includes('\\') || s.startsWith('/')) throw new ServerFolderError('That is not a valid path.', { status: 400 });
  const parts = s.split('/');
  for (const p of parts) if (!p || p === '.' || p === '..') throw new ServerFolderError('That is not a valid path.', { status: 400 });
  return parts;
}
const display = (label, rel) => (rel ? `${label}/${rel}` : label);

/** A filesystem error as a message that names the folder by label, never by host path. */
function fsError(e, where) {
  const code = e && e.code;
  if (e instanceof ServerFolderError) return e;
  if (code === 'ENOENT' || code === 'ENOTDIR') return new ServerFolderError(`"${where}" is not there: it was moved or deleted, or the share is not mounted. Nothing was removed.`, { status: 404, code: 'server_folder_gone' });
  if (code === 'EACCES' || code === 'EPERM') return new ServerFolderError(`The server is not allowed to read "${where}". Check the mount's uid, gid and permissions. Nothing was removed.`, { status: 409, code: 'server_folder_denied' });
  if (UNREACHABLE.has(code)) return new ServerFolderError(`The share holding "${where}" is not reachable (${code}). Nothing was removed; the next sync tries again.`, { status: 503, code: 'server_folder_unreachable' });
  return new ServerFolderError(`"${where}" could not be read (${code || 'error'}). Nothing was removed.`, { status: 502, code: 'server_folder_error' });
}

/** The root is there, readable and (unless turned off) a mount point. Throws a ServerFolderError. */
async function checkRoot(root) {
  let real;
  try {
    real = await fs.promises.realpath(root.path);
    // Listing it first triggers an x-systemd.automount, and surfaces EIO/EHOSTDOWN from a dead share.
    await fs.promises.readdir(real);
  } catch (e) { throw fsError(e, root.label); }
  // The root's realpath moved (someone swapped the mount point for a link): refuse, do not chase it.
  if (real !== root.real) throw new ServerFolderError(`The server folder "${root.label}" now resolves somewhere else. Restart the server after changing it. Nothing was removed.`, { status: 409, code: 'server_folder_moved' });
  if (config.serverFolderRequireMount) {
    let st, parent;
    try { st = await fs.promises.stat(real); parent = await fs.promises.stat(path.dirname(real)); } catch (e) { throw fsError(e, root.label); }
    if (st.dev === parent.dev) {
      throw new ServerFolderError(`The server folder "${root.label}" is not a mounted share right now (the share is probably not mounted). Nothing was removed.`, { status: 503, code: 'server_folder_not_mounted' });
    }
  }
  return real;
}

/**
 * The real path of `rel` under `root`, which must be exactly root.real + rel: no link anywhere on
 * the way (in or out of the root), no escape. Returns { abs, st } where st is its lstat.
 */
async function resolveInside(root, rel, where) {
  const parts = relParts(rel);
  const abs = path.join(root.real, ...parts);
  let real;
  try { real = await fs.promises.realpath(abs); } catch (e) { throw fsError(e, where); }
  if (real !== abs || !isInside(real, root.real)) {
    throw new ServerFolderError(`"${where}" goes through a link. Links on a server folder are not followed.`, { status: 400, code: 'server_folder_link' });
  }
  let st;
  try { st = await fs.promises.lstat(abs); } catch (e) { throw fsError(e, where); }
  return { abs, st };
}

const skipName = (name) => name.startsWith('.') || name.startsWith('~$') || SKIP_NAMES.has(name.toLowerCase());

/* ============================== the provider interface ============================== */

function validateShareUrl(input) {
  const { label, rel } = parseRef(input);
  return display(label, rel);
}

/** { driveId: label, itemId: rel, name, webUrl: null } for "Label/a/b", checked on disk now. */
async function resolveFolder(_orgId, input) {
  const { label, rel } = parseRef(input);
  const root = rootByLabel(label);
  await checkRoot(root);
  const where = display(label, rel);
  const { st } = await resolveInside(root, rel, where);
  if (!st.isDirectory()) throw new ServerFolderError(`"${where}" is a file, not a folder.`);
  return { driveId: label, itemId: rel, name: rel ? path.posix.basename(rel) : label, webUrl: null };
}

/**
 * Every entry directly in the folder: { files, folders, complete, entries, hidden, links, settling,
 * hardlinks, bad_names }. `entries` is the raw count, skipped names included.
 *
 * A file modified within SERVER_FOLDER_SETTLE_SEC is listed with `pending: true` (present, not
 * copied yet), so a file being replaced is neither copied half-written nor treated as gone. A time
 * more than FUTURE_TOLERANCE_MS in the future (the file server's clock is ahead) counts as settled:
 * otherwise such a file would wait until our clock caught up, and a replace could hang for hours.
 *
 * Skipped and counted, never making the listing incomplete (which would stop removals for good):
 * litter and dotfiles, links, hard links (nlink > 1: a hard link in the root could pull in a file
 * from elsewhere on the same filesystem), and names with a backslash (which no path here can hold).
 */
const FUTURE_TOLERANCE_MS = 2 * 60 * 1000;
async function listFolder(_orgId, driveId, itemId, { maxMedia = 1000, checkSelf = true, maxEntries = Infinity } = {}) {
  const root = rootByLabel(driveId);
  if (checkSelf) await checkRoot(root);
  const where = display(root.label, itemId);
  const { abs, st } = await resolveInside(root, itemId, where);
  if (!st.isDirectory()) throw new ServerFolderError(`"${where}" is no longer a folder. Nothing was removed.`, { status: 409, code: 'server_folder_not_dir' });
  let names;
  try { names = await fs.promises.readdir(abs); } catch (e) { throw fsError(e, where); }
  names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
  const files = [];
  const folders = [];
  let media = 0, hidden = 0, links = 0, settling = 0, hardlinks = 0, badNames = 0;
  let complete = true;
  const settleMs = (config.serverFolderSettleSec || 0) * 1000;
  const now = Date.now();
  let seen = 0;
  for (const name of names) {
    if (++seen > maxEntries) { complete = false; break; }
    if (skipName(name)) { hidden++; continue; }
    if (name.includes('\\')) { badNames++; continue; }
    const rel = itemId ? `${itemId}/${name}` : name;
    let ls;
    try { ls = await fs.promises.lstat(path.join(abs, name)); }
    catch (e) {
      // Gone between readdir and lstat: simply not listed. Anything else makes the listing incomplete.
      if (e && e.code === 'ENOENT') continue;
      complete = false;
      continue;
    }
    if (ls.isSymbolicLink()) { links++; continue; }
    if (ls.isDirectory()) { folders.push({ id: rel, name }); continue; }
    if (!ls.isFile()) { hidden++; continue; }
    if (ls.nlink > 1) { hardlinks++; continue; }
    if (media >= maxMedia) { complete = false; break; }
    const isMedia = MEDIA_EXT_RE.test(name);
    // ctime too: Explorer writes the bytes, then stamps the SOURCE's (old) mtime on close. The
    // ctime of that stamp is recent, so a just-finished copy still waits one settle period.
    const newest = Math.max(ls.mtimeMs, ls.ctimeMs);
    const skewed = ls.mtimeMs > now + FUTURE_TOLERANCE_MS || ls.ctimeMs > now + FUTURE_TOLERANCE_MS;
    const pending = settleMs > 0 && !skewed && now - newest < settleMs;
    if (isMedia && pending) settling++;
    files.push({ id: rel, name, size: ls.size, tag: tagOf(ls), mime: '', media: isMedia, pending: isMedia && pending });
    if (isMedia) media++;
  }
  return { files, folders, complete, entries: names.length, hidden, links, settling, hardlinks, bad_names: badNames };
}

/*
 * What says "these bytes changed": size, mtime, ctime and inode. mtime alone misses a copy that keeps
 * the old mtime and size (Explorer, robocopy, docker cp all preserve mtime); the copy still changes
 * ctime, and one that writes a new file and renames it over the old changes the inode. The file's id
 * stays its path, so a rename is still a remove plus an add. The mtime stays second (the audit trail
 * reads it from there).
 */
function tagOf(st) { return `${st.size}:${Math.trunc(st.mtimeMs)}:${Math.trunc(st.ctimeMs)}:${st.ino}`; }

/** The real path of /proc/self/fd/N, or null where /proc is not available. */
async function fdPath(fd) {
  try { return await fs.promises.readlink(`/proc/self/fd/${fd}`); } catch { return null; }
}

/**
 * Copy one file into `destDir` as <uuid>.part, refusing anything over `maxBytes`. Returns
 * { path, size }. Containment is checked again here, on the opened descriptor where /proc allows,
 * and a file that changes while it is copied is refused (the next sync tries again). The root's
 * mount check is NOT repeated per file (the sync checks it at the start and again before removing
 * anything): it lists the whole root, and per file that was quadratic.
 *
 * ⚠️ stream.pipeline, so a write error (ENOSPC, EIO, a missing destination) rejects this call. A
 * bare write stream with no 'error' listener turns those into an uncaughtException that kills the
 * server.
 */
async function downloadFile(_orgId, driveId, itemId, { destDir, maxBytes }) {
  const root = rootByLabel(driveId);
  const where = display(root.label, itemId);
  const { abs, st } = await resolveInside(root, itemId, where);
  if (!st.isFile()) throw new ServerFolderError(`"${where}" is not a regular file.`);
  if (st.nlink > 1) throw new ServerFolderError(`"${where}" is a hard link. Hard links on a server folder are not followed.`);
  let fh;
  try { fh = await fs.promises.open(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)); }
  catch (e) { throw e && e.code === 'ELOOP' ? new ServerFolderError(`"${where}" is a link. Links on a server folder are not followed.`) : fsError(e, where); }
  const dest = path.join(destDir, `${crypto.randomUUID()}.part`);
  try {
    // What was opened must still be the file inside the root: a directory on the way could have been
    // swapped for a link between the realpath above and the open.
    const opened = await fdPath(fh.fd);
    if (opened !== null && opened !== abs) throw new ServerFolderError(`"${where}" goes through a link. Links on a server folder are not followed.`, { status: 400, code: 'server_folder_link' });
    const a = await fh.stat();
    if (!a.isFile() || a.nlink > 1) throw new ServerFolderError(`"${where}" is not a regular file.`);
    if (maxBytes && a.size > maxBytes) throw new ServerFolderError('The file is larger than this server accepts.', { status: 413, code: 'too_large' });
    let total = 0;
    const limit = new Transform({
      transform(chunk, _enc, cb) {
        total += chunk.length;
        if (maxBytes && total > maxBytes) return cb(new ServerFolderError('The file is larger than this server accepts.', { status: 413, code: 'too_large' }));
        cb(null, chunk);
      },
    });
    await pipeline(fh.createReadStream({ autoClose: false, start: 0 }), limit, fs.createWriteStream(dest));
    const b = await fh.stat();
    if (b.size !== a.size || b.mtimeMs !== a.mtimeMs || total !== a.size) {
      throw new ServerFolderError(`"${where}" changed while it was being copied; the next sync copies it again.`, { status: 409, code: 'server_folder_changing' });
    }
    return { path: dest, size: total };
  } catch (e) {
    try { fs.unlinkSync(dest); } catch { /* */ }
    if (e instanceof ServerFolderError) throw e;
    // A failure writing OUR side (disk full, missing content dir) is not the share's fault: say so.
    if (e && e.path && String(e.path) === dest) throw new ServerFolderError(`"${where}" could not be stored on this server (${e.code || 'write error'}).`, { status: 507, code: 'server_folder_store_failed' });
    throw fsError(e, where);
  } finally {
    try { await fh.close(); } catch { /* */ }
  }
}

/**
 * Before a sync removes anything: the root is still the mounted share and the synced folder is
 * still a folder. The listing may be minutes old by then.
 */
async function recheck(_orgId, driveId, itemId) {
  const root = rootByLabel(driveId);
  await checkRoot(root);
  const where = display(root.label, itemId);
  const { st } = await resolveInside(root, itemId, where);
  if (!st.isDirectory()) throw new ServerFolderError(`"${where}" is no longer a folder. Nothing was removed.`, { status: 409, code: 'server_folder_not_dir' });
}

/* ============================== the picker ============================== */

/*
 * ⚠️ ONE BROWSE PER ROOT AT A TIME. A share that stops answering does not fail fast: every call on it
 * blocks a libuv threadpool thread (4 by default) until the kernel gives up, and with the pool full
 * even static files stop being served. A second browse of a root whose first is still waiting is
 * answered at once with 503 instead of taking another thread.
 */
const browsing = new Set();
const MAX_BROWSE_ENTRIES = 5000;
function busyError(label) {
  return new ServerFolderError(`The share holding "${label}" is not responding (an earlier request to it is still waiting). Try again shortly.`, { status: 503, code: 'server_folder_busy' });
}
async function withRoot(label, fn) {
  if (browsing.has(label)) throw busyError(label);
  browsing.add(label);
  try { return await fn(); } finally { browsing.delete(label); }
}

/**
 * The folder picker. No path: the roots, each with whether it can be read right now. A path
 * ("Label/a"): its subfolders and how many media files it holds directly. Labels and paths under a
 * root only; the host path is never returned.
 */
async function browse(input) {
  if (input == null || String(input).trim() === '') {
    const out = [];
    for (const r of roots()) {
      let error = null;
      try { await withRoot(r.label, () => checkRoot(r)); } catch (e) { error = e.message; }
      out.push({ name: r.label, path: r.label, available: !error, error });
    }
    return { path: '', parent: null, folders: out, media: 0, other: 0 };
  }
  const { label, rel } = parseRef(input);
  const root = rootByLabel(label);
  return withRoot(label, async () => {
    await checkRoot(root);
    const where = display(label, rel);
    const listing = await listFolder(null, label, rel, { maxMedia: Infinity, checkSelf: false, maxEntries: MAX_BROWSE_ENTRIES });
    const parts = relParts(rel);
    return {
      path: where,
      parent: parts.length ? display(label, parts.slice(0, -1).join('/')) : '',
      folders: listing.folders.slice(0, MAX_BROWSE).map((f) => ({ name: f.name, path: display(label, f.id) })),
      truncated: listing.folders.length > MAX_BROWSE || !listing.complete,
      media: listing.files.filter((f) => f.media).length,
      other: listing.files.filter((f) => !f.media).length,
    };
  });
}

module.exports = {
  ServerFolderError, EMPTY_IS_SUSPECT, SERIAL, roots, available, rootByLabel, parseRef, validateShareUrl,
  resolveFolder, listFolder, downloadFile, recheck, browse, checkRoot, skipName, isInside, tagOf,
  _browsing: browsing,
};
