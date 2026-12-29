'use strict';

/*
 * Storage: one JSON document per workspace in the plugin's own data directory, plus a small index
 * of experience id -> workspace (to resolve a display or participation code) and a photos folder.
 * Never the main ScreenTinker database (the plugin API has no db, on purpose).
 *
 * The same discipline as the bundled family-apps store, which has run on real walls:
 *   - MEMORY FIRST. A request changes a working copy synchronously (so two requests never
 *     interleave between read and write); the file is written afterwards, asynchronously and
 *     coalesced, so a burst is one write and the disk never blocks the event loop.
 *   - Every write is temp file, fsync, rename: a crash leaves the old file or the new one.
 *   - Workspace ids are hashed into file names, so no id can name a path.
 *   - A damaged file fails closed for THAT workspace (it answers 500) and is never overwritten by
 *     an empty state; the index rebuilds itself from the workspace files.
 *   - Bounded: every list in a document is capped by lib/model.js LIMITS.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { HttpError } = require('./model');

const WS_FILE = /^ws-[0-9a-f]{40}\.json$/;
const MAX_CACHED = 300;

function createStore(dirFn, { log = () => {}, flushDelayMs = 60, emptyState, normalise = (x) => x } = {}) {
  if (typeof emptyState !== 'function') throw new Error('createStore needs emptyState');
  let dir = null;
  const root = () => { if (!dir) { dir = dirFn(); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } return dir; };
  const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
  const fileOf = (ws) => path.join(root(), `ws-${hash('ws:' + ws).slice(0, 40)}.json`);
  const indexFile = () => path.join(root(), 'index.json');
  const photoDir = (ws) => path.join(root(), 'photos', hash('photos:' + ws).slice(0, 40));

  const mem = new Map();        // file -> data; null = deleted (tombstone until trimmed)
  const dirty = new Set();
  const writing = new Map();
  let timer = null;
  let closed = false;

  async function writeAtomic(file, text) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const fh = await fs.promises.open(tmp, 'w', 0o600);
    try { await fh.writeFile(text); await fh.sync(); } finally { await fh.close(); }
    await fs.promises.rename(tmp, file);
  }

  async function flushOne(file) {
    while (writing.has(file)) await writing.get(file);
    if (!dirty.has(file)) return;
    dirty.delete(file);
    const data = mem.get(file);
    const job = (async () => {
      try {
        if (data === null) await fs.promises.rm(file, { force: true });
        else if (data !== undefined) {
          if (file === indexFile()) { try { await fs.promises.copyFile(file, file + '.bak'); } catch { /* first write */ } }
          await writeAtomic(file, JSON.stringify(data));
        }
      } catch (e) {
        log('could not save', path.basename(file) + ':', e && e.message);
        dirty.add(file);
        schedule();
      }
    })();
    writing.set(file, job);
    try { await job; } finally { writing.delete(file); }
  }

  /*
   * Writes everything dirty AND waits for every write already in flight. A write the 60 ms timer
   * started has already left `dirty`, so waiting only for dirty files let close() resolve (and the
   * server exit on SIGTERM) before that write's rename, losing a change the API had confirmed.
   */
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    return Promise.all([...dirty].map(flushOne).concat([...writing.values()])).then(trim);
  }
  function schedule() {
    if (timer || closed) return;
    timer = setTimeout(() => { timer = null; flush(); }, flushDelayMs);
    if (timer.unref) timer.unref();
  }
  function trim() {
    if (mem.size <= MAX_CACHED) return;
    for (const f of [...mem.keys()]) {
      if (mem.size <= MAX_CACHED) break;
      if (!dirty.has(f) && !writing.has(f) && f !== indexFile()) mem.delete(f);
    }
  }
  const markDirty = (file) => { dirty.add(file); schedule(); };

  function readFile(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
    return JSON.parse(text);
  }

  function live(ws) {
    if (typeof ws !== 'string' || !ws) throw new HttpError(400, 'No workspace');
    const file = fileOf(ws);
    if (mem.has(file) && mem.get(file) === null) return emptyState(ws);
    let s = mem.get(file);
    if (!s) {
      let raw;
      try { raw = readFile(file); } catch (e) {
        log(`workspace file ${path.basename(file)} is unreadable: ${e.message}`);
        throw new HttpError(500, 'HolidayTinker data for this workspace could not be read');
      }
      s = normalise(raw ? { ...emptyState(ws), ...raw, ws } : emptyState(ws), ws);
      mem.set(file, s);
      trim();
    }
    return s;
  }

  const load = (ws) => structuredClone(live(ws));

  /** fn changes a working copy; a throw changes nothing. Returns fn's result. */
  function mutate(ws, fn) {
    const file = fileOf(ws);
    if (mem.has(file) && mem.get(file) === null) throw new HttpError(404, 'Workspace not found');
    const work = structuredClone(live(ws));
    const out = fn(work);
    mem.set(file, work);
    markDirty(file);
    return out;
  }

  /* ---- experience index: id -> workspace ---- */

  let idx = null;
  function wsFiles() {
    try { return fs.readdirSync(root()).filter((n) => WS_FILE.test(n)).map((n) => path.join(root(), n)); } catch { return []; }
  }
  function rebuildIndex() {
    const out = {};
    for (const f of wsFiles()) {
      try {
        const d = mem.get(f) || readFile(f);
        if (d && typeof d.ws === 'string' && Array.isArray(d.experiences)) for (const e of d.experiences) if (e && e.id) out[e.id] = d.ws;
      } catch { /* that workspace's codes stay off */ }
    }
    return out;
  }
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  function index() {
    if (idx) return idx;
    const file = indexFile();
    let v;
    try {
      v = readFile(file) || {};
      if (!isObj(v)) throw new Error('not an object');
    } catch (e) {
      log('index.json is damaged, rebuilding it:', e && e.message);
      try { fs.renameSync(file, `${file}.damaged-${Date.now()}`); } catch { /* */ }
      try { v = readFile(file + '.bak'); } catch { v = null; }
      if (!isObj(v)) v = rebuildIndex();
      markDirty(file);
    }
    idx = v;
    mem.set(file, idx);
    return idx;
  }
  function indexSet(expId, ws) {
    const next = { ...index() };
    if (ws) next[expId] = ws; else delete next[expId];
    idx = next;
    mem.set(indexFile(), idx);
    markDirty(indexFile());
  }
  /** The workspace an experience id belongs to, confirmed against that workspace's own file. */
  function workspaceOfExperience(expId) {
    const ws = index()[expId];
    if (typeof ws !== 'string') return null;
    let s;
    try { s = live(ws); } catch { return null; }
    return s.experiences.some((e) => e.id === expId) ? ws : null;
  }

  /* ---- photos (files) ---- */

  function photoPath(ws, id, variant) {
    if (!/^[0-9a-f-]{36}$/.test(id) || !['display', 'thumb'].includes(variant)) return null;
    return path.join(photoDir(ws), `${id}.${variant}.jpg`);
  }
  async function removePhotoFiles(ws, id) {
    for (const v of ['display', 'thumb']) {
      const p = photoPath(ws, id, v);
      if (p) await fs.promises.rm(p, { force: true });
    }
  }
  function ensurePhotoDir(ws) {
    const d = photoDir(ws);
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    return d;
  }

  /* ---- lifecycle ---- */

  function deleteWorkspace(ws) {
    if (typeof ws !== 'string' || !ws) return;
    let s = null;
    try { s = live(ws); } catch { /* unreadable: still remove what we can */ }
    if (s) for (const e of s.experiences || []) indexSet(e.id, null);
    mem.set(fileOf(ws), null);
    markDirty(fileOf(ws));
    fs.promises.rm(photoDir(ws), { recursive: true, force: true }).catch((e) => log('could not remove photos:', e.message));
  }

  /*
   * The orphan sweep, a backstop for the workspace.deleted hook. A workspace core says is gone is
   * first only noted; its data is deleted when it is still gone a grace period later (7 days). If
   * core says EVERY workspace is gone, nothing happens: that is a restore next to the wrong (or an
   * older) ScreenTinker database, not seven deletions. "Unknown" answers change nothing.
   */
  function sweep(exists, { graceMs = 7 * 86400000, now = Date.now() } = {}) {
    const watchFile = path.join(root(), 'orphan-watch.json');
    let watch = {};
    try { watch = JSON.parse(fs.readFileSync(watchFile, 'utf8')) || {}; } catch { watch = {}; }
    const missing = [], present = new Set();
    let checked = 0;
    for (const f of wsFiles()) {
      let d;
      try { d = mem.get(f) || readFile(f); } catch { continue; }
      if (!d || typeof d.ws !== 'string') continue;
      present.add(d.ws);
      let alive;
      try { alive = exists(d.ws); } catch { alive = null; }
      if (alive === null || alive === undefined) continue;
      checked++;
      if (alive === false) missing.push(d.ws); else delete watch[d.ws];
    }
    let n = 0;
    if (!(checked > 0 && missing.length === checked)) {
      for (const ws of missing) {
        if (!Number.isFinite(watch[ws])) watch[ws] = now;
        else if (now - watch[ws] >= graceMs) { deleteWorkspace(ws); delete watch[ws]; n++; }
      }
    }
    for (const ws of Object.keys(watch)) if (!present.has(ws)) delete watch[ws];
    try {
      const tmp = `${watchFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(watch), { mode: 0o600 });
      fs.renameSync(tmp, watchFile);
    } catch (e) { log('could not save the orphan watch list:', e && e.message); }
    return n;
  }

  /*
   * Leftovers of an interrupted write or upload: a photo's original (with its EXIF and location data)
   * is kept only while it is being re-encoded; a crash at that moment must not leave it on disk.
   */
  function sweepTemps() {
    let n = 0;
    const rmIf = (file) => { try { fs.rmSync(file, { force: true }); n++; } catch { /* */ } };
    try {
      for (const f of fs.readdirSync(root())) if (/\.tmp$/.test(f)) rmIf(path.join(root(), f));
      const pdir = path.join(root(), 'photos');
      for (const d of fs.existsSync(pdir) ? fs.readdirSync(pdir) : []) {
        const full = path.join(pdir, d);
        try { for (const f of fs.readdirSync(full)) if (/\.upload\.tmp$/.test(f)) rmIf(path.join(full, f)); } catch { /* not a folder */ }
      }
    } catch (e) { log('temporary file cleanup failed:', e && e.message); }
    return n;
  }

  /** Every workspace that has a HolidayTinker file. */
  function workspaces() {
    const out = [];
    for (const f of wsFiles()) {
      try { const d = mem.get(f) || readFile(f); if (d && typeof d.ws === 'string') out.push(d.ws); } catch { /* unreadable: skipped */ }
    }
    return out;
  }

  // A write that failed in flight puts its file back in `dirty`; once closed nothing reschedules it,
  // so close() tries those once more before the process exits.
  function close() { closed = true; return flush().then(() => (dirty.size ? flush() : undefined)); }

  return {
    load, mutate, live, flush, close, deleteWorkspace, sweep, workspaces,
    indexSet, workspaceOfExperience, photoPath, removePhotoFiles, ensurePhotoDir, photoDir, sweepTemps,
    root, fileOf, indexFile,
  };
}

module.exports = { createStore };
