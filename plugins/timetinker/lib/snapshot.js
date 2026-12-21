'use strict';

/*
 * Daily local snapshots of timetinker.db, taken OFF the main thread (review finding F4).
 *
 * The controller decides when, the worker (lib/snapshot-worker.js) does the work on its own
 * connection. At most one snapshot runs at a time. A failure backs off (30 min, doubling to 24 h),
 * keeps every earlier snapshot, and is visible in status() (dashboard Settings, and the log).
 * maybeRun() is cheap enough to call on every scheduler tick: it only compares a few numbers.
 */

const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');

const DAY = 24 * 60 * 60 * 1000;
const FINAL_RE = /^timetinker-(\d{4}-\d{2}-\d{2})\.db$/;

function createSnapshotter({ dbPath, dir, driverPath, keep = 7, log = () => {}, now = () => Date.now(),
  timeoutMs = 10 * 60 * 1000, backoffBaseMs = 30 * 60 * 1000, backoffMaxMs = DAY, everyMs = DAY, minFreeMarginBytes = 64 * 1024 * 1024 } = {}) {
  const snapDir = path.join(dir, 'snapshots');
  const st = {
    running: false, started_at: null, last_ok_at: null, last_file: null, last_bytes: null, last_ms: null,
    last_error: null, last_error_at: null, consecutive_failures: 0, next_attempt_at: 0, snapshots: 0,
  };
  let worker = null;
  let timer = null;
  let stopped = false;
  const waiters = [];

  // After a restart, the newest snapshot on disk counts as the last success: no snapshot storm on boot.
  try {
    const files = fs.readdirSync(snapDir).filter((f) => FINAL_RE.test(f)).sort();
    st.snapshots = files.length;
    if (files.length) {
      const newest = files[files.length - 1];
      st.last_file = newest;
      st.last_ok_at = fs.statSync(path.join(snapDir, newest)).mtimeMs;
    }
  } catch { /* no snapshots yet */ }

  function finish(result) {
    st.running = false;
    worker = null;
    if (timer) { clearTimeout(timer); timer = null; }
    const t = now();
    if (result && result.ok) {
      Object.assign(st, { last_ok_at: t, last_file: result.file, last_bytes: result.bytes, last_ms: result.ms, last_error: null, consecutive_failures: 0, next_attempt_at: t + everyMs });
      try { st.snapshots = fs.readdirSync(snapDir).filter((f) => FINAL_RE.test(f)).length; } catch { /* */ }
    } else {
      st.consecutive_failures++;
      st.last_error = (result && result.code) || 'error';
      st.last_error_at = t;
      st.next_attempt_at = t + Math.min(backoffBaseMs * 2 ** (st.consecutive_failures - 1), backoffMaxMs);
      log(`snapshot failed (${st.last_error}${result && result.message ? ': ' + result.message : ''}); next try in ${Math.round((st.next_attempt_at - t) / 60000)} min`);
    }
    while (waiters.length) waiters.shift()(result);
  }

  function runNow() {
    if (stopped) return Promise.resolve({ ok: false, code: 'stopped' });
    if (st.running) return new Promise((r) => waiters.push(r));
    st.running = true;
    st.started_at = now();
    const p = new Promise((r) => waiters.push(r));
    let settled = false;
    const done = (res) => { if (settled) return; settled = true; finish(res); };
    try {
      worker = new Worker(path.join(__dirname, 'snapshot-worker.js'), {
        workerData: { dbPath, snapDir, driverPath, stamp: new Date(now()).toISOString().slice(0, 10), keep, minFreeMarginBytes },
      });
    } catch (e) { done({ ok: false, code: 'worker_unavailable', message: e && e.message }); return p; }
    worker.unref();
    worker.on('message', (m) => done(m));
    worker.on('error', (e) => done({ ok: false, code: 'worker_error', message: e && e.message }));
    worker.on('exit', (code) => done({ ok: false, code: code === 0 ? 'no_result' : 'worker_exit', message: `exit ${code}` }));
    timer = setTimeout(() => { const w = worker; done({ ok: false, code: 'timeout' }); if (w) w.terminate().catch(() => {}); }, timeoutMs);
    if (timer.unref) timer.unref();
    return p;
  }

  /* Called on every scheduler tick: starts a snapshot only when one is due. */
  function maybeRun() {
    const t = now();
    if (stopped || st.running) return false;
    if (t < st.next_attempt_at) return false;
    if (st.last_ok_at != null && t - st.last_ok_at < everyMs) { st.next_attempt_at = st.last_ok_at + everyMs; return false; }
    runNow();
    return true;
  }

  async function stop() {
    stopped = true;
    if (timer) { clearTimeout(timer); timer = null; }
    const w = worker;
    if (w) { try { await w.terminate(); } catch { /* */ } }   // its temp file is removed by the next run
  }

  const status = () => ({ ...st, keep });
  return { maybeRun, runNow, stop, status, snapDir };
}

module.exports = { createSnapshotter };
