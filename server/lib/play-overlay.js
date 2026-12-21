'use strict';

/*
 * Play rows for what covers the screen rather than the playlist (ws/deviceSocket.js, play-event).
 *
 * play_logs.trigger_type said only 'playlist' or 'layout'. A screen can also be covered:
 *
 *  - 'trigger': an item a fired trigger shows on the player's full-screen overlay. Its row names the
 *    item (content_id, content_name) and the trigger that showed it (overlay_id, overlay_name).
 *  - 'cover': another app on the player's PC covered the screen with a window of its own and said so on
 *    the local control API (cover_start / cover_end). Its row is named after what covered it
 *    (content_name = overlay_name), with the optional reference the app gave (overlay_id, a barcode for
 *    a price check). It is not a play of any content: reports leave it out unless asked.
 *
 * The item the overlay cut into is closed by the player with completed = false and its real end, so a
 * report no longer counts a covered ad as fully played; that needs nothing here but ago_ms.
 *
 * ⚠️ ONLY THE TYPES IN OVERLAY_TYPES ARE STORED AS OVERLAYS. Anything else a player sends is an ordinary
 * play, as before. The payload tells the player which types this server takes (payloadFlag), and a
 * player sends overlay rows only for those: an older server, which would store them as 'playlist' rows
 * it could never close, gets none.
 *
 * ⚠️ OVERLAY ROWS ARE NOT THROTTLED WITH THE PLAYLIST'S ROWS. The playlist throttle (lib/play-throttle)
 * caps one device zone at a few rows per 2 s; an overlay cutting into an ad a second after it started
 * would have been dropped. They have a throttle of their own (createOverlayThrottle), which only bounds
 * a runaway sender.
 *
 * ago_ms: how long before the event was sent it really happened, by the player's clock. The server
 * subtracts it from its own clock, so a player whose clock is off still lands on the right second. A
 * cover command names the moment the window went up, and it may reach the player a moment later.
 */

const { createPlayThrottle } = require('./play-throttle');

const OVERLAY_TYPES = Object.freeze(['trigger', 'cover']);
const MAX_AGO_MS = 120000;
const MAX_TEXT = 200;
const MAX_REF = 120;

/* The overlay type a play event names, or null for an ordinary play. */
function overlayType(data) {
  const t = data && data.trigger_type;
  return typeof t === 'string' && OVERLAY_TYPES.includes(t) ? t : null;
}

/* ago_ms, bounded: 0 when absent or not a number, never more than MAX_AGO_MS. */
function agoMs(data) {
  const n = Number(data && data.ago_ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), MAX_AGO_MS);
}

/* A short single-line text for a row (control characters out, trimmed, bounded), or null. */
function cleanText(v, max = MAX_TEXT) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  // eslint-disable-next-line no-control-regex
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

/* The overlay columns of a play event, cleaned. */
function overlayFields(data) {
  return {
    overlay_id: cleanText(data && data.overlay_id, MAX_REF),
    overlay_name: cleanText(data && data.overlay_name, MAX_TEXT),
  };
}

/* One row per overlay item per second per device, at most four a second: bounds a runaway only. */
function createOverlayThrottle() {
  return createPlayThrottle({ minGapMs: 1000, zoneBurst: 4 });
}

/*
 * Reports and the proof-of-play export (routes/reports.js): which overlay rows a raw listing keeps.
 * A trigger's item is a play of that content, so it is kept unless ?exclude_triggers=1. A cover is not
 * a play of anything, so it is left out unless ?include_covers=1. Returns an SQL fragment over the
 * given alias (no user text in it: the flags only choose fixed strings).
 */
function overlayFilterSql(query, alias = 'pl') {
  const q = query || {};
  const yes = (v) => v === '1' || v === 'true';
  const out = [];
  if (yes(q.exclude_triggers)) out.push('trigger');
  if (!yes(q.include_covers)) out.push('cover');
  return out.length ? ` AND COALESCE(${alias}.trigger_type, '') NOT IN (${out.map((t) => `'${t}'`).join(', ')})` : '';
}

/* What the payload says, so a player knows which overlay rows this server stores. */
function payloadFlag() {
  return [...OVERLAY_TYPES];
}

module.exports = { OVERLAY_TYPES, MAX_AGO_MS, overlayType, agoMs, cleanText, overlayFields, createOverlayThrottle, overlayFilterSql, payloadFlag };
