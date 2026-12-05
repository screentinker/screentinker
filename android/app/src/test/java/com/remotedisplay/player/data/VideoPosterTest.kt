package com.remotedisplay.player.data

import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files

/**
 * A slide video's first-frame still on Android (VideoPoster, server lib/video-poster.js): the size
 * this screen keeps, the file names next to the video, what the WebView is answered with, and that
 * every copy goes with its video and never with anything else.
 */
class VideoPosterTest {

    private lateinit var dir: File
    private lateinit var cache: ContentCache
    private val server = "https://signage.example.com"

    @Before fun setUp() {
        dir = Files.createTempDirectory("postertest").toFile()
        cache = ContentCache(dir, OkHttpClient())
    }

    @After fun tearDown() {
        SlideMedia.setIndex(emptyList())
        dir.deleteRecursively()
    }

    // ---------------------------------------------------------------- size

    @Test fun `a 4K still is scaled to cover a 720p screen`() {
        assertEquals(1280 to 720, VideoPoster.targetSize(3840, 2160, 1280, 720))
    }

    @Test fun `never enlarged`() {
        assertEquals(640 to 360, VideoPoster.targetSize(640, 360, 3840, 2160))
    }

    @Test fun `it covers the screen, so a different shape keeps its own aspect`() {
        // 4:3 on 16:9: the width fills, the height is taller than the screen.
        assertEquals(1280 to 960, VideoPoster.targetSize(4000, 3000, 1280, 720))
        // Ultra-wide on 16:9: the height fills.
        assertEquals(1600 to 720, VideoPoster.targetSize(4000, 1800, 1280, 720))
    }

    @Test fun `orientation-agnostic - a portrait still on a landscape screen uses the long side`() {
        assertEquals(720 to 1280, VideoPoster.targetSize(2160, 3840, 1280, 720))
        assertEquals(VideoPoster.targetSize(3840, 2160, 720, 1280), VideoPoster.targetSize(3840, 2160, 1280, 720))
    }

    @Test fun `unknown sizes give no target`() {
        assertNull(VideoPoster.targetSize(0, 100, 1280, 720))
        assertNull(VideoPoster.targetSize(100, 100, 0, 720))
    }

    @Test fun `the screen key is long side then short side`() {
        assertEquals(1280 to 720, VideoPoster.screenKey(720, 1280))
        assertEquals(1280 to 720, VideoPoster.screenKey(1280, 720))
    }

    // ---------------------------------------------------------------- names

    @Test fun `names start with the video id so the janitor groups them with it`() {
        assertEquals("vid", CacheJanitor.idOf(VideoPoster.scaledName("vid", 5L, 1280, 720)))
        assertEquals("vid", CacheJanitor.idOf(VideoPoster.sourceName("vid", 5L)))
        assertTrue(VideoPoster.isScaledOf("vid.video-poster-5-1280x720.jpg", "vid", 5L))
        assertFalse(VideoPoster.isScaledOf("vid.video-poster-5-1280x720.jpg.part", "vid", 5L))
        assertFalse(VideoPoster.isScaledOf("vid.video-poster-5.src", "vid", 5L))
        assertFalse(VideoPoster.isScaledOf("vid.video-poster-6-1280x720.jpg", "vid", 5L))
        assertFalse(VideoPoster.isScaledOf("vid2.video-poster-5-1280x720.jpg", "vid", 5L))
    }

    @Test fun `leftovers are sources and half-written copies, never a finished copy or a video`() {
        assertTrue(VideoPoster.isLeftover("vid.video-poster-5.src"))
        assertTrue(VideoPoster.isLeftover("vid.video-poster-5.src.rev"))
        assertTrue(VideoPoster.isLeftover("vid.video-poster-5.src.part.tag"))
        assertTrue(VideoPoster.isLeftover("vid.video-poster-5-1280x720.jpg.part"))
        assertFalse(VideoPoster.isLeftover("vid.video-poster-5-1280x720.jpg"))
        assertFalse(VideoPoster.isLeftover("vid.mp4.part"))
        assertFalse(VideoPoster.isLeftover("vid.mp4"))
    }

    // ---------------------------------------------------------------- cache

    private fun write(name: String, bytes: String = "x") = File(dir, name).apply { writeText(bytes) }

    @Test fun `the still is never taken for the video itself`() {
        write("vid.video-poster-5-1280x720.jpg", "poster")
        assertNull(cache.getCachedFile("vid"))
        write("vid.mp4", "video")
        assertEquals("vid.mp4", cache.getCachedFile("vid")?.name)
    }

