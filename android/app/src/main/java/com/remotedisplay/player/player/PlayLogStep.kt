package com.remotedisplay.player.player

/**
 * The proof-of-play events one playCurrentItem() sends (QA devices-p6-2).
 *
 * The open play (the item logged last) ALWAYS ends before the next one starts, even when the "next"
 * item is the same one coming round again. The end used to be skipped when prev === item while the
 * start was sent anyway, so a one-item playlist (or a schedule playing one image) opened a new row on
 * every loop and closed none: 17 open rows for 3 minutes of one image, each closed only at its 1 h
 * ceiling by the server's stale-play sweep. One closed row per loop is what the web player records for
 * a one-item playlist (nextItem ends it, playCurrentItem starts it again) and what the server expects.
 * A replay of the same item (a retry, a re-render) is a new showing and is recorded the same way.
 */
object PlayLogStep {
    @JvmStatic
    fun <T : Any> events(logged: T?, next: T, logs: (T) -> Boolean): List<Pair<String, T>> {
        val out = ArrayList<Pair<String, T>>(2)
        if (logged != null && logs(logged)) out.add("play_end" to logged)
        if (logs(next)) out.add("play_start" to next)
        return out
    }

    @JvmStatic
    fun events(logged: PlaylistItem?, next: PlaylistItem): List<Pair<String, PlaylistItem>> =
        events(logged, next) { it.logPlay }
}
