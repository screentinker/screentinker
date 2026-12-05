'use strict';

/*
 * The first frame of an uploaded video, as a still (the "poster").
 *
 * WHY. A slide plays its clips with <video autoplay>, and until the decoder has the first frame
 * the element is an empty (black) box. On a slow Android stick that is a visible moment on every
 * slide change. With poster= the element shows the clip's own first frame instead, and when the
 * video starts it starts on exactly that picture, so the hand-over is not visible.
 *
 * FRAME 0, ORIGINAL SIZE. Not the dashboard thumbnail: that is taken at second 2 (the picture would
 * jump when the clip starts) and scaled to thumbnail width (blurred on a screen). Each player that
 * caches it scales it to its own screen once, after the download (docs/video-poster.md); the
 * server keeps one size for everyone.
 *
 * THE QUEUE IS THE TABLE (content_video_posters, one row per video): queued -> running -> ready |
 * failed. source_file and source_revision bind the still to the bytes it was taken from, so a
 * replaced video never shows the old picture. One extraction runs at a time.
 *
 * A CACHE, NOT DATA. The file lives in contentDir (stp_*.jpg), is never exported or replicated and
 * is rebuilt from the video when missing. Every way content leaves takes the row with it (a delete
 * trigger, removeFor on delete and replace); the files of rows that are gone go in the orphan
 * sweep at start and every six hours. Without ffmpeg there is no poster and nothing changes.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { db } = require('../db/database');
const config = require('../config');
const { LOCAL_ROWS_SQL, isCopiedWorkspace } = require('./replica-proxy');

const FILE_RE = /^stp_[a-f0-9]{20}_[a-f0-9]{12}\.jpg$/;
const PART_RE = /^stp_[a-f0-9]{20}_[a-f0-9]{12}\.part\.jpg$/;
// Bump when the extraction changes, so existing stills are taken again from the same video.
const EXTRACT_REVISION = 1;
const MAX_ATTEMPTS = 3;
const EXTRACT_TIMEOUT_MS = 30000;
// The boot backfill queues at most this many videos per pass; the rest follow on the next pass.
const BACKFILL_BATCH = 500;

const jobs = new Set();
const running = new Map();   // content_id -> temporary file name
let timer = null;
let timerAt = 0;
let started = false;
let pushFn = null;
let extractFn = null;        // test seam: async ({ src, out }) -> void
let tools = null;            // { ffmpeg: bool } once a conclusive probe said so

// ---------------------------------------------------------------- eligibility and revision

/** Only local, uploaded videos. A remote URL or a YouTube link has no bytes here to read. */
function isEligible(content) {
  return !!content && /^video\//i.test(String(content.mime_type || ''))
    && !!content.filepath && !content.remote_url && !isCopied(content.workspace_id);
}

/*
 * Scale-out (ARCHITECTURE.md, test_replica_never_runs_primary_sweeps): a workspace copied from a
 * primary is the primary's. Its node extracts the poster; a replica never writes rows or files for
 * it, so a replica-attached screen plays that slide without a poster, as before this feature.
 * Each node has its own database and contentDir, so a claim is never contended across nodes.
 */
function isCopied(workspaceId) {
  if (!workspaceId) return false;
  try {
    const ws = db.prepare('SELECT origin_node_id FROM workspaces WHERE id = ?').get(workspaceId);
    return isCopiedWorkspace(ws);
  } catch (_) { return false; }
}

function sourceRevision(content) {
  return Number(content.updated_at || content.created_at || 0) * 100 + EXTRACT_REVISION;
}

function rowFor(contentId) {
  return db.prepare('SELECT * FROM content_video_posters WHERE content_id = ?').get(contentId) || null;
}

function isCurrent(row, content) {
  return !!row && row.source_file === path.basename(content.filepath)
    && Number(row.source_revision) === sourceRevision(content);
}

function removeFile(filename) {
  if (!filename) return;
  const name = path.basename(String(filename));
  if (!FILE_RE.test(name) && !PART_RE.test(name)) return;
  try { fs.unlinkSync(path.join(config.contentDir, name)); } catch (_) { /* already gone */ }
}

