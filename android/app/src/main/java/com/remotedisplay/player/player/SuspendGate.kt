package com.remotedisplay.player.player

import org.json.JSONObject

/**
 * The "this screen is suspended" state (hosted service: a lapsed trial or a screen beyond the
 * plan's limit). The server sends `{ assignments: [], suspended: true, reason, message, detail }`
 * from buildPlaylistPayload (server/ws/deviceSocket.js) on every push path.
 *
 * ⚠️ THE BUG THIS EXISTS FOR. The suspended branch in MainActivity put the card up and stopped the
 * video player, but left the playlist controller, zones and campaign running behind it, and
 * playItem() began with hideStatus(). So the very next item took the card down and the screen went
 * back to playing: on prod a suspended Android screen logged 48,536 plays in 7 days while the web
 * player (which honours the flag) logged none.
 *
 * So suspension is a STATE, not a one-off reaction to a message: while it holds, nothing may hide
 * the card or start playback (playItem, campaign steps, layout apply, the #818 offline plan driver,
 * a reconnect, the cold-boot cache restore), and proof-of-play is not logged. Only a payload that is
 * NOT suspended clears it. The flag is persisted so a reboot while suspended (or offline) comes back
 * suspended instead of replaying the cached playlist from disk before the server answers.
 *
 * ⚠️ Suspension never touches the media cache: the content stays on disk so an upgrade resumes
 * instantly (the same rule as "an empty push must not sweep the cache").
 *
 * Self-hosted servers never send `suspended` (checkDeviceAccess), so this changes nothing there.
 *
 * Pure logic (no Android types) so it is unit-tested on the JVM: see SuspendGateTest.
 */
class SuspendGate(
    private val store: Store,
) {
    /** Where the state survives a process restart (ServerConfig prefs in the app). */
    interface Store {
        var suspended: Boolean
        var suspendedMessage: String
    }

    /** The card text as last persisted: `message\ndetail`. */
    val cardText: String get() = store.suspendedMessage.ifEmpty { DEFAULT_CARD }

    val isSuspended: Boolean get() = store.suspended

    /** Playback (any item, layout, campaign step, offline plan state) may start. */
    fun mayPlay(): Boolean = !store.suspended

    /** A pushed overlay (PiP) may be shown. */
    fun mayShowOverlay(): Boolean = !store.suspended

    /** The status card may be hidden. */
    fun mayHideCard(): Boolean = !store.suspended

    /** A play_start may be reported. (A play_end closing a row opened before suspension may.) */
    fun mayLogPlayStart(): Boolean = !store.suspended

    /**
     * Adopt a playlist payload's suspension state.
     *
     * @return [Transition.ENTER] when this payload suspends a playing screen (tear everything down),
     *   [Transition.STAY] when it is suspended and already was (keep the card, refresh its text),
     *   [Transition.EXIT] when it lifts a suspension (resume), [Transition.NONE] otherwise.
     */
    fun onPayload(data: JSONObject): Transition {
        val was = store.suspended
        if (isSuspendedPayload(data)) {
            val text = cardTextOf(data)
            if (!was) store.suspended = true
            if (store.suspendedMessage != text) store.suspendedMessage = text
            return if (was) Transition.STAY else Transition.ENTER
        }
        if (!was) return Transition.NONE
        store.suspended = false
        store.suspendedMessage = ""
        return Transition.EXIT
    }

    /**
     * Forget the suspension: the device was unpaired or deleted (a terminal rejection). Its next
     * pairing is a new screen as far as the plan goes, and the server says again if it is still
     * over the limit. Not called on a transient rejection (the reclaim-settle hold), which keeps it.
     */
    fun clear() {
        if (store.suspended) store.suspended = false
        if (store.suspendedMessage.isNotEmpty()) store.suspendedMessage = ""
    }

    enum class Transition { NONE, ENTER, STAY, EXIT }

    companion object {
        const val DEFAULT_MESSAGE = "Account Suspended"
        const val DEFAULT_DETAIL = "Please upgrade your plan."
        const val DEFAULT_CARD = "$DEFAULT_MESSAGE\n$DEFAULT_DETAIL"

        fun isSuspendedPayload(data: JSONObject): Boolean = data.optBoolean("suspended", false)

        /** org.json's optString returns the STRING "null" for a JSON null, hence the isNull guards. */
        fun cardTextOf(data: JSONObject): String {
            val message = if (data.isNull("message")) "" else data.optString("message", "")
            val detail = if (data.isNull("detail")) "" else data.optString("detail", "")
            return "${message.ifEmpty { DEFAULT_MESSAGE }}\n${detail.ifEmpty { DEFAULT_DETAIL }}"
        }
    }
}
