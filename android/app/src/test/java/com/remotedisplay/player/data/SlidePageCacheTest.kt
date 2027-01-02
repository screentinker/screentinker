package com.remotedisplay.player.data

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.ServerSocket
import java.nio.file.Files
import java.util.Collections

class SlidePageCacheTest {

    private lateinit var dir: File
    private var sock: ServerSocket? = null
    private val requests = Collections.synchronizedList(ArrayList<String>())

    // What the fake server answers, by path.
    private var pageBody = ""
    private var pageType = "text/html; charset=utf-8"
    private var pageStatus = 200
    private var pageCsp = ""
    private val fontEtag = "\"f1\""

    @Before fun setUp() { dir = Files.createTempDirectory("slidepages").toFile() }

    @After fun tearDown() { sock?.close(); dir.deleteRecursively() }

    @Test fun `a held page is answered with the CSP header the server sent with it`() {
        val srv = server()
        val cache = SlidePageCache(dir)
        // A code template: the server's sandbox header is stored with the page and answered again.
        pageBody = "<!DOCTYPE html><script id=\"st-values\" type=\"application/json\">{}</script>"
        pageCsp = "sandbox allow-scripts; default-src 'none'; connect-src 'none'"
        val code = SlidePageCache.Key("t1", 1, false)
        assertTrue(cache.fetch(srv, "d", code))
        assertEquals(pageCsp, cache.cspFor(code))
        // A slide: the server sent no CSP, so none is answered (an empty header file says so).
        pageBody = "<body>slide</body>"
        pageCsp = ""
        val slide = SlidePageCache.Key("s1", 1, false)
        assertTrue(cache.fetch(srv, "d", slide))
        assertNull(cache.cspFor(slide))
        // The stored header wins over the marker: what the server said, not a guess.
        pageBody = "<body><script id=\"st-values\" type=\"application/json\">{}</script></body>"
        val odd = SlidePageCache.Key("s2", 1, false)
        assertTrue(cache.fetch(srv, "d", odd))
        assertNull(cache.cspFor(odd))
        assertNull("not held", cache.cspFor(SlidePageCache.Key("nope", 1, false)))
        // Dropped pages take their header file with them; kept ones keep it.
        cache.prune(setOf(code))
        assertFalse(File(dir, slide.fileName + ".csp").exists())
        assertEquals("sandbox allow-scripts; default-src 'none'; connect-src 'none'", cache.cspFor(code))
        assertEquals("one line, whatever arrives", "a  b", SlidePageCache.cleanCsp(" a\r\nb "))
    }

    @Test fun `a page held by an older build, without its header, falls back to the code marker`() {
        val cache = SlidePageCache(dir)
        val code = File(dir, "code.html").apply {
            // The prelude server lib/templates/render.js buildHtmlDocument writes, with a long meta CSP.
            writeText("<!DOCTYPE html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"" + "x".repeat(2000) + "\">" +
                "<meta name=\"referrer\" content=\"no-referrer\"><script id=\"st-values\" type=\"application/json\">{}</script><body></body>")
        }
        val slide = File(dir, "slide.html").apply { writeText("<!DOCTYPE html><html><body><div class=\"slide\">st-values</div></body></html>") }
        assertTrue(cache.isCodePage(code))
        assertFalse(cache.isCodePage(slide))
        assertTrue("unreadable: sandboxed, the safe answer", cache.isCodePage(File(dir, "missing.html")))
        assertEquals("sandbox allow-scripts", SlidePageCache.SANDBOX_CSP)
    }

    /** A minimal HTTP/1.1 server on a ServerSocket (com.sun.net.httpserver is not on the Android test classpath). */
    private fun server(): String {
        val s = ServerSocket(0)
        sock = s
        Thread {
            try {
                while (true) {
                    val c = s.accept()
                    try {
                        val r = BufferedReader(InputStreamReader(c.getInputStream(), Charsets.ISO_8859_1))
                        val target = (r.readLine() ?: "").split(" ").getOrElse(1) { "/" }
                        var inm: String? = null
                        while (true) {
                            val line = r.readLine() ?: break
                            if (line.isEmpty()) break
                            if (line.startsWith("If-None-Match:", ignoreCase = true)) inm = line.substringAfter(":").trim()
                        }
                        requests.add(target + (if (inm != null) " INM=$inm" else ""))
                        val path = target.substringBefore("?")
                        val (status, type, body, extra) = when {
                            path.startsWith("/api/widgets/") -> listOf(pageStatus.toString(), pageType, if (pageStatus == 200) pageBody else "",
                                if (pageCsp.isNotEmpty()) "Content-Security-Policy: $pageCsp\r\n" else "")
                            path.startsWith("/fonts/") && inm == fontEtag -> listOf("304", "", "", "")
                            path.startsWith("/fonts/") -> listOf("200", "font/woff2", "FONT:$path", "ETag: $fontEtag\r\n")
                            else -> listOf("404", "text/plain", "", "")
                        }
                        val bytes = body.toByteArray()
                        val out = c.getOutputStream()
                        out.write(("HTTP/1.1 $status X\r\n" + (if (type.isNotEmpty()) "Content-Type: $type\r\n" else "") + extra +
                            "Content-Length: ${bytes.size}\r\nConnection: close\r\n\r\n").toByteArray())
                        out.write(bytes)
                        out.flush()
                    } finally { c.close() }
                }
            } catch (e: Exception) { /* closed */ }
        }.also { it.isDaemon = true }.start()
        return "http://127.0.0.1:${s.localPort}"
    }

