package com.remotedisplay.player.player

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View

/**
 * 3.0 campaigns: switches WHOLE LAYOUTS (and full-screen items) on the screen, step by step
 * (Campaign.kt has the model, docs/layouts-and-campaigns.md the feature).
 *
 * Each step is drawn through the ZoneManager — a layout step as its own zones, a full-screen item as
 * a one-zone layout — so a zone in a campaign rotates its items, honours dayparts and plays every
 * media type exactly as a zone of an ordinary layout does. The switch is a short fade of the stage,
 * and media is already on disk before it is needed: MainActivity's download sweep includes every
 * campaign item (that is this player's "preload the next layout").
 *
 * Main thread only. While a campaign runs, MainActivity keeps the single-item engine stopped.
 */
class CampaignPlayer(
    private val stage: View,
    private val zones: () -> ZoneManager?,
    private val render: (CampaignStep) -> Unit,
    /** Logs the layout step's start; true when a layout_start was sent (so its end is due). */
    private val onLayoutStart: (CampaignStep.Layout) -> Boolean,
    /** Logs the full-screen step's play_start; true when one was recorded (live or offline). */
    private val onItemStart: (CampaignStep.Item) -> Boolean,
    private val onNothingAllowed: () -> Unit,
    /** The step's row ends: layout_end for a layout step, play_end for a full-screen item. */
    private val onStepEnd: (CampaignStep) -> Unit = {},
) {
    private val TAG = "CampaignPlayer"
    private val handler = Handler(Looper.getMainLooper())
    private var campaign: Campaign? = null
    private var index = -1
    private var advance: Runnable? = null
    // #1094: the signature of the layout step on the stage (null: an item step, or nothing drawn yet).
    private var shownSig: String? = null
    // QA pass 7 devices-p7-1: the step whose row is open, ended when it leaves the screen.
    private val stepLog = CampaignStepLog<CampaignStep> { onStepEnd(it) }

    val isActive: Boolean get() = campaign != null
    val currentIndex: Int get() = index

    /** Adopt a campaign: restart only when it actually changed (a refresh of the same one is a no-op). */
    fun apply(c: Campaign) {
        if (campaign?.sig == c.sig) return
        stop()
        campaign = c
        Log.i(TAG, "playing ${c.steps.size} step(s)")
        runStep(0)
    }

    fun stop() {
        advance?.let { handler.removeCallbacks(it) }
        advance = null
        stepLog.ended()
        stageEnds(0L)
        campaign = null
        index = -1
        shownSig = null
    }

    private fun allowed(s: CampaignStep): Boolean = try {
        if (s is CampaignStep.Layout && s.zoneItems.isEmpty()) false else zones()?.allows(s.gate) ?: true
    } catch (e: Throwable) { true }   // a gate that cannot be evaluated fails OPEN, like an item

    private fun runStep(from: Int) {
        val c = campaign ?: return
        advance?.let { handler.removeCallbacks(it) }
        val idx = Campaign.nextAllowed(c.steps, from) { allowed(it) }
        if (idx == -1) {
            stepLog.ended()
            stageEnds(0L)
            index = -1
            shownSig = null
            onNothingAllowed()
            schedule(30_000L) { runStep(from) }
            return
        }
        index = idx
        val step = c.steps[idx]
        if (step is CampaignStep.Layout && Campaign.keepsStage(shownSig, step)) {
            // #1094: the same layout with the same zones is already on the stage. Keep it, so every
            // zone carries on through its own loop; only the step's timer and its log start again.
            stepLog.ended()   // the row of the step before ends first, then this one's starts
            val logged = try { onLayoutStart(step) } catch (e: Throwable) { Log.w(TAG, "layout log failed: ${e.message}"); false }
            stepLog.started(step, logged)
            stageEnds(step.durationMs)
            schedule(step.durationMs) { runStep(idx + 1) }
            return
        }
        // The step on screen ends here, before the next one's plays start (it fades out below).
        // Its zones' plays end now too, and their one-item loop timers go, so nothing opens a 0-1 s
        // row during the fade (QA pass 8 devices-p8-1). render() rebuilds the zones from scratch.
        try { zones()?.endStagePlays() } catch (e: Throwable) { Log.w(TAG, "zone plays end failed: ${e.message}") }
        stepLog.ended()
        stageEnds(step.durationMs + FADE_MS)
        // Fade out, swap, fade in: the old layout never blinks to black for a frame first.
        stage.animate().cancel()
        stage.animate().alpha(0f).setDuration(FADE_MS).withEndAction {
            if (campaign !== c || index != idx) return@withEndAction
            shownSig = null
            try {
                render(step)
                shownSig = (step as? CampaignStep.Layout)?.stageSig
            } catch (e: Throwable) { Log.w(TAG, "step $idx failed to render: ${e.message}") }
            val logged = try {
                when (step) {
                    is CampaignStep.Layout -> onLayoutStart(step)
                    is CampaignStep.Item -> onItemStart(step)
                }
            } catch (e: Throwable) { Log.w(TAG, "step log failed: ${e.message}"); false }
            stepLog.started(step, logged)
            stage.animate().alpha(1f).setDuration(FADE_MS).start()
        }.start()
        schedule(step.durationMs + FADE_MS) { runStep(idx + 1) }
    }

    /** Tell the zones when this step ends, in [ms] (0: nothing ends the stage). See ZonePlayLog.loopDeferMs. */
    private fun stageEnds(ms: Long) {
        try { zones()?.stageEndsAtMs = if (ms > 0) SystemClock.uptimeMillis() + ms else 0L } catch (_: Throwable) { }
    }

    private fun schedule(ms: Long, fn: () -> Unit) {
        val r = Runnable { fn() }
        advance = r
        handler.postDelayed(r, ms)
    }

    companion object { const val FADE_MS = 250L }
}
