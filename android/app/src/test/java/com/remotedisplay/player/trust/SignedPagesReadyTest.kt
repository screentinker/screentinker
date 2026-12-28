package com.remotedisplay.player.trust

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.Base64

/** Asked before a widget takes the screen: a refused page must leave what is on it alone, not put a black one up. */
class SignedPagesReadyTest {
    private val dir: File = Files.createTempDirectory("pages").toFile()
    private var asked = 0
    private fun pages(blocking: Boolean): SignedPages {
        var saved = JSONObject().put("enforce", blocking).toString()
        val g = TrustGuard({ saved }, { saved = it }, { Base64.getDecoder().decode(it) }, emergency = LabKeys.EMERGENCY, release = LabKeys.RELEASE)
        assertEquals(blocking, g.enforce)
        return SignedPages(dir, { "http://127.0.0.1:1" }, { "d" }, g) { asked++ }
    }
    private fun put(name: String, ok: Int) = File(dir, name).writeText("$ok\n\n<html>")
    private fun name(rev: Long, clear: Boolean = false) = com.remotedisplay.player.data.SlidePageCache.Key("w", rev, clear).fileName

    @Test fun blockingOffChangesNothing() { assertTrue(pages(false).ready("w", 1, false)); assertEquals(0, asked) }
    @Test fun nothingCheckedMeansNotYetAndIsAskedForOnce() {
        val p = pages(true)
        assertFalse(p.ready("w", 1, false)); assertFalse(p.ready("w", 1, false)); assertEquals(1, asked)
        assertFalse(p.ready("other", 1, false)); assertEquals(2, asked)
        put(name(1), 1); assertTrue(p.ready("w", 1, false))
    }
    @Test fun anEarlierCheckedOneWillDo() { put(name(1), 1); assertTrue(pages(true).ready("w", 2, false)); assertFalse(pages(true).ready("w", 2, true)) }
    @Test fun anUncheckedCopyDoesNot() { put(name(1), 0); assertFalse(pages(true).ready("w", 1, false)) }
    @Test fun aBadIdNever() { assertFalse(pages(true).ready("../w", 1, false)); assertEquals(0, asked) }

    // ---- an HTML bundle's page is code like a widget's
    @Test fun aBundleIsCheckedLikeAPage() {
        val key = com.remotedisplay.player.data.SlidePageCache.bundleKeyOf("https://s", "https://s/api/content/c1/bundle?rev=3&transparent=1", "GET")
        assertEquals(com.remotedisplay.player.data.SlidePageCache.Key("c1", 3, true, true), key)
        assertEquals("https://s/api/content/c1/bundle?device=d&rev=3&transparent=1&proof=1", com.remotedisplay.player.data.SlidePageCache.renderUrl("https://s", "d", key!!) + "&proof=1")
        assertNull(com.remotedisplay.player.data.SlidePageCache.bundleKeyOf("https://s", "https://other/api/content/c1/bundle?rev=3", "GET"))
        assertNull(pages(false).bundle("w", 1))                     // nothing signed: as before
        val p = pages(true)
        assertNotNull(p.bundle("w", 1)); assertNull(p.bundle("w", 1)!!.html); assertFalse(p.ready("w", 1, false, true))
        put(name(1), 0); assertNull(p.bundle("w", 1)!!.html)        // here, but never checked
        put(name(1), 1); assertEquals("<html>", p.bundle("w", 1)!!.html); assertTrue(p.ready("w", 1, false, true))
    }

    // ---- locked
    private fun locked(): SignedPages {
        var saved = JSONObject().put("locked", "EM-1").toString()
        return SignedPages(dir, { "http://127.0.0.1:1" }, { "d" }, TrustGuard({ saved }, { saved = it }, { Base64.getDecoder().decode(it) }, emergency = LabKeys.EMERGENCY, release = LabKeys.RELEASE)) { asked++ }
    }
    private fun item(rev: Long, type: String = "clock") = JSONObject().put("widget_id", "w").put("widget_rev", rev).put("widget_type", type)
    @Test fun lockedPlaysThatRevisionOnlyAndAsksNobody() {
        put(name(1), 1); val p = locked()
        assertTrue(p.ready("w", 1, false)); assertFalse(p.ready("w", 2, false)); assertNull(p.page(com.remotedisplay.player.data.SlidePageCache.Key("w", 2, false))); assertEquals(0, asked)
    }
    @Test fun forALockOnlyCheckedPagesThatNeedNobody() {
        put(name(1), 1); put(name(2), 0)
        assertTrue(SignedPages.holds(dir, item(1))); assertFalse(SignedPages.holds(dir, item(2))); assertFalse(SignedPages.holds(dir, item(3)))
        assertTrue(SignedPages.holds(dir, item(1, "holidaytinker")))
        File(dir, name(4)).writeText("1\n\n<html><script>fetch('data.json')</script>")
        assertFalse(SignedPages.holds(dir, item(4, "weather"))); assertTrue(SignedPages.holds(dir, item(4, "weather").put("widget_offline", true)))
        val p = JSONObject().put("assignments", org.json.JSONArray().put(item(1)).put(item(4, "weather")).put(JSONObject().put("widget_id", "w").put("remote_url", "http://x")))
        assertEquals(1, TrustGuard.offlineSafe(p, { SignedPages.holds(dir, it) }) { true }.getJSONArray("assignments").length())
        assertEquals(0, TrustGuard.offlineSafe(p) { true }.getJSONArray("assignments").length())
    }
    @Test fun whatNeedsTheNet() {
        for (h in listOf("<a><img src=\"/x.png\">", "<img src=https://a.b/x>", "<iframe srcdoc=x>", "a{background:url(//x/y)}", "new WebSocket(u)", "u='/api/x'", "<link rel=x>")) assertTrue(h, SignedPages.needsNet(h))
        for (h in listOf("<base href=\"http://s/\"><b>hi</b>", "<img src=\"data:image/png;base64,/api\">".replace("/api", "AA"), "@font-face{src:url('/fonts/a.woff2')}", "prefetch: 1")) assertFalse(h, SignedPages.needsNet(h))
    }
}
