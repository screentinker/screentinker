package com.remotedisplay.player.trust

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.Base64

/** The December 23 review: same samples and same answers as test/review.js asks of the other two checkers. */
class TrustReviewTest {
    private val v = JSONObject(javaClass.classLoader!!.getResource("trust-review.json")!!.readText())
    private val hour = 3_600_000L; private val t0 = 1_800_000_000_000L
    private fun guard(): TrustGuard { var saved = ""; return TrustGuard({ saved }, { saved = it }, { Base64.getDecoder().decode(it) }, emergency = LabKeys.EMERGENCY, release = LabKeys.RELEASE).also { it.noteServer("https://screentinker.com") } }
    private fun o(k: String) = v.getJSONObject(k)
    private fun TrustGuard.play(k: String, d: String): Boolean { onPlaylist(JSONObject(o(k).getString("m")).getJSONObject("payload")); return onSignature(o(k), d) == "ok" || !enforce }
    private fun TrustGuard.passes(e: String, d: JSONObject, dev: String = "d1") = admit(e, arrayOf(d), dev) != null
    private fun signed(k: String) = JSONObject().put("signed", o(k))

    @Test fun aScreenKeepsTheNameItWasSignedUnder() {
        val g = guard(); assertTrue(g.play("first", "d1"))
        assertFalse("told it is screen A", g.play("forA", "A")); assertFalse(g.passes("device:pip-show", signed("pipA"), "A"))
        assertTrue(g.passes("device:pip-show", signed("pip1")))
        assertTrue("the signer vouches for the new name", g.play("renamed", "d2")); assertEquals("d2", g.verifiedId)
    }
    @Test fun theOtherMessagesNeedASignatureToo() {
        val g = guard(); g.play("first", "d1")
        for (e in listOf("device:wifi-networks", "device:trigger-wire", "device:settings-pin", "device:content-delete")) assertFalse(e, g.passes(e, JSONObject().put("x", 1)))
        assertTrue(g.passes("device:wifi-networks", signed("wifi")))
        assertEquals("not_found", (g.admit("device:unpaired", arrayOf(JSONObject().put("reason", "deleted")), "d1")!![0] as JSONObject).getString("reason"))
    }
    @Test fun theRoomCodeAndThePinNeedASignature() {
        val g = guard(); val paired = { JSONObject().put("name", "x").put("settings_pin", "1") }
        assertTrue("before blocking", (g.admit("device:paired", arrayOf(paired()), "d1")!![0] as JSONObject).has("settings_pin"))
        g.play("first", "d1"); val evil = { JSONObject().put("code", "EVIL-2345").put("url", "https://evil/share") }
        assertFalse(g.passes("device:screenshare-code", evil())); assertTrue("hiding it", g.passes("device:screenshare-code", JSONObject().put("code", JSONObject.NULL)))
        assertEquals("https://good/share", (g.admit("device:screenshare-code", arrayOf(evil().put("signed", o("share"))), "d1")!![0] as JSONObject).getString("url"))
        val p = g.admit("device:paired", arrayOf(paired()), "d1")!![0] as JSONObject; assertFalse(p.has("settings_pin")); assertEquals("x", p.getString("name"))
        assertEquals("222222", (g.admit("device:settings-pin", arrayOf(JSONObject().put("settings_pin", "1").put("signed", o("pinMsg"))), "d1")!![0] as JSONObject).getString("settings_pin"))
    }
    @Test fun aSelfHostedOwnerHasTheirOwnLock() {
        var saved = ""; val g = TrustGuard({ saved }, { saved = it }, { Base64.getDecoder().decode(it) }, emergency = LabKeys.EMERGENCY, release = LabKeys.RELEASE); g.noteServer("https://signs.shop.example")
        g.play("self0", "d1"); assertEquals("contacts nobody", emptyList<String>(), g.lockUrls(listOf("ours"))); assertFalse(g.lockable); assertEquals("self-hosted: ignored", g.onNote(o("ownLock")))
        g.play("self1", "d1"); g.play("self2", "d1")
        assertEquals(listOf("https://lock.shop.example", "http://10.0.0.5:8088"), g.lockUrls(listOf("ours")))
        assertEquals("ours does not count here", "not signed by the emergency key", g.onNote(o("ourLock"))); assertEquals("the first key stays", "not signed by the emergency key", g.onNote(o("otherLock")))
        assertEquals("lock", g.onNote(o("ownLock"))); assertTrue(g.locked); assertEquals("unlock", g.onNote(o("ownClear")))
        assertEquals(listOf("ours"), guard().lockUrls(listOf("ours")))
    }
    @Test fun oneDeadLockAddressDoesNotHideALock() {
        val srv = java.net.ServerSocket(0)
        Thread { try { while (true) srv.accept().use { c ->
            val r = c.getInputStream().bufferedReader(); val line = r.readLine() ?: ""; while (!r.readLine().isNullOrEmpty()) { /* headers */ }
            val b = o("lock2").toString()
            c.getOutputStream().write((if (line.contains("?after=0&")) "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: ${b.length}\r\n\r\n$b" else "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n").toByteArray())
        } } catch (e: java.io.IOException) { /* closed */ } }.apply { isDaemon = true; start() }
        val good = "http://127.0.0.1:${srv.localPort}"; val hang = java.net.ServerSocket(0)
        try { for (dead in listOf("http://127.0.0.1:9", "http://127.0.0.1:${hang.localPort}")) for (urls in listOf(listOf(dead, good), listOf(good, dead))) {
            val g = guard(); val t = System.nanoTime(); val said = Trust.beforePlaying(g, urls, JSONObject(), { null }) { g.onNote(it) }
            assertTrue(said, said.contains("lock service reached")); assertTrue(g.locked); assertTrue("does not wait for the dead one", System.nanoTime() - t < 3_500_000_000)
        } } finally { srv.close(); hang.close() }
    }
    @Test fun aMissedAllClearIsNotLost() {
        val g = guard(); g.play("first", "d1"); g.onNote(o("lock2")); g.onNote(o("clear3"))
        assertFalse("the retired signer", g.play("old1", "d1")); assertTrue(g.movesMustBeSigned); assertTrue(g.play("new2", "d1"))
        val h = guard(); h.play("first", "d1"); h.onNote(o("clear2")); h.onNote(o("lock2")); h.onNote(o("clear3")); assertFalse(h.play("old1", "d1"))
    }
    @Test fun startingOverAtTheScreen() { val g = guard(); g.play("first", "d1"); g.startOver(); assertFalse(g.enforce); assertTrue(g.hosted); assertEquals("", g.verifiedId) }

