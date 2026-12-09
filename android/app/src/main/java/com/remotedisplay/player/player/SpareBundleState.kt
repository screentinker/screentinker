package com.remotedisplay.player.player

/*
 * The one HTML bundle built ahead, as a small state machine: built (a bridge token issued), drawn
 * (the stub wrote its document and the WebView has a frame of it), waited for (it came up before it
 * had drawn), revealed. Pure and main-thread only, so MediaPlayerManager's paths are unit-tested
 * here (SpareBundleStateTest).
 *
 * A skip the bundle asks for while hidden (#649, "nothing to show" at load) is refused by the mount
 * token, which is not adopted yet. It is kept here and handed over at the reveal, so the bundle is
 * skipped the moment it is shown instead of playing its full duration empty.
 */
class SpareBundleState {
    var token: String? = null; private set
    var key: String? = null; private set
    var drawn = false; private set
    var waiting = false; private set
    private var skipAsked = false
    private var skipReason: String? = null

    fun build(t: String, k: String) {
        clear()
        token = t
        key = k
    }

    fun clear() {
        token = null; key = null; drawn = false; waiting = false; skipAsked = false; skipReason = null
    }

    fun isFor(t: String?): Boolean = t != null && t == token

    /** The page has a frame. True when it came up and waits for that frame: reveal it now. */
    fun onDrawn(t: String?): Boolean {
        if (!isFor(t)) return false
        drawn = true
        return waiting
    }

    /** A skip from the hidden page: kept, the first one wins. False when it is not this bundle's token. */
    fun onSkipWhileHidden(t: String?, reason: String?): Boolean {
        if (!isFor(t)) return false
        if (!skipAsked) { skipAsked = true; skipReason = reason }
        return true
    }

    enum class Show { NOW, WAIT }

    /** The bundle came up: shown now when it has drawn, else it waits for its frame (or the timeout). */
    fun requestShow(): Show = if (drawn) Show.NOW else { waiting = true; Show.WAIT }

    /** The wait ends without a reveal (the player moved on, stopped, or dropped the page). */
    fun cancelWait() { waiting = false }

    data class Revealed(val token: String?, val skip: Boolean, val reason: String?)

    /** At the swap: the token to adopt and any skip asked while hidden. The state is spent. */
    fun reveal(): Revealed = Revealed(token, skipAsked, skipReason).also { clear() }
}
