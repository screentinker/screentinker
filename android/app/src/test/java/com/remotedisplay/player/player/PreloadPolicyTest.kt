package com.remotedisplay.player.player

import com.remotedisplay.player.player.PreloadPolicy.Stage
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * "Preload the next item" (docs/player-preload.md). The rule above all: a screen nobody touched
 * behaves as before. Absent is Standard, Standard on Android is "nothing ahead", and an offline
 * replay never changes the stage.
 */
class PreloadPolicyTest {
    @Test fun `the three stages parse, anything else is Standard`() {
        assertEquals(Stage.OFF, PreloadPolicy.parse("off"))
        assertEquals(Stage.IMAGES, PreloadPolicy.parse("images"))
        assertEquals(Stage.ALL, PreloadPolicy.parse("all"))
        for (v in listOf(null, "", "OFF", "video", "true", 1, true, JSONObject.NULL)) {
            assertEquals("$v", Stage.STANDARD, PreloadPolicy.parse(v))
        }
    }

    @Test fun `a live payload without the field is Standard, never off`() {
        assertEquals(Stage.STANDARD, PreloadPolicy.fromPayload(JSONObject("""{"orientation":"landscape"}"""), offlineState = false))
        assertEquals(Stage.STANDARD, PreloadPolicy.fromPayload(JSONObject("""{"preload_mode":null}"""), offlineState = false))
        assertEquals(Stage.ALL, PreloadPolicy.fromPayload(JSONObject("""{"preload_mode":"all"}"""), offlineState = false))
    }

    @Test fun `an offline schedule state leaves the stage alone`() {
        assertNull(PreloadPolicy.fromPayload(JSONObject("""{"assignments":[]}"""), offlineState = true))
        assertNull(PreloadPolicy.fromPayload(JSONObject("""{"preload_mode":"off"}"""), offlineState = true))
    }

    @Test fun `Standard is what Android did before - nothing ahead`() {
        assertEquals(Stage.OFF, PreloadPolicy.effective(Stage.STANDARD))
    }

    @Test fun `a chosen stage is honoured as chosen, whatever the memory`() {
        assertEquals(Stage.IMAGES, PreloadPolicy.effective(Stage.IMAGES))
        assertEquals(Stage.ALL, PreloadPolicy.effective(Stage.ALL))
        assertEquals(Stage.OFF, PreloadPolicy.effective(Stage.OFF))
    }

    @Test fun `images warm on both chosen stages, video only on all`() {
        assertFalse(PreloadPolicy.warmsImages(Stage.OFF))
        assertTrue(PreloadPolicy.warmsImages(Stage.IMAGES))
        assertTrue(PreloadPolicy.warmsImages(Stage.ALL))
        assertFalse(PreloadPolicy.warmsVideo(Stage.IMAGES))
        assertTrue(PreloadPolicy.warmsVideo(Stage.ALL))
    }

    @Test fun `the reported stage uses the server's spelling, and Standard reports what it does (off)`() {
        assertEquals("off", PreloadPolicy.wire(Stage.OFF))
        assertEquals("images", PreloadPolicy.wire(Stage.IMAGES))
        assertEquals("all", PreloadPolicy.wire(Stage.ALL))
        assertEquals("off", PreloadPolicy.wire(PreloadPolicy.effective(Stage.STANDARD)))
    }

    @Test fun bundlesAreBuiltAheadOnlyOnImagesAndVideosWithMemoryToSpare() {
        val plenty = 800L * 1024 * 1024
        assertTrue(PreloadPolicy.buildsBundleAhead(Stage.ALL, false, false, plenty))
        assertFalse("Images only builds slides, not bundles", PreloadPolicy.buildsBundleAhead(Stage.IMAGES, false, false, plenty))
        assertFalse(PreloadPolicy.buildsBundleAhead(Stage.OFF, false, false, plenty))
        assertFalse("a low-RAM device loads it the old way", PreloadPolicy.buildsBundleAhead(Stage.ALL, true, false, plenty))
        assertFalse("the system reports low memory", PreloadPolicy.buildsBundleAhead(Stage.ALL, false, true, plenty))
        assertFalse("too little free", PreloadPolicy.buildsBundleAhead(Stage.ALL, false, false, PreloadPolicy.BUNDLE_MIN_AVAIL_BYTES - 1))
        assertTrue("at the floor", PreloadPolicy.buildsBundleAhead(Stage.ALL, false, false, PreloadPolicy.BUNDLE_MIN_AVAIL_BYTES))
        assertFalse("unknown (0) counts as too little", PreloadPolicy.buildsBundleAhead(Stage.ALL, false, false, 0L))
    }
}
