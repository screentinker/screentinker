package com.remotedisplay.player.data

import org.json.JSONObject
import java.util.Locale

/**
 * The one-shot `st-config.json` an operator can drop into the app's external files dir before
 * first launch (#1116). It carries only a server URL and an optional display name, never a device
 * id or token, so the worst a planted file can do is point a not-yet-configured screen at a
 * different server. Pairing still needs the code to be confirmed in the dashboard.
 *
 * Pure on purpose, so the parse and apply rules can be tested on the JVM without an Android
 * context. See StConfigTest.
 */
internal object StConfig {
    const val FILE_NAME = "st-config.json"

    data class Values(val serverUrl: String, val deviceName: String?)

    /**
     * Parse the file body. Null means "change nothing": malformed JSON, a missing/blank
     * `server_url`, or a scheme that is not http(s). `device_name` is optional and trimmed.
     */
    fun parse(raw: String?): Values? {
        if (raw.isNullOrBlank()) return null
        val obj = try {
            JSONObject(raw)
        } catch (e: Exception) {
            return null
        }
        val url = normalizeUrl(obj.optString("server_url", "")) ?: return null
        val name = obj.optString("device_name", "").trim().takeIf { it.isNotEmpty() }
        return Values(url, name)
    }

    /**
     * Only a screen with no identity at all may consume the file. A configured screen (server URL
     * already set) and a paired screen are never overwritten, even if the file is present.
     */
    fun mayApply(serverUrl: String, deviceId: String, isPaired: Boolean): Boolean =
        serverUrl.isBlank() && deviceId.isBlank() && !isPaired

    /** Trim and normalize, accepting only an absolute http(s) URL. Null means ignore. */
    fun normalizeUrl(raw: String?): String? {
        val url = raw?.trim()?.trimEnd('/') ?: return null
        if (url.isEmpty()) return null
        val separator = url.indexOf("://")
        if (separator <= 0) return null
        val scheme = url.substring(0, separator).lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return null
        // Reject "https://" with no host.
        if (url.length <= separator + 3) return null
        return url
    }
}
