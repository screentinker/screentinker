package com.remotedisplay.player.player

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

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

    private class Doc(val id: String, val bytes: Future<ByteArray>?, val served: Boolean = false)

    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "bundle-ahead").apply { isDaemon = true } }
    // Set on the main thread (prepare, clear), marked served on the WebView's IO thread: a
    // compareAndSet there, so a prepare() made in between is never overwritten.
    private val doc = AtomicReference<Doc?>(null)

    fun url(id: String) = "https://$HOST/$id"

    /** [build] runs on a worker thread; the stub's fetch waits for it. */
    fun prepare(id: String, build: () -> ByteArray) {
        doc.set(Doc(id, worker.submit(Callable { build() })))
    }

    fun clear() { doc.set(null) }

    /** Whether the spare for [id] has had its document: before that it is still an empty stub. */
    fun served(id: String): Boolean = doc.get()?.let { it.id == id && it.served } ?: false

    /*
     * Whether [html] can play sound or video of its own. A bundle built ahead runs while the item
     * before it is on screen (WebViews here play media without a gesture), so one that may make
     * itself heard, or take a hardware decoder from the clip on screen, is not built ahead: it
     * loads the normal way, when it is shown. Errs on the side of "yes": an iframe could hold
     * anything. Pure; called off the main thread, the document is several MB.
     */
    private val MEDIA = Regex(
        "<\\s*(video|audio|iframe|embed|object)\\b|new\\s+Audio\\s*\\(|AudioContext|speechSynthesis|" +
            "createElement\\s*\\(\\s*['\"](video|audio|iframe)['\"]",
        RegexOption.IGNORE_CASE,
    )
    fun holdsMedia(html: String): Boolean = MEDIA.containsMatchIn(html)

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

    /**
     * The document for the stub's fetch of [id], or null (answered 404, and the bundle then loads
     * the normal way). Served once: the WebView has its own copy from then on. Blocks until the
     * worker has built it, at most WAIT_SECONDS. Pure apart from the shared slot, so it is tested.
     */
    fun answer(id: String?): ByteArray? {
        val d = doc.get() ?: return null
        if (id == null || d.id != id || d.served) return null
        val bytes = try { d.bytes?.get(WAIT_SECONDS, TimeUnit.SECONDS) } catch (_: Throwable) { null } ?: return null
        // Only if this is still the document asked for: a prepare() in between wins.
        return if (doc.compareAndSet(d, Doc(d.id, null, served = true))) bytes else null
    }

    /** shouldInterceptRequest, on the WebView's IO thread. Null for anything that is not the stub's fetch. */
    fun serve(request: WebResourceRequest): WebResourceResponse? {
        val u = request.url ?: return null
        if (!isRequest(request.method, u.scheme, u.host)) return null
        val headers = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store")
        val bytes = answer(u.lastPathSegment)
            ?: return WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", headers, ByteArrayInputStream(ByteArray(0)))
        return WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, ByteArrayInputStream(bytes))
    }
}
