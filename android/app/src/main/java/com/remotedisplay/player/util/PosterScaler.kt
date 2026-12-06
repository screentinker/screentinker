package com.remotedisplay.player.util

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Log
import com.remotedisplay.player.data.VideoPoster
import java.io.File
import java.io.FileOutputStream

/**
 * Scales a slide video's first-frame still (VideoPoster) to this screen, once, after the download.
 *
 * The server keeps the still at the video's own size (up to 4K and beyond). Decoding that whole on a
 * 1 GB stick costs ~33 MB at once, so the decode itself is already subsampled (inSampleSize, a power
 * of two that stays at or above the target), and only the last step scales to the exact size. Done
 * on a download thread, never at playback; any failure (OutOfMemoryError included) returns false and
 * the slide simply has no poster.
 */
object PosterScaler {
    private const val TAG = "PosterScaler"
    private const val JPEG_QUALITY = 90

    fun scale(src: File, out: File, screenW: Int, screenH: Int): Boolean {
        var decoded: Bitmap? = null
        var scaled: Bitmap? = null
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(src.absolutePath, bounds)
            val (tw, th) = VideoPoster.targetSize(bounds.outWidth, bounds.outHeight, screenW, screenH) ?: return false
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= tw && bounds.outHeight / (sample * 2) >= th) sample *= 2
            val d = BitmapFactory.decodeFile(src.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return false
            decoded = d
            val sc = if (d.width == tw && d.height == th) d else Bitmap.createScaledBitmap(d, tw, th, true)
            scaled = sc
            FileOutputStream(out).use { os ->
                if (!sc.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, os)) return false
                os.flush()
                try { os.fd.sync() } catch (_: Exception) {}
            }
            Log.i(TAG, "${bounds.outWidth}x${bounds.outHeight} -> ${tw}x$th (sample $sample)")
            true
        } catch (e: OutOfMemoryError) {
            Log.w(TAG, "out of memory scaling ${src.name}")
            false
        } catch (t: Throwable) {
            Log.w(TAG, "could not scale ${src.name}: ${t.message}")
            false
        } finally {
            if (scaled != null && scaled !== decoded) scaled.recycle()
            decoded?.recycle()
        }
    }
}
