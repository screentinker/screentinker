package com.remotedisplay.player.kiosk

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.remotedisplay.player.trigger.TriggerOverlay
import com.remotedisplay.player.trigger.TriggerResolve
import com.remotedisplay.player.util.DebugLog
import org.json.JSONObject

/**
 * #1006 idle attract loop, the Android glue around [AttractClock] (KioskAttract.kt).
 *
 * Armed while an interactive page is the fullscreen item. After the configured minutes with no
 * touch on it (and never while a visitor's session holds the playlist), the page is closed, the base
 * playlist is frozen on its item, and the attract playlist loops in [overlay] (a TriggerOverlay of
 * its own: cached media, offline). A full-screen catcher on top takes the first touch: the whole
 * gesture and [AttractConfig.WAKE_SHIELD_MS] after it are swallowed, so the button under the finger
 * on the kiosk home is never pressed, and the kiosk home comes back fresh.
 *
 * The catcher is a plain View with its own OnTouchListener in [layer]; nothing app-wide is hooked.
 */
class KioskAttractController(
    private val layer: FrameLayout,
    private val overlay: TriggerOverlay,
    /** A visitor session holds the page, or something covers it: the loop does not start. */
    private val blocked: () -> Boolean,
    /** A trigger overlay is up: a running loop gives way to it. */
    private val coveredByTrigger: () -> Boolean,
    /** Close the kiosk page (no session to end) and freeze the base playlist on its item. */
    private val onStart: () -> Unit,
    /** Unfreeze the base; [resume] = show the kiosk home again (fresh, at its start URL). */
    private val onEnd: (resume: Boolean) -> Unit,
) {
    private val handler = Handler(Looper.getMainLooper())
    private var playlists: Map<String, List<JSONObject>> = emptyMap()
    private var timezone: String? = null
    private var armedKey: String? = null
    private var cfg: AttractConfig? = null
    private var clock: AttractClock? = null
    private var catcher: View? = null

    /** True while the attract playlist is on screen. */
    val isActive: Boolean get() = clock?.active == true
    fun isActiveFor(key: String): Boolean = isActive && armedKey == key

    private val tick = object : Runnable {
        override fun run() {
            step()
            if (clock != null) handler.postDelayed(this, TICK_MS)
        }
    }

    /** Adopt the payload's `attract_playlists` (absent = none) and timezone. Live or cached. */
    fun setPayload(data: JSONObject) {
        val out = HashMap<String, List<JSONObject>>()
        val ap = if (data.isNull("attract_playlists")) null else data.optJSONObject("attract_playlists")
        if (ap != null) {
            val keys = ap.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val arr = ap.optJSONArray(k) ?: continue
                out[k] = (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
            }
        }
        playlists = out
        timezone = if (data.isNull("timezone")) null else data.optString("timezone", "").ifEmpty { null }
    }

    /** The interactive page for [key] is the item on screen. The same key and settings keep the clock. */
    fun arm(key: String, widgetType: String?, widgetConfig: String?) {
        val c = AttractConfig.parse(widgetType, widgetConfig)
        if (c == null) { disarm(); return }
        if (key == armedKey && c == cfg && clock != null) return
        disarm()
        armedKey = key
        cfg = c
        clock = AttractClock(c, System.currentTimeMillis())
        DebugLog.i(TAG, "armed: after ${c.idleMin} min idle, playlist ${c.playlistId}" +
            (if (c.quietStart != null) ", quiet ${c.quietStart / 60}:${"%02d".format(c.quietStart % 60)}-${c.quietEnd!! / 60}:${"%02d".format(c.quietEnd % 60)}" else ""))
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, TICK_MS)
    }

    /** The item left the screen (another item, a wall, a stop): end any loop, no resume. */
    fun disarm() {
        handler.removeCallbacks(tick)
        val wasActive = isActive
        clock = null
        cfg = null
        armedKey = null
        if (wasActive) {
            overlay.hide()
            removeCatcher()
            DebugLog.i(TAG, "loop ended (the item left the screen)")
            onEnd(false)
        }
    }

    /** Any touch on the kiosk page. */
    fun onKioskTouch() { clock?.touch(System.currentTimeMillis()) }

    /**
     * A remote or keyboard key (a TV remote sends keys, not touches). While the loop shows it wakes
     * the screen like the catcher's touch and the key is consumed (true), so it never reaches the
     * kiosk page underneath; otherwise it only restarts the idle clock and is not consumed.
     */
    fun onKey(): Boolean {
        val now = System.currentTimeMillis()
        if (!isActive) { clock?.touch(now); return false }
        if (clock?.touch(now) == AttractClock.Action.WAKE) {
            overlay.hide()
            removeCatcher()
            DebugLog.i(TAG, "key: back to the kiosk home")
            onEnd(true)
        }
        return true
    }

    private fun step() {
        val c = clock ?: return
        val now = System.currentTimeMillis()
        if (c.active && coveredByTrigger()) {
            c.reset(now)
            end("a trigger took the screen", resume = true)
            return
        }
        when (c.tick(now, minuteNow(), blocked())) {
            AttractClock.Action.START -> start(c, now)
            AttractClock.Action.STOP -> end("quiet hours began", resume = true)
            else -> {}
        }
    }

    private fun start(c: AttractClock, now: Long) {
        val conf = cfg ?: return
        val items = playlists[conf.playlistId].orEmpty()
        val t = TriggerResolve.Trigger(
            id = "attract", name = "attract loop", matchToken = "", clearToken = null,
            sourceHttp = false, sourceUdp = false, mode = "until_cleared", items = items,
        )
        // Shown first, above the page: only when something is playable is the page closed.
        if (items.isEmpty() || !overlay.show(t)) {
            DebugLog.w(TAG, "attract playlist ${conf.playlistId} has nothing playable on this device; kiosk stays")
            c.reset(now)
            return
        }
        DebugLog.i(TAG, "idle ${conf.idleMin} min: attract loop started (${items.size} item(s))")
        onStart()
        addCatcher()
    }

    private fun end(why: String, resume: Boolean) {
        overlay.hide()
        removeCatcher()
        DebugLog.i(TAG, "loop ended ($why)")
        onEnd(resume)
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun addCatcher() {
        removeCatcher()
        val v = View(layer.context)
        var woke = false
        var shieldUntil = 0L
        v.setOnTouchListener { _, ev ->
            val now = System.currentTimeMillis()
            if (!woke) {
                woke = true
                if (clock?.touch(now) == AttractClock.Action.WAKE) {
                    overlay.hide()
                    DebugLog.i(TAG, "touched: back to the kiosk home")
                    onEnd(true)
                }
            }
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> shieldUntil = Long.MAX_VALUE   // never removed mid-gesture
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    shieldUntil = now + AttractConfig.WAKE_SHIELD_MS
                    handler.postDelayed({ if (catcher === v && System.currentTimeMillis() >= shieldUntil) removeCatcher() },
                        AttractConfig.WAKE_SHIELD_MS)
                }
            }
            true   // every event of the waking gesture, and any in the shield after it, is ours
        }
        layer.addView(v, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        layer.visibility = View.VISIBLE
        v.bringToFront()
        catcher = v
    }

    private fun removeCatcher() {
        val v = catcher ?: return
        catcher = null
        try { layer.removeView(v) } catch (_: Throwable) {}
        if (layer.childCount == 0) layer.visibility = View.GONE
    }

    /** Minute of the day in the payload's timezone (the one schedules use), else the device's. */
    private fun minuteNow(): Int {
        val zone = try { timezone?.let { java.time.ZoneId.of(it) } } catch (_: Throwable) { null } ?: java.time.ZoneId.systemDefault()
        val t = java.time.ZonedDateTime.now(zone)
        return t.hour * 60 + t.minute
    }

    companion object {
        private const val TAG = "KioskAttract"
        private const val TICK_MS = 2000L
    }
}
