'use strict';

/*
 * When a photo or video was TAKEN (#1004, the "On this day" smart playlist rule).
 *
 * Stored in content.taken_at as TEXT, in one of two shapes, and NULL/'' otherwise:
 *
 *   'YYYY-MM-DD HH:MM:SS'    a WALL-CLOCK time with no zone. This is what EXIF DateTimeOriginal
 *                            is: the camera's own clock where the photo was taken. "On this day"
 *                            reads its date as is, so a photo taken on 4 July is a 4 July photo
 *                            wherever the screen showing it happens to be.
 *   'YYYY-MM-DDTHH:MM:SSZ'   an INSTANT (a video's creation_time, which containers keep in UTC).
 *                            Its date is taken in the screen's zone, like an upload date.
 *
 *   NULL   never looked at (rows from before this column, mesh copies, a restored revision) or
 *          not readable last time: the boot backfill below reads local JPEG/TIFF files.
 *   ''     looked at, nothing usable. Never read again; the upload date is used instead.
 *
 * ⚠️ UNTRUSTED BYTES. Everything here parses an uploader's file, so every offset is bounds
 * checked against the buffer and every count is capped. A malformed header yields null, never a
 * throw and never a read outside the buffer. Only the first HEAD_BYTES of a file are ever read:
 * EXIF lives in the APP1 segment at the very start of a JPEG (the spec caps it at 64 KB).
 */

const fs = require('fs');

const HEAD_BYTES = 256 * 1024;
const MIN_YEAR = 1900;

function pad(n, w = 2) { return String(n).padStart(w, '0'); }

// A sane calendar date and time, or null. Cameras with an unset clock write 0000:00:00 00:00:00,
// and some write all spaces; neither is a date.
function wallStamp(y, mo, d, h, mi, s) {
  const nums = [y, mo, d, h, mi, s].map(Number);
  if (nums.some((n) => !Number.isInteger(n))) return null;
  [y, mo, d, h, mi, s] = nums;
  if (y < MIN_YEAR || y > new Date().getUTCFullYear() + 1) return null;
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 60) return null;
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > dim) return null;
  return `${pad(y, 4)}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}:${pad(Math.min(s, 59))}`;
}

/** 'YYYY:MM:DD HH:MM:SS' (EXIF) or 'YYYY-MM-DD HH:MM:SS' -> canonical wall-clock stamp, or null. */
function parseWallClock(str) {
  const m = /^\s*(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(str || ''));
  return m ? wallStamp(m[1], m[2], m[3], m[4], m[5], m[6]) : null;
}

// --- EXIF -----------------------------------------------------------------------------------

const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_DATETIME_DIGITIZED = 0x9004;
const MAX_IFD_ENTRIES = 512;

function tiffReader(buf, start, end) {
  if (end - start < 8) return null;
  const order = buf.toString('latin1', start, start + 2);
  const le = order === 'II';
  if (!le && order !== 'MM') return null;
  const u16 = (off) => (off >= 0 && start + off + 2 <= end ? (le ? buf.readUInt16LE(start + off) : buf.readUInt16BE(start + off)) : null);
  const u32 = (off) => (off >= 0 && start + off + 4 <= end ? (le ? buf.readUInt32LE(start + off) : buf.readUInt32BE(start + off)) : null);
  if (u16(2) !== 42) return null;
  return { u16, u32, start, end };
}

// The entries of one IFD as tag -> { type, count, valueOffset } (offset of the 4-byte value field).
function readIfd(r, off) {
  const out = new Map();
  if (off == null || off < 8) return out;
  const n = r.u16(off);
  if (n == null || n > MAX_IFD_ENTRIES) return out;
  for (let i = 0; i < n; i++) {
    const e = off + 2 + i * 12;
    const tag = r.u16(e);
    if (tag == null) break;
    out.set(tag, { type: r.u16(e + 2), count: r.u32(e + 4), valueOffset: e + 8 });
  }
  return out;
}

function asciiValue(buf, r, entry) {
  if (!entry || entry.type !== 2 || !entry.count || entry.count > 64) return null;
  // Strings longer than 4 bytes live at the offset the value field holds; shorter ones inline.
  const off = entry.count > 4 ? r.u32(entry.valueOffset) : entry.valueOffset;
  if (off == null || r.start + off + entry.count > r.end) return null;
  return buf.toString('latin1', r.start + off, r.start + off + entry.count).replace(/\0+$/, '');
}

