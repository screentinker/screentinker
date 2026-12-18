package com.remotedisplay.player.data

import org.json.JSONArray
import org.json.JSONObject

/**
 * Plays that happened while the socket was down (#299).
 *
 * ⚠️ THE BUG THIS EXISTS FOR: playback is offline-native, reporting was not. sendPlayStart and
 * sendPlayEnd both began `if (socket?.connected() != true) return`, so a play that happened with
 * the link down was discarded where it occurred — not queued, not retried. A measured 5h49m server
 * outage lost ~1,040 plays: the screen played them all faultlessly and Reports show a hole.
 *
 * ⚠️ IT STORES COMPLETE PLAYS, NOT start/end EVENTS. The server closes a play by finding "the most
 * recent open row for this device+content", so replaying a start/end pair alongside live playback
 * could close the row the player has open RIGHT NOW instead of the historical one. A finished play
 * carrying both timestamps is inserted in one shot and cannot race anything.
 *
 * ⚠️ AND IT IS BOUNDED. A panel can sit offline for weeks; an unbounded queue would grow until the
 * device ran out of storage, turning a reporting gap into a dead screen. Past the cap the OLDEST
 * play is dropped, because the recent history is the more useful half — and `dropped` counts what
 * went, so the loss can be reported rather than being silent the way the original bug was.
 *
 * Pure and storage-free: the caller supplies the persisted text and writes back what `serialize()`
 * returns. That keeps the whole thing testable on the JVM with no device and no filesystem.
 */
class OfflinePlayQueue(private val maxEntries: Int = MAX_ENTRIES) {

    companion object {
        /**
         * About a WEEK of plays (#1252): 7 days of 12-second items, ~9 days of 16-second ads. 2,000
         * was ~9 hours. The compact v2 file (see [serialize]) keeps a full queue around 1.3 MB.
         */
        const val MAX_ENTRIES = 50000
        /** One flush sends at most this many: the server's MAX_BACKFILL_BATCH (~7 min for a week). */
        const val BATCH = 500
        /**
         * Write throttle (the caller applies it): every add is written while the queue is at most
         * this big, as before; past it, at most once per [PERSIST_MIN_MS], so a week-long backlog
         * is not rewritten on every 16-second ad. Shutdown forces the last write.
         */
        const val PERSIST_EAGER_MAX = 2000
        const val PERSIST_MIN_MS = 60_000L
        /**
         * Delivery (the JS queue's rules, server/lib/offline-play-queue.js): one batch in flight,
         * kept until a reply accounts for it. No reply by [ACK_TIMEOUT_MS] and the same batch goes
         * again, backing off to [RETRY_MAX_MS]. Safe: the server ignores a client_event_id it holds.
         */
        const val ACK_TIMEOUT_MS = 30_000L
        const val RETRY_MAX_MS = 300_000L

        private fun b36(n: Long): String = java.lang.Long.toString(n, 36)

        /**
         * STORAGE FORMAT v2 (compact; the wire shape is unchanged). The same as the JS and Python
         * queues: {"v":2,"p":[id prefixes],"s":[strings],"r":[[pi,suffix,c,w,n,dt,d,k],...]}.
         * id = p[pi] + "." + suffix (pi -1: suffix is the whole id); c/w/n index s (-1 = null);
         * dt = started_at minus the previous row's; d = ended_at - started_at (-1 = none); k = 1/0.
         * Static over a snapshot, so the service can serialise off the main thread.
         */
        fun serialize(plays: List<Play>): String {
            val prefixes = JSONArray(); val pIdx = HashMap<String, Int>()
            val strings = JSONArray(); val sIdx = HashMap<String, Int>()
            fun sx(v: String?): Int {
                if (v.isNullOrEmpty()) return -1
                return sIdx.getOrPut(v) { strings.put(v); sIdx.size }
            }
            val rows = JSONArray()
            var prev = 0L
            for (p in plays) {
                val id = p.clientEventId
                val dot = id.lastIndexOf('.')
                var pi = -1; var suffix = id
                if (dot > 0 && dot < id.length - 1) {
                    val pre = id.substring(0, dot)
                    pi = pIdx.getOrPut(pre) { prefixes.put(pre); pIdx.size }
                    suffix = id.substring(dot + 1)
                }
                rows.put(JSONArray().apply {
                    put(pi); put(suffix); put(sx(p.contentId)); put(sx(p.widgetId)); put(sx(p.contentName))
                    put(p.startedAtSec - prev)
                    put(p.endedAtSec?.let { it - p.startedAtSec } ?: -1L)
                    put(if (p.completed) 1 else 0)
                })
                prev = p.startedAtSec
            }
            return JSONObject().apply { put("v", 2); put("p", prefixes); put("s", strings); put("r", rows) }.toString()
        }
    }

