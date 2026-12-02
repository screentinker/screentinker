package com.remotedisplay.player.remote

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** #962: the pairing-screen QR link sent in device:registered. */
class PairQrTest {

    private fun link(url: String, rows: List<String>?) = JSONObject().apply {
        put("url", url)
        if (rows != null) put("qr", JSONObject().put("rows", JSONArray(rows)))
    }

    @Test
    fun aPairDeepLinkWithSquareRowsParses() {
        val rows = PairQr.parse(link("https://signage.example.com/app#/pair?code=123456", listOf("10", "01")))
        assertEquals(listOf("10", "01"), rows)
    }

    @Test
    fun anythingElseShowsTheCodeAlone() {
        assertNull(PairQr.parse(null))
        assertNull(PairQr.parse(link("https://signage.example.com/app#/pair?code=12345", listOf("1"))))       // 5 digits
        assertNull(PairQr.parse(link("https://signage.example.com/app#/device/abc", listOf("1"))))           // not a pair link
        assertNull(PairQr.parse(link("javascript:alert(1)//app#/pair?code=123456", listOf("1"))))            // not http(s)
        assertNull(PairQr.parse(link("https://signage.example.com/app#/pair?code=123456", null)))           // no rows
        assertNull(PairQr.parse(link("https://signage.example.com/app#/pair?code=123456", listOf("10", "1")))) // not square
    }
}
