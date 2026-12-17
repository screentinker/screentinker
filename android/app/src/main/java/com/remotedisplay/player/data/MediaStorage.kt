package com.remotedisplay.player.data

import android.content.Context
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * WHERE DOWNLOADED MEDIA LIVES, AND HOW MUCH OF THE DISK IT TAKES.
 *
 * Two problems from the field, both on cheap Android TVs with 2 to 4 GB free:
 *
 *  1. The dashboard said "Low disk space: 0 MB free" and nothing else. Whether ScreenTinker was the
 *     app filling the disk, and whether the content assigned to the screen could EVER fit, was not
 *     visible anywhere. A reinstall emptied the cache, the player downloaded the same playlist again,
 *     and the disk filled again. So the player reports what its cache holds ([cacheBytes]) and what
 *     the assigned content adds up to ([contentBytes], from the file sizes the server stamps on each
 *     item), and the server warns when the second will not fit (server/lib/device-health.js).
 *
 *  2. The operator wanted the media on a USB drive or SD card. Android gives every app a private
 *     folder on each removable volume (Context.getExternalFilesDirs), which needs NO storage
 *     permission from API 19 on, so the player can put its media cache there when asked to.
 *
 * THE RULES FOR THE LOCATION ([choose]):
 *  - The setting is [INTERNAL] (the default, and every player before this one) or [EXTERNAL].
 *  - [EXTERNAL] uses the mounted removable volume with the most free space. If none is mounted (the
 *    drive was pulled, or the TV does not expose USB drives to apps, which some do not), the player
 *    falls back to internal storage and keeps playing. The setting stays EXTERNAL, so plugging the
 *    drive back in moves the media there again (MainActivity's volume receiver).
 *  - Whichever location is NOT in use is emptied, because freeing internal space is the reason the
 *    option exists. The media is downloaded again into the new location; it is not copied, since a
 *    copy of gigabytes on a TV's slow flash would block the move for minutes and gain little over a
 *    re-download from the server or site cache.
 *
 * Only the media cache (content_cache) moves. Extracted HTML bundles and slide pages stay internal:
 * they are small, and the WebView's file access rules are simplest there.
 *
 * [choose] and the payload walk are pure (no Context), and are tested in MediaStorageTest.
 */
object MediaStorage {
    const val INTERNAL = "internal"
    const val EXTERNAL = "external"
    const val DIR_NAME = "content_cache"

    private const val PREFS = "media_storage"
    private const val KEY_LOCATION = "location"

    /** One storage volume as the app sees it: its private folder there and whether it is usable. */
    data class Volume(val dir: File, val removable: Boolean, val mounted: Boolean, val freeBytes: Long)

    /** Where media goes: the cache folder and which kind of storage it is on. */
    data class Choice(val dir: File, val kind: String)

    // ---- state the telemetry reads (DeviceInfo runs on the main looper, so no disk work there) ----
    @Volatile var activeKind: String = INTERNAL
    @Volatile var activeDir: File? = null
    /** Bytes in the media cache, or -1 before the first measurement. */
    @Volatile var cacheBytes: Long = -1L
    /** Bytes of distinct content the latest payload assigns, or -1 before the first payload. */
    @Volatile var contentBytes: Long = -1L
    /** A removable volume is mounted and writable right now. */
    @Volatile var externalAvailable: Boolean = false
    /** The operator's setting, mirrored here so telemetry can report it without touching prefs. */
    @Volatile var preference: String = INTERNAL

    /** Pure: the folder media should go in, given the setting and the volumes present. */
    fun choose(pref: String, internalFilesDir: File, volumes: List<Volume>): Choice {
        val internal = Choice(File(internalFilesDir, DIR_NAME), INTERNAL)
        if (pref != EXTERNAL) return internal
        val best = volumes.filter { it.removable && it.mounted }.maxByOrNull { it.freeBytes } ?: return internal
        return Choice(File(best.dir, DIR_NAME), EXTERNAL)
    }

    fun normalize(value: String?): String = if (value == EXTERNAL) EXTERNAL else INTERNAL

    fun readPreference(context: Context): String =
        normalize(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LOCATION, INTERNAL))
            .also { preference = it }

    fun writePreference(context: Context, value: String) {
        val v = normalize(value)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_LOCATION, v).apply()
        preference = v
    }

    /** The app's private folder on every volume Android reports, primary storage included. */
    fun volumes(context: Context): List<Volume> {
        val dirs = try { context.getExternalFilesDirs(null) } catch (_: Throwable) { null } ?: return emptyList()
        return dirs.filterNotNull().map { d ->
            val removable = try { Environment.isExternalStorageRemovable(d) } catch (_: Throwable) { false }
            val mounted = try { Environment.getExternalStorageState(d) == Environment.MEDIA_MOUNTED } catch (_: Throwable) { false }
            Volume(d, removable, mounted && writable(d), if (mounted) d.usableSpace else 0L)
        }
    }

    private fun writable(dir: File): Boolean = try {
        dir.mkdirs()
        val probe = File(dir, ".st-write-probe")
        probe.writeText("ok")
        probe.delete()
        true
    } catch (_: Throwable) { false }

    /** Decide, create the folder, and fall back to internal if the chosen one cannot be made. */
    fun resolve(context: Context): Choice {
        val vols = volumes(context)
        externalAvailable = vols.any { it.removable && it.mounted }
        val choice = choose(readPreference(context), context.filesDir, vols)
        if (choice.kind == EXTERNAL && !(choice.dir.mkdirs() || choice.dir.isDirectory)) {
            return Choice(File(context.filesDir, DIR_NAME).also { it.mkdirs() }, INTERNAL)
        }
        choice.dir.mkdirs()
        return choice
    }

    /** Every media folder this app could have used: internal plus one per volume. */
    fun allMediaDirs(context: Context): List<File> =
        listOf(File(context.filesDir, DIR_NAME)) + volumes(context).filter { it.removable }.map { File(it.dir, DIR_NAME) }

    /**
     * Empty every media folder except [active]. Best effort: a folder on a volume that went away
     * cannot be listed and is skipped. Returns the bytes freed.
     */
    fun emptyOthers(candidates: List<File>, active: File): Long {
        var freed = 0L
        for (d in candidates) {
            if (d.absoluteFile == active.absoluteFile) continue
            try {
                d.listFiles()?.forEach { f ->
                    val len = if (f.isFile) f.length() else 0L
                    if (if (f.isDirectory) f.deleteRecursively() else f.delete()) freed += len
                }
            } catch (_: Throwable) { /* only disk */ }
        }
        return freed
    }

    /** Total size of the files directly in [dir] (the cache is flat). */
    fun dirBytes(dir: File?): Long = try {
        dir?.listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L
    } catch (_: Throwable) { 0L }

    /**
     * Bytes of DISTINCT content a payload assigns: every object anywhere in it that carries both a
     * content_id and a positive file_size, counted once per id. The server stamps file_size on
     * uploaded media at send time (refreshContentRevs); a web page, stream or widget has none and
     * costs nothing here. The same walk-everything rule as CacheJanitor.referencedIds, so a zone or
     * trigger item is counted without this file knowing about it.
     */
    fun contentBytesOf(payload: JSONObject): Long {
        val sizes = HashMap<String, Long>()
        walkSizes(payload, sizes, 0)
        return sizes.values.sum()
    }

    private fun walkSizes(node: Any?, out: MutableMap<String, Long>, depth: Int) {
        if (depth > 32) return
        when (node) {
            is JSONObject -> {
                val id = node.optString("content_id", "")
                val size = node.optLong("file_size", 0L)
                if (id.isNotEmpty() && id != "null" && size > 0) out[id] = maxOf(out[id] ?: 0L, size)
                val keys = node.keys()
                while (keys.hasNext()) {
                    val v = node.opt(keys.next())
                    if (v is JSONObject || v is JSONArray) walkSizes(v, out, depth + 1)
                }
            }
            is JSONArray -> for (i in 0 until node.length()) walkSizes(node.opt(i), out, depth + 1)
        }
    }
}
