package com.remotedisplay.player.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** QA devices-p6-4: the name a play is recorded under (the native Pi player's display_name rule). */
class PlayNameTest {
    private fun o(s: String) = JSONObject(s)

    @Test
    fun `an emergency alert card is named from widget_name, never the string null`() {
        // The server's card item (server/lib/cap/feeds.js cardItem): filename null, name in widget_name.
        val card = o("""{"content_id":null,"widget_id":"w1","filename":null,"widget_name":"Emergency alert: Fire drill","widget_type":"cap_alert","interrupt":true}""")
        assertEquals("Emergency alert: Fire drill", PlayName.of(card))
    }

    @Test
    fun `an alert with a plain name gets the prefix, one with none reads Emergency alert`() {
        assertEquals("Emergency alert: Storm", PlayName.of(o("""{"filename":null,"widget_name":"Storm","widget_type":"cap_alert"}""")))
        assertEquals("Emergency alert", PlayName.of(o("""{"filename":null,"widget_name":null,"interrupt":true}""")))
    }

    @Test
    fun `filename first, then widget_name, name, title, widget type, mime, content`() {
        assertEquals("a.mp4", PlayName.of(o("""{"filename":"a.mp4","widget_name":"W"}""")))
        assertEquals("Clock", PlayName.of(o("""{"filename":null,"widget_name":"Clock","widget_type":"clock"}""")))
        assertEquals("T", PlayName.of(o("""{"filename":"  ","title":"T"}""")))
        assertEquals("clock", PlayName.of(o("""{"filename":null,"widget_type":"clock"}""")))
        assertEquals("image/png", PlayName.of(o("""{"mime_type":"image/png"}""")))
        assertEquals("content", PlayName.of(o("{}")))
    }

    @Test
    fun `a stream address is never a name`() {
        assertEquals("video/rtsp", PlayName.of(o("""{"filename":"rtsp://user:pw@cam/1","mime_type":"video/rtsp"}""")))
    }

    @Test
    fun `QA pass 7 - an alert card is named from its headline, else its widget_name`() {
        val card = """"widget_id":"w1","filename":null,"widget_name":"Emergency alert: Emergency alert (dashboard)","widget_type":"cap_alert","interrupt":true"""
        assertEquals("Emergency alert: Fire drill in progress", PlayName.of(o("{$card,\"alert_headline\":\"Fire drill in progress\"}")))
        assertEquals("Emergency alert: Emergency alert (dashboard)", PlayName.of(o("{$card,\"alert_headline\":null}")))
        assertEquals("Emergency alert: Emergency alert (dashboard)", PlayName.of(o("{$card,\"alert_headline\":\"  \"}")))
        assertEquals("Emergency alert: Emergency alert (dashboard)", PlayName.of(o("{$card}")))
        assertEquals("Clock", PlayName.of(o("""{"widget_name":"Clock","widget_type":"clock","alert_headline":"x"}""")))
    }

    @Test
    fun `str reads a JSON null as the fallback`() {
        assertEquals("unknown", PlayName.str(o("""{"filename":null}"""), "filename", "unknown"))
        assertEquals("x", PlayName.str(o("""{"filename":"x"}"""), "filename", "unknown"))
    }
}
