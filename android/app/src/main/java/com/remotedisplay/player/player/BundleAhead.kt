package com.remotedisplay.player.player

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit

/*
 * ⚠️ THE NEXT HTML BUNDLE NEVER CROSSES THE MAIN THREAD WHOLE.
 *
 * A bundle render is several MB (portal bundles inline their photos). Handing that string to
 * loadDataWithBaseURL blocks the main thread for 250-400 ms on an Amlogic box, and the item on
 * screen is usually a video: every bundle built ahead put the same hitch in the clip, at the same
 * second, on every loop. So the preload WebView loads a stub of a few hundred bytes instead, and
 * the stub fetches the document from a reserved host that shouldInterceptRequest answers on the
 * WebView's IO thread; the stub then writes it into itself. The document keeps the stub's origin,
 * which is the opaque one loadDataWithBaseURL(null) gives a bundle on screen: same storage, same
 * CORS, same bridge (the JavascriptInterface survives document.open, it is per window).
 *
 * One document at a time: the one being built ahead. Prepared off the main thread (bridge script
 * injected, UTF-8 encoded), served once, then dropped, so the bytes live only for the seconds the
 * spare needs them.
 */
object BundleAhead {
    /** Reserved, never resolvable host: a request for anything else under it fails offline. */
    const val HOST = "screentinker-bundle-ahead.invalid"
    /** The JavascriptInterface the stub tells it has written its document. */
    const val BRIDGE = "ScreenTinkerAhead"
    private const val WAIT_SECONDS = 10L

    private class Doc(val id: String, val bytes: Future<ByteArray>?) {
        @Volatile var served = false
    }

    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "bundle-ahead").apply { isDaemon = true } }
    @Volatile private var doc: Doc? = null

    fun url(id: String) = "https://$HOST/$id"

    /** [build] runs on a worker thread; the stub's fetch waits for it. */
    fun prepare(id: String, build: () -> ByteArray) {
        doc = Doc(id, worker.submit(Callable { build() }))
    }

    fun clear() { doc = null }

    /** Whether the spare for [id] has had its document: before that it is still an empty stub. */
    fun served(id: String): Boolean = doc?.let { it.id == id && it.served } ?: false

    /** The page the main thread loads: a few hundred bytes, whatever the bundle weighs. */
    fun stub(id: String): String =
        "<!doctype html><meta charset=\"utf-8\"><script>fetch(\"${url(id)}\")" +
            ".then(function(r){if(!r.ok)throw r.status;return r.text()})" +
            ".then(function(t){document.open();document.write(t);document.close();" +
            "try{window.$BRIDGE.written(\"$id\")}catch(e){}})" +
            ".catch(function(){})</script>"

    /** Pure: is this the stub's fetch? (GET on https://HOST/<id>) */
    fun isRequest(method: String?, scheme: String?, host: String?): Boolean =
        method.equals("GET", ignoreCase = true) && scheme == "https" && host == HOST

    /** shouldInterceptRequest, on the WebView's IO thread. Null for anything that is not the stub's fetch. */
    fun serve(request: WebResourceRequest): WebResourceResponse? {
        val u = request.url ?: return null
        if (!isRequest(request.method, u.scheme, u.host)) return null
        val d = doc
        val id = u.lastPathSegment
        val bytes = if (d != null && d.id == id) {
            try { d.bytes?.get(WAIT_SECONDS, TimeUnit.SECONDS) } catch (_: Throwable) { null }
        } else null
        val headers = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store")
        if (bytes == null) {
            return WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", headers, ByteArrayInputStream(ByteArray(0)))
        }
        d!!.served = true
        // Served once: the WebView has its own copy from here on.
        if (doc === d) doc = Doc(d.id, null).also { it.served = true }
        return WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, ByteArrayInputStream(bytes))
    }
}
