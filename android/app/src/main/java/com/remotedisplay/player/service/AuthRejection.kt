package com.remotedisplay.player.service

/**
 * Which device:auth-error answers cost the screen its pairing (release review M-5).
 *
 * The server answers an event that reached a socket before its register finished with
 * `{error: "Not authenticated. Send device:register first.", retry: true}`, and a register it could
 * not complete with "Registration failed": both mean "register again, keep your identity" (server
 * requireDeviceAuth; Tizen and the native player honour it). The service cleared the credentials on
 * EVERY auth-error, so a reconnect behind a replica whose primary was slow, or to a busy server,
 * could leave the screen unpaired. Only a definite refusal clears them now.
 *
 * Pure, so the rule is pinned on the JVM (WebSocketService owns a socket and a Handler).
 */
object AuthRejection {
    private val RETRYABLE = Regex("^(Not authenticated|Registration failed)")

    /** True: register again and keep the identity. False: a real rejection (clear and re-pair). */
    @JvmStatic
    fun isRetryable(error: String?, retry: Boolean, reason: String?): Boolean =
        reason != "enrol_key_unknown" && (retry || RETRYABLE.containsMatchIn(error ?: ""))

    /**
     * Live proof-of-play only when the socket is connected AND registered on it: the server refuses
     * play events before device:registered, so such a play is recorded the offline way instead.
     */
    @JvmStatic
    fun playLive(connected: Boolean, registered: Boolean): Boolean = connected && registered
}
