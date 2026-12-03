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
 * ⚠️ OWNERSHIP. Each job records `node_id` and `boot_id` (random per process start). node_id is
 * AI_NODE_ID, or an id generated once into <aiJobsDir>/node-id, so a container that restarts on
 * the same data volume is the same node. At boot, bootSweep() fails this node's unfinished jobs
 * from an EARLIER boot (the upstream calls died with the process) and never touches a job of
 * another node. A node that vanished for good is caught by the heartbeat instead: a running job's
 * updated_at moves every HEARTBEAT_MS, and one that has not moved for STALE_SEC is failed by
 * whoever looks at it next. Two processes sharing one DATA_DIR need distinct AI_NODE_ID values.
 *
 * ⚠️ CANCEL. DELETE /api/ai/jobs/:id marks the row cancelled. The owning process aborts at once when
 * the DELETE lands on it, or at its next heartbeat when it landed on another process. A finished
 * job is never overwritten: every terminal write is `WHERE status IN ('queued','running')`.
 *
 * ⚠️ A CLIENT DISCONNECT DOES NOT CANCEL, BUT NOBODY POLLING DOES. The job outlives the request by
 * design, so a closed tab, a reload or a workspace switch would otherwise leave it running and
 * paying for pictures nobody receives. Every poll stamps last_polled_at; a design or slide job that
 * nobody has polled for UNPOLLED_SEC is cancelled by its owner's heartbeat. Layered jobs are exempt:
 * their pictures land in the content library, which is worth finishing for.
 *
 * Live build: a job carries ordered PARTS (seq 1, 2, 3...) that a poll reads with ?since=N, and
 * ASSETS (the Designer's generated pictures, which are not library content) that a part or the
 * result refers to as `ai-job-asset:<id>`; the page fetches each one once. Asset bytes are FILES
 * under config.aiJobsDir/jobs/<job_id>/<asset_id>.<ext>, never in the database; only their metadata is.
 */

const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ACTIVE_PER_WORKSPACE = 2;
const HEARTBEAT_MS = 10000;
const STALE_SEC = 180;
/*
 * 150 s, not less: pagehide already cancels on close, reload and navigation (frontend
 * components/ai-live-build.js), so this only has to catch a crashed or lost tab, and iOS suspends a
 * hidden page without pagehide (it comes back and polls again well within this).
 */
const UNPOLLED_SEC = 150;
const CANCEL_WHEN_UNPOLLED = ['design', 'slide'];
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
const EXT_OF = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' });

const BOOT_ID = crypto.randomBytes(8).toString('hex');
const now = () => Math.floor(Date.now() / 1000);
const newId = () => crypto.randomBytes(16).toString('hex');

function db() { return require('../db/database').db; }
function baseDir() { return require('../config').aiJobsDir; }
// Job folders live in a fixed subfolder, so the orphan sweep (which deletes unknown 32-hex folders)
// can never reach anything else, even if AI_JOBS_DIR is pointed at a folder shared with other files.
function jobsDir() { return path.join(baseDir(), 'jobs'); }

/*
 * ⚠️ PATHS ARE BUILT FROM SERVER-MADE IDS ONLY, and checked again here: 32 lowercase hex for the job
 * and the asset, an extension from EXT_OF. Nothing from a request reaches the filesystem otherwise.
 */
// And contained: the resolved path must sit inside jobs/, whatever the ids turned out to be.
function insideJobs(p) {
  const root = path.resolve(jobsDir());
  const full = path.resolve(p);
  if (!full.startsWith(root + path.sep)) throw new Error('path outside the AI job folder');
  return full;
}
function jobDirOf(jobId) {
  if (!ID_RE.test(String(jobId || ''))) throw new Error('bad job id');
  return insideJobs(path.join(jobsDir(), String(jobId)));
}
function assetPathOf(jobId, assetId, ext) {
  if (!ID_RE.test(String(assetId || '')) || !Object.values(EXT_OF).includes(ext)) throw new Error('bad asset id');
  return insideJobs(path.join(jobDirOf(jobId), `${assetId}.${ext}`));
}
function removeJobFiles(jobId) {
  try { fs.rmSync(jobDirOf(jobId), { recursive: true, force: true }); } catch (e) { console.warn('[ai-jobs] could not remove job files:', e && e.message); }
}

let nodeIdCache = null;
/**
 * This server's identity for job ownership: AI_NODE_ID, or an id generated once and kept in
 * <aiJobsDir>/node-id, so the same server after a restart (a container on the same volume included)
 * is the same node. Host and port only if that file cannot be written.
 */
function nodeId() {
  if (nodeIdCache) return nodeIdCache;
  const env = String(process.env.AI_NODE_ID || '').trim();
  if (/^[A-Za-z0-9._:-]{1,100}$/.test(env)) return (nodeIdCache = env);
  try {
    const file = path.join(baseDir(), 'node-id');
    fs.mkdirSync(baseDir(), { recursive: true });
    try {
      // 'wx': two processes starting together cannot both write; the loser reads the winner's id.
      fs.writeFileSync(file, `node-${crypto.randomBytes(12).toString('hex')}\n`, { flag: 'wx' });
    } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const id = fs.readFileSync(file, 'utf8').trim();
    if (/^[A-Za-z0-9._:-]{1,100}$/.test(id)) return (nodeIdCache = id);
  } catch (e) { console.warn('[ai-jobs] node id file unavailable, using host and port:', e && e.message); }
  let port = '';
  try { port = String(require('../config').port || ''); } catch { /* */ }
  return (nodeIdCache = `${os.hostname()}:${port}`);
}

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
    d.prepare(`INSERT INTO ai_jobs (id, workspace_id, user_id, kind, status, node_id, boot_id, progress_json, seq, created_at, updated_at, last_polled_at)
               VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, 0, ?, ?, ?)`)
      .run(id, workspaceId, userId || null, kind, nodeId(), BOOT_ID, JSON.stringify({ stage: 'queued' }), t, t, t);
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

/** Why a picture could not be stored, in words the person can act on (the cause, not a guess). */
function refusalMessage(code, err) {
  const mb = Math.round(MAX_ASSET_BYTES / 1048576);
  switch (code) {
    case 'too_large': return `A generated picture is over ${mb} MB and could not be kept. Try again, or use a smaller image size.`;
    case 'too_many': return `More than ${MAX_ASSETS} generated pictures; the rest could not be kept. Ask for fewer pictures.`;
    case 'not_image': return 'The image endpoint answered with something that is not a picture.';
    case 'disk_full': return 'A generated picture could not be saved: the server\'s disk is full. Ask the server administrator to free some space.';
    case 'no_access': return 'A generated picture could not be saved: the server cannot write to its AI job folder (AI_JOBS_DIR). Ask the server administrator to check its permissions.';
    case 'write_failed': return `A generated picture could not be saved on the server (${(err && err.code) || 'write error'}).`;
    default: return 'A generated picture could not be kept.';
  }
}

/**
 * Store a data: URL as an asset FILE of the job: { ref: 'ai-job-asset:<id>' }, or
 * { error, code } saying why not (not an image, over MAX_ASSET_BYTES, past MAX_ASSETS, a disk error,
 * or the job is no longer running).
 */
function storeAsset(id, dataUrl) {
  const local = running.get(id);
  if (local && local.assetsByUrl.has(dataUrl)) return { ref: local.assetsByUrl.get(dataUrl) };
  const refuse = (code, err) => {
    const out = { error: refusalMessage(code, err), code };
    if (local) local.lastAssetError = out;
    return out;
  };
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,/.exec(String(dataUrl || ''));
  if (!m) return refuse('not_image');
  const bytes = Buffer.from(dataUrl.slice(m[0].length), 'base64');
  if (!bytes.length) return refuse('not_image');
  if (bytes.length > MAX_ASSET_BYTES) return refuse('too_large');
  const d = db();
  const job = d.prepare('SELECT status FROM ai_jobs WHERE id = ?').get(id);
  if (!job || !ACTIVE.includes(job.status)) return refuse('not_running');
  const n = d.prepare('SELECT COUNT(*) AS n FROM ai_job_assets WHERE job_id = ?').get(id).n;
  if (n >= MAX_ASSETS) return refuse('too_many');
  const aid = newId();
  const ext = EXT_OF[m[1]];
  try {
    fs.mkdirSync(jobDirOf(id), { recursive: true });
    fs.writeFileSync(assetPathOf(id, aid, ext), bytes);
    d.prepare('INSERT INTO ai_job_assets (id, job_id, mime, ext, size, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(aid, id, m[1], ext, bytes.length, now());
  } catch (e) {
    console.warn('[ai-jobs] asset write failed:', e && e.message);
    try { fs.rmSync(assetPathOf(id, aid, ext), { force: true }); } catch { /* */ }
    const c = e && e.code;
    return refuse(c === 'ENOSPC' || c === 'EDQUOT' ? 'disk_full' : (c === 'EACCES' || c === 'EPERM' || c === 'EROFS' ? 'no_access' : 'write_failed'), e);
  }
  const ref = ASSET_REF + aid;
  if (local) local.assetsByUrl.set(dataUrl, ref);
  return { ref };
}

/** storeAsset, as the reference or null (the shape job.asset() hands the routes). */
function addAsset(id, dataUrl) {
  return storeAsset(id, dataUrl).ref || null;
}

/** Why the last picture of a job running here could not be stored ({ error, code }), or null. */
function lastAssetError(id) {
  const local = running.get(id);
  return (local && local.lastAssetError) || null;
}

class AssetRefused extends Error {}

/**
 * Replace every data:image URL in `value` (deeply) with an asset reference. A picture that cannot be
 * stored is NOT dropped quietly (the synchronous answer would have had it): it throws AssetRefused
 * and the job fails with that reason.
 */
function extractAssets(id, value) {
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') && value.length > 256) {
      const r = storeAsset(id, value);
      if (!r.ref) throw new AssetRefused(r.error);
      return r.ref;
    }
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

/** Drop a job's pictures (files and rows): a cancelled job's result will never be read. */
function dropAssets(id) {
  try { db().prepare('DELETE FROM ai_job_assets WHERE job_id = ?').run(id); } catch (e) { console.warn('[ai-jobs] asset rows not removed:', e && e.message); }
  removeJobFiles(id);
}

const ABANDONED = { status: 'cancelled', error: 'Cancelled: nobody was waiting for the result any more.', error_code: 'abandoned', error_status: 499 };

function beat() {
  if (!running.size) { clearInterval(heartbeat); heartbeat = null; return; }
  const d = db();
  for (const [id, local] of running) {
    try {
      const row = d.prepare('SELECT status, kind, last_polled_at FROM ai_jobs WHERE id = ?').get(id);
      // Cancelled through another process, or deleted: stop the work here.
      if (!row || !ACTIVE.includes(row.status)) { local.controller.abort(); continue; }
      // Nobody is polling a design or a slide any more (tab closed, reloaded, switched away): stop paying for it.
      if (CANCEL_WHEN_UNPOLLED.includes(row.kind) && (row.last_polled_at || 0) < now() - UNPOLLED_SEC) {
        finish(id, ABANDONED);
        local.controller.abort();
        continue;
      }
      d.prepare('UPDATE ai_jobs SET updated_at = ? WHERE id = ?').run(now(), id);
    } catch (e) { console.warn('[ai-jobs] heartbeat failed:', e && e.message); }
  }
}

function ensureHeartbeat() {
  if (heartbeat) return;
  heartbeat = setInterval(beat, HEARTBEAT_MS);
  if (heartbeat.unref) heartbeat.unref();
}

/** Best effort: whatever went wrong, the job must not sit "running" until the stale sweep. */
function failNow(id, message, code) {
  try { finish(id, { status: 'failed', error: message, error_code: code, error_status: 400 }); }
  catch (e) { console.error(`[ai-jobs] job ${id} could not even be marked failed:`, e && e.message); }
}

/**
 * Run `work` for job `id` in this process. `work({ signal, progress, part, asset })` resolves to
 * `{ status, body }` (status 200: the result) or `{ aborted: true }`. Never throws, never rejects:
 * dispatch() runs it detached, and an unhandled rejection would end the server.
 */
async function run(id, work) {
  const controller = new AbortController();
  try {
    running.set(id, { controller, assetsByUrl: new Map() });
    ensureHeartbeat();
    db().prepare(`UPDATE ai_jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'`).run(now(), id);
    const ctx = {
      isJob: true,
      signal: controller.signal,
      progress: (p) => setProgress(id, p),
      part: (p) => addPart(id, p),
      asset: (dataUrl) => addAsset(id, dataUrl),
      assetError: () => lastAssetError(id),
    };
    let out;
    try { out = await work(ctx); } catch (e) {
      console.error(`[ai-jobs] job ${id} threw:`, e && e.message);
      out = { status: 500, body: { error: 'The generation failed unexpectedly.' } };
    }
    if (controller.signal.aborted || (out && out.aborted)) {
      finish(id, { status: 'cancelled', error: 'Cancelled.', error_code: 'cancelled', error_status: 499 });
      dropAssets(id);
      return;
    }
    const status = (out && out.status) || 200;
    const body = (out && out.body) || {};
    if (status >= 200 && status < 300) {
      let json;
      try { json = JSON.stringify(extractAssets(id, body)); } catch (e) {
        if (!(e instanceof AssetRefused)) throw e;
        failNow(id, e.message, 'asset_refused');
        return;
      }
      if (json.length > MAX_RESULT_BYTES) {
        failNow(id, 'The result was too large to keep. Try a simpler prompt.', 'result_too_large');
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
    console.error(`[ai-jobs] job ${id} could not be run to the end:`, e && e.message);
    failNow(id, 'The generation failed unexpectedly.', 'internal');
    controller.abort();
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

/** Someone is still waiting for this job (a poll or an asset fetch). */
function touchPolled(id) {
  try { db().prepare(`UPDATE ai_jobs SET last_polled_at = ? WHERE id = ? AND status IN ('queued','running')`).run(now(), id); }
  catch (e) { console.warn('[ai-jobs] poll stamp failed:', e && e.message); }
}

/**
 * What GET /api/ai/jobs/:id answers. A done job's `result` keeps its pictures as
 * `ai-job-asset:<id>` references (each fetched once from /assets/:id), never base64 on every poll.
 */
function view(row, since = 0) {
  const s = Math.max(0, Math.floor(Number(since) || 0));
  const parts = db().prepare('SELECT seq, part_json FROM ai_job_parts WHERE job_id = ? AND seq > ? ORDER BY seq').all(row.id, s)
    .map((p) => { try { return { seq: p.seq, ...JSON.parse(p.part_json) }; } catch { return null; } })
    .filter(Boolean);
  let progress = null;
  try { progress = row.progress_json ? JSON.parse(row.progress_json) : null; } catch { /* */ }
  const out = { id: row.id, kind: row.kind, status: row.status, progress, seq: row.seq, parts, created_at: row.created_at, updated_at: row.updated_at };
  if (row.status === 'done') {
    try { out.result = JSON.parse(row.result_json || 'null'); } catch { out.result = null; }
  }
  if (row.status === 'failed' || row.status === 'cancelled') {
    out.error = row.error || null;
    if (row.error_code) out.code = row.error_code;
    if (row.error_status) out.error_status = row.error_status;
  }
  return out;
}

/** One asset of one job of this workspace: { mime, file } or null. Ids are validated before any path is built. */
function getAsset(jobId, assetId, workspaceId) {
  if (!ID_RE.test(String(jobId || '')) || !ID_RE.test(String(assetId || ''))) return null;
  const a = db().prepare(`SELECT a.id, a.job_id, a.mime, a.ext FROM ai_job_assets a JOIN ai_jobs j ON j.id = a.job_id
                           WHERE a.id = ? AND a.job_id = ? AND j.workspace_id = ?`).get(assetId, jobId, workspaceId);
  if (!a) return null;
  // The path is built from the stored row's ids, not the request's.
  try { return { mime: a.mime, file: assetPathOf(a.job_id, a.id, a.ext) }; } catch { return null; }
}

/** Cancel a job of this workspace. Returns the row after, or null when there is no such job. */
function cancel(id, workspaceId) {
  const row = getRow(id, workspaceId);
  if (!row) return null;
  if (ACTIVE.includes(row.status)) {
    finish(id, { status: 'cancelled', error: 'Cancelled.', error_code: 'cancelled', error_status: 499 });
    const local = running.get(id);
    if (local) local.controller.abort();
    dropAssets(row.id); // the stored id, not the request's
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

/**
 * Housekeeping: stale jobs failed; finished jobs over an hour old and anything over a day deleted
 * with their parts, asset rows and files; and any job folder whose job no longer exists (a deleted
 * workspace's, say) removed.
 */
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
    for (const id of ids) if (ID_RE.test(id)) removeJobFiles(id);
    let orphans = 0;
    let names = [];
    try { names = fs.readdirSync(jobsDir()); } catch { /* no folder yet */ }
    for (const name of names) {
      if (!ID_RE.test(name) || running.has(name)) continue;
      if (!d.prepare('SELECT 1 FROM ai_jobs WHERE id = ?').get(name)) { removeJobFiles(name); orphans++; }
    }
    return { stale, deleted: ids.length, orphans };
  } catch (e) { console.error('[ai-jobs] prune failed:', e && e.message); return { stale: 0, deleted: 0, orphans: 0 }; }
}

module.exports = {
  MAX_ACTIVE_PER_WORKSPACE, HEARTBEAT_MS, STALE_SEC, UNPOLLED_SEC, CANCEL_WHEN_UNPOLLED, KEEP_FINISHED_SEC, KEEP_ANY_SEC,
  MAX_PARTS, MAX_PART_BYTES, MAX_RESULT_BYTES, MAX_ASSETS, MAX_ASSET_BYTES, ASSET_REF,
  JobError, nodeId, bootId: () => BOOT_ID, jobDirOf,
  create, run, getRow, view, getAsset, cancel, touchPolled, bootSweep, prune, expireStale, addPart, addAsset, storeAsset, refusalMessage,
  isRunningHere: (id) => running.has(id),
  _beat: beat,
};
