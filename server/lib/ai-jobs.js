'use strict';

/*
 * Background AI generation jobs (docs/ai-settings.md "Background generation").
 *
 * ⚠️ WHY. The hosted service runs behind Cloudflare, which ends any request at 100 s with a 524. A
 * layered slide or a slow model takes longer, so the person saw an error page while the server went
 * on to finish (and pay for) a result nobody could receive. With `async: true` a generate-* route
 * answers 202 {job_id} at once and the work runs here; the page polls GET /api/ai/jobs/:id.
 *
 * ⚠️ THE STATUS IS IN THE DATABASE, NOT IN MEMORY. Any process on the same database answers a poll
 * (a replica, which has its own database, forwards job reads to the primary: routes/ai.js). The work
 * itself runs in the process that accepted it, which holds the AbortController.
 *
 * ⚠️ OWNERSHIP. Each job records `node_id` (host and port: stable across restarts of the same
 * server) and `boot_id` (random per process start). At boot, bootSweep() fails this node's
 * unfinished jobs from an EARLIER boot (they cannot be resumed: the upstream calls died with the
 * process) and never touches a job of another node. A node that vanished for good is caught by
 * the heartbeat instead: a running job's updated_at moves every HEARTBEAT_MS, and one that has not
 * moved for STALE_SEC is failed by whoever looks at it next.
 *
 * ⚠️ CANCEL. DELETE /api/ai/jobs/:id marks the row cancelled. The owning process aborts at once when
 * the DELETE lands on it, or at its next heartbeat when it landed on another process. A finished
 * job is never overwritten: every terminal write is `WHERE status IN ('queued','running')`.
 *
 * ⚠️ A CLIENT DISCONNECT DOES NOT CANCEL. The job outlives the request by design.
 *
 * Live build: a job carries ordered PARTS (seq 1, 2, 3...) that a poll reads with ?since=N, and
 * ASSETS (the Designer's generated pictures, which are not library content) that a part or the
 * result refers to as `ai-job-asset:<id>` instead of carrying megabytes of base64 on every poll.
 */

const os = require('os');
const crypto = require('crypto');

const MAX_ACTIVE_PER_WORKSPACE = 2;
const HEARTBEAT_MS = 20000;
const STALE_SEC = 180;
const KEEP_FINISHED_SEC = 3600;      // results are kept an hour after the job ends
const KEEP_ANY_SEC = 24 * 3600;      // and nothing at all is kept past a day
const MAX_PARTS = 120;
const MAX_PART_BYTES = 64 * 1024;
const MAX_RESULT_BYTES = 1024 * 1024;
const MAX_ASSETS = 10;
const MAX_ASSET_BYTES = 12 * 1024 * 1024;
const ACTIVE = ['queued', 'running'];
const ASSET_REF = 'ai-job-asset:';
const ID_RE = /^[a-f0-9]{32}$/;

const BOOT_ID = crypto.randomBytes(8).toString('hex');
const now = () => Math.floor(Date.now() / 1000);
const newId = () => crypto.randomBytes(16).toString('hex');

let nodeIdCache = null;
/** This server's identity for job ownership: host and port, the same across restarts. */
function nodeId() {
  if (!nodeIdCache) {
    let port = '';
    try { port = String(require('../config').port || ''); } catch { /* */ }
    nodeIdCache = `${os.hostname()}:${port}`;
  }
  return nodeIdCache;
}

function db() { return require('../db/database').db; }

/** Jobs this process is running: id -> { controller, assetsByUrl } */
const running = new Map();
let heartbeat = null;

class JobError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

/**
 * Create a queued job, or throw JobError(429) when the workspace already has MAX_ACTIVE_PER_WORKSPACE
 * unfinished. Count and insert in one transaction, so two presses at once cannot both get the last slot.
 */
function create({ workspaceId, userId, kind }) {
  const d = db();
  const id = newId();
  const t = now();
  d.transaction(() => {
    expireStale(d, workspaceId);
    const n = d.prepare(`SELECT COUNT(*) AS n FROM ai_jobs WHERE workspace_id = ? AND status IN ('queued','running')`).get(workspaceId).n;
    if (n >= MAX_ACTIVE_PER_WORKSPACE) {
      throw new JobError(429, `This workspace already has ${MAX_ACTIVE_PER_WORKSPACE} AI generations running. Wait for one to finish, or cancel one, and try again.`, 'too_many_jobs');
    }
    d.prepare(`INSERT INTO ai_jobs (id, workspace_id, user_id, kind, status, node_id, boot_id, progress_json, seq, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, 0, ?, ?)`)
      .run(id, workspaceId, userId || null, kind, nodeId(), BOOT_ID, JSON.stringify({ stage: 'queued' }), t, t);
  })();
  return id;
}

