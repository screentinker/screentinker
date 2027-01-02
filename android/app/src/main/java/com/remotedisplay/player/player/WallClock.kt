package com.remotedisplay.player.player

import android.os.SystemClock

/**
 * The finer clock of a wall played as one TV (wall_config.slide_sync; server/lib/slide-wall.js, and the same
 * rules as wallClock in server/player/index.html). The heartbeat's sample comes every 15 s and leaves screens tens of
 * ms apart, which shows as soon as something crosses from one to the next. Here the server is asked
 * about once a second, and the offset is the middle of the quickest answers of the last half minute: a quick answer
 * had no time to be delayed on one leg only. Kept against the uptime clock, so a step of this box's own clock changes nothing.
 */
class WallClock {
    private class Sample(val atMs: Double, val rttMs: Double, val offMs: Double)
    private val samples = ArrayList<Sample>()
    private var off: Double? = null

    @Synchronized fun reset() { samples.clear(); off = null }

    /** [sentMs] and [nowMs] on the uptime clock, [serverMs] the server's epoch time in between. */
    @Synchronized fun ingest(sentMs: Double, nowMs: Double, serverMs: Double): Boolean {
        val rtt = nowMs - sentMs
        if (!(serverMs > 0.0) || rtt.isNaN() || rtt < 0.0 || rtt > 2000.0) return false
        samples.add(Sample(nowMs, rtt, serverMs - (sentMs + nowMs) / 2))
        samples.removeAll { nowMs - it.atMs >= 30000.0 }
        val best = samples.sortedBy { it.rttMs }.take(((samples.size + 2) / 3).coerceIn(1, 7)).map { it.offMs }.sorted()
        val m = best.size / 2
        val want = if (best.size % 2 == 1) best[m] else (best[m - 1] + best[m]) / 2
        // Jump when far off (first answers, or the server's clock was set); otherwise ease, so nothing on screen hops.
        val cur = off
        off = if (cur == null || Math.abs(want - cur) > 40.0) want else cur + (want - cur).coerceIn(-1.0, 1.0)
        return true
    }

    /** The wall's time at [nowMs] on the uptime clock, or null before the first answer. */
    @Synchronized fun at(nowMs: Double): Double? = off?.let { nowMs + it }

    @Synchronized fun bestRttMs(): Double? = samples.minOfOrNull { it.rttMs }

    companion object {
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
