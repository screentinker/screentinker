package com.remotedisplay.player.remote

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject

/**
 * #964: the Identify overlay. The screen covers itself for a few seconds with its own name and a
 * QR code that opens its dashboard page, so someone in front of a wall of panels can tell which is
 * which.
 *
 * The server builds the payload (server/lib/identify.js): `name`, `url`, `duration_sec`, and the QR
 * as `qr.rows`, one '0'/'1' string per row. The panel never needs a QR library or its own name.
 *
 * Drawn into [host] (pipLayout, the top-level layer above the playing video surface), on top of
 * playback and never touching it. A second identify replaces the first and restarts the timer.
 */
class IdentifyOverlay(private val activity: Activity, private val host: ViewGroup) {

    private val handler = Handler(Looper.getMainLooper())
    private var view: View? = null
    private val hideRunnable = Runnable { hide() }

    /** Must be called on the UI thread. */
    fun show(payload: JSONObject?) {
        hide()
        val p = payload ?: JSONObject()
        val secs = IdentifyQr.clampDuration(p.optDouble("duration_sec", Double.NaN))
        val name = p.optString("name", "")
        val url = p.optString("url", "")
        val rows = IdentifyQr.parseRows(p.optJSONObject("qr")?.optJSONArray("rows"))

        val dm = activity.resources.displayMetrics
        val short = minOf(host.width.takeIf { it > 0 } ?: dm.widthPixels, host.height.takeIf { it > 0 } ?: dm.heightPixels)

        val column = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        column.addView(TextView(activity).apply {
            text = name
            setTextColor(Color.WHITE)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_PX, short * 0.12f)
            setShadowLayer(12f, 0f, 2f, 0x99000000.toInt())
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        if (url.isNotEmpty() && rows != null) {
            val bmp = qrBitmap(rows, (short * 0.3f).toInt())
            if (bmp != null) {
                column.addView(ImageView(activity).apply {
                    setImageBitmap(bmp)
                    scaleType = ImageView.ScaleType.FIT_CENTER
                }, LinearLayout.LayoutParams(bmp.width, bmp.height).apply { topMargin = (short * 0.04f).toInt() })
                column.addView(TextView(activity).apply {
                    text = "Scan to open this screen in the dashboard"
                    setTextColor(Color.WHITE)
                    alpha = 0.85f
                    gravity = Gravity.CENTER
                    setTextSize(TypedValue.COMPLEX_UNIT_PX, maxOf(14f, short * 0.028f))
                }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    topMargin = (short * 0.02f).toInt()
                })
            }
        }

        val root = FrameLayout(activity).apply {
            setBackgroundColor(0xC7000000.toInt())
            isClickable = false
            isFocusable = false
            addView(column, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
        }
        host.addView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.bringToFront()
        view = root
        handler.postDelayed(hideRunnable, secs * 1000L)
    }

    fun hide() {
        handler.removeCallbacks(hideRunnable)
        view?.let { (it.parent as? ViewGroup)?.removeView(it) }
        view = null
    }

    private fun qrBitmap(rows: List<String>, targetPx: Int): Bitmap? {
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

/** The pure half of the overlay, unit-testable on the JVM. */
object IdentifyQr {
    const val MIN_SEC = 3
    const val MAX_SEC = 60
    const val DEFAULT_SEC = 10

    fun clampDuration(v: Double): Int {
        if (v.isNaN() || v.isInfinite()) return DEFAULT_SEC
        return Math.round(v).toInt().coerceIn(MIN_SEC, MAX_SEC)
    }

    /** Rows of '0'/'1', square, at most 200 modules; anything else is null (draw the name alone). */
    fun parseRows(arr: org.json.JSONArray?): List<String>? {
        if (arr == null) return null
        val n = arr.length()
        if (n == 0 || n > 200) return null
        val out = ArrayList<String>(n)
        for (i in 0 until n) {
            val r = arr.optString(i, "")
            if (r.length != n || r.any { it != '0' && it != '1' }) return null
            out.add(r)
        }
        return out
    }
}
