package com.remotedisplay.player.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Release review M-5: a retryable device:auth-error must not cost the screen its pairing, and no
 * live play event goes out before device:registered (the server refuses it, so the play was lost).
 */
class AuthRejectionTest {

    @Test fun THE_BUG_not_authenticated_with_retry_keeps_the_pairing() {
        assertTrue(AuthRejection.isRetryable("Not authenticated. Send device:register first.", true, "not_registered"))
        assertTrue("the server's wording alone is enough", AuthRejection.isRetryable("Not authenticated. Send device:register first.", false, null))
        assertTrue(AuthRejection.isRetryable("Registration failed, please retry", false, ""))
        assertTrue("any answer flagged retry", AuthRejection.isRetryable("Busy", true, null))
    }

    @Test fun a_definite_rejection_still_clears() {
        assertFalse(AuthRejection.isRetryable("Invalid device token", false, null))
        assertFalse(AuthRejection.isRetryable("Authentication failed. Please re-pair this device.", false, ""))
        assertFalse("a dead enrolment key is dropped whatever else it says", AuthRejection.isRetryable("Unknown key", true, "enrol_key_unknown"))
        assertFalse(AuthRejection.isRetryable(null, false, null))
    }

    @Test fun no_live_play_before_registered_the_play_goes_up_whole_after() {
        // Connected, register not answered yet: not live, so the start is remembered offline.
        assertFalse(AuthRejection.playLive(connected = true, registered = false))
        // The item ends once registered: the remembered start makes it QUEUE_WHOLE, not a bare end.
        val live = AuthRejection.playLive(connected = true, registered = true)
        assertTrue(live)
        assertEquals(OfflinePlayEnd.Action.QUEUE_WHOLE, OfflinePlayEnd.decide(live, "c1", "c1"))
        assertEquals(OfflinePlayEnd.Action.SEND_END, OfflinePlayEnd.decide(live, null, "c1"))
        assertFalse(AuthRejection.playLive(connected = false, registered = true))
    }
}