/** Fail unfinished jobs whose heartbeat stopped (their process is gone). One workspace, or all. */
function expireStale(d = db(), workspaceId = null) {
  const cutoff = now() - STALE_SEC;
  const sql = `UPDATE ai_jobs SET status = 'failed', error = 'The server running this generation stopped responding. Try again.',
                 error_code = 'stale', error_status = 400, updated_at = ?
               WHERE status IN ('queued','running') AND updated_at < ?${workspaceId ? ' AND workspace_id = ?' : ''}`;
  const args = workspaceId ? [now(), cutoff, workspaceId] : [now(), cutoff];
  // Never a job this process is running: its heartbeat may simply be due.
  const r = d.prepare(sql + (running.size ? ` AND id NOT IN (${[...running.keys()].map(() => '?').join(',')})` : '')).run(...args, ...running.keys());
  return r.changes;
}

function setProgress(id, progress) {
  try {
    db().prepare(`UPDATE ai_jobs SET progress_json = ?, updated_at = ? WHERE id = ? AND status IN ('queued','running')`)
      .run(JSON.stringify(progress || {}).slice(0, 2000), now(), id);
  } catch (e) { console.warn('[ai-jobs] progress write failed:', e && e.message); }
}

/** Append one part of the live build. Oversized parts and parts past MAX_PARTS are dropped (logged), never fatal. */
function addPart(id, part) {
  const json = JSON.stringify(part);
  if (json.length > MAX_PART_BYTES) { console.warn(`[ai-jobs] part of ${json.length} bytes dropped (job ${id})`); return null; }
  const d = db();
  try {
    return d.transaction(() => {
      const row = d.prepare(`SELECT seq, status FROM ai_jobs WHERE id = ?`).get(id);
      if (!row || !ACTIVE.includes(row.status) || row.seq >= MAX_PARTS) return null;
      const seq = row.seq + 1;
      d.prepare('INSERT INTO ai_job_parts (job_id, seq, part_json, created_at) VALUES (?, ?, ?, ?)').run(id, seq, json, now());
      d.prepare('UPDATE ai_jobs SET seq = ?, updated_at = ? WHERE id = ?').run(seq, now(), id);
      return seq;
    })();
  } catch (e) { console.warn('[ai-jobs] part write failed:', e && e.message); return null; }
}

/** Store a data: URL as an asset of the job; returns `ai-job-asset:<id>`, or null when refused. */
function addAsset(id, dataUrl) {
  const local = running.get(id);
  if (local && local.assetsByUrl.has(dataUrl)) return local.assetsByUrl.get(dataUrl);
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,/.exec(String(dataUrl || ''));
  if (!m) return null;
  const bytes = Buffer.from(dataUrl.slice(m[0].length), 'base64');
  if (!bytes.length || bytes.length > MAX_ASSET_BYTES) return null;
  const d = db();
  const n = d.prepare('SELECT COUNT(*) AS n FROM ai_job_assets WHERE job_id = ?').get(id).n;
  if (n >= MAX_ASSETS) return null;
  const aid = newId();
  d.prepare('INSERT INTO ai_job_assets (id, job_id, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?)').run(aid, id, m[1], bytes, now());
  const ref = ASSET_REF + aid;
  if (local) local.assetsByUrl.set(dataUrl, ref);
  return ref;
}

/** Replace every data:image URL in `value` (deeply) with an asset reference. */
function extractAssets(id, value) {
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') && value.length > 256) return addAsset(id, value) || null;
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => extractAssets(id, v));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = extractAssets(id, v);
    return out;
  }
  return value;
}

/** Replace asset references of THIS job with data: URLs again (the shape the synchronous route answers). */
function inlineAssets(jobId, value, cache = new Map()) {
  if (typeof value === 'string') {
    if (!value.startsWith(ASSET_REF)) return value;
    const aid = value.slice(ASSET_REF.length);
    if (!ID_RE.test(aid)) return value;
    if (!cache.has(aid)) {
      const a = db().prepare('SELECT mime, bytes FROM ai_job_assets WHERE id = ? AND job_id = ?').get(aid, jobId);
      cache.set(aid, a ? `data:${a.mime};base64,${Buffer.from(a.bytes).toString('base64')}` : null);
    }
    return cache.get(aid) || value;
  }
  if (Array.isArray(value)) return value.map((v) => inlineAssets(jobId, v, cache));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = inlineAssets(jobId, v, cache);
    return out;
  }
  return value;
}

