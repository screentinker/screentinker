package com.remotedisplay.player.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** QA devices-p6-1 / p6-3: proof of play per zone of a multi-zone layout (the web player's zoneLogShow). */
class ZonePlayLogTest {
    private val events = ArrayList<String>()
    private val log = ZonePlayLog { e, p, _ -> events.add("$e:${p.zoneId}:${p.id}:${p.name}") }
    private fun item(s: String) = JSONObject(s)
    private val vid = item("""{"content_id":"c-vid","filename":"qa.mp4","duration_sec":12}""")
    private val imgA = item("""{"content_id":"c-a","filename":"a.png","duration_sec":6}""")
    private val imgB = item("""{"content_id":"c-b","filename":"b.png","duration_sec":6}""")

    @Test
    fun `each zone records its own plays and ends its previous item`() {
        log.shown("L", vid)
        log.shown("R", imgA)
        log.shown("R", imgB)
        assertEquals(listOf("play_start:L:c-vid:qa.mp4", "play_start:R:c-a:a.png", "play_end:R:c-a:a.png", "play_start:R:c-b:b.png"), events)
    }

    @Test
    fun `a one-item zone loop ends the play and starts a new one`() {
        log.shown("L", vid)
        log.loop("L")
        log.loop("L")
        assertEquals(listOf("play_start:L:c-vid:qa.mp4", "play_end:L:c-vid:qa.mp4", "play_start:L:c-vid:qa.mp4",
            "play_end:L:c-vid:qa.mp4", "play_start:L:c-vid:qa.mp4"), events)
    }

    @Test
    fun `tearing the stage down ends every open zone play, once`() {
        log.shown("L", vid); log.shown("R", imgA)
        events.clear()
        log.endAll()
        log.endAll()
        assertEquals(listOf("play_end:L:c-vid:qa.mp4", "play_end:R:c-a:a.png").sorted(), events.sorted())
    }

    @Test
    fun `a widget is keyed by its widget id and named from widget_name, a hold and log_play 0 start nothing`() {
        log.shown("R", item("""{"content_id":null,"widget_id":"w-clock","filename":null,"widget_name":"Clock","widget_type":"clock"}"""))
        log.shown("R", item("""{"content_id":null,"mime_type":"application/x-st-hold","remote_url":"hold://freeze"}"""))
        log.shown("R", item("""{"content_id":"c-q","filename":"q.png","log_play":0}"""))
        assertEquals(listOf("play_start:R:w-clock:Clock", "play_end:R:w-clock:Clock"), events)
    }

    @Test
    fun `nothing starts while logging is off, but an open play still ends`() {
        log.shown("L", vid)
        log.enabled = { false }
        log.shown("L", imgA)
        log.loop("L")
        assertEquals(listOf("play_start:L:c-vid:qa.mp4", "play_end:L:c-vid:qa.mp4"), events)
    }

    @Test
    fun `layout_id rides along on a campaign layout step`() {
        val plays = ArrayList<ZonePlayLog.Play>()
        val l = ZonePlayLog { _, p, _ -> plays.add(p) }
        l.layoutId = "lay-1"
        l.shown("Z", imgA)
        assertEquals("lay-1", plays.single().layoutId)
    }
}
