package com.remotedisplay.player.data

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/**
 * A slide's own photos and clips, held in [ContentCache] and played from there (#948).
 *
 * A slide widget renders in a WebView from the server's render page, and that page references its
 * media by URL (`/uploads/content/<filepath>`, server/routes/widgets.js imageResolverFor). The
 * WebView fetched those itself, every time: a background video far larger than the WebView's HTTP
 * cache streamed again on every play, and with the network gone the slide's pictures went blank.
 *
 * The server already lists that media on each slide assignment as `widget_media`
 * (server/lib/slide-media.js) — the web player pins it through its service worker. This player
 * downloads the same entries through DownloadCoordinator like any playlist item, and answers the
 * WebView's request for one of those URLs from the cached file ([WebViewSupport] →
 * shouldInterceptRequest). Anything not listed, not cached yet, or cached at another revision
 * goes to the network exactly as before.
 *
 * No Android dependency (org.json and java.net only), so the matching and the Range arithmetic
 * are unit tested (SlideMediaTest).
 */
object SlideMedia {

    const val UPLOAD_PREFIX = "/uploads/content/"

    /**
     * A video's first-frame still (server lib/video-poster.js), named in the page as
     * `/uploads/content/<filepath>` and fetched from `/api/content/<id>/poster?rev=<rev>` (VideoPoster).
     */
    data class Poster(val filepath: String, val rev: Long)

    /** One entry of an assignment's `widget_media`, as the server sends it. */
    data class Entry(val contentId: String, val filepath: String, val rev: Long, val mimeType: String?, val poster: Poster? = null)

    /**
     * The cacheable media of every slide among [items]. Remote media (`remote_url`) is fetched by
     * the page itself and has no local copy to serve; an entry without a filepath has no URL to match.
     */
    fun entriesOf(items: Iterable<JSONObject>): List<Entry> {
        val out = LinkedHashMap<String, Entry>()
        for (item in items) {
            val media = item.optJSONArray("widget_media") ?: continue
            for (i in 0 until media.length()) {
                val m = media.optJSONObject(i) ?: continue
                val id = str(m, "content_id") ?: continue
                val path = str(m, "filepath") ?: continue
                if (str(m, "remote_url") != null) continue
                // The server only ever names stored files; anything with a separator is not one of
                // them and must not be matched against a request path.
                if (path.contains('/') || path.contains('\\')) continue
                if (!out.containsKey(path)) out[path] = Entry(id, path, m.optLong("content_rev", 0L), str(m, "mime_type"), posterOf(m))
            }
        }
        return out.values.toList()
    }

    /** The `poster` of one widget_media entry, or null: a stored file name and a positive revision. */
    internal fun posterOf(m: JSONObject): Poster? {
        val p = m.optJSONObject("poster") ?: return null
        val path = str(p, "filepath") ?: return null
        val rev = p.optLong("rev", 0L)
        if (rev <= 0L || path.contains('/') || path.contains('\\')) return null
        return Poster(path, rev)
    }

    fun entriesOf(items: JSONArray): List<Entry> =
        entriesOf((0 until items.length()).mapNotNull { items.optJSONObject(it) })

    /** filepath -> entry. Replaced whole on every payload; read from WebView IO threads. */
    @Volatile private var index: Map<String, Entry> = emptyMap()

    /** poster filepath -> the video entry it belongs to. Replaced with [index]. */
    @Volatile private var posterIndex: Map<String, Entry> = emptyMap()

    fun setIndex(entries: List<Entry>) {
        index = entries.associateBy { it.filepath }
        posterIndex = entries.filter { it.poster != null }.associateBy { it.poster!!.filepath }
    }

    fun indexSize(): Int = index.size

    /**
     * One slide's media, for the offline rule (#939): [entries] must all be cached; [uncacheable]
     * means it also shows something no screen can hold (a remote URL), so it never plays offline.
     */
    data class WidgetMedia(val entries: List<Entry>, val uncacheable: Boolean)

    /** widget_id -> its media. Replaced whole on every payload, with the index above. */
    @Volatile private var byWidget: Map<String, WidgetMedia> = emptyMap()

    fun widgetMediaOf(items: Iterable<JSONObject>): Map<String, WidgetMedia> {
        val out = HashMap<String, WidgetMedia>()
        for (item in items) {
            val wid = str(item, "widget_id") ?: continue
            if (out.containsKey(wid)) continue
            val media = item.optJSONArray("widget_media")
            var remote = false
            if (media != null) for (i in 0 until media.length()) {
                val m = media.optJSONObject(i) ?: continue
                if (str(m, "remote_url") != null || str(m, "filepath") == null) remote = true
            }
            out[wid] = WidgetMedia(entriesOf(listOf(item)), remote)
        }
        return out
    }