/*
 * The one terminal write. Fixed SQL: a column left out of `f` keeps its value. Only a job that is
 * still queued or running is changed, so a cancel never overwrites done and done never overwrites a cancel.
 */
function finish(id, f) {
  return db().prepare(`UPDATE ai_jobs SET status = ?, result_json = COALESCE(?, result_json), progress_json = COALESCE(?, progress_json),
                         error = ?, error_code = ?, error_status = ?, updated_at = ?
                       WHERE id = ? AND status IN ('queued','running')`)
    .run(f.status, f.result_json || null, f.progress_json || null, f.error || null, f.error_code || null, f.error_status || null, now(), id).changes;
}

function ensureHeartbeat() {
  if (heartbeat) return;
  heartbeat = setInterval(() => {
    if (!running.size) { clearInterval(heartbeat); heartbeat = null; return; }
    const d = db();
    for (const [id, local] of running) {
      try {
        const row = d.prepare('SELECT status FROM ai_jobs WHERE id = ?').get(id);
        // Cancelled through another process, or deleted: stop the work here.
        if (!row || !ACTIVE.includes(row.status)) { local.controller.abort(); continue; }
        d.prepare('UPDATE ai_jobs SET updated_at = ? WHERE id = ?').run(now(), id);
      } catch (e) { console.warn('[ai-jobs] heartbeat failed:', e && e.message); }
    }
  }, HEARTBEAT_MS);
  if (heartbeat.unref) heartbeat.unref();
}

/**
 * Run `work` for job `id` in this process. `work({ signal, progress, part, asset })` resolves to
 * `{ status, body }` (status 200: the result) or `{ aborted: true }`. Never throws.
 */
async function run(id, work) {
  const controller = new AbortController();
  running.set(id, { controller, assetsByUrl: new Map() });
  ensureHeartbeat();
  db().prepare(`UPDATE ai_jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'`).run(now(), id);
  const ctx = {
    signal: controller.signal,
    progress: (p) => setProgress(id, p),
    part: (p) => addPart(id, p),
    asset: (dataUrl) => addAsset(id, dataUrl),
  };
  try {
    let out;
    try { out = await work(ctx); } catch (e) {
      console.error(`[ai-jobs] job ${id} threw:`, e && e.message);
      out = { status: 500, body: { error: 'The generation failed unexpectedly.' } };
    }
    if (controller.signal.aborted || (out && out.aborted)) {
      finish(id, { status: 'cancelled', error: 'Cancelled.', error_code: 'cancelled', error_status: 499 });
      return;
    }
    const status = (out && out.status) || 200;
    const body = (out && out.body) || {};
    if (status >= 200 && status < 300) {
      const json = JSON.stringify(extractAssets(id, body));
      if (json.length > MAX_RESULT_BYTES) {
        finish(id, { status: 'failed', error: 'The result was too large to keep. Try a simpler prompt.', error_code: 'result_too_large', error_status: 400 });
        return;
      }
      finish(id, { status: 'done', result_json: json, progress_json: JSON.stringify({ stage: 'done' }) });
    } else {
      finish(id, {
        status: 'failed',
        error: String(body.error || 'The generation failed.').slice(0, 500),
        error_code: body.code ? String(body.code).slice(0, 64) : null,
        error_status: status,
      });
    }
  } catch (e) {
    console.error(`[ai-jobs] job ${id} could not be finished:`, e && e.message);
  } finally {
    running.delete(id);
  }
}

/** A job row of THIS workspace, or null (another workspace's job is indistinguishable from none). */
function getRow(id, workspaceId) {
  if (!ID_RE.test(String(id || ''))) return null;
  const row = db().prepare('SELECT * FROM ai_jobs WHERE id = ? AND workspace_id = ?').get(id, workspaceId);
  if (row && ACTIVE.includes(row.status) && !running.has(id) && row.updated_at < now() - STALE_SEC) {
    expireStale(db(), workspaceId);
    return db().prepare('SELECT * FROM ai_jobs WHERE id = ? AND workspace_id = ?').get(id, workspaceId);
  }
  return row || null;
}

