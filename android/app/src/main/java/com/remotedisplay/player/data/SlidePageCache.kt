package com.remotedisplay.player.data

import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.net.URI
import java.security.MessageDigest

/**
 * A slide's page and the fonts it names, held on disk so a slide plays with the server out of
 * reach (#939). [SlideMedia] holds its photos and clips; together they are everything a slide page
 * loads (the page has no other subresources: its scripts and styles are inline).
 *
 * The page is the server's render document, fetched with the very URL the player's WebViews load
 * (`/api/widgets/<id>/render?device=…&rev=…[&transparent=1]`), so it carries the data-source values
 * as rendered and is answered byte for byte. The server serves it `immutable`, keyed by `rev`: a new
 * rev is a new page, which is why a page is stored per (widget, rev, transparent) and an older rev
 * is never served for a newer one.
 *
 * Fonts are the `url(/fonts/…)` references in that page: built-in families (`/fonts/<file>.woff2`)
 * and uploads (`/fonts/u/<file>`). They are fetched with the page and revalidated by ETag whenever a
 * new page is stored, so a font changed on the server reaches the screen and an unchanged one costs
 * a 304.
 *
 * Android only in where it is used, not in what it needs: java.io + OkHttp, so the parsing, the
 * matching, the store and the readiness rule are unit tested (SlidePageCacheTest).
 */
