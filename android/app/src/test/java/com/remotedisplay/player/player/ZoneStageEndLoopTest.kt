package com.remotedisplay.player.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.PriorityQueue

/**
 * QA pass 8 devices-p8-1: a campaign layout step of 30 s whose zone loops one 10 s image logged
 * 4 rows (10, 10, 10, 0): the zone rendered after the 250 ms fade-out, the step end was timed from
 * before it, and the third loop tick landed a few ms before the step end. Replays CampaignPlayer's
 * and ZoneManager.armPlayLoop's timers on a fake clock with the real ZonePlayLog and loopDeferMs.
 */
class ZoneStageEndLoopTest {
    private val img = JSONObject("""{"content_id":"c-b","filename":"imgB.png","duration_sec":10}""")

    private class Sim {
        var now = 0L
        private var seq = 0
        private val q = PriorityQueue<Triple<Long, Int, () -> Unit>>(compareBy({ it.first }, { it.second }))
        fun at(t: Long, fn: () -> Unit) { q.add(Triple(t, seq++, fn)) }
        fun runUntil(t: Long) { while (q.isNotEmpty() && q.peek()!!.first <= t) { val e = q.poll()!!; now = e.first; e.third() } }
    }

    /** Rows (start, end) of zone L over [steps] steps; the zone renders [renderAfterMs] after the step starts. */
    private fun rows(gate: Boolean, steps: Int = 2, renderAfterMs: Long = 240L, keepStage: Boolean = false): List<Long> {
        val sim = Sim()
        val opened = HashMap<String, Long>()
        val durations = ArrayList<Long>()
        val log = ZonePlayLog { e, p, _ ->
            if (e == "play_start") opened[p.zoneId] = sim.now
            else durations.add(sim.now - opened.remove(p.zoneId)!!)
        }
        var stageEndsAt = 0L
        var loop: Any? = null
        val slot = 10_000L
        fun arm(token: Any, delay: Long) {
            sim.at(sim.now + delay) {
                if (loop !== token) return@at
                val wait = if (gate) ZonePlayLog.loopDeferMs(sim.now, stageEndsAt) else 0L
                if (wait > 0) { arm(token, wait); return@at }
                log.loop("L")
                arm(token, slot)
            }
        }
        fun render() { log.shown("L", img); val t = Any(); loop = t; arm(t, slot) }
        val fade = CampaignPlayer.FADE_MS
        fun runStep(i: Int) {
            if (i >= steps) {
                // The next stage tears this one down: before the fix only when it rendered.
                if (gate) { log.endAll(); loop = null } else sim.at(sim.now + renderAfterMs) { log.endAll(); loop = null }
                return
            }
            if (keepStage && i > 0) {
                stageEndsAt = sim.now + 30_000L
                sim.at(sim.now + 30_000L) { runStep(i + 1) }
                return
            }
            if (gate) { log.endAll(); loop = null }
            stageEndsAt = sim.now + 30_000L + fade
            sim.at(sim.now + renderAfterMs) { if (!gate) { log.endAll(); loop = null }; render() }
            sim.at(sim.now + 30_000L + fade) { runStep(i + 1) }
        }
        sim.at(0) { runStep(0) }
        sim.runUntil(10_000_000L)
        return durations
    }

    @Test
    fun `before the fix a step ending just after the last loop logged a short extra row`() {
        // The fourth row of each step opened 10 ms before the step end and closed when the next stage rendered.
        assertEquals(listOf(10_000L, 10_000L, 10_000L, 250L, 10_000L, 10_000L, 10_000L, 250L), rows(gate = false))
    }

    @Test
    fun `each step logs one row per loop and no extra row at the step end`() {
        val d = rows(gate = true)
        assertEquals(6, d.size)
        // The last loop of a step runs up to the step end (render 240 ms in, step end 250 ms in).
        assertEquals(listOf(10_000L, 10_000L, 10_010L, 10_000L, 10_000L, 10_010L), d)
    }

    @Test
    fun `a zone that renders late still loops once per slot within the step`() {
        assertEquals(listOf(10_000L, 10_000L, 9_750L, 10_000L, 10_000L, 9_750L), rows(gate = true, renderAfterMs = 500L))
    }

    @Test
    fun `when the next step keeps the stage the loop goes on`() {
        val d = rows(gate = true, steps = 2, keepStage = true)
        // 60 s on one stage: six loops, the one at the step boundary held back by at most the margin.
        assertEquals(6, d.size)
        assertEquals(60_000L - 240L + CampaignPlayer.FADE_MS, d.sum())
        d.forEach { assertTrue("row $it", it in 9_500L..10_600L) }
    }

    @Test
    fun `loopDeferMs only holds a tick near the stage end`() {
        assertEquals(0L, ZonePlayLog.loopDeferMs(29_000L, 0L))
        assertEquals(0L, ZonePlayLog.loopDeferMs(29_000L, 30_250L))
        assertEquals(510L, ZonePlayLog.loopDeferMs(30_240L, 30_250L))
        assertEquals(0L, ZonePlayLog.loopDeferMs(30_750L, 30_250L))
        assertEquals(0L, ZonePlayLog.loopDeferMs(40_000L, 30_250L))
    }
}
