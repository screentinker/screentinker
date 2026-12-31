package com.remotedisplay.player.power

import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread

/** #1305. Every frame here was recorded on a Hisense DM66D by the person who asked for this. */
class HisensePanelTest {
    private fun hex(s: String) = s.split(" ").map { it.toInt(16).toByte() }.toByteArray()
    private val query = hex("DD FF 00 06 C1 32 00 01 01 F5 BB CC")
    private val off = hex("DD FF 00 07 C1 31 00 00 01 00 F6 BB CC")
    private val on = hex("DD FF 00 07 C1 31 00 00 01 01 F7 BB CC")
    private val isOn = hex("AB AB 00 07 C1 32 00 01 01 01 F5 CD CD")
    private val isOff = hex("AB AB 00 07 C1 32 00 01 01 00 F4 CD CD")
    private val tookOff = hex("AB AB 00 07 C1 31 00 00 01 00 F6 CD CD")
    private val tookOn = hex("AB AB 00 07 C1 31 00 00 01 01 F7 CD CD")

    private var server: ServerSocket? = null
    private val got = java.util.Collections.synchronizedList(ArrayList<String>())
    private fun name(b: ByteArray) = when { b.contentEquals(query) -> "query"; b.contentEquals(off) -> "off"; b.contentEquals(on) -> "on"; else -> "other" }
    private fun display(reply: (String) -> ByteArray?): HisensePanel {
        val s = ServerSocket(0, 10, InetAddress.getByName("127.0.0.1")); server = s
        thread(isDaemon = true) { try { while (true) s.accept().use { c ->
            val buf = ByteArray(64); val n = c.getInputStream().read(buf); val what = name(buf.copyOf(maxOf(n, 0))); got.add(what)
            reply(what)?.let { c.getOutputStream().write(it); c.getOutputStream().flush() } ?: Thread.sleep(700)
        } } catch (_: Exception) { } }
        return HisensePanel(s.localPort, timeoutMs = 400)
    }
    @After fun close() { server?.close() }

    @Test fun `the frames are the ones that worked on the display`() {
        assertArrayEquals(query, HisensePanel.frame(0x32, 1, 1))
        assertArrayEquals(off, HisensePanel.frame(0x31, 0, 1, 0))
        assertArrayEquals(on, HisensePanel.frame(0x31, 0, 1, 1))
    }
    @Test fun `off and on, each proven by the display's own status`() {
        var lit = true
        val p = display { when (it) { "query" -> if (lit) isOn else isOff; "off" -> { lit = false; tookOff }; "on" -> { lit = true; tookOn }; else -> null } }
        assertEquals(true, p.lit()); got.clear()
        assertTrue(p.set(false)); assertFalse(lit); assertEquals(listOf("query", "off", "query"), got.toList()); got.clear()
        assertTrue("already dark: nothing is sent", p.set(false)); assertEquals(listOf("query"), got.toList())
        assertTrue(p.set(true)); assertTrue(lit)
    }
    @Test fun `something else on that port is never told to do anything`() {
        for (other in listOf("HTTP/1.1 400 Bad Request\r\n\r\n".toByteArray(), byteArrayOf(), isOn.copyOf().also { it[9] = 0 }, tookOn, ByteArray(64) { 0x41 })) {
            got.clear(); val p = display { other }
            assertNull(p.lit()); assertFalse(p.set(false)); assertFalse("off" in got); server?.close()
        }
    }
    @Test fun `another monitor's answer is not ours`() {
        assertNull(display { hex("AB AB 00 07 C1 32 00 01 02 01 F6 CD CD") }.lit())
    }
    @Test fun `a display that takes the command but stays lit is a failure`() {
        assertFalse(display { if (it == "query") isOn else tookOff }.set(false))
    }
    @Test fun `silence and a closed port end quickly`() {
        val t = System.nanoTime(); assertFalse(display { null }.set(false)); server!!.close()
        assertFalse(HisensePanel(server!!.localPort, timeoutMs = 400).set(false))
        assertTrue((System.nanoTime() - t) / 1_000_000 < 3_000)
    }
    @Test fun `only a Hisense or a display with that app is asked`() {
        assertTrue(HisensePanel.worthAsking("Hisense", "x", false)); assertTrue(HisensePanel.worthAsking("", "HISENSE", false)); assertTrue(HisensePanel.worthAsking("MT", null, true))
        assertFalse(HisensePanel.worthAsking("Google", "google", false)); assertFalse(HisensePanel.worthAsking(null, null, false))
    }
}
