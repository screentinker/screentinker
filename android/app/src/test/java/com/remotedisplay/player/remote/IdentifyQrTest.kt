package com.remotedisplay.player.remote

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** #964: the pure half of the Identify overlay (QR rows and duration from the server payload). */
class IdentifyQrTest {

    @Test
    fun durationIsClampedAndDefaults() {
        assertEquals(10, IdentifyQr.clampDuration(Double.NaN))
        assertEquals(3, IdentifyQr.clampDuration(0.0))
        assertEquals(60, IdentifyQr.clampDuration(600.0))
        assertEquals(15, IdentifyQr.clampDuration(15.0))
    }

    @Test
    fun squareBinaryRowsParse() {
        val rows = IdentifyQr.parseRows(JSONArray(listOf("101", "010", "111")))
        assertEquals(listOf("101", "010", "111"), rows)
    }

    @Test
    fun anythingElseIsRefusedSoTheNameShowsAlone() {
        assertNull(IdentifyQr.parseRows(null))
        assertNull(IdentifyQr.parseRows(JSONArray()))
        assertNull(IdentifyQr.parseRows(JSONArray(listOf("10", "010"))))        // not square
        assertNull(IdentifyQr.parseRows(JSONArray(listOf("1x", "01"))))         // not binary
    }
}
