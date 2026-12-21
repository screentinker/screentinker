// Plays that happened while the socket was down (#299).
//
// ⚠️ THE BUG THIS EXISTS FOR: playback is offline-native, reporting was online-only. Every player
// guarded its proof-of-play emit on a live socket and returned, so a play occurring with the link
// down was discarded where it happened. A measured 5h49m server outage lost ~1,040 plays: the
// screens played them faultlessly and play_logs has a 20,963-second hole.
//
// ⚠️ IT STORES COMPLETE PLAYS, NOT start/end EVENTS. The server closes a play by finding "the most
// recent open row for this device+content", so replaying a start/end pair alongside live playback
// could close the row the player has open RIGHT NOW rather than the historical one. A finished play
// carrying both its timestamps inserts in one shot and cannot race anything.
//
// ⚠️ AND IT IS BOUNDED. A panel can sit offline for weeks; an unbounded queue grows until the device
// runs out of storage, turning a reporting gap into a dead screen — far worse than the bug. Past the
// cap the OLDEST play goes, and `dropped` counts it, so the loss is reportable rather than silent
// the way the original bug was.
//
// Storage-free by design: the caller hands in the persisted text and writes back what serialize()
// returns, so the same logic runs under localStorage (web/Tizen) and is testable under Node.
//
// CONTRACT: mirrors android/.../data/OfflinePlayQueue.kt. The two must agree on the wire shape.
// Dependency-free UMD: Node (require) + browser/Tizen (window.OfflinePlayQueue).

