'use strict';

/*
 * TimeTinker review finding F4: daily snapshots ran VACUUM INTO on the main thread. Now a worker
 * thread with its own connection (lib/snapshot.js + lib/snapshot-worker.js). This checks the copy is
 * consistent and validated, the event loop keeps running while it is made, runs never overlap,
 * failures (disk space, a broken worker, a timeout) keep earlier snapshots and back off, interrupted
 * temp files are cleaned, retention is bounded, and a restart does not trigger a snapshot storm.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');

const LIB = path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'lib');
const ttdb = require(path.join(LIB, 'db'));
const { createService } = require(path.join(LIB, 'service'));
const { createSnapshotter } = require(path.join(LIB, 'snapshot'));

const DAY = 24 * 60 * 60 * 1000;

function filled(n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-snap-'));
  const db = ttdb.open(dir);
  const svc = createService({ db, secret: crypto.randomBytes(32) });
  const c = svc.createCampaign('ws', 'u', { template: 'cyphercon', reveal_at: Date.now() + DAY });
  const ins = db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_text, kind, text, visibility, consent_public, moderation, receipt_hash, dedupe_hash, created_at)
    VALUES (?, ?, 'ws', 'q', 'message', ?, 'public_anonymous', 1, 'pending', ?, 'x', ?)`);
  db.transaction(() => { for (let i = 0; i < n; i++) ins.run(crypto.randomUUID(), c.id, crypto.randomBytes(200).toString('hex'), crypto.randomBytes(32).toString('hex'), i); })();
  return { dir, db, svc, cleanup: () => { try { db.close(); } catch { /* */ } fs.rmSync(dir, { recursive: true, force: true }); } };
}
const snapFiles = (dir) => fs.readdirSync(path.join(dir, 'snapshots')).filter((f) => /^timetinker-.*\.db$/.test(f)).sort();

