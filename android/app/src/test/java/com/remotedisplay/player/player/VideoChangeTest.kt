package com.remotedisplay.player.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #1240: a change into a video paused (the clip stood still on its first frame for the whole wipe)
 * and drew bars it never had on screen (a cover clip's frame framed as contain, the letterbox black
 * instead of the screen's colour). The pure half of the fix; the wiring is MediaPlayerManager.
 */
class VideoChangeTest {

    private fun fx(shader: String, vararg params: Pair<String, Float>) = TransitionEffect(shader, mapOf(*params))

    @Test
    fun thePlainCrossfadeFadesOverThePlayingClip() {
        assertTrue(VideoChange.fadesLive(fx("Crossfade")))
        assertTrue(VideoChange.fadesLive(fx("Crossfade", "ease" to 1f, "dipToBlack" to 0f)))
        // the server sends every declared param resolved; a linear one still fades live
        assertTrue(VideoChange.fadesLive(fx("Crossfade", "ease" to 0f, "dipToBlack" to 0f)))
    }

    @Test
    fun aCrossfadeThatDipsToBlackAndEveryOtherEffectKeepTheWipe() {
        assertFalse(VideoChange.fadesLive(fx("Crossfade", "dipToBlack" to 0.5f)))
        assertFalse(VideoChange.fadesLive(fx("CRTCollapse")))
        assertFalse(VideoChange.fadesLive(fx("crossfade")))   // ids are exact, as in the manifest
        assertFalse(VideoChange.fadesLive(null))
    }

    @Test
    fun theOutgoingFrameKeepsTheFitItWasShownWith() {
        // a grabbed video frame is the TextureView's picture, shaped by the clip's own fit
        assertEquals(FullScreenFit.COVER, VideoChange.outgoingFit(false, FullScreenFit.CONTAIN, FullScreenFit.COVER))
        assertEquals(FullScreenFit.FILL, VideoChange.outgoingFit(false, FullScreenFit.CONTAIN, FullScreenFit.FILL))
        assertEquals(FullScreenFit.CONTAIN, VideoChange.outgoingFit(false, FullScreenFit.COVER, FullScreenFit.CONTAIN))
        // an image is the bitmap it was mounted with, framed by the image's fit
        assertEquals(FullScreenFit.COVER, VideoChange.outgoingFit(true, FullScreenFit.COVER, FullScreenFit.CONTAIN))
        assertEquals(FullScreenFit.CONTAIN, VideoChange.outgoingFit(true, "bogus", FullScreenFit.FILL))
    }

    @Test
    fun theFadeEasesLikeTheShader() {
        assertEquals(0f, VideoChange.ease(0f), 0f)
        assertEquals(1f, VideoChange.ease(1f), 0f)
        assertEquals(0.5f, VideoChange.ease(0.5f), 1e-6f)
        assertTrue(VideoChange.ease(0.25f) < 0.25f)   // slow in
        assertTrue(VideoChange.ease(0.75f) > 0.75f)   // slow out
        assertEquals(0f, VideoChange.ease(-1f), 0f)
        assertEquals(1f, VideoChange.ease(2f), 0f)
        assertEquals(0f, VideoChange.ease(Float.NaN), 0f)
    }
}
