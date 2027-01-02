package com.remotedisplay.player.player

import org.junit.Assert.*
import org.junit.Test

/** A wall played as one TV: the finer clock, and which part of the canvas a screen shows. The same cases as native/tests/test_wall_clock.py. */
class WallClockTest {
    @Test fun `finds the server through a jittery wifi`() {
        val rnd = java.util.Random(4); val c = WallClock(); val t = 1_798_000_000_000.25
        fun leg() = 3 - 6 * Math.log(1 - rnd.nextDouble())
        var now = 1000.0
        repeat(60) { val up = leg(); assertTrue(c.ingest(now, now + up + leg(), Math.floor(t + now + up))); now += 1000 }
        assertEquals(t, c.at(0.0)!!, 3.0)
    }

    @Test fun `junk and stalled answers change nothing`() {
        val c = WallClock()
        assertFalse(c.ingest(10.0, 5.0, 9.0)); assertFalse(c.ingest(0.0, 2500.0, 9.0)); assertFalse(c.ingest(0.0, 5.0, 0.0)); assertFalse(c.ingest(0.0, 5.0, Double.NaN))
        assertNull(c.at(5.0))
    }

    @Test fun `eases onto a small change and jumps on a big one`() {
        val c = WallClock()
        c.ingest(0.0, 2.0, 1_000_001.0); val was = c.at(0.0)!!
        c.ingest(40_000.0, 40_002.0, 1_040_011.0); assertEquals(was + 1, c.at(0.0)!!, 1e-6)
        c.ingest(90_000.0, 90_002.0, 1_095_001.0); assertEquals(was + 5000, c.at(0.0)!!, 1e-6)
    }

    @Test fun `slice and when one zone is a wall layout`() {
        val z = WallZones.ZoneGeom("wall-canvas", 0f, 0f, 100f, 100f); val p = WallController.Rect(0f, 0f, 3840f, 1080f)
        assertArrayEquals(floatArrayOf(0.5f, 0f, 0.5f, 1f), WallZones.slice(z, p, WallController.Rect(1920f, 0f, 1920f, 1080f)), 1e-6f)
        assertNull(WallZones.slice(z, p, WallController.Rect(9000f, 0f, 10f, 10f)))
        assertTrue(WallZones.active(true, true, 1, true)); assertFalse(WallZones.active(true, true, 1)); assertFalse(WallZones.active(true, true, 0, true)); assertTrue(WallZones.active(true, true, 2))
    }
}