describe('worker snapshots', () => {
  test('a consistent, validated copy; private file mode; status reports it', async () => {
    const w = filled(3000);
    try {
      const s = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath() });
      const r = await s.runNow();
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.counts.submissions, 3000);
      const file = path.join(w.dir, 'snapshots', r.file);
      assert.equal(fs.statSync(file).mode & 0o077, 0);
      const Database = ttdb.loadDriver();
      const copy = new Database(file);
      assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM submissions').get().n, 3000);
      copy.close();
      const st = s.status();
      assert.equal(st.running, false);
      assert.equal(st.consecutive_failures, 0);
      assert.ok(st.last_ok_at && st.next_attempt_at > st.last_ok_at);
      await s.stop();
    } finally { w.cleanup(); }
  });

  test('the event loop keeps turning while a large snapshot is taken', async () => {
    const w = filled(60000);   // ~35 MiB
    try {
      const s = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath() });
      let last = Date.now();
      let worst = 0;
      const tick = setInterval(() => { const t = Date.now(); worst = Math.max(worst, t - last); last = t; }, 5);
      const r = await s.runNow();
      clearInterval(tick);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.ok(worst < 150, `main thread stalled ${worst} ms during the snapshot (copy took ${r.ms} ms)`);
      await s.stop();
    } finally { w.cleanup(); }
  });

  test('concurrent requests share one run; maybeRun does nothing until the next day', async () => {
    const w = filled(500);
    try {
      let t = Date.UTC(2027, 0, 1);
      const s = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath(), now: () => t });
      const [a, b] = await Promise.all([s.runNow(), s.runNow()]);
      assert.deepEqual(a, b, 'the second caller waited for the same run');
      assert.equal(snapFiles(w.dir).length, 1);
      assert.equal(s.maybeRun(), false, 'not again the same day');
      t += DAY + 1;
      assert.equal(s.maybeRun(), true);
      await s.runNow();
      assert.equal(snapFiles(w.dir).length, 2);
      await s.stop();
    } finally { w.cleanup(); }
  });

  test('retention keeps the newest N; a restart does not re-snapshot at once', async () => {
    const w = filled(100);
    try {
      let t = Date.UTC(2027, 0, 1);
      const mk = () => createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath(), keep: 3, now: () => t });
      let s = mk();
      for (let d = 0; d < 6; d++) { assert.equal((await s.runNow()).ok, true); t += DAY; }
      assert.deepEqual(snapFiles(w.dir), ['timetinker-2027-01-04.db', 'timetinker-2027-01-05.db', 'timetinker-2027-01-06.db']);
      await s.stop();
      t = Date.now();
      s = mk();   // "restart": newest file mtime is now
      assert.equal(s.maybeRun(), false);
      await s.stop();
    } finally { w.cleanup(); }
  });

  test('not enough disk space: refused, earlier snapshots kept, backoff, observable', async () => {
    const w = filled(100);
    try {
      let t = Date.UTC(2027, 0, 1);
      const ok = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath(), now: () => t });
      assert.equal((await ok.runNow()).ok, true);
      await ok.stop();
      t += DAY;
      const s = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath(), now: () => t, minFreeMarginBytes: Number.MAX_SAFE_INTEGER });
      const r = await s.runNow();
      assert.equal(r.ok, false);
      assert.equal(r.code, 'disk_full');
      assert.deepEqual(snapFiles(w.dir), ['timetinker-2027-01-01.db'], 'the known-good snapshot is untouched');
      const st = s.status();
      assert.equal(st.last_error, 'disk_full');
      assert.equal(st.consecutive_failures, 1);
      assert.equal(st.next_attempt_at, t + 30 * 60 * 1000);
      assert.equal(s.maybeRun(), false, 'backing off');
      await s.runNow();
      assert.equal(s.status().next_attempt_at, t + 60 * 60 * 1000, 'backoff doubles');
      await s.stop();
    } finally { w.cleanup(); }
  });

  test('a broken worker or a timeout is a recorded failure, never a crash; leftovers are cleaned', async () => {
    const w = filled(20000);
    try {
      const bad = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: '/nonexistent/driver.js' });
      const r1 = await bad.runNow();
      assert.equal(r1.ok, false);
      assert.ok(['error', 'worker_error', 'vacuum_failed'].includes(r1.code), r1.code);
      await bad.stop();
      const slow = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath(), timeoutMs: 1 });
      const r2 = await slow.runNow();
      assert.equal(r2.code, 'timeout');
      await slow.stop();
      fs.writeFileSync(path.join(w.dir, 'snapshots', '.timetinker-2027-01-01-1-1.db.tmp'), 'half a file');
      const good = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath() });
      assert.equal((await good.runNow()).ok, true);
      await new Promise((r) => setTimeout(r, 200));   // the timed-out worker has been terminated
      assert.deepEqual(fs.readdirSync(path.join(w.dir, 'snapshots')).filter((f) => f.endsWith('.tmp')), []);
      await good.stop();
    } finally { w.cleanup(); }
  });

  test('writes continue while the worker copies (WAL; no lock held on the main connection)', async () => {
    const w = filled(30000);
    try {
      const s = createSnapshotter({ dbPath: path.join(w.dir, ttdb.DB_FILE), dir: w.dir, driverPath: ttdb.driverPath() });
      const p = s.runNow();
      let writes = 0;
      const c = w.db.prepare('SELECT id FROM campaigns').get();
      while (s.status().running && writes < 2000) {
        w.db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_text, kind, text, visibility, consent_public, moderation, receipt_hash, dedupe_hash, created_at)
          VALUES (?, ?, 'ws', 'q', 'message', 'during', 'private', 0, 'pending', ?, 'x', 1)`).run(crypto.randomUUID(), c.id, crypto.randomBytes(32).toString('hex'));
        writes++;
        await new Promise((r) => setImmediate(r));
      }
      const r = await p;
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.ok(writes > 0, 'the main connection kept writing');
      assert.ok(r.counts.submissions >= 30000, 'the copy is a consistent point in time');
      await s.stop();
    } finally { w.cleanup(); }
  });
});
