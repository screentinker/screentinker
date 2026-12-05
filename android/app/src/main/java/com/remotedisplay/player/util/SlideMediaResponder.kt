package com.remotedisplay.player.util

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.remotedisplay.player.data.ContentCache
import com.remotedisplay.player.data.SlideMedia
import com.remotedisplay.player.data.SlidePageCache
import java.io.File
import java.io.FileInputStream

/**
 * Answers a slide WebView's request for one of its own media files from [ContentCache] (#948).
 * Which URLs qualify, and the Range arithmetic, live in [SlideMedia]; this is the Android glue.
 *
 * Range requests matter: a `<video>` reads its file in pieces (metadata, then forward, then from 0
 * again on every loop), and Chromium only treats a source as seekable when it gets 206 answers.
 * A request this cannot answer from disk returns null, and the WebView goes to the network as it
 * always did.
 */
class SlideMediaResponder(
    private val cache: ContentCache,
    private val serverUrl: () -> String,
    private val pages: SlidePageCache? = null,
) {
    /** Content ids already logged as served locally: one line per file and process, not per request. */
    private val announced = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    fun respond(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url?.toString() ?: return null
        val server = serverUrl()
        if (pages != null) {
            /*
             * #939: the slide's page and its fonts, when held. The page is keyed by its rev, which
             * the server serves immutable, so a held page is the page: answered online too, which
             * also spares the server the request. Anything not held goes to the network as before.
             */
            SlidePageCache.renderKeyOf(server, url, request.method)?.let { key ->
                val f = pages.pageFile(key) ?: return null
                if (announced.add("page:" + key.widgetId)) DebugLog.i(TAG, "slide ${key.widgetId} rev ${key.rev}: page from cache")
                // The CSP the server sent with this page (a code template's sandbox): the same from disk.
                val csp = pages.cspFor(key)
                val headers = if (csp != null) mapOf("Cache-Control" to "no-store", "Content-Security-Policy" to csp)
                    else mapOf("Cache-Control" to "no-store")
                return try {
                    WebResourceResponse("text/html", "utf-8", 200, "OK", headers, FileInputStream(f))
                } catch (_: Exception) { null }
            }
            SlidePageCache.fontPathOf(server, url, request.method)?.let { path ->
                val f = pages.fontFile(path) ?: return null
                if (announced.add("font:$path")) DebugLog.i(TAG, "font $path from cache")
                return try {
                    WebResourceResponse(pages.fontMime(path), null, 200, "OK",
                        mapOf("Cache-Control" to "no-store", "Access-Control-Allow-Origin" to "*"), FileInputStream(f))
                } catch (_: Exception) { null }
            }
        }
        val entry = SlideMedia.match(server, url, request.method) ?: return respondPoster(server, url, request)
        if (!cache.isContentCached(entry.contentId, entry.rev)) return null
        val file = cache.getCachedFile(entry.contentId) ?: return null
        val response = serve(file, SlideMedia.mimeOf(entry), rangeHeader(request.requestHeaders)) ?: return null
        if (announced.add(entry.contentId)) DebugLog.i(TAG, "playing ${entry.contentId} from cache (${file.length() / 1024} KB)")
        DebugLog.v(TAG, "local ${entry.contentId} ${response.statusCode} ${rangeHeader(request.requestHeaders) ?: "-"}")
        return response
    }

    /**
     * A slide video's first-frame still (VideoPoster), answered from this screen's scaled copy. Not
     * held yet (or held at another revision): null, and the WebView loads the server's original.
     */
    private fun respondPoster(server: String, url: String, request: WebResourceRequest): WebResourceResponse? {
        val entry = SlideMedia.matchPoster(server, url, request.method) ?: return null
        val poster = entry.poster ?: return null
        val file = cache.getCachedVideoPoster(entry.contentId, poster.rev) ?: return null
        if (announced.add("poster:" + entry.contentId)) DebugLog.i(TAG, "poster of ${entry.contentId} from cache (${file.length() / 1024} KB)")
        return serve(file, "image/jpeg", rangeHeader(request.requestHeaders))
    }

    companion object {
        private const val TAG = "SlideMedia"

        private fun rangeHeader(h: Map<String, String>?): String? =
            h?.entries?.firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value

        fun serve(file: File, mime: String, range: String?): WebResourceResponse? {
            val length = file.length()
            if (length <= 0L) return null
            val headers = linkedMapOf(
                "Accept-Ranges" to "bytes",
                "Cache-Control" to "no-store",
                "Access-Control-Allow-Origin" to "*",
            )
            val r = SlideMedia.parseRange(range, length)
            if (r == SlideMedia.UNSATISFIABLE) {
                headers["Content-Range"] = "bytes */$length"
                return WebResourceResponse(mime, null, 416, "Range Not Satisfiable", headers, java.io.ByteArrayInputStream(ByteArray(0)))
            }
            return try {
                // ⚠️ ALWAYS THE WHOLE FILE, FROM BYTE 0. The WebView applies the request's Range to
                // the stream itself (AndroidStreamReaderURLLoader: InputStreamReader skips to the
                // first byte), so a stream that already starts at the range would be skipped AGAIN:
                // the tail request a <video> sends first for a file whose index sits at the end
                // (no faststart) read nothing, was retried forever, and the clip never started.
                // The status and headers only describe what the WebView will cut out.
                if (r == null) {
                    headers["Content-Length"] = length.toString()
                    WebResourceResponse(mime, null, 200, "OK", headers, FileInputStream(file))
                } else {
                    headers["Content-Length"] = r.count.toString()
                    headers["Content-Range"] = "bytes ${r.start}-${r.end}/$length"
                    WebResourceResponse(mime, null, 206, "Partial Content", headers, FileInputStream(file))
                }
            } catch (t: Throwable) {
                DebugLog.w(TAG, "serve ${file.name} failed: ${t.message}")
                null
            }
        }
    }
}