function dateFromTiff(buf, start, end) {
  const r = tiffReader(buf, start, end);
  if (!r) return null;
  const ifd0 = readIfd(r, r.u32(4));
  const exifPtr = ifd0.get(TAG_EXIF_IFD);
  if (!exifPtr) return null;
  const exif = readIfd(r, r.u32(exifPtr.valueOffset));
  for (const tag of [TAG_DATETIME_ORIGINAL, TAG_DATETIME_DIGITIZED]) {
    const v = parseWallClock(asciiValue(buf, r, exif.get(tag)));
    if (v) return v;
  }
  return null;
}

/** The EXIF capture time in a JPEG or TIFF buffer (the head of the file is enough), or null. */
function exifDateFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  try {
    // TIFF: the file itself is the EXIF structure.
    const sig = buf.toString('latin1', 0, 4);
    if (sig === 'II*\0' || sig === 'MM\0*') return dateFromTiff(buf, 0, buf.length);
    if (buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
    let i = 2;
    for (let guard = 0; guard < 256 && i + 4 <= buf.length; guard++) {
      if (buf[i] !== 0xFF) return null;
      const marker = buf[i + 1];
      if (marker === 0xFF) { i += 1; continue; }                       // fill byte
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
      if (marker === 0xDA || marker === 0xD9) return null;               // image data: no EXIF before it
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) return null;
      const segEnd = Math.min(buf.length, i + 2 + len);
      if (marker === 0xE1 && i + 10 <= segEnd && buf.toString('latin1', i + 4, i + 10) === 'Exif\0\0') {
        const v = dateFromTiff(buf, i + 10, segEnd);
        if (v) return v;
      }
      i += 2 + len;
    }
  } catch (_) { /* malformed: no date */ }
  return null;
}

// --- Video (ffprobe's format tags) ------------------------------------------------------------

/**
 * A video's capture time from ffprobe's `format.tags`. Apple's own tag carries the local wall
 * clock and its offset ("2019-07-04T21:30:00-0500"), so its wall-clock part is used as is. The
 * generic creation_time is UTC, and stays an instant. Zero dates (1904/1970, an unset QuickTime
 * header or an encoder's default) are not capture dates.
 */
function videoDateFromTags(tags) {
  if (!tags || typeof tags !== 'object') return null;
  const get = (k) => {
    for (const key of Object.keys(tags)) if (key.toLowerCase() === k) return String(tags[key] || '');
    return '';
  };
  const apple = get('com.apple.quicktime.creationdate');
  const local = apple && parseWallClock(apple);
  if (local && Number(local.slice(0, 4)) > 1970) return local;
  const ct = get('creation_time');
  const utc = ct && parseWallClock(ct);
  if (utc && Number(utc.slice(0, 4)) > 1970) return `${utc.replace(' ', 'T')}Z`;
  return null;
}

// --- Files ---------------------------------------------------------------------------------------

const EXIF_MIMES = new Set(['image/jpeg', 'image/tiff']);

/**
 * Read the head of a local image: { value: stamp|null, failed: boolean }. `failed` means the file
 * could not be read (it says nothing about its EXIF), so a caller leaves taken_at NULL and tries
 * again later rather than storing '' forever. Async on purpose: the library may live on a network
 * share, and a sync read there can block the event loop on a dead mount.
 */
