package com.remotedisplay.player.kiosk

import org.json.JSONObject

/*
 * #1006 idle attract loop: the pure rules, the same as KioskLogic.parseAttract / inQuietHours /
 * AttractClock in server/lib/kiosk-logic.js and logic/kiosk.py in the native player. All three are
 * held to shared/kiosk-attract-vectors.json (KioskAttractVectorsTest here).
 *
 * After idleMin minutes with nobody touching an interactive kiosk, the screen plays the attract
 * playlist; the first touch brings back the kiosk home. Inside the optional quiet hours the loop
 * does not start, and a loop already running ends.
 */
data class AttractConfig(
    val idleMin: Int,
    val idleMs: Long,
    val playlistId: String,
    /** Minute of the day, or null (with quietEnd) for no quiet hours. */
    val quietStart: Int?,
    val quietEnd: Int?,
) {
    companion object {
        const val MAX_MIN = 1440
        /** After the waking touch, input is swallowed this long so it never presses the kiosk home. */
        const val WAKE_SHIELD_MS = 800L

        /** "HH:MM" (or "H:MM") to a minute of the day, or null. */
        fun minuteOf(v: Any?): Int? {
            if (v !is String) return null
            val m = Regex("^([01]?\\d|2[0-3]):([0-5]\\d)$").find(v.trim()) ?: return null
            return m.groupValues[1].toInt() * 60 + m.groupValues[2].toInt()
        }

        /** Null when off: not an interactive webpage, no minutes, or no playlist. */
        fun parse(widgetType: String?, widgetConfig: String?): AttractConfig? {
            if (widgetType != "webpage" || widgetConfig.isNullOrBlank()) return null
            val o = try { JSONObject(widgetConfig) } catch (_: Exception) { return null }
            if (o.opt("interactive") != true) return null
            val raw = o.opt("attract_idle_min")
            val min = when (raw) {
                is Number -> raw.toDouble()
                is String -> raw.trim().toDoubleOrNull()
                else -> null
            }?.takeIf { it.isFinite() }?.toLong() ?: 0L   // toLong truncates toward zero, like Math.trunc
            if (min <= 0) return null
            val pid = (o.opt("attract_playlist_id") as? String)?.trim().orEmpty()
            if (pid.isEmpty()) return null
            val idle = min.coerceIn(1L, MAX_MIN.toLong()).toInt()
            var qs = minuteOf(o.opt("attract_quiet_start"))
            var qe = minuteOf(o.opt("attract_quiet_end"))
            if (qs == null || qe == null || qs == qe) { qs = null; qe = null }
            return AttractConfig(idle, idle * 60_000L, pid, qs, qe)
        }

        fun inQuietHours(cfg: AttractConfig?, minute: Int): Boolean {
            val s = cfg?.quietStart ?: return false
            val e = cfg.quietEnd ?: return false
            return if (s < e) minute in s until e else (minute >= s || minute < e)
        }
    }
}

/**
 * The attract clock, explicit timestamps like [KioskIdle].
 *  - reset: the kiosk home was (re)shown or something else ended the loop
 *  - touch: WAKE when it ended a running loop (the caller swallows that touch)
 *  - tick:  START / STOP (quiet hours began) / NONE; blocked = a session holds the page or a cover
 */
class AttractClock(private val cfg: AttractConfig, now: Long = 0L) {
    enum class Action { NONE, START, STOP, WAKE }

    var active = false
        private set
    var last = now
        private set

    fun reset(now: Long) { active = false; last = now }

    fun touch(now: Long): Action {
        last = now
        if (active) { active = false; return Action.WAKE }
        return Action.NONE
    }

    fun tick(now: Long, minute: Int, blocked: Boolean): Action {
        if (active) {
            if (AttractConfig.inQuietHours(cfg, minute)) { active = false; last = now; return Action.STOP }
            return Action.NONE
        }
        if (blocked || AttractConfig.inQuietHours(cfg, minute)) return Action.NONE
        if (now - last >= cfg.idleMs) { active = true; return Action.START }
        return Action.NONE
    }
}
