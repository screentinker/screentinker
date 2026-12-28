package com.remotedisplay.player.trust

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.Base64

/** Vectors are signed by the same Node code the signer uses, so this also proves the two sides agree. */
class TrustGuardTest {
    private val v = JSONObject(javaClass.classLoader!!.getResource("trust-vectors.json")!!.readText())
    private var saved = ""
    private fun guard(host: String? = "https://screentinker.com") = TrustGuard({ saved }, { saved = it }, { Base64.getDecoder().decode(it) }, emergency = LabKeys.EMERGENCY, release = LabKeys.RELEASE).also { it.noteServer(host) }
    private fun o(k: String) = v.getJSONObject(k)

    @Test fun lockUnlockAndReplay() {
        val g = guard()
        assertEquals("not signed by the emergency key", g.onNote(o("forged")))
        assertEquals("bad note", g.onNote(o("wrongScope")))
        assertFalse(g.locked)
        assertEquals("lock", g.onNote(o("lock"))); assertTrue(g.locked)
        assertTrue("survives a restart", guard(null).locked)
        assertEquals("unlock", g.onNote(o("unlock"))); assertFalse(g.locked)
        assertEquals("old note", g.onNote(o("lock"))); assertFalse(g.locked)
        assertEquals("lock", g.onNote(o("lock2")))
    }

    @Test fun selfHostedIsNeverLocked() { val g = guard("https://signs.example.org"); assertEquals("self-hosted: ignored", g.onNote(o("lock"))); assertFalse(g.locked) }
    @Test fun lookalikeHostIsNotOurs() { assertFalse(guard("https://evilscreentinker.com").hosted); assertTrue(guard("https://eu.screentinker.com").hosted) }

    @Test fun lockedIgnoresTheServer() {
        val g = guard(); val a = arrayOf<Any?>(JSONObject().put("device_id", "evil").put("device_token", "x"))
        assertSame(a, g.admit("device:command", a, "d1"))
        g.onNote(o("lock"))
        for (e in listOf("device:command", "device:playlist-update", "device:unpaired", "device:auth-error", "device:content-delete", "device:paired", "wall:sync")) assertNull(e, g.admit(e, a, "d1"))
        val r = g.admit("device:registered", a, "d1")!![0] as JSONObject
        assertEquals("d1", r.getString("device_id")); assertFalse(r.has("device_token"))
        assertNull("a lock never comes by way of the server", g.admit("device:trust-note", a, "d1"))
    }

    @Test fun onlyLocalMediaPlaysWhileLocked() {
        val s = TrustGuard.offlineSafe(o("payload")) { it != "gone" }
        assertEquals(1, s.getJSONArray("assignments").length()); assertEquals("a", s.getJSONArray("assignments").getJSONObject(0).getString("content_id"))
        assertFalse(s.has("triggers")); assertEquals("landscape", s.getString("orientation"))
    }

    @Test fun signatures() {
        val g = guard(); g.onPlaylist(JSONObject(o("payload").toString()))
        assertEquals("ok", g.onSignature(o("good"), "d1"))
        assertEquals("older than what was already signed", g.onSignature(o("older"), "d1"))
        assertEquals("signed for another screen", g.onSignature(o("other"), "d1"))
        assertEquals("the playlist is not the one that was signed", g.onSignature(o("changed"), "d1"))
        assertEquals("signer is not certified", g.onSignature(o("thief"), "d1"))
        assertEquals("no signer key", g.onSignature(JSONObject(), "d1"))
        g.onNote(o("unlock"))
        assertEquals("signer was retired by the all-clear", g.onSignature(o("good"), "d1"))
    }

