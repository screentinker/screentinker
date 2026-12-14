package com.remotedisplay.player.player

import org.json.JSONObject

/**
 * Proof of play for a multi-zone layout, per zone (QA devices-p6-1), the web player's zoneLogShow /
 * endZonePlay (server/player/index.html) on Android.
 *
 * ZoneManager rotated zone items with no play event at all, so a screen that played a layout all day
 * showed 0 plays in Reports. Each zone now records its own rows, keyed by zone_id:
 *
 *  - [shown]: the zone shows an item. Its previous item's play ends, then this one starts.
 *  - [loop]: a zone that holds ONE item never shows another, so its row would stay open until the
 *    server's stale-play sweep cut it at the item's length + 60 s (QA devices-p6-3). Once per slot
 *    the play is ended and a new one started, as the full-screen player does for a one-item playlist.
 *  - [ended] / [endAll]: the zone, or the whole stage, is torn down.
 *
 * Pure (no Android types), so the rules are unit tested. A wall follower never reaches ZoneManager's
 * classic layout path (walls render through WallZoneRenderer), and [enabled] is read on every event,
 * so a suspended screen or a campaign full-screen step (CampaignPlayer logs that one) logs nothing.
 */
class ZonePlayLog(
    private val emit: (event: String, play: Play, completed: Boolean) -> Unit,
) {
    /** What a zone play is recorded as. [id] is the widget id for a widget, else the content id. */
    data class Play(val zoneId: String, val id: String, val name: String, val durationSec: Int, val layoutId: String?)

    /** Whether a new play may start now (not suspended, logging on for this stage). */
    var enabled: () -> Boolean = { true }
    /** The layout the zones belong to, sent as layout_id (a campaign layout step). */
    var layoutId: String? = null

    private val open = HashMap<String, Play>()

    fun isOpen(zoneId: String): Boolean = open.containsKey(zoneId)

    fun shown(zoneId: String, item: JSONObject?) {
        ended(zoneId)
        if (item == null || item.optInt("log_play", 1) == 0) return
        if (Hold.isHold(item.optString("mime_type", ""))) return   // a hold shows nothing new
        if (!enabled()) return
        val wid = PlayName.str(item, "widget_id", "")
        val cid = PlayName.str(item, "content_id", "")
        val p = Play(zoneId, wid.ifEmpty { cid }, PlayName.of(item), item.optInt("duration_sec", 0), layoutId)
        open[zoneId] = p
        emit("play_start", p, false)
    }

    fun loop(zoneId: String) {
        val p = open[zoneId] ?: return
        open.remove(zoneId)
        emit("play_end", p, true)
        if (!enabled()) return
        open[zoneId] = p
        emit("play_start", p, false)
    }

    fun ended(zoneId: String) {
        val p = open.remove(zoneId) ?: return
        emit("play_end", p, true)
    }

    fun endAll() {
        for (id in open.keys.toList()) ended(id)
    }

    companion object {
        /** How close to the stage's end a one-item zone's loop is held back (QA pass 8 devices-p8-1). */
        const val STAGE_END_MARGIN_MS = 500L

        /**
         * QA pass 8 devices-p8-1: how long a one-item zone's loop tick waits, 0 to loop now.
         *
         * A campaign step's zones render after the stage's fade-out while the step's end is timed from
         * before it, so the last loop of a step landed a few ms before the step end and opened a row the
         * step end closed at 0-1 s (one play too many per zone per step). A tick within [marginMs] of
         * the stage's end ([stageEndsAtMs], 0 when nothing ends the stage) waits until just after it:
         * the step end has by then ended the row and cancelled the loop, or, when the next step keeps
         * the same stage (#1094), the loop goes on against that step's end.
         */
        fun loopDeferMs(nowMs: Long, stageEndsAtMs: Long, marginMs: Long = STAGE_END_MARGIN_MS): Long {
            if (stageEndsAtMs <= 0L) return 0L
            if (nowMs < stageEndsAtMs - marginMs || nowMs >= stageEndsAtMs + marginMs) return 0L
            return stageEndsAtMs + marginMs - nowMs
        }
    }
}