    /** Index [items] (a payload's assignments, plus campaign items) for serving and for the offline rule. */
    fun indexItems(items: JSONArray): List<Entry> {
        val list = (0 until items.length()).mapNotNull { items.optJSONObject(it) }
        val entries = entriesOf(list)
        setIndex(entries)
        byWidget = widgetMediaOf(list)
        return entries
    }

    /** The media of [widgetId], or null when the last payload did not list that widget. */
    fun mediaOfWidget(widgetId: String): WidgetMedia? = byWidget[widgetId]

    /**
     * The listed entry [requestUrl] asks for, or null. Only a GET to the player's own server
     * ([serverUrl]: same scheme, host and port) under [UPLOAD_PREFIX] matches; the path is compared
     * decoded, because the page writes it with encodeURIComponent.
     */
    fun match(serverUrl: String, requestUrl: String, method: String?): Entry? = lookup(index, serverUrl, requestUrl, method)

    /** The video entry whose first-frame still [requestUrl] asks for (same rules as [match]), or null. */
    fun matchPoster(serverUrl: String, requestUrl: String, method: String?): Entry? = lookup(posterIndex, serverUrl, requestUrl, method)

    private fun lookup(idx: Map<String, Entry>, serverUrl: String, requestUrl: String, method: String?): Entry? {
        if (method != null && !method.equals("GET", ignoreCase = true)) return null
        if (idx.isEmpty()) return null
        val req = parse(requestUrl) ?: return null
        val srv = parse(serverUrl) ?: return null
        if (!req.scheme.equals(srv.scheme, true) || !req.host.equals(srv.host, true) || port(req) != port(srv)) return null
        val path = req.path ?: return null
        if (!path.startsWith(UPLOAD_PREFIX)) return null
        return idx[path.substring(UPLOAD_PREFIX.length)]
    }

    /** A byte range [start, end] (inclusive) of a file of [length] bytes. */
    data class Range(val start: Long, val end: Long) { val count get() = end - start + 1 }

    /**
     * Parse a single-range `Range` header against a file of [length] bytes.
     * Returns null for "no usable range" (absent, malformed, several ranges): the caller then sends
     * the whole file with 200, which every client accepts. [UNSATISFIABLE] is a range that starts
     * past the end, answered 416.
     */
    fun parseRange(header: String?, length: Long): Range? {
        if (header.isNullOrBlank() || length <= 0L) return null
        val h = header.trim()
        if (!h.startsWith("bytes=", ignoreCase = true)) return null
        val spec = h.substring(6).trim()
        if (spec.contains(',')) return null
        val dash = spec.indexOf('-')
        if (dash < 0) return null
        val a = spec.substring(0, dash).trim()
        val b = spec.substring(dash + 1).trim()
        return try {
            if (a.isEmpty()) {
                val n = b.toLong()
                if (n <= 0L) return UNSATISFIABLE
                Range(maxOf(0L, length - n), length - 1)
            } else {
                val s = a.toLong()
                if (s < 0L) return null
                if (s >= length) return UNSATISFIABLE
                val e = if (b.isEmpty()) length - 1 else minOf(b.toLong(), length - 1)
                if (e < s) null else Range(s, e)
            }
        } catch (_: NumberFormatException) { null }
    }

    val UNSATISFIABLE = Range(-1L, -2L)

    /** The Content-Type to answer with: the server's, else one from the extension. */
    fun mimeOf(entry: Entry): String {
        entry.mimeType?.takeIf { it.isNotBlank() }?.let { return it }
        return when (entry.filepath.substringAfterLast('.', "").lowercase()) {
            "mp4", "m4v" -> "video/mp4"
            "webm" -> "video/webm"
            "mov" -> "video/quicktime"
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "gif" -> "image/gif"
            "webp" -> "image/webp"
            "svg" -> "image/svg+xml"
            "avif" -> "image/avif"
            else -> "application/octet-stream"
        }
    }

    private fun str(o: JSONObject, k: String): String? =
        if (o.isNull(k)) null else o.optString(k, "").takeIf { it.isNotEmpty() && it != "null" }

    private fun parse(u: String): URI? = try { URI(u) } catch (_: Exception) { null }

    private fun port(u: URI): Int = if (u.port >= 0) u.port else when (u.scheme?.lowercase()) {
        "https" -> 443
        "http" -> 80
        else -> -1
    }
}
