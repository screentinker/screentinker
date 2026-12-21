'use strict';

/*
 * TimeTinker snapshot worker (worker_threads). Runs ONE snapshot and exits. It opens its OWN SQLite
 * connection (handles are never shared across threads; only paths cross), so the copy and its fsync
 * block this thread, never ScreenTinker's event loop. Same pattern as the core WAL checkpointer
 * (server/db/wal-checkpointer-worker.js).
 *
 *   1. remove leftover temp files from an interrupted run
 *   2. refuse when free disk space is below 1.5x the database plus a margin
 *   3. VACUUM INTO a temp file (a consistent read snapshot; WAL writers are not blocked)
 *   4. validate the copy: PRAGMA integrity_check = ok, schema version present
 *   5. fsync, then atomic rename to timetinker-YYYY-MM-DD.db, mode 0600
 *   6. only then rotate: keep the newest `keep` snapshots
 * Any failure leaves every previous snapshot untouched and reports { ok: false, code }.
 */

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');

const { dbPath, snapDir, driverPath, stamp, keep, minFreeMarginBytes } = workerData;
const FINAL_RE = /^timetinker-\d{4}-\d{2}-\d{2}\.db$/;

function fail(code, message) {
  parentPort.postMessage({ ok: false, code, message: String(message || code).slice(0, 300) });
}

function openDb(file) {
  // security-ok(dynamic-require): driverPath comes from the main thread (db.driverPath(), a fixed server module), never from a request
  const mod = require(driverPath);
  const Database = typeof mod === 'function' ? mod : mod.Database;
  const db = new Database(file);
  try { db.pragma('busy_timeout = 15000'); } catch { /* compat driver: set below */ }
  return db;
}

(function run() {
  const t0 = Date.now();
  let tmp = null;
  let src = null;
  let check = null;
  try {
    fs.mkdirSync(snapDir, { recursive: true, mode: 0o700 });
    for (const f of fs.readdirSync(snapDir)) if (f.endsWith('.tmp')) { try { fs.unlinkSync(path.join(snapDir, f)); } catch { /* */ } }

    const dbBytes = fs.statSync(dbPath).size + (fs.existsSync(dbPath + '-wal') ? fs.statSync(dbPath + '-wal').size : 0);
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(snapDir);
      const free = Number(st.bavail) * Number(st.bsize);
      if (free < dbBytes * 1.5 + minFreeMarginBytes) return fail('disk_full', `free ${free} bytes, need about ${Math.round(dbBytes * 1.5 + minFreeMarginBytes)}`);
    }

    tmp = path.join(snapDir, `.timetinker-${stamp}-${process.pid}-${Date.now()}.db.tmp`);
    src = openDb(dbPath);
    try {
      src.prepare('VACUUM INTO ?').run(tmp);
    } catch (e) {
      const busy = /busy|locked/i.test(String(e && e.message));
      return fail(busy ? 'busy' : 'vacuum_failed', e && e.message);
    } finally { try { src.close(); } catch { /* */ } src = null; }

    check = openDb(tmp);
    const ic = check.prepare('PRAGMA integrity_check').all();
    const okIntegrity = ic.length === 1 && Object.values(ic[0])[0] === 'ok';
    const ver = check.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
    const counts = check.prepare('SELECT (SELECT COUNT(*) FROM campaigns) AS campaigns, (SELECT COUNT(*) FROM submissions) AS submissions, (SELECT COUNT(*) FROM capsules) AS capsules').get();
    check.close(); check = null;
    if (!okIntegrity) return fail('invalid', 'integrity_check failed on the copy');
    if (!ver) return fail('invalid', 'copy has no schema version');

    const fd = fs.openSync(tmp, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.chmodSync(tmp, 0o600);
    const final = path.join(snapDir, `timetinker-${stamp}.db`);
    fs.renameSync(tmp, final);
    tmp = null;
    try { const dfd = fs.openSync(snapDir, 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); } } catch { /* not every platform fsyncs a directory */ }

    const files = fs.readdirSync(snapDir).filter((f) => FINAL_RE.test(f)).sort();
    const removed = [];
    for (const f of files.slice(0, Math.max(0, files.length - keep))) { fs.unlinkSync(path.join(snapDir, f)); removed.push(f); }

    parentPort.postMessage({ ok: true, file: path.basename(final), bytes: fs.statSync(final).size, ms: Date.now() - t0,
      schema: Number(ver.value), counts, removed });
  } catch (e) {
    const code = e && e.code === 'ENOSPC' ? 'disk_full' : 'error';
    fail(code, e && e.message);
  } finally {
    try { if (src) src.close(); } catch { /* */ }
    try { if (check) check.close(); } catch { /* */ }
    if (tmp) { try { fs.unlinkSync(tmp); } catch { /* */ } }
  }
})();