class SlidePageCache(
    private val dir: File,
    private val client: OkHttpClient = ContentCache.defaultClient(),
) {
    data class Key(val widgetId: String, val rev: Long, val transparent: Boolean) {
        val fileName: String get() = "${widgetId}_${rev}_${if (transparent) 1 else 0}$PAGE_SUFFIX"
    }

    private val fontDir = File(dir, "fonts")

    fun pageFile(key: Key): File? =
        if (!safeId(key.widgetId)) null else File(dir, key.fileName).takeIf { it.isFile && it.length() > 0 }

    fun hasPage(key: Key): Boolean = pageFile(key) != null

    fun fontFile(path: String): File? = File(fontDir, fontName(path)).takeIf { it.isFile && it.length() > 0 }

    fun fontMime(path: String): String =
        meta(path)?.lineSequence()?.firstOrNull()?.takeIf { it.isNotBlank() } ?: mimeForFont(path)

    /**
     * Can [key] render with no server: its page, every font that page names, and every one of its
     * [media] ([mediaCached] decides, at the revision the payload lists).
     */
    fun isReady(key: Key, media: List<SlideMedia.Entry>, mediaCached: (SlideMedia.Entry) -> Boolean): Boolean {
        val page = pageFile(key) ?: return false
        val html = try { page.readText() } catch (_: Exception) { return false }
        if (fontPaths(html).any { fontFile(it) == null }) return false
        return media.all(mediaCached)
    }

    /**
     * Fetch and store [key]'s page, then its fonts. Blocking: call off the main thread. True when the
     * page is on disk afterwards (fonts are best-effort; [isReady] reports a missing one).
     */
    fun fetch(serverUrl: String, deviceId: String, key: Key): Boolean {
        if (!safeId(key.widgetId)) return false
        val existing = pageFile(key)
        if (existing != null) {
            // Held already: only fill in a font an earlier attempt could not get.
            val held = try { existing.readText() } catch (_: Exception) { "" }
            for (path in fontPaths(held)) if (fontFile(path) == null) fetchFont(serverUrl, path)
            return true
        }
        val url = renderUrl(serverUrl, deviceId, key)
        val html = try {
            client.newCall(Request.Builder().url(url).get().build()).execute().use { r ->
                if (r.code != 200) return false
                val type = r.header("Content-Type") ?: ""
                if (!type.startsWith("text/html", ignoreCase = true)) return false
                r.body?.string() ?: return false
            }
        } catch (_: Exception) { return false }
        if (html.isEmpty()) return false
        dir.mkdirs()
        if (!writeAtomically(File(dir, key.fileName), html.toByteArray(Charsets.UTF_8))) return false
        for (path in fontPaths(html)) fetchFont(serverUrl, path)
        return true
    }

    /** Fetch [path] (`/fonts/…`), or revalidate the stored copy by its ETag. */
    internal fun fetchFont(serverUrl: String, path: String): Boolean {
        val have = fontFile(path)
        val etag = meta(path)?.lineSequence()?.drop(1)?.firstOrNull()?.takeIf { it.isNotBlank() }
        val req = Request.Builder().url(serverUrl.trimEnd('/') + path).get()
        if (have != null && etag != null) req.header("If-None-Match", etag)
        return try {
            client.newCall(req.build()).execute().use { r ->
                when {
                    r.code == 304 && have != null -> true
                    r.code == 200 -> {
                        val bytes = r.body?.bytes() ?: return false
                        if (bytes.isEmpty()) return false
                        fontDir.mkdirs()
                        val ok = writeAtomically(File(fontDir, fontName(path)), bytes)
                        if (ok) writeAtomically(File(fontDir, fontName(path) + META_SUFFIX),
                            ((r.header("Content-Type") ?: "") + "\n" + (r.header("ETag") ?: "")).toByteArray())
                        ok
                    }
                    else -> have != null
                }
            }
        } catch (_: Exception) { have != null }
    }

    /**
     * Keep the pages of [keep] and the fonts they name; delete every other page and font. Run only
     * from a payload with assignments (the same rule as CacheJanitor): an empty push says nothing
     * about what the next offline period needs.
     */
    fun prune(keep: Set<Key>) {
        val keepNames = keep.map { it.fileName }.toSet()
        val keepFonts = HashSet<String>()
        dir.listFiles()?.forEach { f ->
            if (!f.isFile) return@forEach
            if (f.name in keepNames) {
                try { fontPaths(f.readText()).forEach { keepFonts.add(fontName(it)) } } catch (_: Exception) {}
            } else if (f.name.endsWith(PAGE_SUFFIX)) f.delete()
            // A kept page still being written (fetch runs on another thread) keeps its temp file.
            else if (f.name.endsWith(TMP_SUFFIX) && f.name.removeSuffix(TMP_SUFFIX) !in keepNames) f.delete()
        }
        fontDir.listFiles()?.forEach { f ->
            val base = f.name.removeSuffix(META_SUFFIX).removeSuffix(TMP_SUFFIX)
            if (base !in keepFonts) f.delete()
        }
    }

    private fun meta(path: String): String? =
        File(fontDir, fontName(path) + META_SUFFIX).takeIf { it.isFile }?.let { try { it.readText() } catch (_: Exception) { null } }

    private fun writeAtomically(target: File, bytes: ByteArray): Boolean = try {
        val tmp = File(target.parentFile, target.name + TMP_SUFFIX)
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(target)) { target.delete(); tmp.renameTo(target) } else true
    } catch (_: Exception) { false }

    companion object {
        private const val PAGE_SUFFIX = ".html"
        private const val META_SUFFIX = ".meta"
        private const val TMP_SUFFIX = ".tmp"
        private val ID_RE = Regex("^[A-Za-z0-9_-]{1,64}$")
        private val FONT_URL_RE = Regex("""url\(\s*(['"]?)(/fonts/[^'")\s]+)\1\s*\)""")
        private val RENDER_PATH_RE = Regex("^/api/widgets/([A-Za-z0-9_-]{1,64})/render$")

        fun safeId(id: String): Boolean = ID_RE.matches(id)

        /** The URL the player's WebViews load for a widget (MainActivity, ZoneManager, WallZoneRenderer). */
        fun renderUrl(serverUrl: String, deviceId: String, key: Key): String =
            serverUrl.trimEnd('/') + "/api/widgets/" + key.widgetId + "/render" +
                (if (deviceId.isNotEmpty()) "?device=" + java.net.URLEncoder.encode(deviceId, "UTF-8").replace("+", "%20") else "?d=") +
                "&rev=" + key.rev + (if (key.transparent) "&transparent=1" else "")

        /** The fonts a page names, as raw (still percent-encoded) paths under /fonts/, in order, once each. */
        fun fontPaths(html: String): List<String> =
            FONT_URL_RE.findAll(html).map { it.groupValues[2] }.filter { !it.contains("..") }.distinct().toList()

        /** The page [requestUrl] asks for, when it is a GET of a render URL on [serverUrl]. */
        fun renderKeyOf(serverUrl: String, requestUrl: String, method: String?): Key? {
            if (method != null && !method.equals("GET", ignoreCase = true)) return null
            val req = sameOrigin(serverUrl, requestUrl) ?: return null
            val id = RENDER_PATH_RE.matchEntire(req.rawPath ?: return null)?.groupValues?.get(1) ?: return null
            val q = query(req.rawQuery)
            val rev = q["rev"]?.toLongOrNull() ?: return null
            return Key(id, rev, q["transparent"] == "1")
        }

        /** The raw /fonts/… path [requestUrl] asks for, when it is a GET of a font on [serverUrl]. */
        fun fontPathOf(serverUrl: String, requestUrl: String, method: String?): String? {
            if (method != null && !method.equals("GET", ignoreCase = true)) return null
            val req = sameOrigin(serverUrl, requestUrl) ?: return null
            val p = req.rawPath ?: return null
            return p.takeIf { it.startsWith("/fonts/") && !it.contains("..") }
        }

        internal fun fontName(path: String): String =
            MessageDigest.getInstance("SHA-256").digest(path.toByteArray()).joinToString("") { "%02x".format(it) }.take(40)

        internal fun mimeForFont(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "otf" -> "font/otf"
            else -> "application/octet-stream"
        }

        private fun sameOrigin(serverUrl: String, requestUrl: String): URI? {
            val req = try { URI(requestUrl) } catch (_: Exception) { return null }
            val srv = try { URI(serverUrl) } catch (_: Exception) { return null }
            if (!req.scheme.equals(srv.scheme, true) || !req.host.equals(srv.host, true) || port(req) != port(srv)) return null
            return req
        }

        private fun port(u: URI): Int = if (u.port >= 0) u.port else when (u.scheme?.lowercase()) {
            "https" -> 443
            "http" -> 80
            else -> -1
        }

        private fun query(raw: String?): Map<String, String> {
            if (raw.isNullOrEmpty()) return emptyMap()
            val out = HashMap<String, String>()
            for (part in raw.split('&')) {
                val i = part.indexOf('=')
                if (i > 0) out.putIfAbsent(part.substring(0, i), part.substring(i + 1))
            }
            return out
        }
    }
}