    private val page2fonts = "<style>@font-face{src:url(/fonts/inter.woff2) format('woff2')}" +
        "@font-face{src:url('/fonts/u/My%20Font.ttf') format('truetype')}" +
        "@font-face{src:url(\"/fonts/inter.woff2\")}</style><body>x</body>"

    @Test fun `font urls are read from the page, once each, nothing outside fonts`() {
        assertEquals(listOf("/fonts/inter.woff2", "/fonts/u/My%20Font.ttf"), SlidePageCache.fontPaths(page2fonts))
        assertEquals(emptyList<String>(), SlidePageCache.fontPaths("url(/uploads/content/a.png) url(/fonts/../secret) url(https://x/fonts/a.woff2)"))
    }

    @Test fun `a wall played as one TV never gets the ordinary page from the cache`() {
        val s = "https://sig.example.com"
        val plain = SlidePageCache.Key("w-1", 42, false); val wall = SlidePageCache.Key("w-1", 42, false, wall = true)
        assertEquals(wall, SlidePageCache.renderKeyOf(s, "$s/api/widgets/w-1/render?device=d&rev=42&wall=1#st-t0=1&st-sl=0.5,0,0.5,1", "GET"))
        assertNotEquals(plain.fileName, wall.fileName)
        assertEquals(SlidePageCache.renderUrl(s, "d", plain) + "&wall=1", SlidePageCache.renderUrl(s, "d", wall))
    }

    @Test fun `render requests are matched by origin, path, rev and transparency`() {
        val s = "https://sig.example.com"
        assertEquals(SlidePageCache.Key("w-1", 42, false), SlidePageCache.renderKeyOf(s, "$s/api/widgets/w-1/render?device=d&rev=42", "GET"))
        assertEquals(SlidePageCache.Key("w-1", 42, true), SlidePageCache.renderKeyOf(s, "$s/api/widgets/w-1/render?d=&rev=42&transparent=1#panel=x", "GET"))
        assertNull(SlidePageCache.renderKeyOf(s, "$s/api/widgets/w-1/render?device=d&rev=42", "POST"))
        assertNull(SlidePageCache.renderKeyOf(s, "$s/api/widgets/w-1/render?device=d", "GET"))
        assertNull(SlidePageCache.renderKeyOf(s, "https://other.example.com/api/widgets/w-1/render?rev=1", "GET"))
        assertNull(SlidePageCache.renderKeyOf(s, "$s/api/widgets/w-1/data?rev=1", "GET"))
        assertNull(SlidePageCache.renderKeyOf(s, "$s/api/widgets/../render?rev=1", "GET"))
        assertEquals("/fonts/u/My%20Font.ttf", SlidePageCache.fontPathOf(s, "$s/fonts/u/My%20Font.ttf", "GET"))
        assertNull(SlidePageCache.fontPathOf(s, "$s/uploads/content/a.png", "GET"))
        assertNull(SlidePageCache.fontPathOf("http://sig.example.com", "$s/fonts/inter.woff2", "GET"))
    }

    @Test fun `the render url is the one the player's WebViews load`() {
        val k = SlidePageCache.Key("w1", 7, true)
        assertEquals("https://s/api/widgets/w1/render?device=dev%201&rev=7&transparent=1", SlidePageCache.renderUrl("https://s/", "dev 1", k))
        assertEquals("https://s/api/widgets/w1/render?d=&rev=7", SlidePageCache.renderUrl("https://s", "", k.copy(transparent = false)))
    }

    @Test fun `fetch stores the page and its fonts, and the slide is then ready`() {
        val s = server(); pageBody = page2fonts
        val cache = SlidePageCache(dir)
        val key = SlidePageCache.Key("w1", 5, true)
        assertFalse(cache.isReady(key, emptyList()) { true })
        assertTrue(cache.fetch(s, "dev1", key))
        assertTrue(requests.any { it.startsWith("/api/widgets/w1/render?device=dev1&rev=5&transparent=1") })
        assertEquals(page2fonts, cache.pageFile(key)!!.readText())
        assertEquals("FONT:/fonts/inter.woff2", cache.fontFile("/fonts/inter.woff2")!!.readText())
        assertEquals("font/woff2", cache.fontMime("/fonts/u/My%20Font.ttf"))
        assertTrue(cache.isReady(key, emptyList()) { false })
        val media = listOf(SlideMedia.Entry("c1", "a.mp4", 3, "video/mp4"))
        assertFalse("a missing clip keeps it from being ready", cache.isReady(key, media) { false })
        assertTrue(cache.isReady(key, media) { it.contentId == "c1" })
        assertFalse("another rev is another page", cache.isReady(key.copy(rev = 6), emptyList()) { true })
        assertFalse("and so is the other transparency", cache.isReady(key.copy(transparent = false), emptyList()) { true })
    }