    @Test fun `install scales the source, keeps one copy, and drops older revisions and sizes`() {
        write("vid.mp4", "video")
        write("vid.video-poster-4-1280x720.jpg", "old revision")
        write("vid.video-poster-5-1920x1080.jpg", "other screen")
        write(VideoPoster.sourceName("vid", 5L), "original")
        val out = cache.installVideoPoster("vid", 5L, 1280, 720) { src, o -> o.writeText("scaled:" + src.readText()); true }
        assertNotNull(out)
        assertEquals("scaled:original", out!!.readText())
        val names = dir.list()!!.sorted()
        assertEquals(listOf("vid.mp4", "vid.video-poster-5-1280x720.jpg"), names)
        assertEquals(out, cache.getCachedVideoPoster("vid", 5L, 1280, 720))
        assertEquals(out, cache.getCachedVideoPoster("vid", 5L))
        assertNull(cache.getCachedVideoPoster("vid", 5L, 1920, 1080))
        assertNull(cache.getCachedVideoPoster("vid", 6L))
    }

    @Test fun `a failed scale leaves nothing behind and keeps the previous copy`() {
        write("vid.video-poster-4-1280x720.jpg", "previous")
        write(VideoPoster.sourceName("vid", 5L), "original")
        assertNull(cache.installVideoPoster("vid", 5L, 1280, 720) { _, o -> o.writeText("half"); false })
        assertEquals(listOf("vid.video-poster-4-1280x720.jpg"), dir.list()!!.sorted())
    }

    @Test fun `leftovers go at start, finished copies and videos stay`() {
        write("vid.mp4")
        write("vid.video-poster-5-1280x720.jpg")
        write("vid.video-poster-6.src")
        write("vid.video-poster-6.src.rev")
        write("vid.video-poster-6-1280x720.jpg.part")
        assertEquals(3, cache.removeVideoPosterLeftovers())
        assertEquals(listOf("vid.mp4", "vid.video-poster-5-1280x720.jpg"), dir.list()!!.sorted())
    }

    @Test fun `deleting the video deletes its still`() {
        write("vid.mp4")
        write("vid.video-poster-5-1280x720.jpg")
        write("other.video-poster-1-1280x720.jpg")
        cache.deleteContent("vid")
        assertEquals(listOf("other.video-poster-1-1280x720.jpg"), dir.list()!!.sorted())
    }

    @Test fun `the janitor reclaims a still together with its unreferenced video, never on its own`() {
        write("vid.mp4"); write("vid.mp4.rev")
        write("vid.video-poster-5-1280x720.jpg")
        write("keep.mp4"); write("keep.video-poster-2-1280x720.jpg")
        val janitor = CacheJanitor(dir, graceMs = 0L, freeBytes = { Long.MAX_VALUE }, totalBytes = { Long.MAX_VALUE })
        janitor.sweep(setOf("keep"))
        assertEquals(listOf("keep.mp4", "keep.video-poster-2-1280x720.jpg"), dir.list()!!.filter { !it.startsWith(".") }.sorted())
    }

    // ---------------------------------------------------------------- payload and WebView

    private fun slideWith(poster: JSONObject?) = JSONObject().put("widget_id", "w1").put("content_id", JSONObject.NULL)
        .put("widget_media", JSONArray().put(JSONObject().put("content_id", "vid").put("filepath", "clip.mp4")
            .put("content_rev", 3L).put("mime_type", "video/mp4").apply { if (poster != null) put("poster", poster) }))

    @Test fun `widget_media poster is parsed, and a bad one is ignored`() {
        val ok = SlideMedia.entriesOf(JSONArray().put(slideWith(JSONObject().put("filepath", "stp_a.jpg").put("rev", 9L))))
        assertEquals(SlideMedia.Poster("stp_a.jpg", 9L), ok.single().poster)
        for (bad in listOf(JSONObject().put("filepath", "../x.jpg").put("rev", 9L), JSONObject().put("filepath", "a\\b.jpg").put("rev", 9L),
                JSONObject().put("filepath", "stp_a.jpg").put("rev", 0L), JSONObject().put("rev", 9L))) {
            assertNull(SlideMedia.entriesOf(JSONArray().put(slideWith(bad))).single().poster)
        }
        assertNull(SlideMedia.entriesOf(JSONArray().put(slideWith(null))).single().poster)
    }

    @Test fun `the poster URL matches its video entry on the own server only`() {
        SlideMedia.indexItems(JSONArray().put(slideWith(JSONObject().put("filepath", "stp_a.jpg").put("rev", 9L))))
        assertEquals("vid", SlideMedia.matchPoster(server, "$server/uploads/content/stp_a.jpg", "GET")?.contentId)
        assertNull(SlideMedia.matchPoster("https://other.example.com", "$server/uploads/content/stp_a.jpg", "GET"))
        assertNull(SlideMedia.matchPoster(server, "$server/uploads/content/stp_a.jpg", "POST"))
        // The poster is not the video, and the video is not the poster.
        assertNull(SlideMedia.match(server, "$server/uploads/content/stp_a.jpg", "GET"))
        assertNull(SlideMedia.matchPoster(server, "$server/uploads/content/clip.mp4", "GET"))
    }
}