    @Test fun overlaysAndRemoteControlMustBeSigned() {
        val g = guard(); val c = o("cmd"); val evil = JSONObject().put("uri", "http://evil/x.png")
        fun go(e: String, d: JSONObject) = g.admit(e, arrayOf(d), "d1")?.get(0) as JSONObject?
        fun with(k: String, d: JSONObject = evil) = JSONObject(d.toString()).put("signed", c.getJSONObject(k))
        assertSame("blocking off: as today", evil, go("device:pip-show", evil))
        g.onPlaylist(JSONObject(JSONObject(o("enforceOn").getString("m")).getJSONObject("payload").toString())); assertEquals("ok", g.onSignature(o("enforceOn"), "d1"))
        assertNull(go("device:pip-show", evil)); assertNull(go("device:remote-touch", JSONObject())); assertNull(g.admit("device:remote-start", arrayOf(), "d1")); assertNull(go("device:screenshare-start", JSONObject()))
        assertNull(go("device:command", JSONObject().put("type", "http_request")))
        assertEquals("the SIGNED address, not the one beside it", "http://x/ok.png", go("device:pip-show", with("pip"))!!.getString("uri"))
        assertNull("used twice", go("device:pip-show", with("pip"))); assertEquals(1, go("device:remote-touch", with("touch"))!!.getInt("x"))
        assertEquals("http_request", go("device:command", with("http", JSONObject().put("type", "shell2")))!!.getString("type"))
        for (k in listOf("otherScreen", "otherEvent", "thief")) assertNull(k, go("device:pip-show", with(k)))
        for (t in listOf("refresh", "reboot", "update", "identify")) assertNotNull(t, go("device:command", JSONObject().put("type", t)))
        assertNotNull(go("device:live-publish", JSONObject().put("action", "stop"))); assertNull(go("device:live-publish", JSONObject().put("action", "start")))
    }

    @Test fun selfHostedRemembersItsSigner() {
        val g = guard("https://signs.example.org"); g.onPlaylist(o("payload"))
        assertEquals("ok", g.onSignature(o("good"), "d1")); assertEquals("signer changed", g.onSignature(o("thief"), "d1"))
    }

    @Test fun freezeOneCustomer() {
        val g = guard(); assertEquals("for another customer", g.onNote(o("freezeA")))   // not known yet
        g.onPlaylist(o("payload")); assertEquals("ok", g.onSignature(o("orgGood"), "d1"))
        assertEquals("for another customer", g.onNote(o("freezeB"))); assertFalse(g.locked)
        assertEquals("lock", g.onNote(o("freezeA"))); assertTrue(g.locked)
        assertEquals("lock", g.onNote(o("lock"))); assertEquals("still locked", g.onNote(o("unlock")))
        assertEquals("unlock", g.onNote(o("unfreezeA"))); assertFalse(g.locked); assertEquals("old note", g.onNote(o("freezeA")))
    }

    @Test fun cancelTheMainReleaseKey() {
        val g = guard(); g.onPlaylist(o("payload")); assertEquals("ok", g.onSignature(o("orgGood"), "d1"))
        assertEquals("not signed by the emergency key", g.onNote(o("retireByMain"))); assertFalse(g.retired)
        assertEquals("retired", g.onNote(o("retire"))); assertEquals("old note", g.onNote(o("retire"))); assertFalse(g.locked)
        val again = guard(null); again.onPlaylist(o("payload"))
        assertEquals("signer is not certified", again.onSignature(o("orgGood"), "d1")); assertEquals("ok", again.onSignature(o("orgSpare"), "d1"))
        assertEquals("self-hosted screens cancel it too", "retired", guard0().onNote(o("retire")))
    }
    private fun guard0(): TrustGuard { saved = ""; return guard("https://signs.example.org") }

