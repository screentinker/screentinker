package com.remotedisplay.player.player

import org.json.JSONObject

/**
 * The name a play is recorded under (play_start content_name), QA devices-p6-4.
 *
 * Android sent the item's filename, read with optString("filename", "unknown"), which returns the
 * STRING "null" for a JSON null. Every widget item has a null filename (its name is widget_name), so
 * an emergency alert card and every widget shown full screen reached Reports as "null". This is the
 * native Pi player's rule (native/screentinker_native/logic/display_name.py, #1227), the same one the
 * web player and Tizen follow:
 *
 *  - the filename, else widget_name, name or title (a null or blank value is skipped);
 *  - an emergency alert card (the cap_alert widget, or any interrupt item) reads
 *    "Emergency alert: <name>", or just "Emergency alert" when it has none; on the card, the alert's
 *    headline (alert_headline, lib/cap/feeds.js cardItem) takes the place of <name> when it is set;
 *  - else the widget type or the MIME type, else "content";
 *  - never a stream address: a value containing "://" is skipped (a camera URL can carry credentials).
 */
object PlayName {
    const val ALERT = "Emergency alert"
    private val KEYS = arrayOf("filename", "widget_name", "name", "title")
    private const val MAX = 200

    private fun usable(o: JSONObject, key: String): String {
        if (!o.has(key) || o.isNull(key)) return ""
        val v = o.opt(key) as? String ?: return ""
        val s = v.trim()
        if (s.isEmpty() || s.contains("://")) return ""
        return if (s.length > MAX) s.substring(0, MAX) else s
    }

    @JvmStatic
    fun of(item: JSONObject?): String {
        if (item == null) return ""
        var name = ""
        for (k in KEYS) { name = usable(item, k); if (name.isNotEmpty()) break }
        val isCard = usable(item, "widget_type") == "cap_alert"
        // QA pass 7: an alert card names the alert it shows (its headline) when the server sent one.
        if (isCard) usable(item, "alert_headline").let { if (it.isNotEmpty()) name = it }
        val alert = isCard || item.optBoolean("interrupt", false)
        if (alert) {
            if (name.isEmpty()) return ALERT
            if (name.lowercase().startsWith(ALERT.lowercase())) return name
            val s = "$ALERT: $name"
            return if (s.length > MAX) s.substring(0, MAX) else s
        }
        return name.ifEmpty { usable(item, "widget_type").ifEmpty { usable(item, "mime_type").ifEmpty { "content" } } }
    }

    /** A string field that may be a JSON null: optString returns "null" for one. */
    @JvmStatic
    fun str(o: JSONObject, key: String, fallback: String): String =
        if (!o.has(key) || o.isNull(key)) fallback else o.optString(key, fallback)
}
