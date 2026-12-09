package com.remotedisplay.player.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpareBundleStateTest {
    @Test fun aDrawnBundleIsShownRightAway() {
        val s = SpareBundleState()
        s.build("t", "k")
        assertFalse(s.onDrawn("t"))          // nobody waits yet
        assertEquals(SpareBundleState.Show.NOW, s.requestShow())
        assertFalse(s.waiting)
        val r = s.reveal()
        assertEquals("t", r.token)
        assertFalse(r.skip)
        assertNull(s.token)                  // spent
    }

    @Test fun aBundleThatHasNotDrawnIsWaitedForAndRevealedOnItsFrame() {
        val s = SpareBundleState()
        s.build("t", "k")
        assertEquals(SpareBundleState.Show.WAIT, s.requestShow())
        assertTrue(s.waiting)
        assertTrue(s.onDrawn("t"))           // the frame: reveal now
    }

    @Test fun aFrameFromAnotherBundleChangesNothing() {
        val s = SpareBundleState()
        s.build("t", "k")
        s.requestShow()
        assertFalse(s.onDrawn("old"))
        assertFalse(s.onDrawn(null))
        assertFalse(s.drawn)
    }

    @Test fun aCancelledWaitNoLongerReveals() {
        val s = SpareBundleState()
        s.build("t", "k")
        s.requestShow()
        s.cancelWait()
        assertFalse(s.waiting)
        assertFalse(s.onDrawn("t"))
    }

    @Test fun aSkipAskedWhileHiddenIsHandedOverAtTheReveal() {
        val s = SpareBundleState()
        s.build("t", "k")
        assertTrue(s.onSkipWhileHidden("t", "empty"))
        assertTrue(s.onSkipWhileHidden("t", "later"))   // kept, the first reason wins
        val r = s.reveal()
        assertTrue(r.skip)
        assertEquals("empty", r.reason)
    }

    @Test fun aSkipFromAnyOtherTokenIsNotKept() {
        val s = SpareBundleState()
        s.build("t", "k")
        assertFalse(s.onSkipWhileHidden("other", "x"))
        assertFalse(s.onSkipWhileHidden(null, "x"))
        assertFalse(s.reveal().skip)
    }

    @Test fun buildingTheNextBundleForgetsTheLastOne() {
        val s = SpareBundleState()
        s.build("a", "ka")
        s.onSkipWhileHidden("a", "x")
        s.onDrawn("a")
        s.build("b", "kb")
        assertEquals("kb", s.key)
        assertFalse(s.drawn)
        assertFalse(s.reveal().skip)
    }

    @Test fun clearedMeansNothingToReveal() {
        val s = SpareBundleState()
        s.build("t", "k")
        s.clear()
        assertNull(s.reveal().token)
    }
}