    /** The smallest possible HTTP server: `answer` gets the query, returns a body (null = 204), and may block. */
    private fun serve(answer: (String) -> String?): java.net.ServerSocket {
        val ss = java.net.ServerSocket(0, 50, java.net.InetAddress.getByName("127.0.0.1"))
        Thread { while (!ss.isClosed) try { val c = ss.accept(); Thread { try { c.use {
            val r = it.getInputStream().bufferedReader(); val line = r.readLine() ?: return@use; while (!r.readLine().isNullOrEmpty()) { }
            val b = answer(line)?.toByteArray(); it.getOutputStream().write(((if (b == null) "HTTP/1.1 204 No Content\r\n" else "HTTP/1.1 200 OK\r\nContent-Length: ${b.size}\r\n") + "Connection: close\r\n\r\n").toByteArray() + (b ?: ByteArray(0)))
        } } catch (e: Exception) { } }.apply { isDaemon = true }.start() } catch (e: Exception) { } }.apply { isDaemon = true }.start()
        return ss
    }

    @Test fun lockLineAsksAgainWhenTheCustomerIsLearned() {
        val g = guard(); g.onPlaylist(o("payload")); val asked = java.util.concurrent.CountDownLatch(1); val got = java.util.concurrent.CountDownLatch(1)
        val srv = serve { q -> asked.countDown(); if (q.contains("org=&") || g.locked) Thread.sleep(20_000); o("freezeA").toString() }
        val w = LockWatch(g, "http://127.0.0.1:${srv.localPort}") { if (g.onNote(it) == "lock") got.countDown() }
        try { w.start(); assertTrue(asked.await(5, java.util.concurrent.TimeUnit.SECONDS)); assertEquals("ok", g.onSignature(o("orgGood"), "d1")); w.kick()
            assertTrue("frozen within seconds", got.await(5, java.util.concurrent.TimeUnit.SECONDS)) } finally { w.stop(); srv.close() }
    }

    @Test fun verifiesBeforePlaying() {
        val g = guard(); val f = java.io.File.createTempFile("sttest", ".png").apply { writeText("good"); deleteOnExit() }
        val sha = java.security.MessageDigest.getInstance("SHA-256").digest("good".toByteArray()).joinToString("") { "%02x".format(it) }
        val facts = JSONObject().put("a", JSONObject().put("sha256", sha)).put("b", JSONObject().put("sha256", "00"))
        val srv = serve { if (g.locked) null else o("lock").toString() }
        try { val said = Trust.beforePlaying(g, "http://127.0.0.1:${srv.localPort}", facts, { f }) { g.onNote(it) }
            assertEquals("lock service reached, 1 wrong file(s), 0 not checked in time", said); assertTrue("locked before anything plays", g.locked) } finally { srv.close() }
    }

    @Test fun aDeadLockServiceCannotKeepAScreenBlank() {
        val g = guard(); val srv = serve { Thread.sleep(30_000); null }; val t = System.nanoTime()
        try { assertTrue(Trust.beforePlaying(g, "http://127.0.0.1:${srv.localPort}", JSONObject(), { null }, 2000) { }.contains("not reachable")) } finally { srv.close() }
        assertTrue((System.nanoTime() - t) / 1e9 < 4); assertFalse(g.locked)
    }

    @Test fun blocksOnlyWhenTheSignerSaysSo() {
        val g = guard(); assertTrue("nothing seen yet", g.onUnsigned())
        assertEquals("ok", g.onSignature(o("orgGood"), "d1")); assertFalse(g.enforce); assertTrue("report only", g.onUnsigned())
        val shell = arrayOf<Any?>(JSONObject().put("type", "shell")); assertNotNull(g.admit("device:command", shell, "d1"))
        assertEquals("ok", g.onSignature(o("enforceOn"), "d1")); assertTrue(g.enforce); assertFalse("refused", g.onUnsigned())
        assertNull(g.admit("device:command", shell, "d1")); assertNull(g.admit("device:pty-open", shell, "d1")); assertNotNull(g.admit("device:command", arrayOf(JSONObject().put("type", "reboot")), "d1"))
        assertEquals("an old signature cannot turn it off", "older than what was already signed", g.onSignature(o("orgGood"), "d1")); assertTrue(guard(null).enforce)
        assertEquals("ok", g.onSignature(o("enforceOff"), "d1")); assertFalse(g.enforce)
    }