async function readImageTakenAt(absPath, mime) {
  if (!EXIF_MIMES.has(String(mime || '').toLowerCase())) return { value: null, failed: false };
  let fh = null;
  try {
    fh = await fs.promises.open(absPath, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    return { value: exifDateFromBuffer(buf.subarray(0, bytesRead)), failed: false };
  } catch (e) {
    // EIO, ETIMEDOUT, EACCES, a share gone stale...: every error is "could not read", never "no
    // date". Retrying costs a header read; storing '' by mistake costs the photo its date for good.
    return { value: null, failed: true, code: (e && e.code) || null };
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

/** The capture time of a local image, or null (no date, or the file could not be read). */
async function imageTakenAt(absPath, mime) {
  return (await readImageTakenAt(absPath, mime)).value;
}

/**
 * The capture time of a local photo OR video: { value, failed }. Videos cost one ffprobe spawn
 * (async, with a timeout, format tags only), so this is for one file at a time (a release), never
 * a library walk.
 */
async function fileTakenAt(absPath, mime) {
  const m = String(mime || '').toLowerCase();
  if (EXIF_MIMES.has(m)) return readImageTakenAt(absPath, m);
  if (!m.startsWith('video/')) return { value: null, failed: false };
  try {
    await fs.promises.access(absPath, fs.constants.R_OK);
  } catch (e) {
    return { value: null, failed: true, code: (e && e.code) || null };
  }
  try {
    const { execFile } = require('child_process');
    const { stdout } = await require('util').promisify(execFile)('ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', absPath], { timeout: 15000 });
    const info = JSON.parse(stdout);
    return { value: videoDateFromTags(info && info.format && info.format.tags), failed: false };
  } catch (_) {
    // No ffprobe, a timeout, unreadable output: not a verdict on the file.
    return { value: null, failed: true };
  }
}

/**
 * #1004: a released content draft whose bytes carried no capture date of their own (a revision
 * restore) has taken_at NULL; read the new bytes now rather than waiting for the next boot. Only
 * writes while the row still holds those bytes and is still unread. Never throws.
 */
async function rereadTakenAt({ db, contentId, filepath, mime, contentDir, onWorkspaceChanged } = {}) {
  try {
    const path = require('path');
    const r = await fileTakenAt(path.join(contentDir, path.basename(String(filepath || ''))), mime);
    if (r.failed) return null;   // left NULL: the boot backfill tries again (images)
    const res = db.prepare('UPDATE content SET taken_at = ? WHERE id = ? AND taken_at IS NULL AND filepath = ?')
      .run(r.value || '', contentId, filepath);
    if (res.changes && r.value && typeof onWorkspaceChanged === 'function') {
      const row = db.prepare('SELECT workspace_id FROM content WHERE id = ?').get(contentId);
      try { onWorkspaceChanged(row ? row.workspace_id : null); } catch (_) { /* best effort */ }
    }
    return r.value || '';
  } catch (_) {
    return null;
  }
}

/*
 * Boot backfill for rows that predate the column: local JPEG/TIFF files only (reading a header is
 * cheap; videos would need an ffprobe spawn each, so an old video keeps its upload date until it
 * is replaced). One file at a time with a pause, like the thumbnail backfill. A file that is not
 * on this disk (a bucket-stored row, a share that is down) or that could not be read is left NULL
 * and tried on a later boot; '' is stored only for a file that was read and had no usable date.
 *
 * ⚠️ LOCAL ROWS ONLY (ARCHITECTURE.md, scale-out). A replica with the media cache has the files of
 * copied workspaces on its disk, but those rows are the primary's: a replica never mutates them.
 * The primary reads its own files and the date arrives with the next incremental.
 *
 * The page query rides the partial index idx_content_taken_at_null (db/database.js), so a boot on
 * a fully read library costs one index probe, not a walk of the content table.
 */
function backfillPageSql() {
  const { LOCAL_ROWS_SQL } = require('./replica-proxy');
  return `SELECT id, workspace_id, filepath, mime_type FROM content
           WHERE taken_at IS NULL AND id > ? AND filepath != ''
             AND (remote_url IS NULL OR remote_url = '')
             AND mime_type IN ('image/jpeg', 'image/tiff')
             AND ${LOCAL_ROWS_SQL('content')}
           ORDER BY id LIMIT ?`;
}

async function backfillCaptureDates({ db, contentDir, delayMs = 20, pageSize = 500, onWorkspaceChanged, read = readImageTakenAt } = {}) {
  const path = require('path');
  // Paged by id, so files that are not on this disk (left NULL) never starve the rest of the library.
  // security-ok(sql-dynamic): only constant text, LOCAL_ROWS_SQL's fixed fragment with a literal alias (lib/replica-proxy.js); values are ? placeholders
  const page = db.prepare(backfillPageSql());
  const set = db.prepare('UPDATE content SET taken_at = ? WHERE id = ? AND taken_at IS NULL');
  const stats = { scanned: 0, found: 0, none: 0, missing: 0, failed: 0 };
  const touched = new Set();
  let after = '';
  for (;;) {
    const rows = page.all(after, pageSize);
    if (!rows.length) break;
    after = rows[rows.length - 1].id;
    for (const row of rows) {
      stats.scanned++;
      const abs = path.join(contentDir, path.basename(row.filepath));
      let present = true;
      try { await fs.promises.access(abs, fs.constants.R_OK); } catch (_) { present = false; }
      if (!present) { stats.missing++; continue; }
      const r = await read(abs, row.mime_type);
      if (!r || r.failed) { stats.failed++; continue; }   // could not read: NULL, retried next boot
      if (set.run(r.value || '', row.id).changes) {
        if (r.value) { stats.found++; touched.add(row.workspace_id || null); } else stats.none++;
      }
      if (delayMs) await new Promise((res) => setTimeout(res, delayMs));
    }
  }
  if (typeof onWorkspaceChanged === 'function') for (const ws of touched) { try { onWorkspaceChanged(ws); } catch (_) { /* best effort */ } }
  return stats;
}

module.exports = {
  exifDateFromBuffer, videoDateFromTags, parseWallClock, imageTakenAt, readImageTakenAt, fileTakenAt, rereadTakenAt,
  backfillCaptureDates, backfillPageSql, HEAD_BYTES,
};
