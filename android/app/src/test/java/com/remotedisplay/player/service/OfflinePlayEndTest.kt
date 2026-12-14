package com.remotedisplay.player.service

import com.remotedisplay.player.service.OfflinePlayEnd.Action
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * QA pass 7 devices-p7-4: the item on screen when the socket comes back started offline. Its end
 * queues it whole (and flushes) instead of a bare play_end that closes nothing on the server.
 */
class OfflinePlayEndTest {
    @Test
    fun `started offline, ended online - queued whole`() {
        assertEquals(Action.QUEUE_WHOLE, OfflinePlayEnd.decide(connected = true, openContentId = "c1", endedContentId = "c1"))
    }

    @Test
    fun `started and ended offline - queued whole, as before`() {
        assertEquals(Action.QUEUE_WHOLE, OfflinePlayEnd.decide(connected = false, openContentId = "c1", endedContentId = "c1"))
    }

    @Test
    fun `a live play ends live`() {
        assertEquals(Action.SEND_END, OfflinePlayEnd.decide(connected = true, openContentId = null, endedContentId = "c1"))
        assertEquals(Action.SEND_END, OfflinePlayEnd.decide(connected = true, openContentId = "other", endedContentId = "c1"))
    }

    @Test
    fun `offline with no matching start - dropped, never given an invented start`() {
        assertEquals(Action.DROP, OfflinePlayEnd.decide(connected = false, openContentId = null, endedContentId = "c1"))
        assertEquals(Action.DROP, OfflinePlayEnd.decide(connected = false, openContentId = "other", endedContentId = "c1"))
    }
}