function fileExists(name) {
  return !!name && FILE_RE.test(name) && fs.existsSync(path.join(config.contentDir, name));
}

// ---------------------------------------------------------------- queue rows

/**
 * Make sure a current poster exists or is on its way. Cheap when it does (one indexed read), so
 * the payload builder may call it for every slide video it sends. Returns the row's status, or null
 * for content that cannot have one.
 */
function ensure(content) {
  if (!isEligible(content)) return null;
  const current = rowFor(content.id);
  if (isCurrent(current, content)) {
    if (current.status === 'ready' && !fileExists(current.filepath)) {
      // The file went missing (a restored backup, a cleaned disk): take it again.
      db.prepare("UPDATE content_video_posters SET status = 'queued', filepath = NULL, file_size = NULL, attempts = 0, updated_at = strftime('%s','now') WHERE content_id = ?")
        .run(content.id);
      schedule(0);
      return 'queued';
    }
    return current.status;
  }
  if (current) removeFile(current.filepath);
  db.prepare(`INSERT INTO content_video_posters
      (content_id, workspace_id, source_file, source_revision, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'queued', strftime('%s','now'), strftime('%s','now'))
      ON CONFLICT(content_id) DO UPDATE SET workspace_id = excluded.workspace_id,
        source_file = excluded.source_file, source_revision = excluded.source_revision,
        status = 'queued', filepath = NULL, file_size = NULL, error = NULL, attempts = 0,
        created_at = excluded.created_at, updated_at = excluded.updated_at`)
    .run(content.id, content.workspace_id || null, path.basename(content.filepath), sourceRevision(content));
  schedule(0);
  return 'queued';
}

/**
 * For a slide's widget_media list (lib/slide-media.js) from the trusted payload builder: queue the
 * still of every local video in it that has none yet. Never throws.
 */
