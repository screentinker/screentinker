'use strict';

/*
 * Photos for the photo wall, Guess Who and Christmas memories. Added by a workspace editor in the
 * dashboard (guests cannot upload: the kiosk door caps request bodies at 16 KiB, and HolidayTinker
 * does not work around that limit; see docs/PRIVACY.md).
 *
 * An upload is never stored as it came:
 *   1. Size cap on the decoded bytes (LIMITS.photoBytes) and a magic-byte check: JPEG, PNG or WebP
 *      only, whatever the file name or the declared type said.
 *   2. Header dimensions checked BEFORE decoding (LIMITS.photoMaxPixels), so a decompression bomb
 *      is refused without being decoded.
 *   3. Decoded and re-encoded as JPEG by ScreenTinker's own image worker (lib/image-ops, a worker
 *      thread, one job at a time, memory-capped): orientation applied, resized to a display copy
 *      and a thumbnail. The JPEG encoder writes no EXIF, so camera data and GPS location are gone.
 *      The original bytes are deleted as soon as the copies exist.
 *   4. Counted against a per-workspace byte budget (LIMITS.photoStoreBytes).
 *
 * The decode never runs on the main thread, so a large photo cannot stall the server's heartbeats.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const M = require('./model');
const host = require('./host');

const MAGIC = [
  { mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', test: (b) => b.length > 8 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', test: (b) => b.length > 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
];

function sniff(buf) {
  for (const m of MAGIC) if (m.test(buf)) return m.mime;
  return null;
}

/** base64 (optionally a data: URL) -> Buffer, refusing anything over the cap before decoding it all. */
function decodeBase64(v) {
  if (typeof v !== 'string' || !v) throw M.bad('choose a photo');
  const s = v.replace(/^data:[a-z/+.-]+;base64,/i, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(s)) throw M.bad('the photo could not be read');
  if (Math.floor(s.length * 3 / 4) > M.LIMITS.photoBytes + 4) throw M.bad(`the photo is larger than ${Math.round(M.LIMITS.photoBytes / 1048576)} MB`);
  return Buffer.from(s, 'base64');
}

function available() { return !!host.imageOps(); }

/*
 * -> { id, width, height, bytes } after writing <id>.display.jpg and <id>.thumb.jpg into dir.
 * Throws HttpError(400) for anything that is not a usable photo; nothing is left on disk then.
 */
async function ingest(buf, dir, { id = crypto.randomUUID() } = {}) {
  const ops = host.imageOps();
  if (!ops) throw new M.HttpError(503, 'Photo processing is not available on this server');
  if (!Buffer.isBuffer(buf) || !buf.length) throw M.bad('choose a photo');
  if (buf.length > M.LIMITS.photoBytes) throw M.bad(`the photo is larger than ${Math.round(M.LIMITS.photoBytes / 1048576)} MB`);
  const mime = sniff(buf);
  if (!mime) throw M.bad('only JPEG, PNG or WebP photos can be added');
  const dims = host.imageDims();
  const hd = dims ? dims.headerDims(buf, mime) : null;
  if (hd && hd.width * hd.height > M.LIMITS.photoMaxPixels) throw M.bad(`the photo is too large (${hd.width} x ${hd.height}); the limit is ${M.LIMITS.photoMaxPixels / 1e6} megapixels`);

  const src = path.join(dir, `${id}.upload.tmp`);
  const display = path.join(dir, `${id}.display.jpg`);
  const thumb = path.join(dir, `${id}.thumb.jpg`);
  await fs.promises.writeFile(src, buf, { mode: 0o600 });
  try {
    let meta;
    try {
      meta = await ops.measureAndThumbnail(src, display, M.LIMITS.photoDisplayWidth, 82);
      if (!meta || !meta.thumbnailWritten) throw new Error((meta && meta.thumbnailError) || 'encode failed');
      await ops.writeThumbnail(display, thumb, M.LIMITS.photoThumbWidth, 72);
    } catch (e) {
      throw M.bad('the photo could not be read: ' + String((e && e.message) || e).slice(0, 120));
    }
    if (meta.width * meta.height > M.LIMITS.photoMaxPixels) throw M.bad('the photo is too large');
    const bytes = (await fs.promises.stat(display)).size + (await fs.promises.stat(thumb)).size;
    const scale = Math.min(1, M.LIMITS.photoDisplayWidth / meta.width);
    return { id, width: Math.round(meta.width * scale), height: Math.round(meta.height * scale), bytes };
  } catch (e) {
    await fs.promises.rm(display, { force: true });
    await fs.promises.rm(thumb, { force: true });
    throw e;
  } finally {
    await fs.promises.rm(src, { force: true });
  }
}

/** True when a JPEG carries an EXIF (APP1 "Exif") segment. For tests and the privacy check. */
function hasExif(buf) {
  if (!buf || buf[0] !== 0xff || buf[1] !== 0xd8) return false;
  let i = 2;
  while (i + 4 < buf.length && buf[i] === 0xff) {
    const marker = buf[i + 1];
    if (marker === 0xda) break;                // start of scan: no more metadata segments
    const len = buf.readUInt16BE(i + 2);
    if (marker === 0xe1 && buf.slice(i + 4, i + 8).toString('latin1') === 'Exif') return true;
    i += 2 + len;
  }
  return false;
}

module.exports = { ingest, decodeBase64, sniff, available, hasExif };
