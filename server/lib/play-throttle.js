'use strict';

/*
 * Proof-of-play write throttle (ws/deviceSocket.js, play_start).
 *
 * A player stuck in a tight loop (a playlist with 0-second items) once fired play_start several
 * times a second and bloated play_logs to ~900k rows. The throttle caps that, and it must do so
 * without dropping a real play:
 *
 *  - PER ITEM. The same item (content or widget) in the same zone of one screen opens at most one
 *    row per MIN_GAP_MS. The key used to be the device (later device + zone) alone, so ANY start
 *    within 2 s of the previous one was dropped, including a different item: an emergency alert
 *    cutting in a second after an item started left no row at all (QA devices-p6-5).
 *  - A BURST CAP PER ZONE. Different items still count against their zone: at most ZONE_BURST rows
 *    per zone per MIN_GAP_MS, so a runaway that cycles through many 0-second items is capped too
 *    (ZONE_BURST / 2 s instead of 1 / 2 s, still far from the old ~3 a second per device).
 *
 * In memory only. One entry per device and zone; the per-item map inside it is pruned of entries
 * older than MIN_GAP_MS whenever it grows past PRUNE_AT, so a long-lived screen playing thousands
 * of distinct items does not grow it without bound.
 *
 * take() returns an undo token: a skipped bundle's play is retracted (deviceSocket retractSkippedPlay)
 * and the throttle must forget it, or the next real play a moment later would be dropped.
 */

const MIN_GAP_MS = 2000;
const ZONE_BURST = 4;
const PRUNE_AT = 32;

const zoneKey = (deviceId, zoneId) => (zoneId ? `${deviceId}|${zoneId}` : String(deviceId));
/* What identifies the item: its ids, or its name for an item that has neither. */
function itemKey(data) {
  const d = data || {};
  const c = d.content_id || '';
  const w = d.widget_id || '';
  return (c || w) ? `${c}|${w}` : `name:${d.content_name || ''}`;
}

function createPlayThrottle(opts = {}) {
  const gap = opts.minGapMs || MIN_GAP_MS;
  const burst = opts.zoneBurst || ZONE_BURST;
  const zones = new Map();   // zoneKey -> { items: Map(itemKey -> ms), winAt, winN }

  function take(deviceId, zoneId, data, nowMs) {
    const zk = zoneKey(deviceId, zoneId);
    let z = zones.get(zk);
    if (!z) { z = { items: new Map(), winAt: 0, winN: 0 }; zones.set(zk, z); }
    const ik = itemKey(data);
    const last = z.items.get(ik);
    if (last != null && nowMs - last < gap) return null;
    const winOpen = nowMs - z.winAt < gap;
    if (winOpen && z.winN >= burst) return null;
    const undo = { zk, ik, last, winAt: z.winAt, winN: z.winN };
    if (winOpen) z.winN += 1; else { z.winAt = nowMs; z.winN = 1; }
    z.items.set(ik, nowMs);
    if (z.items.size > PRUNE_AT) {
      for (const [k, at] of z.items) if (nowMs - at >= gap) z.items.delete(k);
    }
    return undo;
  }

  /* Wind the throttle back to before the start that returned this token. */
  function undo(token) {
    if (!token) return;
    const z = zones.get(token.zk);
    if (!z) return;
    if (token.last == null) z.items.delete(token.ik); else z.items.set(token.ik, token.last);
    z.winAt = token.winAt; z.winN = token.winN;
  }

  return { take, undo, size: () => zones.size };
}

module.exports = { createPlayThrottle, itemKey, MIN_GAP_MS, ZONE_BURST };
