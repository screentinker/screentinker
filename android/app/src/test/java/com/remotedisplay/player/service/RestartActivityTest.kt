package com.remotedisplay.player.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RestartActivityTest {
    @Test fun theFirstRestartIsImmediateThenItSlowsDown() {
        assertEquals(listOf(0L, 2L, 4L, 8L, 16L, 32L, 60L, 60L), (0..7).map { RestartActivity.waitMs(it) / 60_000L })
        assertEquals(3_600_000L, RestartActivity.waitMs(Int.MAX_VALUE))
    }
    @Test fun neverSoonerThanTheWait() {
        assertTrue(RestartActivity.due(0, 0L, 5L)); assertFalse(RestartActivity.due(1, 1_000L, 120_999L)); assertTrue(RestartActivity.due(1, 1_000L, 121_000L))
    }
    @Test fun aClockSetBackDoesNotHoldAStuckPlayer() = assertTrue(RestartActivity.due(6, 9_000_000L, 1_000L))
}