    // Ids for this session: one random prefix + a counter, so storage holds the prefix ONCE and a few
    // chars per play. A new prefix per instance (per process) means a stale restored counter can
    // never re-issue an id the server already has (its unique index would silently drop the play).
    private val idPrefix = java.util.UUID.randomUUID().toString()
    private var idSeq = 0L

    /** A unique client_event_id: `<session prefix>.<counter>`. */
    @Synchronized fun newId(): String = idPrefix + "." + b36(idSeq++)

    /** The entries as they stand, for [serialize] on another thread. */
    @Synchronized fun snapshot(): List<Play> = entries.toList()

    data class Play(
        val clientEventId: String,
        val contentId: String?,
        val widgetId: String?,
        val contentName: String,
        val startedAtSec: Long,
        val endedAtSec: Long?,
        val completed: Boolean,
    )

    private val entries = ArrayDeque<Play>()

    /** Plays discarded because the queue was full — reported so the loss is never silent. */
    var dropped: Long = 0L
        private set

    val size: Int get() = synchronized(this) { entries.size }

    /** One batch to send: [batchId] goes on the wire as `batch_id` and comes back in the reply. */
    class Batch(val batchId: String, val plays: List<Play>)

    private class InFlight(val batchId: String, val ids: List<String>, var sends: Int, var due: Long)
    private var inflight: InFlight? = null
    private var staleCountAcks = 0      // count-only replies still owed to earlier sends of a settled batch
    private var idsSeen = false         // this connection carried a reply with ids: count-only ones are not ours
    private var batchSeq = 0L

    /*
     * ⚠️ NOTHING LEAVES THE QUEUE BECAUSE TIME PASSED. Until 3.4.x the service cleared a batch 4 s
     * after sending it, reply or not, so a batch sent into a dying socket or refused by a busy
     * database was lost for good (up to 500 plays). Now only a reply removes anything:
     *  - a current server names the ids it settled (`ids`: stored, already stored, refused for good)
     *    and echoes `batch_id`; exactly those go, so a late reply to an earlier batch cannot clear
     *    the batch in flight now. `retry` means it stopped part way; the rest goes again.
     *  - an older server replies with counts only, after the whole batch, in order, on the
     *    connection it went out on: that settles the batch in flight. A batch sent twice on one
     *    connection is owed two replies; the second is swallowed so it cannot settle the next one.
     */

    /** A connect or disconnect: replies to anything sent before can no longer arrive. */
    @Synchronized fun connectionChanged() {
        inflight = null
        staleCountAcks = 0
        idsSeen = false
    }

    /** The batch to send now, or null while one awaits its reply (or nothing is queued). */
    @Synchronized fun nextBatch(nowMs: Long): Batch? {
        var f = inflight
        if (f != null && nowMs < f.due) return null
        var plays: List<Play> = emptyList()
        if (f != null) {
            val want = f.ids.toHashSet()
            plays = entries.filter { it.clientEventId in want }
        }
        if (plays.isEmpty()) {
            plays = entries.take(BATCH)
            if (plays.isEmpty()) { inflight = null; return null }
            f = InFlight("b" + idPrefix.take(12) + "." + b36(batchSeq++), plays.map { it.clientEventId }, 0, 0L)
            inflight = f
        }
        f!!.sends++
        f.due = nowMs + minOf(ACK_TIMEOUT_MS shl minOf(f.sends - 1, 10), RETRY_MAX_MS)
        return Batch(f.batchId, plays)
    }

    /** Milliseconds until the batch in flight should go again; -1 when nothing is in flight. */
    @Synchronized fun waitMs(nowMs: Long): Long = inflight?.let { maxOf(0L, it.due - nowMs) } ?: -1L

    /** A `device:play-offline-ack`. True when it removed anything (the caller persists). */
    @Synchronized fun onAck(d: JSONObject?): Boolean {
        if (d == null) return false
        val f = inflight
        val arr = d.optJSONArray("ids")
        if (arr != null) {
            idsSeen = true
            val ids = (0 until arr.length()).mapNotNull { (arr.opt(it) as? String)?.takeIf { s -> s.isNotEmpty() } }
            val before = entries.size
            ack(ids)
            val removed = entries.size < before
            val batchId = if (d.has("batch_id") && !d.isNull("batch_id")) d.optString("batch_id") else null
            if (f == null || batchId != f.batchId) return removed   // stale or stray: the batch in flight waits on
            if (d.optBoolean("retry", false) || !removed) return removed
            inflight = null
            return true
        }
        // An older server: counts only. Once this connection carried a reply with ids, a count-only
        // one is an older primary's answer relayed by a replica that already settled it (V-5).
        if (f == null || idsSeen) return false
        if (staleCountAcks > 0) { staleCountAcks--; return false }
        if (d.has("received") && d.optLong("received", 0L) > f.ids.size) return false
        staleCountAcks = f.sends - 1
        inflight = null
        ack(f.ids)
        return true
    }