    @Test fun aDownloadMustBeTheSignedFile() {
        val g = guard(); val f = java.io.File.createTempFile("sttest", ".png").apply { writeText("good"); deleteOnExit() }
        val sha = java.security.MessageDigest.getInstance("SHA-256").digest("good".toByteArray()).joinToString("") { "%02x".format(it) }
        val facts = JSONObject().put("a", JSONObject().put("sha256", sha).put("rev", 5)).put("b", JSONObject().put("sha256", "00").put("rev", 5))
        g.onSignature(o("orgGood"), "d1"); assertTrue("report only", Trust.fileOk(g, facts, "b", 5, f)); g.onSignature(o("enforceOn"), "d1")
        assertTrue(Trust.fileOk(g, facts, "a", 5, f)); assertFalse(Trust.fileOk(g, facts, "b", 5, f)); assertTrue("an earlier version", Trust.fileOk(g, facts, "b", 4, f))
    }

    @Test fun aRedirectMustBeSigned() {
        val g = guard(); val to = JSONObject().put("url", "https://signs.example.org"); assertFalse(g.movesMustBeSigned)
        g.onSignature(o("orgGood"), "d1"); assertTrue(g.movesMustBeSigned); assertEquals("it is not signed", g.checkMove(null, to, "d1"))
        assertEquals("signed for another address", g.checkMove(o("move"), JSONObject().put("url", "https://evil.example"), "d1")); assertEquals("signed for another screen", g.checkMove(o("move"), to, "d2"))
        assertEquals("a playlist signature is not a redirect", "bad signature", g.checkMove(o("orgGood"), to, "d1")); assertEquals("ok", g.checkMove(o("move"), to, "d1"))
        g.moved("https://signs.example.org", o("move")); assertFalse(g.hosted); assertFalse(g.movesMustBeSigned); g.noteServer("https://signs.example.org")
        g.noteServer("https://screentinker.com"); assertTrue(g.hosted); g.onSignature(o("orgGood"), "d1"); assertEquals("this move was already used", g.checkMove(o("move"), to, "d1"))
    }

    @Test fun anUnsignedMoveNeverLeavesTheLocksReach() { val g = guard(); g.moved("https://evil.example", null); assertTrue(g.hosted); assertEquals("lock", g.onNote(o("lock"))) }

    @Test fun reportsWhatItRefused() {
        val g = guard(); assertEquals("", g.bad(Long.MIN_VALUE))
        for (m in listOf("signature ok", "REFUSED this playlist: it is not signed", "REFUSED this playlist: it is not signed", "would refuse widget 5: bad signature", "REFUSED this download", "REFUSED move: it is not signed", "REFUSED shell: it is not signed")) g.refused(m)
        assertEquals("cur:1:0,fsr:1:0,mur:1:0,pur:2:0,wso:1:0", g.bad(Long.MIN_VALUE))
        assertEquals("", g.bad(System.nanoTime() / 1_000_000 + 5))        // told once, not again
        // Over the wire: a refusal is in the next question, and only in that one.
        val asked = java.util.concurrent.LinkedBlockingQueue<String>(); val srv = java.net.ServerSocket(0)
        Thread { while (!srv.isClosed) try { srv.accept().use { c -> val r = c.getInputStream().bufferedReader(); asked.add(r.readLine()); while (r.readLine().isNotEmpty()) { }; Thread.sleep(60); c.getOutputStream().write("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".toByteArray()) } } catch (e: Exception) { } }.apply { isDaemon = true; start() }
        val w = LockWatch(g, "http://127.0.0.1:${srv.localPort}") { }; w.start()
        val first = asked.poll(5, java.util.concurrent.TimeUnit.SECONDS)!!; val second = asked.poll(5, java.util.concurrent.TimeUnit.SECONDS)!!; w.stop(); srv.close()
        assertTrue(first, "&bad=cur:1:" in first && "pur:2:" in first); assertFalse(second, "bad=" in second)
    }
}