function ensureForMedia(media) {
  if (!Array.isArray(media)) return;
  let select = null;
  for (const m of media) {
    if (!m || !m.content_id || m.remote_url || m.poster || !/^video\//i.test(String(m.mime_type || ''))) continue;
    try {
      select = select || db.prepare('SELECT id, workspace_id, filepath, mime_type, remote_url, updated_at, created_at FROM content WHERE id = ?');
      const c = select.get(m.content_id);
      if (c) ensure(c);
    } catch (e) { console.warn(`[video-poster] payload queue failed for ${m.content_id}: ${e.message}`); }
  }
}

/** At upload and after a replace: queue the new video's poster. Never throws. */
function onContentIngested(content) {
  try { ensure(content); } catch (e) { console.warn(`[video-poster] queue failed for ${content && content.id}: ${e.message}`); }
}

/**
 * The ready poster of a content row, or null: { filepath, rev }. Only for the video's current
 * bytes and only when the file is really there. `workspaceId` (when given) must own the content,
 * the same rule a slide's own media is held to (routes/widgets.js imageResolverFor).
 */
function posterFor(contentId, workspaceId) {
  if (!contentId) return null;
  let content;
  try {
    content = db.prepare('SELECT id, workspace_id, filepath, mime_type, remote_url, updated_at, created_at FROM content WHERE id = ?').get(contentId);
  } catch (_) { return null; }
  if (!content || !isEligible(content)) return null;
  if (workspaceId !== undefined && (content.workspace_id || null) !== (workspaceId || null)) return null;
  const row = rowFor(content.id);
  if (!row || row.status !== 'ready' || !isCurrent(row, content) || !fileExists(row.filepath)) return null;
  return { filepath: row.filepath, rev: Number(row.updated_at) };
}

/** The URL a slide page names the poster by: the same /uploads/content/ form as its other media. */
function posterUrlFor(contentId, workspaceId) {
  const p = posterFor(contentId, workspaceId);
  return p ? `/uploads/content/${encodeURIComponent(p.filepath)}` : null;
}

/** The poster file for GET /api/content/:id/poster, or null. `rev` (when given) must match. */
function servePath(content, rev = null) {
  if (!content) return null;
  const p = posterFor(content.id);
  if (!p || (rev != null && Number(rev) !== p.rev)) return null;
  const file = path.resolve(config.contentDir, p.filepath);
  return file.startsWith(path.resolve(config.contentDir) + path.sep) ? file : null;
}

// ---------------------------------------------------------------- worker

function schedule(delay = 0) {
  if (!started) return;
  const at = Date.now() + delay;
  if (timer && timerAt <= at) return;
  if (timer) clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(() => {
    timer = null;
    timerAt = 0;
    tick().catch((error) => console.warn(`[video-poster] queue failed: ${error.message}`));
  }, delay);
  if (timer.unref) timer.unref();
}

async function ffmpegAvailable() {
  if (extractFn) return true;
  if (tools && tools.ffmpeg) return true;
  const status = await require('./media-tools').mediaToolStatus();
  if (status.conclusive !== false || status.ffmpeg) tools = { ffmpeg: !!status.ffmpeg };
  return !!status.ffmpeg;
}

/** Take one queued poster, after checking that its video is still the one it was queued for. */
async function tick() {
  if (running.size) return;
  const job = db.prepare(`SELECT p.*, c.filepath AS current_filepath, c.mime_type, c.remote_url, c.workspace_id AS content_workspace_id,
      c.updated_at AS content_updated_at, c.created_at AS content_created_at
    FROM content_video_posters p JOIN content c ON c.id = p.content_id
    WHERE p.status = 'queued' ORDER BY p.created_at, p.content_id LIMIT 1`).get();
  if (!job) return;
  const content = {
    id: job.content_id, filepath: job.current_filepath, mime_type: job.mime_type, remote_url: job.remote_url,
    workspace_id: job.content_workspace_id, updated_at: job.content_updated_at, created_at: job.content_created_at,
  };
  if (!isEligible(content) || !isCurrent(job, content)) {
    db.prepare("DELETE FROM content_video_posters WHERE content_id = ? AND status = 'queued'").run(job.content_id);
    schedule(0);
    return;
  }
  if (!(await ffmpegAvailable())) { schedule(10 * 60 * 1000); return; }
  const claim = db.prepare("UPDATE content_video_posters SET status = 'running', attempts = attempts + 1, updated_at = strftime('%s','now') WHERE content_id = ? AND status = 'queued'")
    .run(job.content_id);
  if (!claim.changes) { schedule(0); return; }
  const entry = {
    contentId: job.content_id,
    sourceFile: job.source_file,
    sourceRevision: Number(job.source_revision),
    attempts: Number(job.attempts) + 1,
    filename: `stp_${crypto.createHash('sha256').update(job.content_id).digest('hex').slice(0, 20)}_${crypto.randomBytes(6).toString('hex')}.jpg`,
  };
  const temporary = entry.filename.replace(/\.jpg$/, '.part.jpg');
  running.set(job.content_id, temporary);
  const promise = runJob(entry, temporary).finally(() => {
    running.delete(job.content_id);
    jobs.delete(promise);
    schedule(0);
  });
  jobs.add(promise);
}

/*
 * ffmpeg reads only the local file (no network protocols), decodes the first frame and writes it
 * as a JPEG at the video's display size: rotation is applied (ffmpeg's default autorotate), and a
 * non-square pixel aspect ratio is turned into square pixels so the still has the shape the video
 * plays at. One thread, so a 4K clip does not take every core of a small server.
 */
function ffmpegArgs(src, out) {
  return [
    '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
    '-protocol_whitelist', 'file,pipe', '-threads', '1',
    '-i', src,
    '-an', '-sn', '-dn', '-frames:v', '1',
    '-vf', "scale='trunc(iw*sar/2)*2':'trunc(ih/2)*2',setsar=1",
    '-q:v', '2', '-f', 'image2', '-update', '1', out,
  ];
}

function runExtract({ src, out }) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ffmpegArgs(src, out), { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    let timedOut = false;
    child.stderr.on('data', (chunk) => { if (error.length < 4000) error += chunk; });
    const timeout = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch (_) { /* gone */ } }, EXTRACT_TIMEOUT_MS);
    child.once('error', (err) => { clearTimeout(timeout); reject(err); });
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (code === 0 && !timedOut) resolve();
      else reject(new Error(timedOut ? 'ffmpeg timed out' : (error.trim().split('\n').pop() || `ffmpeg exit ${code}`)));
    });
  });
}