    @Synchronized fun add(play: Play) {
        entries.addLast(play)
        while (entries.size > maxEntries) {
            entries.removeFirst()
            dropped++
        }
    }

    /** The next flush, oldest first. Left in the queue until the server acks them. */
    @Synchronized fun peekBatch(limit: Int = BATCH): List<Play> = entries.take(limit)

    /**
     * Drop what the server confirmed it received.
     *
     * ⚠️ BY ID, NOT BY COUNT. "Remove the first N" assumes the queue is unchanged since the batch
     * was taken, but live plays keep arriving during a flush — and a dropped-oldest eviction can
     * shift it underneath. Removing the exact ids the server named is the only version that stays
     * correct while the queue is moving.
     */
    @Synchronized fun ack(ids: Collection<String>) {
        if (ids.isEmpty()) return
        val set = ids.toHashSet()
        entries.removeAll { it.clientEventId in set }
    }

    @Synchronized fun clear() {
        entries.clear()
        connectionChanged()
    }

    fun serialize(): String = serialize(snapshot())

    /**
     * Restore from persisted text.
     *
     * ⚠️ TOTAL, NEVER THROWS. This runs on the boot path. A truncated or corrupt file — a panel
     * losing power mid-write is the normal case here, not the exotic one — must cost the backlog,
     * never the boot. Anything unreadable is skipped and the player carries on.
     */
    @Synchronized fun restore(text: String?) {
        entries.clear()
        connectionChanged()
        if (text.isNullOrBlank()) return
        try {
            val trimmed = text.trimStart()
            if (trimmed.startsWith("{")) { restoreV2(JSONObject(trimmed)); return }
            val arr = JSONArray(text)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val started = o.optLong("started_at", -1L)
                val id = o.optString("client_event_id", "")
                if (started <= 0L || id.isEmpty()) continue
                add(
                    Play(
                        clientEventId = id,
                        contentId = o.optString("content_id", "").ifEmpty { null },
                        widgetId = o.optString("widget_id", "").ifEmpty { null },
                        contentName = o.optString("content_name", "Unknown"),
                        startedAtSec = started,
                        endedAtSec = o.optLong("ended_at", 0L).takeIf { it > 0L },
                        completed = o.optBoolean("completed", false),
                    )
                )
            }
        } catch (e: Throwable) {
            entries.clear()
        }
    }

    private fun restoreV2(o: JSONObject) {
        if (o.optInt("v", 0) != 2) return
        val p = o.optJSONArray("p") ?: JSONArray()
        val s = o.optJSONArray("s") ?: JSONArray()
        val r = o.optJSONArray("r") ?: return
        fun at(i: Int): String? = if (i >= 0 && i < s.length()) s.optString(i, "").ifEmpty { null } else null
        var started = 0L
        for (i in 0 until r.length()) {
            val row = r.optJSONArray(i) ?: continue
            if (row.length() < 8) continue
            val dt = row.opt(5) as? Number ?: continue
            started += dt.toLong()   // keep the chain even past a bad row
            val pi = (row.opt(0) as? Number)?.toInt() ?: continue
            val suffix = row.optString(1, "")
            val id = when {
                pi >= 0 && pi < p.length() -> p.optString(pi, "") + "." + suffix
                pi == -1 -> suffix
                else -> ""
            }
            if (id.isEmpty() || suffix.isEmpty() || started <= 0L) continue
            val d = (row.opt(6) as? Number)?.toLong() ?: -1L
            add(
                Play(
                    clientEventId = id,
                    contentId = at(row.optInt(2, -1)),
                    widgetId = at(row.optInt(3, -1)),
                    contentName = at(row.optInt(4, -1)) ?: "Unknown",
                    startedAtSec = started,
                    endedAtSec = if (d >= 0) started + d else null,
                    completed = row.optInt(7, 0) == 1,
                )
            )
        }
    }

    /** The payload for one `device:play-event` / `play_offline` flush. */
    fun batchJson(batch: List<Play>): JSONArray {
        val arr = JSONArray()
        for (p in batch) {
            arr.put(JSONObject().apply {
                put("client_event_id", p.clientEventId)
                put("content_id", p.contentId ?: JSONObject.NULL)
                put("widget_id", p.widgetId ?: JSONObject.NULL)
                put("content_name", p.contentName)
                put("started_at", p.startedAtSec)
                put("ended_at", p.endedAtSec ?: JSONObject.NULL)
                put("completed", p.completed)
            })
        }
        return arr
    }
}