    private fun p(n: String) = JSONObject().put("assignments", JSONArray().put(JSONObject().put("content_id", n).put("mime_type", "image/png")))
    private fun name(x: JSONObject?) = if (x == null) null else x.optJSONArray("assignments")?.optJSONObject(0)?.getString("content_id") ?: "empty"
    private fun names(h: JSONArray) = (0 until h.length()).map { name(h.getJSONObject(it).getJSONObject("p")) }
    @Test fun aLockGoesBackToBeforeTheTrouble() {
        var h = JSONArray()
        for ((at, n) in listOf(t0 to "good", t0 + 5 * hour to "evil1", t0 + 5 * hour + 60_000 to "evil2", t0 + 5 * hour + 120_000 to "evil3")) h = TrustGuard.keepHistory(JSONArray(h.toString()), at, p(n))
        assertEquals(listOf("good", "evil3"), names(h))
        assertEquals("good", name(TrustGuard.beforeTrouble(h, o("lockSince")))); assertEquals("evil3", name(TrustGuard.beforeTrouble(h, o("lockPlain")))); assertEquals("empty", name(TrustGuard.beforeTrouble(h, o("lockTooFar"))))
        assertNull(TrustGuard.beforeTrouble(JSONArray(), o("lockPlain")))
        assertEquals(1, TrustGuard.keepHistory(TrustGuard.keepHistory(null, 5, p("x")), 9, p("x")).length())
        val card = TrustGuard.keepHistory(null, t0, JSONObject().put("assignments", JSONArray()))
        assertEquals(listOf("mine"), names(TrustGuard.keepHistory(card, t0 + 60_000, p("mine")))); assertEquals(listOf("empty", "mine"), names(TrustGuard.keepHistory(card, t0 + 2 * hour, p("mine"))).map { it ?: "empty" })
        assertEquals(listOf("only", "next"), names(TrustGuard.keepHistory(TrustGuard.keepHistory(null, t0, p("only")), t0 + 60_000, p("next"))))
    }
}
