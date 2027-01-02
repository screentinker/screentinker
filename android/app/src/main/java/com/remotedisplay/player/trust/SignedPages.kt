package com.remotedisplay.player.trust

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.remotedisplay.player.data.SlidePageCache
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Every widget page (and every HTML bundle's page, which is code just the same) a WebView asks this server for, fetched with its proof and checked before the WebView gets it.
 * Until the server has shown that it signs, this answers null and everything loads as it always did.
 */
class SignedPages(private val dir: File, private val server: () -> String, private val device: () -> String, private val guard: TrustGuard,
    private val later: (() -> Unit) -> Unit = { Thread(it).start() }) {

    /** Locked counts as blocking, and more: exactly the page the old playlist names, from this device, and no question to the server. */
    private val must: Boolean get() = guard.enforce || guard.locked

    /** Locked: whatever this device did not answer itself is not fetched. Asked after every local answer. */
    fun cutOff(request: WebResourceRequest): WebResourceResponse? =
        if (!guard.locked || request.url?.scheme?.lowercase() !in listOf("http", "https")) null
        else WebResourceResponse("text/plain", "utf-8", 403, "Locked", mapOf("Cache-Control" to "no-store"), ByteArray(0).inputStream())

    fun respond(request: WebResourceRequest): WebResourceResponse? {
        if (!guard.signs && !must) return null
        val url = request.url?.toString()?.substringBefore('#') ?: return null
        val key = SlidePageCache.renderKeyOf(server(), url, request.method) ?: SlidePageCache.bundleKeyOf(server(), url, request.method)
            ?: return if (must && isRender(url)) answer(TrustGuard.Page(WAIT, "", false)) else null
        // A server signs the ordinary page, never this screen's part of a wall. Blocking on, this player does not offer it.
        if (key.wall) return if (must) answer(TrustGuard.Page(WAIT, "", false)) else null
        val page = page(key) ?: return if (must) answer(TrustGuard.Page(WAIT, "", false)) else null
        return answer(page)
    }

    /** Checked copy at this revision, else the server's (checked), else the newest earlier checked copy. Null = nothing to show. */
    fun page(key: SlidePageCache.Key): TrustGuard.Page? {
        read(key.fileName)?.let { return it }
        if (guard.locked) return null
        val fresh = try { fetch(key) } catch (e: Throwable) { null }
        if (fresh != null) { store(key, fresh); return fresh }
        val tail = key.fileName.removePrefix(key.widgetId + "_" + key.rev)
        return if (!guard.enforce) null else (dir.list() ?: emptyArray())
            .filter { it.startsWith(key.widgetId + "_") && it.endsWith(tail) }
            .sortedByDescending { it.removePrefix(key.widgetId + "_").removeSuffix(tail).toLongOrNull() ?: -1L }
            .firstNotNullOfOrNull { read(it) }
            ?.let { TrustGuard.Page(askAgain(it.html), it.csp, true) }         // the earlier one goes on, and asks again for the new one
    }

    /** An HTML bundle's document, or null = this server signs nothing (as before). [Bundle.html] null = nothing checked to show yet. */
    class Bundle(val html: String?)
    fun bundle(contentId: String, rev: Long): Bundle? {
        if (!guard.signs && !must) return null
        val html = if (SlidePageCache.safeId(contentId)) page(SlidePageCache.Key(contentId, rev, false, true))?.html else null
        return if (html == null && !must) null else Bundle(html)
    }

    private val asked = HashMap<String, Long>()

    /**
     * Is there something checked to show for this page (this revision, or an earlier one)? Asked BEFORE anything leaves the
     * screen: a page that is not here yet, or was refused, must not put a black one up. No = it is asked for, at most every 15 s.
     */
    fun ready(widgetId: String, rev: Long, transparent: Boolean, bundle: Boolean = false): Boolean {
        if (!must) return true
        if (!SlidePageCache.safeId(widgetId)) return false
        val key = SlidePageCache.Key(widgetId, rev, transparent, bundle)
        if (good(key.fileName)) return true
        if (guard.locked) return false
        val tail = key.fileName.removePrefix(widgetId + "_" + rev)
        if ((dir.list() ?: emptyArray()).any { it.startsWith(widgetId + "_") && it.endsWith(tail) && good(it) }) return true
        val now = System.nanoTime() / 1_000_000
        synchronized(asked) {
            if (now - (asked[key.fileName] ?: (now - ASK_MS)) < ASK_MS) return false
            if (asked.size > MAX_FILES) asked.clear()
            asked[key.fileName] = now
        }
        try { later { page(key) } } catch (e: Throwable) { /* closing down */ }
        return false
    }

    private fun good(name: String): Boolean = good(dir, name)

    private fun fetch(key: SlidePageCache.Key): TrustGuard.Page? {
        val c = URL(SlidePageCache.renderUrl(server(), device(), key) + "&proof=1").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 8000; c.readTimeout = 15000; c.instanceFollowRedirects = false
            if (c.responseCode != 200) return null
            val text = c.inputStream.use { it.readBytes() }.toString(Charsets.UTF_8)
            val type = c.contentType ?: ""
            val body = when {
                type.startsWith("application/json", true) -> text
                type.startsWith("text/html", true) -> JSONObject().put("page", JSONObject().put("html", text).put("csp", c.getHeaderField("Content-Security-Policy") ?: "")).toString()
                else -> return null
            }
            return guard.page(body, key.widgetId, key.rev, key.transparent, device())
        } finally { c.disconnect() }
    }

    /** One file: 1 = verified or 0, the policy, then the page. An unverified copy is not read once blocking is on. */
    private fun read(name: String): TrustGuard.Page? = try {
        val f = File(dir, name)
        if (!f.isFile) null else {
            val (ok, csp, html) = f.readText().split("\n", limit = 3)
            if (ok == "1" || !must) TrustGuard.Page(html, csp, ok == "1").also { f.setLastModified(System.currentTimeMillis()) } else null
        }
    } catch (e: Throwable) { null }

    private fun store(key: SlidePageCache.Key, p: TrustGuard.Page) {
        try {
            dir.mkdirs()
            val t = File.createTempFile("new", ".tmp", dir)
            t.writeText((if (p.ok) "1" else "0") + "\n" + oneLine(p.csp) + "\n" + p.html)
            if (!t.renameTo(File(dir, key.fileName))) t.delete()
            (dir.listFiles() ?: emptyArray()).sortedByDescending { it.lastModified() }.drop(MAX_FILES).forEach { it.delete() }
        } catch (e: Throwable) { /* shown all the same */ }
    }

    fun wipe() { dir.listFiles()?.forEach { it.delete() } }

    private fun isRender(url: String) = try { URL(url).let { u -> val s = URL(server()); u.host.equals(s.host, true) && RENDER.containsMatchIn(u.path) } } catch (e: Throwable) { false }
    private fun askAgain(html: String): String { val m = HEAD.find(html); val at = m?.range?.last?.plus(1) ?: 0; return html.substring(0, at) + AGAIN + html.substring(at) }
    private fun oneLine(s: String) = s.replace('\r', ' ').replace('\n', ' ').trim()
    private fun answer(p: TrustGuard.Page): WebResourceResponse {
        val h = linkedMapOf("Cache-Control" to "no-store")
        if (p.csp.isNotBlank()) h["Content-Security-Policy"] = oneLine(p.csp)
        return WebResourceResponse("text/html", "utf-8", 200, "OK", h, p.html.byteInputStream())
    }

    companion object {
        fun dirOf(context: android.content.Context) = File(context.applicationContext.filesDir, "signed_pages")
        private fun good(dir: File, name: String): Boolean = try { File(dir, name).inputStream().use { it.read() == '1'.code } } catch (e: Throwable) { false }

        /** These show what they were given; anything else has to look like it needs nobody. Same list and rule in trust/guard.py and js/trust.js. */
        private val STANDS_ALONE = setOf("slide", "calendar", "clock", "text", "menu-board")
        private val NEEDS_NET = Regex("\\bfetch\\s*\\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|<(?:iframe|frame|object|embed|link)\\b|@import|/api/|" +
            "\\b(?:src|href|poster|data)\\s*=\\s*[\"']?\\s*(?:https?:)?/|url\\(\\s*[\"']?\\s*(?:https?:)?/(?!fonts/)", RegexOption.IGNORE_CASE)
        fun needsNet(html: String) = NEEDS_NET.containsMatchIn(html.replace(Regex("<base\\b[^>]*>", RegexOption.IGNORE_CASE), ""))

        /** For a lock: is the page of this playlist entry here, checked, at exactly this revision, and does it work without the server? */
        fun holds(dir: File, a: JSONObject): Boolean = try {
            val id = a.optString("widget_id", "")
            val name = if (SlidePageCache.safeId(id)) SlidePageCache.Key(id, a.optLong("widget_rev", 0L), a.optInt("transparent_bg", 0) == 1).fileName else ""
            name.isNotEmpty() && good(dir, name) && (a.optString("widget_type", "") in STANDS_ALONE || a.optBoolean("widget_offline", false) ||
                !needsNet(File(dir, name).readText().split("\n", limit = 3)[2]))
        } catch (e: Throwable) { false }

        private const val MAX_FILES = 300
        private const val ASK_MS = 15_000L
        private const val AGAIN = "<meta http-equiv=\"refresh\" content=\"30\">"
        private val HEAD = Regex("<head\\b[^>]*>", RegexOption.IGNORE_CASE)
        private val RENDER = Regex("^/+api/+(?:widgets/+[^/]+/+render|content/+[^/]+/+bundle)", RegexOption.IGNORE_CASE)
        /** Nothing that may be shown yet: a blank page that asks again. */
        const val WAIT = "<!DOCTYPE html><meta http-equiv=\"refresh\" content=\"15\"><style>html{background:#000}</style>"
    }
}
