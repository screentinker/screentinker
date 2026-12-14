package com.remotedisplay.player.service

/**
 * What a play_end does with the play the player opened while offline (#299, QA pass 7 devices-p7-4).
 *
 * A play that STARTED with the socket down has no row on the server. Ending it offline queues it
 * whole (its real start and end), as before. Ending it once the socket is back used to send a bare
 * play_end, which closed nothing because the server never saw the start, and the remembered start
 * was dropped: one lost play per outage, the item on screen when the player reconnected. It is now
 * queued whole and flushed, as the web player does ("Started offline, ended online").
 *
 * Pure, so the rule is pinned on the JVM (WebSocketService owns a socket and a Handler).
 */
object OfflinePlayEnd {
    enum class Action { QUEUE_WHOLE, SEND_END, DROP }

    /**
     * @param openContentId the id remembered by the offline play_start, or null when none is open.
     * @param endedContentId the id of the item that ended.
     */
    @JvmStatic
    fun decide(connected: Boolean, openContentId: String?, endedContentId: String): Action = when {
        openContentId != null && openContentId == endedContentId -> Action.QUEUE_WHOLE
        connected -> Action.SEND_END
        // Offline with no matching start: discarded rather than given an invented start time.
        else -> Action.DROP
    }
}
