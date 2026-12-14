package com.remotedisplay.player.player

/**
 * Which campaign step's play is open, so each one is ENDED exactly once (QA pass 7 devices-p7-1).
 *
 * CampaignPlayer only had start hooks: a layout step's row (layout_start) and a full-screen step's
 * row (play_start) were never ended, so every loop of a campaign added rows with no duration and
 * Reports counted 0 hours for them. The web player's rule (campaignEndLayout / endStagePlays in
 * server/player/index.html): the step leaving the screen ends before the next one starts, at a step
 * that keeps the stage (#1094) too, and at the idle screen and when the campaign stops.
 *
 * Only a step whose start was actually sent is tracked ([started] with logged = false ends the one
 * before and records nothing), so an end never reaches the server for a row that was not opened.
 * Pure, so the rule is unit tested.
 */
class CampaignStepLog<S : Any>(private val end: (S) -> Unit) {
    private var open: S? = null

    val current: S? get() = open

    /** [step] goes on screen. The open step ends first; [step] is tracked when its start was sent. */
    fun started(step: S, logged: Boolean) {
        ended()
        if (logged) open = step
    }

    /** The open step leaves the screen (next step, idle screen, stop). */
    fun ended() {
        val o = open ?: return
        open = null
        try { end(o) } catch (_: Throwable) { /* proof of play is best effort */ }
    }
}
