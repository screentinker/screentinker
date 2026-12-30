'use strict';

/*
 * WHERE THE REPORTS PAGE IS COMPUTED: a worker thread, never the thread every player talks to.
 *
 * Production, 2026-12-27/28: seven of the eight freezes over 10 s (up to 50.6 s, 152 requests waiting)
 * were GET /api/reports/summary or /api/audience/report running on the main thread. Same rules as
 * lib/freshness-runner.js: a slow or dead worker answers null (the route says 503), never an inline
 * compute, which would be the freeze this prevents. Only a process that cannot run a worker at all (no
 * worker_threads, an in-memory database) computes inline, as it always did.
 *
 * Identical requests in flight share one computation, so pressing refresh does not queue it again.
 */
const path = require('node:path');

const TIMEOUT_MS = 90_000;   // under Cloudflare's 100 s
const RESPAWN_BACKOFF_MS = 30_000;

function createReportRunner({ dbPath, db, logger = console, preferWorker = true, timeoutMs = TIMEOUT_MS, workerFile = path.join(__dirname, 'report-worker.js') } = {}) {
  let wt = null;
  if (preferWorker) { try { wt = require('node:worker_threads'); } catch (_) { /* inline */ } }
  const canWork = !!(wt && dbPath && dbPath !== ':memory:');
  let worker = null, deadUntil = 0, nextId = 1;
  const pending = new Map();   // id -> { resolve, timer }
  const shared = new Map();    // kind + args -> Promise

  function settle(id, value) {
    const p = pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(id);
    if (!pending.size && worker) worker.unref();
    p.resolve(value);
  }
  function tearDown(reason) {
    const w = worker;
    worker = null;
    deadUntil = Date.now() + RESPAWN_BACKOFF_MS;
    if (w) { try { w.terminate(); } catch (_) { /* already gone */ } }
    logger.warn(`[reports] worker stopped (${reason}); restarting it on the next request after ${RESPAWN_BACKOFF_MS / 1000}s`);
    for (const id of [...pending.keys()]) settle(id, null);
  }
  function ensureWorker() {
    if (worker || Date.now() < deadUntil) return worker;
    try {
      const w = new wt.Worker(workerFile, {
        workerData: { dbPath, driverName: require('../db/sqlite-driver').driverName },
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
      w.unref();   // idle, it must never hold the process open
      w.on('message', (m) => {
        if (worker !== w) return;
        if (m && m.fatal) return tearDown(m.reason);
        if (!m) return;
        if (m.error) logger.warn(`[reports] ${m.error}`);
        settle(m.id, m.error ? null : m.result);
      });
      w.on('error', (e) => { if (worker === w) tearDown((e && e.message) || 'error'); });
      w.on('exit', (code) => { if (worker === w) tearDown(`exit ${code}`); });
      worker = w;
    } catch (e) { tearDown((e && e.message) || 'could not start'); }
    return worker;
  }

  function compute(kind, args) {
    if (!canWork) return new Promise((r) => setImmediate(r)).then(() => require('./report-kinds')[kind](db, args));
    const w = ensureWorker();
    if (!w) return Promise.resolve(null);
    const id = nextId++;
    return new Promise((resolve) => {
      // A synchronous query cannot be interrupted: stop the worker, or every later report waits behind it.
      const timer = setTimeout(() => { if (worker === w) tearDown(`${kind} took over ${Math.round(timeoutMs / 1000)}s`); else settle(id, null); }, timeoutMs);
      if (timer.unref) timer.unref();
      pending.set(id, { resolve, timer });
      w.ref();
      try { w.postMessage({ id, kind, args }); } catch (e) { settle(id, null); }
    });
  }

  return {
    get mode() { return canWork ? 'worker' : 'inline'; },
    /** The report, or null when it could not be computed. */
    run(kind, args) {
      const key = `${kind} ${JSON.stringify(args)}`;
      if (!shared.has(key)) shared.set(key, compute(kind, args).finally(() => shared.delete(key)));
      return shared.get(key);
    },
    async stop() { const w = worker; worker = null; if (w) await w.terminate(); for (const id of [...pending.keys()]) settle(id, null); },
  };
}

let _default = null;
function defaultRunner() {
  if (!_default) _default = createReportRunner({ db: require('../db/database').db, dbPath: require('../config').dbPath });
  return _default;
}

module.exports = { createReportRunner, defaultRunner, TIMEOUT_MS };