async function runJob(entry, temporaryName) {
  const output = path.join(config.contentDir, entry.filename);
  const temporary = path.join(config.contentDir, temporaryName);
  try {
    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(entry.contentId);
    if (!content) throw new Error('source content was deleted');
    // The local file, or a copy fetched from the workspace's storage backend (lib/storage).
    const src = await require('./storage/locations').ensureLocalFile(content, 'asset');
    if (!src) throw new Error('the video is not available on this server');
    fs.mkdirSync(config.contentDir, { recursive: true });
    await (extractFn || runExtract)({ src, out: temporary });
    const size = fs.statSync(temporary).size;
    if (size < 1) throw new Error('ffmpeg wrote an empty file');
    fs.renameSync(temporary, output);
    // updated_at is the poster's revision on the players: it must move forward even within a second.
    const result = db.prepare(`UPDATE content_video_posters
        SET status = 'ready', filepath = ?, file_size = ?, error = NULL,
            updated_at = MAX(CAST(strftime('%s','now') AS INTEGER), updated_at + 1)
        WHERE content_id = ? AND status = 'running' AND source_file = ? AND source_revision = ?`)
      .run(entry.filename, size, entry.contentId, entry.sourceFile, entry.sourceRevision);
    if (!result.changes) { removeFile(entry.filename); return; }
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch (_) { /* nothing written */ }
    removeFile(entry.filename);
    // A failure is retried on the next start while attempts remain; a broken file stops there.
    db.prepare("UPDATE content_video_posters SET status = 'failed', error = ?, updated_at = strftime('%s','now') WHERE content_id = ? AND status = 'running'")
      .run(String(error.message || error).slice(0, 300), entry.contentId);
    console.warn(`[video-poster] ${entry.contentId} failed: ${error.message || error}`);
    return;
  }
  pushFor(entry.contentId);
}

/*
 * The screens showing a slide with this video get a fresh payload, so the poster reaches them now
 * rather than on the next edit: the slide's page revision includes the poster's (lib/slide-media.js).
 */
function pushFor(contentId) {
  if (!pushFn) return;
  try {
    const content = db.prepare('SELECT id, workspace_id FROM content WHERE id = ?').get(contentId);
    if (!content || !content.workspace_id) return;
    const { slideContentIds } = require('./slide-media');
    const { devicesPlayingWidget } = require('./devices-playing');
    const ids = new Set();
    const rows = db.prepare('SELECT id, config FROM widgets WHERE workspace_id = ? AND config LIKE ? LIMIT 200')
      .all(content.workspace_id, `%"${content.id}"%`);
    for (const r of rows) {
      let cfg;
      try { cfg = JSON.parse(r.config || '{}'); } catch (_) { continue; }
      if (!slideContentIds(cfg).includes(content.id)) continue;
      for (const d of devicesPlayingWidget(r.id)) ids.add(d);
    }
    if (ids.size) pushFn([...ids]);
  } catch (error) { console.warn(`[video-poster] playlist push failed: ${error.message}`); }
}

// ---------------------------------------------------------------- cleanup and lifecycle

/** Remove the poster file and row of one content row; the video itself is never touched. */
function removeFor(contentId) {
  const row = rowFor(contentId);
  if (row) removeFile(row.filepath);
  db.prepare('DELETE FROM content_video_posters WHERE content_id = ?').run(contentId);
}