(function (root, factory) {
  // BOTH, not either/or — a BrightSign widget runs with Node integration, so `module` exists in
  // page scope and an `else` here would leave root.OfflinePlayQueue undefined on that platform,
  // silently restoring the very data loss this file exists to stop.
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OfflinePlayQueue = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /*
   * About a WEEK of plays (#1252): 7 days of 12-second items, ~9 days of 16-second ads. 2,000 was
   * ~9 hours, and screens on unreliable links (multi-day outages) lost all but the last evening.
   * Room on disk is what makes this safe: the compact v2 format below is ~25 chars a play, so a
   * full queue is ~1.3M chars, inside even a 5 MB localStorage quota (UTF-16) with room to spare.
   * The server keeps backfill for 30 days (lib/play-backfill.js BACKFILL_MAX_AGE_SEC).
   */
  var MAX_ENTRIES = 50000;
  /** One flush sends at most this many: the server's MAX_BACKFILL_BATCH, so a week drains in ~7 min. */
  var BATCH = 500;
  /*
   * Write throttle. Up to PERSIST_EAGER_MAX plays every add is written at once (the old behaviour,
   * where a short outage loses nothing to a power cut); past it, at most once per PERSIST_MIN_MS,
   * so a week-long backlog is not rewritten (~1 MB) on every 16-second ad. Callers force a final
   * write on shutdown.
   */
  var PERSIST_EAGER_MAX = 2000;
  var PERSIST_MIN_MS = 60000;
  /*
   * DELIVERY. One batch is in flight at a time and stays in the queue until a reply from the server
   * accounts for it. No reply within ACK_TIMEOUT_MS (a send into a dead socket, a reply lost on the
   * way back, a server whose database refused the write): the same batch goes again, backing off to
   * RETRY_MAX_MS. Resending is safe because the server ignores a client_event_id it already holds.
   */
  var ACK_TIMEOUT_MS = 30000;
  var RETRY_MAX_MS = 300000;

  function OfflinePlayQueue(maxEntries) {
    this.maxEntries = maxEntries || MAX_ENTRIES;
    this.entries = [];
    this.dropped = 0;
    // Ids for this session: one random prefix + a counter, so storage holds the prefix ONCE and a
    // few chars per play. A new prefix per instance (per boot) means a restored-but-stale counter
    // can never re-issue an id the server already has (the unique index would drop the new play).
    this.idPrefix = OfflinePlayQueue.newId().replace(/\./g, '');
    this.idSeq = 0;
    this.savedAt = 0;
    this.saveTimer = null;
    this.inflight = null;      // { batch_id, ids, sends, due } of the batch awaiting its reply
    this.staleCountAcks = 0;   // count-only replies still owed to earlier sends of a settled batch
    this.idsSeen = false;      // this connection has carried a reply with ids: count-only ones are not ours
    this.batchSeq = 0;
  }

  /** A unique client_event_id: `<session prefix>.<counter>`. Prefer this to the static newId(). */
  OfflinePlayQueue.prototype.newId = function () {
    return this.idPrefix + '.' + (this.idSeq++).toString(36);
  };

  OfflinePlayQueue.prototype.size = function () {
    return this.entries.length;
  };

  OfflinePlayQueue.prototype.add = function (play) {
    if (!play || !play.client_event_id || !(play.started_at > 0)) return;
    this.entries.push(play);
    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
      this.dropped++;
    }
  };

  /** The next flush, oldest first. Left in place until the server acks. */
  OfflinePlayQueue.prototype.peekBatch = function (limit) {
    return this.entries.slice(0, limit || BATCH);
  };

  /*
   * ⚠️ ACK BY ID, NOT BY COUNT. "Remove the first N" assumes the queue has not moved since the
   * batch was taken — but live plays keep arriving during a flush, and a full-queue eviction can
   * shift it underneath. Removing the exact ids is the only version that stays correct while the
   * queue is changing; the count version silently deletes entries the server never received.
   */
  OfflinePlayQueue.prototype.ack = function (ids) {
    if (!ids || !ids.length) return;
    var set = {};
    for (var i = 0; i < ids.length; i++) set[ids[i]] = true;
    this.entries = this.entries.filter(function (e) { return !set[e.client_event_id]; });
  };

  OfflinePlayQueue.prototype.clear = function () {
    this.entries = [];
    this.connectionChanged();
  };

  /*
   * ⚠️ NOTHING LEAVES THE QUEUE BECAUSE TIME PASSED. Until 3.4.x a flush cleared the batch 4 s after
   * sending it, reply or not, so a batch sent into a dying socket, or refused by a busy database,
   * was lost for good (up to 500 plays). Now only a reply removes anything:
   *
   *  - A current server names the ids it has settled (`ids`: stored, already stored, or refused for
   *    good) and echoes `batch_id`. Exactly those ids go, whichever batch they came from, so a late
   *    reply to an earlier batch can never clear the one in flight now. `retry: true` means the
   *    server stopped part way (a transient database error): the rest stays and is sent again.
   *  - An older server replies with counts only, after it has processed the whole batch. That reply
   *    can only arrive on the connection the batch went out on, in order, so it settles the batch in
   *    flight on this connection. A batch sent twice on one connection (a timeout, then a resend) is
   *    owed two replies: the second is swallowed (staleCountAcks) so it cannot settle the next batch.
   *  - Once a connection has carried a reply with `ids`, a count-only reply on it is never ours to
   *    act on: it is an older primary's answer relayed by a replica that already settled that batch
   *    (verifier V-5), and it would otherwise settle whichever batch is in flight now.
   *
   * The caller reports every connect and disconnect (connectionChanged): a reply to anything sent
   * before can no longer arrive, so the batch in flight is forgotten (not its entries) and the next
   * flush starts afresh.
   */
  OfflinePlayQueue.prototype.connectionChanged = function () {
    this.inflight = null;
    this.staleCountAcks = 0;
    this.idsSeen = false;
  };

  /**
   * The batch to send now, `{ batch_id, plays }`, or null while one is waiting for its reply (or
   * there is nothing to send). A batch that timed out goes again with the same batch_id and those
   * of its entries still queued.
   */
  OfflinePlayQueue.prototype.nextBatch = function (now) {
    var f = this.inflight, plays = [], i;
    if (f && now < f.due) return null;
    if (f) {
      var want = {};
      for (i = 0; i < f.ids.length; i++) want[f.ids[i]] = true;
      for (i = 0; i < this.entries.length && plays.length < f.ids.length; i++) {
        if (want[this.entries[i].client_event_id]) plays.push(this.entries[i]);
      }
    }
    if (!plays.length) {
      plays = this.peekBatch();
      if (!plays.length) { this.inflight = null; return null; }
      var ids = [];
      for (i = 0; i < plays.length; i++) ids.push(plays[i].client_event_id);
      f = this.inflight = { batch_id: 'b' + this.idPrefix.slice(0, 12) + '.' + (this.batchSeq++).toString(36), ids: ids, sends: 0, due: 0 };
    }
    f.sends++;
    f.due = now + Math.min(ACK_TIMEOUT_MS * Math.pow(2, f.sends - 1), RETRY_MAX_MS);
    return { batch_id: f.batch_id, plays: plays };
  };

  /** Milliseconds until the batch in flight should be sent again; -1 when nothing is in flight. */
  OfflinePlayQueue.prototype.waitMs = function (now) {
    return this.inflight ? Math.max(0, this.inflight.due - now) : -1;
  };

  /**
   * A device:play-offline-ack. Returns true when it removed anything (the caller persists), and
   * settles the batch in flight when the reply is for it. Never throws.
   */
  OfflinePlayQueue.prototype.onAck = function (d) {
    var f = this.inflight, i;
    if (!d || typeof d !== 'object') return false;
    if (Array.isArray(d.ids)) {
      this.idsSeen = true;
      var before = this.entries.length, ids = [];
      for (i = 0; i < d.ids.length; i++) if (typeof d.ids[i] === 'string' && d.ids[i]) ids.push(d.ids[i]);
      this.ack(ids);
      var removed = this.entries.length < before;
      // Stale or stray (another batch, or one from before a reconnect): its ids are gone, the batch
      // in flight keeps waiting for its own reply.
      if (!f || d.batch_id !== f.batch_id) return removed;
      // The server stopped part way, or settled none of it: what is left goes again at f.due.
      if (d.retry || !removed) return removed;
      this.inflight = null;
      return true;
    }
    // An older server: counts only.
    if (!f || this.idsSeen) return false;
    if (this.staleCountAcks > 0) { this.staleCountAcks--; return false; }
    if (typeof d.received === 'number' && d.received > f.ids.length) return false;
    this.staleCountAcks = f.sends - 1;
    this.inflight = null;
    this.ack(f.ids);
    return true;
  };

  /*
   * STORAGE FORMAT v2 (compact; the wire shape is unchanged). Mirrored by OfflinePlayQueue.kt and
   * offline_play_queue.py:
   *   {"v":2, "p":[id prefixes], "s":[strings], "r":[[pi, suffix, c, w, n, dt, d, k], ...]}
   *   pi/suffix  id = p[pi] + "." + suffix; pi = -1 means suffix IS the whole id
   *   c, w, n    content_id, widget_id, content_name as an index into s; -1 = null
   *   dt         started_at minus the previous row's started_at (the first row: absolute)
   *   d          ended_at - started_at; -1 = no end
   *   k          completed 1/0
   * restore() still reads the v1 plain array, so an upgrade keeps an existing backlog.
   */
  OfflinePlayQueue.prototype.serialize = function () {
    try {
      var prefixes = [], pIdx = {}, strings = [], sIdx = {}, rows = [], prev = 0;
      var str = function (v) {
        if (v === null || v === undefined || v === '') return -1;
        v = String(v);
        if (!Object.prototype.hasOwnProperty.call(sIdx, v)) { sIdx[v] = strings.length; strings.push(v); }
        return sIdx[v];
      };
      for (var i = 0; i < this.entries.length; i++) {
        var e = this.entries[i], id = String(e.client_event_id), dot = id.lastIndexOf('.'), pi = -1, suffix = id;
        if (dot > 0 && dot < id.length - 1) {
          var pre = id.slice(0, dot);
          if (!Object.prototype.hasOwnProperty.call(pIdx, pre)) { pIdx[pre] = prefixes.length; prefixes.push(pre); }
          pi = pIdx[pre]; suffix = id.slice(dot + 1);
        }
        var d = e.ended_at > 0 ? e.ended_at - e.started_at : -1;
        rows.push([pi, suffix, str(e.content_id), str(e.widget_id), str(e.content_name), e.started_at - prev, d, e.completed ? 1 : 0]);
        prev = e.started_at;
      }
      return JSON.stringify({ v: 2, p: prefixes, s: strings, r: rows });
    } catch (err) { return '[]'; }
  };

  /*
   * Write via `write(text)`, throttled as described at PERSIST_EAGER_MAX. force: write now (shutdown,
   * pagehide). A write that throws is swallowed: storage is the expendable half, playback is not.
   */
  OfflinePlayQueue.prototype.save = function (write, force) {
    var self = this, now = Date.now();
    var due = force || this.entries.length <= PERSIST_EAGER_MAX || now - this.savedAt >= PERSIST_MIN_MS;
    if (!due) {
      if (!this.saveTimer && typeof setTimeout === 'function') {
        this.saveTimer = setTimeout(function () { self.saveTimer = null; self.save(write, true); }, PERSIST_MIN_MS - (now - this.savedAt));
      }
      return false;
    }
    if (this.saveTimer) { try { clearTimeout(this.saveTimer); } catch (e) {} this.saveTimer = null; }
    this.savedAt = now;
    try { write(this.serialize()); return true; } catch (e) { return false; }
  };

  /*
   * ⚠️ TOTAL, NEVER THROWS. This runs on the boot path, and a panel losing power mid-write is the
   * ordinary case for signage rather than an exotic one. Anything unreadable costs the backlog,
   * never the boot.
   */
  OfflinePlayQueue.prototype.restore = function (text) {
    this.entries = [];
    this.connectionChanged();
    if (!text) return;
    try {
      var arr = JSON.parse(text);
      if (arr && arr.v === 2) { this.restoreV2(arr); return; }
      if (!Array.isArray(arr)) return;
      for (var i = 0; i < arr.length; i++) {
        var e = arr[i];
        // No start time cannot be reported honestly; no id cannot be de-duplicated on replay.
        // Either would poison the very data this is meant to repair.
        if (!e || typeof e !== 'object') continue;
        if (!e.client_event_id || !(e.started_at > 0)) continue;
        this.add(e);
      }
    } catch (err) {
      this.entries = [];
    }
  };

  OfflinePlayQueue.prototype.restoreV2 = function (o) {
    var p = Array.isArray(o.p) ? o.p : [], s = Array.isArray(o.s) ? o.s : [], r = Array.isArray(o.r) ? o.r : [];
    var at = function (i) { return (typeof i === 'number' && i >= 0 && i < s.length) ? s[i] : null; };
    var started = 0;
    for (var i = 0; i < r.length; i++) {
      var row = r[i];
      if (!Array.isArray(row) || row.length < 8) continue;
      if (typeof row[5] === 'number') started += row[5]; else continue;   // keep the chain even past a bad row
      var id = (typeof row[0] === 'number' && row[0] >= 0 && row[0] < p.length) ? p[row[0]] + '.' + row[1] : (row[0] === -1 ? String(row[1]) : '');
      if (!id || !(started > 0)) continue;
      this.add({
        client_event_id: id,
        content_id: at(row[2]),
        widget_id: at(row[3]),
        content_name: at(row[4]) || 'Unknown',
        started_at: started,
        ended_at: (typeof row[6] === 'number' && row[6] >= 0) ? started + row[6] : null,
        completed: row[7] === 1,
      });
    }
  };

  /** Build one completed play, ready to queue. */
  OfflinePlayQueue.makePlay = function (o) {
    return {
      client_event_id: o.client_event_id,
      content_id: o.content_id || null,
      widget_id: o.widget_id || null,
      content_name: o.content_name || 'Unknown',
      started_at: o.started_at,
      ended_at: o.ended_at || null,
      completed: !!o.completed,
    };
  };

  /** A dependency-free unique id (crypto.randomUUID is absent on older webviews/BrightSign). */
  OfflinePlayQueue.newId = function () {
    try {
      if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch (e) { /* fall through */ }
    return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  };

  OfflinePlayQueue.MAX_ENTRIES = MAX_ENTRIES;
  OfflinePlayQueue.BATCH = BATCH;
  OfflinePlayQueue.PERSIST_EAGER_MAX = PERSIST_EAGER_MAX;
  OfflinePlayQueue.PERSIST_MIN_MS = PERSIST_MIN_MS;
  OfflinePlayQueue.ACK_TIMEOUT_MS = ACK_TIMEOUT_MS;
  OfflinePlayQueue.RETRY_MAX_MS = RETRY_MAX_MS;
  return OfflinePlayQueue;
});