/** What GET /api/ai/jobs/:id answers. */
function view(row, since = 0) {
  const s = Math.max(0, Math.floor(Number(since) || 0));
  const parts = db().prepare('SELECT seq, part_json FROM ai_job_parts WHERE job_id = ? AND seq > ? ORDER BY seq').all(row.id, s)
    .map((p) => { try { return { seq: p.seq, ...JSON.parse(p.part_json) }; } catch { return null; } })
    .filter(Boolean);
  let progress = null;
  try { progress = row.progress_json ? JSON.parse(row.progress_json) : null; } catch { /* */ }
  const out = { id: row.id, kind: row.kind, status: row.status, progress, seq: row.seq, parts, created_at: row.created_at, updated_at: row.updated_at };
  if (row.status === 'done') {
    try { out.result = inlineAssets(row.id, JSON.parse(row.result_json || 'null')); } catch { out.result = null; }
  }
  if (row.status === 'failed' || row.status === 'cancelled') {
    out.error = row.error || null;
    if (row.error_code) out.code = row.error_code;
    if (row.error_status) out.error_status = row.error_status;
  }
  return out;
}

/** One asset of one job of this workspace, or null. */
function getAsset(jobId, assetId, workspaceId) {
  if (!ID_RE.test(String(jobId || '')) || !ID_RE.test(String(assetId || ''))) return null;
  return db().prepare(`SELECT a.mime, a.bytes FROM ai_job_assets a JOIN ai_jobs j ON j.id = a.job_id
                        WHERE a.id = ? AND a.job_id = ? AND j.workspace_id = ?`).get(assetId, jobId, workspaceId) || null;
}

/** Cancel a job of this workspace. Returns the row after, or null when there is no such job. */
function cancel(id, workspaceId) {
  const row = getRow(id, workspaceId);
  if (!row) return null;
  if (ACTIVE.includes(row.status)) {
    finish(id, { status: 'cancelled', error: 'Cancelled.', error_code: 'cancelled', error_status: 499 });
    const local = running.get(id);
    if (local) local.controller.abort();
  }
  return getRow(id, workspaceId);
}

/**
 * Boot: this node's unfinished jobs from an earlier boot cannot be resumed (the process that ran
 * them is gone). Another node's jobs are left alone.
 */
function bootSweep() {
  try {
    const r = db().prepare(`UPDATE ai_jobs SET status = 'failed', error = 'The server restarted before this generation finished. Try again.',
                              error_code = 'server_restarted', error_status = 400, updated_at = ?
                            WHERE node_id = ? AND boot_id != ? AND status IN ('queued','running')`).run(now(), nodeId(), BOOT_ID);
    if (r.changes) console.warn(`[ai-jobs] marked ${r.changes} unfinished AI job(s) from before the restart as failed`);
    return r.changes;
  } catch (e) { console.error('[ai-jobs] boot sweep failed:', e && e.message); return 0; }
}

/** Housekeeping: stale jobs failed, finished jobs over an hour old and anything over a day deleted. */
function prune() {
  const d = db();
  try {
    const stale = expireStale(d);
    const t = now();
    const ids = d.prepare(`SELECT id FROM ai_jobs WHERE (status NOT IN ('queued','running') AND updated_at < ?) OR created_at < ?`)
      .all(t - KEEP_FINISHED_SEC, t - KEEP_ANY_SEC).map((r) => r.id).filter((id) => !running.has(id));
    d.transaction(() => {
      for (const id of ids) {
        d.prepare('DELETE FROM ai_job_parts WHERE job_id = ?').run(id);
        d.prepare('DELETE FROM ai_job_assets WHERE job_id = ?').run(id);
        d.prepare('DELETE FROM ai_jobs WHERE id = ?').run(id);
      }
    })();
    return { stale, deleted: ids.length };
  } catch (e) { console.error('[ai-jobs] prune failed:', e && e.message); return { stale: 0, deleted: 0 }; }
}

module.exports = {
  MAX_ACTIVE_PER_WORKSPACE, HEARTBEAT_MS, STALE_SEC, KEEP_FINISHED_SEC, KEEP_ANY_SEC,
  MAX_PARTS, MAX_PART_BYTES, MAX_RESULT_BYTES, MAX_ASSETS, MAX_ASSET_BYTES, ASSET_REF,
  JobError, nodeId, bootId: () => BOOT_ID,
  create, run, getRow, view, getAsset, cancel, bootSweep, prune, expireStale, addPart, addAsset,
  isRunningHere: (id) => running.has(id),
};