/*
 * Rows whose content is gone (the trigger covers most doors; a table rebuild drops triggers until
 * the next boot recreates them), then every stp_ file no row names. A file being written right now
 * is left alone.
 */
function sweepOrphans() {
  try { db.prepare('DELETE FROM content_video_posters WHERE content_id NOT IN (SELECT id FROM content)').run(); } catch (_) { /* */ }
  let names = [];
  try { names = fs.readdirSync(config.contentDir).filter((n) => FILE_RE.test(n) || PART_RE.test(n)); } catch (_) { return 0; }
  if (!names.length) return 0;
  const known = new Set(db.prepare('SELECT filepath FROM content_video_posters WHERE filepath IS NOT NULL').all().map((r) => r.filepath));
  const active = new Set(running.values());
  let removed = 0;
  for (const name of names) {
    if (known.has(name) || active.has(name)) continue;
    try { fs.unlinkSync(path.join(config.contentDir, name)); removed++; } catch (_) { /* best effort */ }
  }
  return removed;
}

/*
 * Videos uploaded before this existed (or while ffmpeg was missing) get a row; failures with
 * attempts left go back in the queue. Bounded per pass, so a large library is healed over a few
 * passes rather than flooding the table at once.
 */
function backfill() {
  let queued = 0;
  try {
    // security-ok(sql-dynamic): only constant text, BACKFILL_BATCH and MAX_ATTEMPTS are module constants and LOCAL_ROWS_SQL is a fixed fragment with a literal alias (lib/replica-proxy.js)
    const rows = db.prepare(`SELECT c.id, c.workspace_id, c.filepath, c.mime_type, c.remote_url, c.updated_at, c.created_at
        FROM content c LEFT JOIN content_video_posters p ON p.content_id = c.id
       WHERE p.content_id IS NULL AND c.mime_type LIKE 'video/%' AND c.filepath IS NOT NULL AND c.filepath != ''
         AND (c.remote_url IS NULL OR c.remote_url = '')
         AND ${LOCAL_ROWS_SQL('c')}
       LIMIT ${BACKFILL_BATCH}`).all();
    for (const c of rows) if (ensure(c) === 'queued') queued++;
    // security-ok(sql-dynamic): only constant text, BACKFILL_BATCH and MAX_ATTEMPTS are module constants and LOCAL_ROWS_SQL is a fixed fragment with a literal alias (lib/replica-proxy.js)
    db.prepare(`UPDATE content_video_posters SET status = 'queued', error = NULL, updated_at = strftime('%s','now')
                 WHERE status = 'failed' AND attempts < ${MAX_ATTEMPTS} AND ${LOCAL_ROWS_SQL('content_video_posters')}`).run();
  } catch (e) { console.warn(`[video-poster] backfill failed: ${e.message}`); }
  schedule(0);
  return queued;
}

function start({ push = null } = {}) {
  if (started) return;
  started = true;
  pushFn = push;
  db.prepare("UPDATE content_video_posters SET status = 'queued' WHERE status = 'running'").run();
  sweepOrphans();
  backfill();
  const interval = setInterval(() => {
    try { sweepOrphans(); backfill(); } catch (error) { console.warn(`[video-poster] sweep failed: ${error.message}`); }
  }, 6 * 60 * 60 * 1000);
  if (interval.unref) interval.unref();
}

function resetForTest({ extract = null } = {}) {
  if (timer) clearTimeout(timer);
  timer = null;
  timerAt = 0;
  started = false;
  pushFn = null;
  extractFn = extract;
  tools = null;
  jobs.clear();
  running.clear();
}

module.exports = {
  FILE_RE, EXTRACT_REVISION, MAX_ATTEMPTS,
  isEligible, ensure, ensureForMedia, onContentIngested, posterFor, posterUrlFor, servePath, ffmpegArgs,
  removeFor, sweepOrphans, backfill, start,
  _resetForTest: resetForTest,
  _tick: tick,
  _drain: () => Promise.all([...jobs]),
  _start: (opts) => { started = true; pushFn = (opts && opts.push) || null; },
};