    @Test fun `a held page is not fetched again and a missing font is filled in`() {
        val s = server(); pageBody = page2fonts
        val cache = SlidePageCache(dir)
        val key = SlidePageCache.Key("w1", 5, false)
        assertTrue(cache.fetch(s, "", key))
        cache.fontFile("/fonts/inter.woff2")!!.delete()
        requests.clear()
        assertTrue(cache.fetch(s, "", key))
        assertEquals(listOf("/fonts/inter.woff2"), requests.toList())
        assertTrue(cache.isReady(key, emptyList()) { true })
    }

    @Test fun `a new page revalidates its fonts by ETag and keeps them on 304`() {
        val s = server(); pageBody = page2fonts
        val cache = SlidePageCache(dir)
        assertTrue(cache.fetch(s, "", SlidePageCache.Key("w1", 1, false)))
        requests.clear()
        assertTrue(cache.fetch(s, "", SlidePageCache.Key("w1", 2, false)))
        assertTrue(requests.contains("/fonts/inter.woff2 INM=$fontEtag"))
        assertEquals("FONT:/fonts/inter.woff2", cache.fontFile("/fonts/inter.woff2")!!.readText())
    }

    @Test fun `errors and non-pages are not stored`() {
        val s = server(); pageBody = "<html></html>"
        val cache = SlidePageCache(dir)
        pageStatus = 500
        assertFalse(cache.fetch(s, "", SlidePageCache.Key("w1", 1, false)))
        pageStatus = 200; pageType = "application/json"
        assertFalse(cache.fetch(s, "", SlidePageCache.Key("w1", 1, false)))
        assertNull(cache.pageFile(SlidePageCache.Key("w1", 1, false)))
        assertFalse("unreachable server", SlidePageCache(dir).fetch("http://127.0.0.1:1", "", SlidePageCache.Key("w2", 1, false)))
        assertFalse("an id that is not one", cache.fetch(s, "", SlidePageCache.Key("../x", 1, false)))
    }

    @Test fun `prune keeps the listed pages and their fonts, and nothing else`() {
        val s = server()
        val cache = SlidePageCache(dir)
        pageBody = page2fonts
        val keep = SlidePageCache.Key("w1", 2, false)
        assertTrue(cache.fetch(s, "", keep))
        assertTrue(cache.fetch(s, "", SlidePageCache.Key("w1", 1, false)))
        pageBody = "<style>src:url(/fonts/old.woff2)</style>"
        assertTrue(cache.fetch(s, "", SlidePageCache.Key("gone", 1, false)))
        File(dir, keep.fileName + ".tmp").writeText("in flight")
        File(dir, "other.html.tmp").writeText("stale")
        cache.prune(setOf(keep))
        assertNotNull(cache.pageFile(keep))
        assertNull(cache.pageFile(SlidePageCache.Key("w1", 1, false)))
        assertNull(cache.pageFile(SlidePageCache.Key("gone", 1, false)))
        assertNotNull(cache.fontFile("/fonts/inter.woff2"))
        assertNull(cache.fontFile("/fonts/old.woff2"))
        assertTrue("a kept page being written keeps its temp file", File(dir, keep.fileName + ".tmp").exists())
        assertFalse(File(dir, "other.html.tmp").exists())
    }

    @Test fun `widget media index tells cacheable from remote`() {
        val items = org.json.JSONArray()
            .put(org.json.JSONObject().put("widget_id", "a").put("widget_media", org.json.JSONArray()
                .put(org.json.JSONObject().put("content_id", "c1").put("filepath", "a.mp4").put("content_rev", 3))))
            .put(org.json.JSONObject().put("widget_id", "b").put("widget_media", org.json.JSONArray()
                .put(org.json.JSONObject().put("content_id", "c2").put("filepath", org.json.JSONObject.NULL).put("remote_url", "https://x/y.png"))))
            .put(org.json.JSONObject().put("widget_id", "c"))
        SlideMedia.indexItems(items)
        assertEquals(listOf("c1"), SlideMedia.mediaOfWidget("a")!!.entries.map { it.contentId })
        assertFalse(SlideMedia.mediaOfWidget("a")!!.uncacheable)
        assertTrue(SlideMedia.mediaOfWidget("b")!!.uncacheable)
        assertTrue(SlideMedia.mediaOfWidget("c")!!.entries.isEmpty())
        assertNull(SlideMedia.mediaOfWidget("unknown"))
        SlideMedia.indexItems(org.json.JSONArray())
    }
}
