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
        for (i in 0 until 12) c.ingest(0.0 + i, 2.0 + i, 1_000_001.0 + i)
        val was = c.at(0.0)!!
        c.ingest(40_000.0, 40_002.0, 1_040_011.0); assertEquals(was + 1, c.at(0.0)!!, 1e-6)
        c.ingest(90_000.0, 90_002.0, 1_095_001.0); assertEquals(was + 5000, c.at(0.0)!!, 1e-6)
    }

    @Test fun `a bad first answer is gone with the first good ones`() {
        val c = WallClock()
        c.ingest(0.0, 81.0, 1_000_075.5)
        for (i in 1..6) c.ingest(i * 150.0, i * 150.0 + 1, 1_000_000.5 + i * 150)
        assertEquals(1_000_000.0, c.at(0.0)!!, 0.01)
    }

    @Test fun `follows the leader while it answers and the server again after`() {
        val c = WallClock()
        assertFalse(c.ingest(0.0, 1.0, 500.0, local = true))
        c.ingest(0.0, 2.0, 1_000_001.0)
        for (i in 0 until 30) { val t = 1000.0 + i * 400
            assertTrue(c.ingest(t, t + 1, 1_000_002.5 + t, local = true)); c.ingest(t, t + 50, 1_000_025.0 + t) }
        assertEquals(1_000_002.0, c.at(0.0)!!, 0.01)
        assertFalse(c.ingest(20_000.0, 20_001.0, 1_020_500.0, local = true))
        for (i in 0 until 40) c.ingest(30_000.0 + i * 1000, 30_002.0 + i * 1000, 1_030_001.0 + i * 1000)
        assertEquals(1_000_000.0, c.at(0.0)!!, 0.01)
    }

    @Test fun `the local tick - the same bytes as the Pi, and only with the wall's key`() {
        val key = ByteArray(16) { it.toByte() }; val nonce = ByteArray(8) { (it + 40).toByte() }
        val q = WallLan.request(key, nonce)
        assertEquals("53545731" + "000102030405060708090a0b0c0d0e0f" + "28292a2b2c2d2e2f" + "0000000000000000", q.joinToString("") { "%02x".format(it) })
        val a = WallLan.replyTo(q, q.size, key, 1.5)!!
        assertEquals("53545732" + "28292a2b2c2d2e2f" + "3ff8000000000000", a.joinToString("") { "%02x".format(it) })
        assertEquals(1.5, WallLan.timeIn(a, a.size, nonce)!!, 0.0)
        assertNull(WallLan.timeIn(a, a.size, ByteArray(8))); assertNull(WallLan.replyTo(q, q.size, ByteArray(16), 1.5)); assertNull(WallLan.replyTo(q, q.size, key, null)); assertNull(WallLan.replyTo(q, 20, key, 1.5))
    }

    @Test fun `the leader may restart`() {
        val port = java.net.DatagramSocket(0).use { it.localPort }
        val cfg = org.json.JSONObject().put("host", "127.0.0.1").put("port", port).put("key", "ab".repeat(16))
        val key = ByteArray(16) { 0xab.toByte() }
        // Answers each question, as the leader does, counting them.
        fun leader(): Pair<java.net.DatagramSocket, java.util.concurrent.atomic.AtomicInteger> {
            val s = java.net.DatagramSocket(port); val n = java.util.concurrent.atomic.AtomicInteger()
            Thread { val p = java.net.DatagramPacket(ByteArray(64), 64)
                try { while (true) { p.length = 64; s.receive(p); WallLan.replyTo(p.data, p.length, key, 1.5)?.let { s.send(java.net.DatagramPacket(it, it.size, p.socketAddress)); n.incrementAndGet() } } } catch (_: Exception) {} }.apply { isDaemon = true }.start()
            return s to n
        }
        val (a, first) = leader()
        val lan = WallLan.start(cfg, false, WallClock())!!
        try {
            Thread.sleep(1500); assertTrue(first.get() >= 2); a.close()
            Thread.sleep(6000)                                       // long enough to be given up and opened again
            val (b, second) = leader(); Thread.sleep(3000); b.close()
            assertTrue("heard again: ${second.get()}", second.get() >= 2)
        } finally { lan.stop() }
    }

    @Test fun `slice and when one zone is a wall layout`() {
        val z = WallZones.ZoneGeom("wall-canvas", 0f, 0f, 100f, 100f); val p = WallController.Rect(0f, 0f, 3840f, 1080f)
        assertArrayEquals(floatArrayOf(0.5f, 0f, 0.5f, 1f), WallZones.slice(z, p, WallController.Rect(1920f, 0f, 1920f, 1080f)), 1e-6f)
        assertNull(WallZones.slice(z, p, WallController.Rect(9000f, 0f, 10f, 10f)))
        assertTrue(WallZones.active(true, true, 1, true)); assertFalse(WallZones.active(true, true, 1)); assertFalse(WallZones.active(true, true, 0, true)); assertTrue(WallZones.active(true, true, 2))
    }
}
