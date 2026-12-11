package com.remotedisplay.player.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StillClipTest {

    @Test
    fun `an image clip is H264 Constrained Baseline at one frame per second`() {
        // What the server's still encoder writes: profile 66, constraint_set0+1 (0xC0), level 5.1 / 5.0 / 4.0.
        assertTrue(StillClip.isStillClip("video/avc", "avc1.42C033", 1.0f))
        assertTrue(StillClip.isStillClip("video/avc", "avc1.42c032", 1.0f))
        assertTrue(StillClip.isStillClip("video/avc", "avc1.42C028", 0.98f))
    }

    @Test
    fun `real video is not mistaken for an image clip`() {
        assertFalse("ordinary frame rate", StillClip.isStillClip("video/avc", "avc1.42C033", 30f))
        assertFalse("High profile", StillClip.isStillClip("video/avc", "avc1.640033", 1.0f))
        assertFalse("plain Baseline, not Constrained", StillClip.isStillClip("video/avc", "avc1.420033", 1.0f))
        assertFalse("HEVC", StillClip.isStillClip("video/hevc", "hvc1.1.6.L153.B0", 1.0f))
        assertFalse("no codecs string", StillClip.isStillClip("video/avc", null, 1.0f))
        assertFalse("unknown frame rate", StillClip.isStillClip("video/avc", "avc1.42C033", -1f))
    }

    @Test
    fun `the plane holds the outgoing image only when the decoder will be kept`() {
        // Image clip to image clip on the plane, decoder sized for every image clip: no cover still.
        assertTrue(StillClip.holdPlaneOnSwitch(outgoingIsImageClip = true, onNativePlane = true, decoderSizedForImageClips = true))
        // Anything else may get a new decoder, and the plane can show black meanwhile: keep the cover.
        assertFalse("from a real video", StillClip.holdPlaneOnSwitch(false, true, true))
        assertFalse("TextureView, not the plane", StillClip.holdPlaneOnSwitch(true, false, true))
        assertFalse("decoder not sized for image clips (not adaptive, or not rated for 4K)", StillClip.holdPlaneOnSwitch(true, true, false))
    }

    @Test
    fun `the input buffer matches media3 for H264, half the raw 16-aligned picture`() {
        // 3840x2160: 240 x 135 macroblocks, 256 pixels each, 1.5 bytes per pixel, halved.
        assertEquals(6_220_800, StillClip.h264MaxInputSize(3840, 2160))
        // Sizes are rounded up to whole macroblocks, as media3 does (and the server's intraBudget).
        assertEquals(StillClip.h264MaxInputSize(3248, 2160), StillClip.h264MaxInputSize(3240, 2160))
    }
}
