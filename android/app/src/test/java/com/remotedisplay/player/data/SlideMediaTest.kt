package com.remotedisplay.player.data

import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SlideMediaTest {

    private val server = "https://signage.example.com"

    private fun slide(vararg media: JSONObject) = JSONObject()
        .put("widget_id", "w1").put("content_id", JSONObject.NULL)
        .put("widget_media", JSONArray().apply { media.forEach { put(it) } })

    private fun media(id: String, path: String?, rev: Long = 7L, remote: String? = null, mime: String? = "video/mp4") =
        JSONObject().put("content_id", id).put("filepath", path ?: JSONObject.NULL).put("content_rev", rev)
            .put("mime_type", mime ?: JSONObject.NULL).apply { if (remote != null) put("remote_url", remote) }

    @After fun reset() = SlideMedia.setIndex(emptyList())

    @Test fun `entries come from widget_media only, deduplicated, remote and pathless skipped`() {
        val items = JSONArray()
            .put(JSONObject().put("content_id", "c-video").put("filepath", "wall.mp4"))   // plain item: not slide media
            .put(slide(media("a", "a.mp4"), media("b", "b.jpg", mime = null), media("r", "r.mp4", remote = "https://x/r.mp4"), media("n", null)))
            .put(slide(media("a", "a.mp4")))
            .put(slide(media("t", "../etc/passwd"), media("u", "dir\\x.mp4")))
        val e = SlideMedia.entriesOf(items)
        assertEquals(listOf("a", "b"), e.map { it.contentId })
        assertEquals(7L, e[0].rev)
        assertEquals("video/mp4", SlideMedia.mimeOf(e[0]))
        assertEquals("image/jpeg", SlideMedia.mimeOf(e[1]))
    }

    @Test fun `JSON null fields are absent, not the string null`() {
        val m = JSONObject().put("content_id", "a").put("filepath", "a.mp4").put("remote_url", JSONObject.NULL).put("mime_type", JSONObject.NULL)
        val e = SlideMedia.entriesOf(JSONArray().put(slide(m)))
        assertEquals(1, e.size)
        assertNull(e[0].mimeType)
    }

    @Test fun `match needs same origin, GET, upload prefix and a listed file`() {
        SlideMedia.setIndex(SlideMedia.entriesOf(JSONArray().put(slide(media("a", "Clip 1 ä.mp4")))))
        val url = "$server/uploads/content/Clip%201%20%C3%A4.mp4"
        assertEquals("a", SlideMedia.match(server, url, "GET")?.contentId)
        assertEquals("a", SlideMedia.match("$server/", url, null)?.contentId)
        assertEquals("a", SlideMedia.match("https://SIGNAGE.example.com:443", url, "GET")?.contentId)
        assertNull(SlideMedia.match(server, url, "POST"))
        assertNull(SlideMedia.match("http://signage.example.com", url, "GET"))
        assertNull(SlideMedia.match("https://signage.example.com:8443", url, "GET"))
        assertNull(SlideMedia.match(server, "https://evil.example.com/uploads/content/Clip%201%20%C3%A4.mp4", "GET"))
        assertNull(SlideMedia.match(server, "$server/uploads/content/other.mp4", "GET"))
        assertNull(SlideMedia.match(server, "$server/api/content/a/file", "GET"))
        assertNull(SlideMedia.match(server, "not a url", "GET"))
    }

    @Test fun `match with a query string still matches the file`() {
        SlideMedia.setIndex(SlideMedia.entriesOf(JSONArray().put(slide(media("a", "a.mp4")))))
        assertEquals("a", SlideMedia.match(server, "$server/uploads/content/a.mp4?v=3", "GET")?.contentId)
    }

    @Test fun `empty index matches nothing`() {
        assertNull(SlideMedia.match(server, "$server/uploads/content/a.mp4", "GET"))
    }

    @Test fun `ranges`() {
        val len = 1000L
        assertNull(SlideMedia.parseRange(null, len))
        assertNull(SlideMedia.parseRange("", len))
        assertNull(SlideMedia.parseRange("items=0-1", len))
        assertNull(SlideMedia.parseRange("bytes=0-1,5-6", len))
        assertNull(SlideMedia.parseRange("bytes=abc", len))
        assertNull(SlideMedia.parseRange("bytes=5-2", len))
        assertEquals(SlideMedia.Range(0, 999), SlideMedia.parseRange("bytes=0-", len))
        assertEquals(SlideMedia.Range(100, 199), SlideMedia.parseRange("bytes=100-199", len))
        assertEquals(SlideMedia.Range(900, 999), SlideMedia.parseRange("bytes=900-5000", len))
        assertEquals(SlideMedia.Range(900, 999), SlideMedia.parseRange("bytes=-100", len))
        assertEquals(SlideMedia.Range(0, 999), SlideMedia.parseRange("bytes=-5000", len))
        assertEquals(SlideMedia.Range(999, 999), SlideMedia.parseRange("Bytes= 999-", len))
        assertEquals(100L, SlideMedia.Range(100, 199).count)
        assertTrue(SlideMedia.parseRange("bytes=1000-", len) === SlideMedia.UNSATISFIABLE)
        assertTrue(SlideMedia.parseRange("bytes=-0", len) === SlideMedia.UNSATISFIABLE)
    }
}
