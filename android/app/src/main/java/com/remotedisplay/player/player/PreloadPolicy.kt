package com.remotedisplay.player.player

import org.json.JSONObject

/**
 * "Preload the next item", the per-display setting `preload_mode` (server/lib/preload-mode.js,
 * docs/player-preload.md). Pure, so the rules below are unit-tested (PreloadPolicyTest).
 *
 * Existing screens must not change: the server sends `preload_mode` only when an operator chose a
 * stage, and an absent field is [Stage.STANDARD], which on Android is what this player did before
 * the setting existed: nothing prepared ahead (group sync keeps its own double buffer either way).
 */
object PreloadPolicy {
    enum class Stage { STANDARD, OFF, IMAGES, ALL }

    /** Below this much RAM a device counts as weak, as does one Android itself calls low-RAM. */
    const val LOW_RAM_BYTES = 2L * 1024 * 1024 * 1024

    /** A payload value: one of the three stages, anything else (absent, null, unknown) Standard. */
    fun parse(value: Any?): Stage = when (value) {
        "off" -> Stage.OFF
        "images" -> Stage.IMAGES
        "all" -> Stage.ALL
        else -> Stage.STANDARD
    }

    /**
     * The stage a payload sets, or null for "leave it as it is". A state replayed from the offline
     * schedule plan is a subset of the payload that never carries the field (deviceSocket.js
     * offlineStatePayload); reading it as Standard would undo the operator's choice on every
     * offline schedule change, exactly the trap native_video has (MainActivity OFFLINE_STATE_TAG).
     */
    fun fromPayload(data: JSONObject, offlineState: Boolean): Stage? =
        if (offlineState) null else parse(if (data.isNull("preload_mode")) null else data.opt("preload_mode"))

    fun isLowRam(isLowRamDevice: Boolean, totalMemBytes: Long): Boolean =
        isLowRamDevice || (totalMemBytes in 1 until LOW_RAM_BYTES)

    /**
     * What the player actually does. Standard stays "nothing ahead" on every device; a chosen stage
     * is honoured unless the device is weak, where a second decoded picture or decoder could cost
     * the one on screen.
     */
    fun effective(stage: Stage, lowRam: Boolean): Stage = when {
        stage == Stage.STANDARD -> Stage.OFF
        lowRam -> Stage.OFF
        else -> stage
    }

    fun warmsImages(effective: Stage): Boolean = effective == Stage.IMAGES || effective == Stage.ALL

    /** A stage as device_info.preload_effective carries it ("off", "images", "all"). */
    fun wire(effective: Stage): String = when (effective) {
        Stage.IMAGES -> "images"
        Stage.ALL -> "all"
        else -> "off"
    }

    /**
     * What this player prepares right now, for device_info (WebSocketService.deviceInfoPayload), so
     * the dashboard can say when a screen does less than chosen. Written by MainActivity on the main
     * thread, read by the service's emit; null until the first payload was applied.
     */
    @Volatile var reported: String? = null
    fun warmsVideo(effective: Stage): Boolean = effective == Stage.ALL
}
