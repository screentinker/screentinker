package com.remotedisplay.player.player

import android.os.SystemClock

/**
 * The finer clock of a wall played as one TV (wall_config.slide_sync; server/lib/slide-wall.js, and the same
 * rules as wallClock in server/player/index.html). The heartbeat's sample comes every 15 s and leaves screens tens of
 * ms apart, which shows as soon as something crosses from one to the next. Here the server is asked
 * about once a second, and the offset is the middle of the quickest answers of the last half minute: a quick answer
 * had no time to be delayed on one leg only. The wall's leader also answers on the local network (WallLan), in a few ms
 * instead of tens: while it does, the others follow it, as long as it is near what the server says. Kept against the uptime clock, so a step of this box's own clock changes nothing.
 */
class WallClock {
    private class Sample(val atMs: Double, val rttMs: Double, val offMs: Double)
    private val samples = ArrayList<Sample>()
    private val near = ArrayList<Sample>()
    private var off: Double? = null
    private var heardServer = 0
    private var heardLeader = 0

    @Synchronized fun reset() { samples.clear(); near.clear(); off = null; heardServer = 0; heardLeader = 0 }

    /** [sentMs] and [nowMs] on the uptime clock, [serverMs] the server's epoch time in between. */
    @Synchronized fun ingest(sentMs: Double, nowMs: Double, serverMs: Double, local: Boolean = false): Boolean {
        val rtt = nowMs - sentMs
        if (!(serverMs > 0.0) || rtt.isNaN() || rtt < 0.0 || rtt > 2000.0) return false
        val cur = off
        val s = Sample(nowMs, rtt, serverMs - (sentMs + nowMs) / 2)
        if (local) {
            if (cur == null || Math.abs(s.offMs - cur) > NEAR_MAX_OFF_MS) return false    // no leader to trust before the server has been heard
            near.add(s); heardLeader++
        } else { samples.add(s); heardServer++ }
        samples.removeAll { nowMs - it.atMs >= 30000.0 }
        near.removeAll { nowMs - it.atMs >= 10000.0 }
        val far = middle(samples)
        val leader = if (near.size >= 5) middle(near) else null
        val byLeader = leader != null && (far == null || Math.abs(leader - far) <= NEAR_MAX_OFF_MS)
        val want = (if (byLeader) leader else far) ?: return true
        // The first dozen answers of whoever is followed set it outright: the very first comes while the player is still
        // starting and can be tens of ms wrong. After that jump only when far off (the server's clock was set);
        // otherwise ease, and slowly once close, so nothing on screen hops.
        val settling = (if (byLeader) heardLeader else heardServer) <= BURST
        if (cur == null || settling || Math.abs(want - cur) > 40.0) { off = want; return true }
        val step = if (Math.abs(want - cur) > 3.0) 1.0 else 0.25
        off = cur + (want - cur).coerceIn(-step, step)
        return true
    }

    /** The middle offset of the quickest third (at most 7). */
    private fun middle(l: List<Sample>): Double? {
        if (l.isEmpty()) return null
        val best = l.sortedBy { it.rttMs }.take(((l.size + 2) / 3).coerceIn(1, 7)).map { it.offMs }.sorted()
        val m = best.size / 2
        return if (best.size % 2 == 1) best[m] else (best[m - 1] + best[m]) / 2
    }

    /** The wall's time at [nowMs] on the uptime clock, or null before the first answer. */
    @Synchronized fun at(nowMs: Double): Double? = off?.let { nowMs + it }

    @Synchronized fun bestRttMs(): Double? = samples.minOfOrNull { it.rttMs }

    companion object {
        private const val NEAR_MAX_OFF_MS = 60.0
        private const val BURST = 12
        fun uptimeMs(): Double = SystemClock.elapsedRealtimeNanos() / 1e6

        /** System.currentTimeMillis() to a fraction of a millisecond: read at the moment it turns over. */
        fun fineEpochMs(): Double {
            val a = System.currentTimeMillis()
            val stop = SystemClock.elapsedRealtimeNanos() + 3_000_000L
            var b = a
            while (b == a && SystemClock.elapsedRealtimeNanos() < stop) b = System.currentTimeMillis()
            return b.toDouble()
        }
    }
}
