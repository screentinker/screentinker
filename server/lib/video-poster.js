'use strict';

/*
 * The first frame of an uploaded video, as a still (the "poster").
 *
 * WHY. A slide plays its clips with <video autoplay>, and until the decoder has the first frame
 * the element is an empty (black) box. On a slow Android stick that is a visible moment on every
 * slide change. With poster= the element shows the clip's own first frame instead, and when the
 * video starts it starts on exactly that picture, so the hand-over is not visible.
 *
 * FRAME 0, SCREEN SIZE. Not the dashboard thumbnail: that is taken at second 2 (the picture would
 * jump when the clip starts) and scaled to thumbnail width (blurred on a screen). The still keeps
 * the video's size up to 1920 on the long side. Android and native scale it to their own screen
 * once, after the download (docs/video-poster.md); the server keeps one size for everyone.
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
// 2: the long side is capped at POSTER_MAX_SIDE, and only container formats are read.
const EXTRACT_REVISION = 2;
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
  seen.delete(name);
  try { fs.unlinkSync(path.join(config.contentDir, name)); } catch (_) { /* already gone */ }
}

/*
 * Is the still on disk? Asked for every slide video on every payload build and slide render, so a
 * file seen there is trusted for SEEN_TTL_MS: an uploads dir on a network share (SMB) would block
 * the event loop on a stat each time. removeFile forgets it at once; a file that vanished some
 * other way is noticed within the minute, and until then GET answers 404 when it sends the file.
 */
const SEEN_TTL_MS = 60 * 1000;
const SEEN_MAX = 5000;
const seen = new Map();   // file name -> when it was last seen on disk
function fileExists(name) {
  if (!name || !FILE_RE.test(name)) return false;
  const at = seen.get(name);
  if (at && Date.now() - at < SEEN_TTL_MS) return true;
  const ok = fs.existsSync(path.join(config.contentDir, name));
  if (!ok) seen.delete(name);
  else {
    if (seen.size >= SEEN_MAX) seen.clear();
    seen.set(name, Date.now());
  }
  return ok;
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

/*
 * The slide widgets of the video's workspace that show it. Only slides ever show a still, so the
 * upload hook and the backfill leave every other video alone: no CPU, disk or storage-backend
 * download for stills nothing would show. The LIKE only narrows the rows; slideContentIds decides.
 * Slide-kind templates and anything this misses are queued on demand by the payload builder
 * (ensureForMedia).
 */
function slideWidgetsUsing(content) {
  if (!content || !content.id || !content.workspace_id) return [];
  const { slideContentIds } = require('./slide-media');
  const rows = db.prepare("SELECT id, config FROM widgets WHERE workspace_id = ? AND widget_type = 'slide' AND config LIKE ? LIMIT 200")
    .all(content.workspace_id, `%"${content.id}"%`);
  return rows.filter((r) => {
    try { return slideContentIds(JSON.parse(r.config || '{}')).includes(content.id); } catch (_) { return false; }
  });
}

/** After a replace (and at upload): queue the video's poster when a slide shows it. Never throws. */
function onContentIngested(content) {
  try {
    if (isEligible(content) && slideWidgetsUsing(content).length) ensure(content);
  } catch (e) { console.warn(`[video-poster] queue failed for ${content && content.id}: ${e.message}`); }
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
 * ffmpeg reads only the local file (no network protocols) and only as a video container: the
 * demuxer list keeps an upload from being parsed as an HLS or concat manifest that names other
 * files (the same rule as stream-audio.js LOCAL_IN). It decodes the first frame and writes it as a
 * JPEG at the video's display shape: rotation is applied (ffmpeg's default autorotate), and a
 * non-square pixel aspect ratio is turned into square pixels. The long side is capped at
 * POSTER_MAX_SIDE, so an older TV that shows the still next to the video never decodes a 4K JPEG.
 * One thread, so a 4K clip does not take every core of a small server.
 */
const POSTER_MAX_SIDE = 1920;
const VIDEO_FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,asf,flv,ogg';
function ffmpegArgs(src, out) {
  const fit = `min(1,${POSTER_MAX_SIDE}/max(iw*sar,ih))`;
  return [
    '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
    '-protocol_whitelist', 'file,pipe', '-format_whitelist', VIDEO_FORMATS, '-threads', '1',
    '-i', src,
    '-an', '-sn', '-dn', '-frames:v', '1',
    '-vf', `scale='trunc(iw*sar*${fit}/2)*2':'trunc(ih*${fit}/2)*2',setsar=1`,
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
    const { devicesPlayingWidget } = require('./devices-playing');
    const ids = new Set();
    for (const r of slideWidgetsUsing(content)) for (const d of devicesPlayingWidget(r.id)) ids.add(d);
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
 * Videos that slides already showed before this existed (or while ffmpeg was missing) get a row;
 * failures with attempts left go back in the queue. Only videos a slide of the same workspace shows
 * (slideWidgetsUsing has why), and at most BACKFILL_BATCH per pass, so a large library is healed
 * over a few passes rather than flooding the table at once.
 */
function backfill() {
  let queued = 0;
  try {
    const { slideContentIds } = require('./slide-media');
    const wanted = new Map();   // content id -> every workspace with a slide that names it
    // security-ok(sql-dynamic): only constant text and LOCAL_ROWS_SQL, a fixed fragment with a literal alias (lib/replica-proxy.js)
    const slides = db.prepare(`SELECT w.workspace_id, w.config FROM widgets w
       WHERE w.widget_type = 'slide' AND w.workspace_id IS NOT NULL AND ${LOCAL_ROWS_SQL('w')}`).iterate();
    for (const w of slides) {
      let ids;
      try { ids = slideContentIds(JSON.parse(w.config || '{}')); } catch (_) { continue; }
      for (const id of ids) {
        // All of them, not the first: a slide of another workspace can name the same id, and only
        // the content's own workspace matches the select below.
        if (!wanted.has(id)) wanted.set(id, new Set());
        wanted.get(id).add(w.workspace_id);
      }
    }
    const select = db.prepare(`SELECT c.id, c.workspace_id, c.filepath, c.mime_type, c.remote_url, c.updated_at, c.created_at
        FROM content c LEFT JOIN content_video_posters p ON p.content_id = c.id
       WHERE c.id = ? AND c.workspace_id = ? AND p.content_id IS NULL AND c.mime_type LIKE 'video/%'`);
    for (const [id, workspaces] of wanted) {
      if (queued >= BACKFILL_BATCH) break;
      for (const ws of workspaces) {
        const c = select.get(id, ws);
        if (c) { if (ensure(c) === 'queued') queued++; break; }
      }
    }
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
  seen.clear();
  jobs.clear();
  running.clear();
}

module.exports = {
  FILE_RE, EXTRACT_REVISION, MAX_ATTEMPTS, POSTER_MAX_SIDE,
  isEligible, ensure, ensureForMedia, onContentIngested, posterFor, posterUrlFor, servePath, ffmpegArgs,
  removeFor, sweepOrphans, backfill, start,
  _resetForTest: resetForTest,
  _tick: tick,
  _drain: () => Promise.all([...jobs]),
  _start: (opts) => { started = true; pushFn = (opts && opts.push) || null; },
};
