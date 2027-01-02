package com.remotedisplay.player.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BedSyncTest {
    @Test fun `a bed in step is left alone`() {
        assertNull(BedSync.seekTo(40_000, 0, 40_200, 115_000))
    }

    @Test fun `a bed that started over mid-deck is moved to the slide`() {
        assertEquals(15_120L, BedSync.seekTo(15_000, 120, 120, 115_000))
    }

    @Test fun `just before and just after the loop point are close together`() {
        assertNull(BedSync.seekTo(0, 0, 114_900, 115_000))
    }

    @Test fun `a song shorter than the deck wraps`() {
        assertEquals(10_000L, BedSync.seekTo(40_000, 0, 0, 30_000))
    }

    @Test fun `an unknown duration does nothing`() {
        assertNull(BedSync.seekTo(40_000, 0, 0, -1))
    }
}
