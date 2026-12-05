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

    @Test fun `Standard is what Android did before - nothing ahead - on every device`() {
        assertEquals(Stage.OFF, PreloadPolicy.effective(Stage.STANDARD, lowRam = false))
        assertEquals(Stage.OFF, PreloadPolicy.effective(Stage.STANDARD, lowRam = true))
    }

    @Test fun `a chosen stage is honoured, except on a weak device`() {
        assertEquals(Stage.IMAGES, PreloadPolicy.effective(Stage.IMAGES, lowRam = false))
        assertEquals(Stage.ALL, PreloadPolicy.effective(Stage.ALL, lowRam = false))
        assertEquals(Stage.OFF, PreloadPolicy.effective(Stage.OFF, lowRam = false))
        assertEquals(Stage.OFF, PreloadPolicy.effective(Stage.IMAGES, lowRam = true))
        assertEquals(Stage.OFF, PreloadPolicy.effective(Stage.ALL, lowRam = true))
    }

    @Test fun `weak means Android says low-RAM, or under 2 GB`() {
        val gb = 1024L * 1024 * 1024
        assertTrue(PreloadPolicy.isLowRam(true, 8 * gb))
        assertTrue(PreloadPolicy.isLowRam(false, 2 * gb - 1))
        assertTrue(PreloadPolicy.isLowRam(false, gb))
        assertFalse(PreloadPolicy.isLowRam(false, 2 * gb))
        assertFalse(PreloadPolicy.isLowRam(false, 4 * gb))
        assertFalse("an unknown size is not a reason to switch it off", PreloadPolicy.isLowRam(false, 0))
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
        assertEquals("off", PreloadPolicy.wire(PreloadPolicy.effective(Stage.STANDARD, false)))
    }
}
