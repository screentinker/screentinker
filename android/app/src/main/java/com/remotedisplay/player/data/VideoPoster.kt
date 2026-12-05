package com.remotedisplay.player.data

/**
 * A slide video's first-frame still (server: lib/video-poster.js), the pure half: file names and
 * the size this screen keeps it at. No Android dependency, so it is unit tested (VideoPosterTest).
 *
 * The server keeps the still at the video's own size, for every kind of screen. This player fetches
 * it once (`/api/content/<id>/poster?rev=<rev>`), scales it to its own screen and keeps only that
 * copy, so a 4K still never sits decoded in a 1 GB stick's memory. The slide page names it as
 * `/uploads/content/<poster filepath>` and [com.remotedisplay.player.util.SlideMediaResponder]
 * answers that from here.
 *
 * Files live in the content cache next to the video they belong to and start with its id
 * ("<id>.video-poster-…"): [CacheJanitor] groups files by that id, so a still is reclaimed together
 * with its video and never on its own. A replaced video brings a new revision, a new screen size a
 * new screen key; either way the other copies of that id are deleted when the new one is installed.
 */
object VideoPoster {

    const val SUFFIX = ".video-poster-"

    /** The downloaded original, before it is scaled. Not a ".jpg": never mistaken for a scaled copy. */
    fun sourceName(contentId: String, rev: Long) = "$contentId$SUFFIX$rev.src"

    /**
     * The scaled copy for a screen whose long and short sides are [screenLong] and [screenShort].
     * Named by the SCREEN, not by the still's own output size: the size is known before anything is
     * downloaded, so a screen that changed (another HDMI mode) misses its copy and makes a new one.
     */
    fun scaledName(contentId: String, rev: Long, screenLong: Int, screenShort: Int) = "$contentId$SUFFIX$rev-${screenLong}x$screenShort.jpg"

    /** The screen key of a [width] x [height] screen: (long side, short side). */
    fun screenKey(width: Int, height: Int): Pair<Int, Int> = maxOf(width, height) to minOf(width, height)

    /** A scaled copy of [contentId] at [rev], any size? (Matches only finished files, no ".part".) */
    fun isScaledOf(name: String, contentId: String, rev: Long): Boolean {
        val prefix = "$contentId$SUFFIX$rev-"
        if (!name.startsWith(prefix) || !name.endsWith(".jpg")) return false
        return SIZE_RE.matches(name.substring(prefix.length, name.length - 4))
    }

    /** Any poster file (scaled, source, temporary or revision marker) of [contentId]. */
    fun isPosterFileOf(name: String, contentId: String) = name.startsWith("$contentId$SUFFIX")

    /** A file a crash can leave behind: a half-written scaled copy or a source that was never scaled. */
    fun isLeftover(name: String): Boolean =
        name.contains(SUFFIX) && (name.contains(".part") || name.contains(".src") || name.endsWith(".tmp"))

    /**
     * The size to keep a [srcW] x [srcH] still at on a screen of [screenW] x [screenH].
     *
     * It fills the screen (the still covers it, as a full-screen video would), so a slide's video box
     * of any size and position on this screen never needs more pixels than this. Never enlarged: a
     * still smaller than the screen stays as it is. Orientation-agnostic: the screen's long side goes
     * with the still's long side, so a player rotated to portrait in software gets the same copy.
     * Returns null when either size is unknown.
     */
    fun targetSize(srcW: Int, srcH: Int, screenW: Int, screenH: Int): Pair<Int, Int>? {
        if (srcW <= 0 || srcH <= 0 || screenW <= 0 || screenH <= 0) return null
        val long = maxOf(screenW, screenH).toDouble()
        val short = minOf(screenW, screenH).toDouble()
        val (boxW, boxH) = if (srcW >= srcH) long to short else short to long
        val scale = minOf(1.0, maxOf(boxW / srcW, boxH / srcH))
        val w = maxOf(1, Math.round(srcW * scale).toInt())
        val h = maxOf(1, Math.round(srcH * scale).toInt())
        return w to h
    }

    private val SIZE_RE = Regex("""\d{1,5}x\d{1,5}""")
}
