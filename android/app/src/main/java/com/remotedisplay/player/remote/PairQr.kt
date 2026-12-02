package com.remotedisplay.player.remote

import android.graphics.Bitmap
import android.graphics.Color
import org.json.JSONObject

/**
 * #962: the pairing screen's QR code. The server sends `pair_link` in device:registered while the
 * screen is unpaired: `{ url, qr: { rows } }`, a dashboard deep link that opens the pair dialog with
 * this screen's code filled in (the person still confirms there). Built server-side
 * (server/lib/pair-link.js), drawn here from module rows like Identify, so no QR library is needed.
 * No link (no public server address, an older server) means the code shows alone, as before.
 */
object PairQr {
    private val URL_RE = Regex("^https?://[^\\s#]+/app#/pair\\?code=[0-9]{6}$")

    /** The QR rows of a well-formed pair_link, or null. The url must be the pair deep link. */
    fun parse(link: JSONObject?): List<String>? {
        if (link == null) return null
        val url = link.optString("url", "")
        if (!URL_RE.matches(url)) return null
        return IdentifyQr.parseRows(link.optJSONObject("qr")?.optJSONArray("rows"))
    }
}

/** Square module rows ('0'/'1') drawn black on white with a 4-module quiet zone, about targetPx wide. */
object QrBitmap {
    fun draw(rows: List<String>, targetPx: Int): Bitmap? {
        val n = rows.size
        val quiet = 4
        val cells = n + quiet * 2
        val scale = maxOf(1, targetPx / cells)
        val size = cells * scale
        return try {
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            bmp.eraseColor(Color.WHITE)
            val px = IntArray(scale * scale) { Color.BLACK }
            for (y in 0 until n) {
                val row = rows[y]
                for (x in row.indices) {
                    if (row[x] == '1') bmp.setPixels(px, 0, scale, (x + quiet) * scale, (y + quiet) * scale, scale, scale)
                }
            }
            bmp
        } catch (_: Throwable) {
            null
        }
    }
}
