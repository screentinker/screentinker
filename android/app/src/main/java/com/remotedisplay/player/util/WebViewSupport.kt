package com.remotedisplay.player.util

import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Shared setup + helpers for the player's WebViews (zone widgets, fullscreen
 * widgets, YouTube). Centralizes:
 *  - JS / DOM storage / autoplay-without-gesture,
 *  - mixed-content ALLOW (self-hosted servers are often http on the LAN; without
 *    this an https page embedding http - or vice versa - is silently blocked into
 *    a black broken-frame),
 *  - error/console logging piped to DebugLog so a failing web frame shows the
 *    real reason in the live debug panel instead of just a black broken-page view,
 *  - a YouTube embed that loads with a valid youtube.com origin (fixes Error 153).
 */
object WebViewSupport {

    const val YT_BASE = "https://www.youtube.com"
    // Base URL the embed page is loaded under (its referrer to YouTube). It must be
    // a normal embedding site, NOT youtube.com itself — a page claiming to be
    // youtube.com embedding a youtube.com iframe is rejected as an invalid embed
    // context ("This video is unavailable / Error 152"). A real third-party domain
    // is what legitimate embeds use.
    const val EMBED_BASE = "https://screentinker.com"
    // How long the YouTube wrapper waits for its embed iframe to fail before calling the load good.
    private const val EMBED_SETTLE_MS = 5_000L

    /**
     * Serves a slide's cached media to every player WebView (#948, [SlideMediaResponder]). Set once
     * by MainActivity; null (or a null answer) means the request goes to the network as before.
     * Called on the WebView's IO thread.
     */
    /** Signing (trust/SignedPages): asked first, for every page this server renders. Null = load as before. */
    @Volatile var signedPage: ((WebResourceRequest) -> WebResourceResponse?)? = null

    /** Signing (SignedPages.cutOff): asked last. Not null = locked, this request does not leave the device. */
    @Volatile var cutOff: ((WebResourceRequest) -> WebResourceResponse?)? = null

    /** Signing (SignedPages.ready): widget id, revision, transparent, is it an HTML bundle (then the content's id). No = leave what is on screen where it is. */
    @Volatile var pageReady: ((String, Long, Boolean, Boolean) -> Boolean)? = null

    /** The same for a playlist entry as the server sent it; anything but a widget or a bundle is always ready. */
    fun pageReady(a: org.json.JSONObject): Boolean {
        val f = pageReady ?: return true
        val id = if (a.isNull("widget_id")) "" else a.optString("widget_id", "")
        val clear = a.optInt("transparent_bg", 0) == 1
        if (id.isEmpty() && a.optString("mime_type", "") == com.remotedisplay.player.player.ItemTiming.BUNDLE_MIME)
            return f(a.optString("content_id", ""), a.optLong("content_rev", 0L), clear, true)
        return id.isEmpty() || f(id, a.optLong("widget_rev", 0L), clear, false)
    }

    @Volatile var localMedia: ((WebResourceRequest) -> WebResourceResponse?)? = null

    /**
     * [onLoadState] hears whether the frame the viewer would SEE loaded (true) or failed (false):
     * the main frame, or for the YouTube wrapper the embed iframe inside it. Null for callers that
     * only want the retry behaviour.
     *
     * [onRendererGone] hears that this WebView's renderer process died (it is unusable from then on).
     * The owner must swap in a fresh WebView and recover the item; with no handler the dead view is
     * simply detached and destroyed ([discardDead]). Either way the app process survives.
     */
    fun configure(
        webView: WebView,
        tag: String,
        onLoadState: ((ok: Boolean) -> Unit)? = null,
        onRendererGone: ((dead: WebView) -> Unit)? = null,
    ) {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT)
        // Interactive widgets (e.g. directory-search) need the WebView to take
        // touch focus so the search field accepts a tap/cursor inside the kiosk
        // lock-task WebView. Harmless for passive widgets (board/YouTube): they
        // have no focusable inputs, so nothing steals focus or pops the IME. The
        // widget's own on-screen keyboard drives the filter even when the system
        // IME is suppressed (it mutates the input value directly, no focus needed).
        webView.isFocusable = true
        webView.isFocusableInTouchMode = true
        /*
         * ⚠️ A FAILED LOAD MUST RETRY ITSELF.
         *
         * A panel powers on faster than the network hands it an address, so the first load runs
         * before DHCP finishes, fails, and the WebView paints Chrome's "webpage not available".
         * That page then stays up: nothing here used to do anything but log it. The screen was
         * still broken minutes later with the network long since up, and the only field fix was
         * power-cycling the panel — in front of whoever was being shown the product.
         *
         * State per WebView, held in the closure: how many attempts, and the pending Runnable so a
         * teardown can cancel it. WebViewRetryPolicy decides what is worth retrying and how long to
         * wait; see the reasoning there.
         */
        var retryAttempt = 0
        var pendingRetry: Runnable? = null
        /*
         * ⚠️ A FAILED LOAD IS ALSO HIDDEN, not just retried. Between retries — and for as long as an
         * outage lasts — the WebView is showing Chrome's error document, and on a signage panel that
         * is the product telling a shop floor "webpage not available". Transparent instead: what is
         * behind it (the stage's black, or a zone's background) is what a broken frame should look
         * like. Shown again only when a load FINISHES clean, so a retry that half-paints and fails
         * again never flashes the error page either. A page that already loaded is never touched
         * here: its own failing requests are subresources, and only the frame the viewer sees
         * counts (OfflineGate, point 2).
         */
        var failedThisLoad = false
        var loadGeneration = 0
        webView.alpha = 1f

        fun markFailed(view: WebView?) {
            failedThisLoad = true
            view?.alpha = 0f
            try { onLoadState?.invoke(false) } catch (t: Throwable) { DebugLog.e(tag, "onLoadState threw: ${t.message}") }
        }

        fun cancelRetry(view: WebView?) {
            pendingRetry?.let { view?.removeCallbacks(it) }
            pendingRetry = null
        }

        fun scheduleRetry(view: WebView?, url: String?, why: String, reloadDocument: Boolean = false) {
            if (view == null) return
            if (!reloadDocument && !WebViewRetryPolicy.isRetryableUrl(url)) return
            retryAttempt += 1
            val delay = WebViewRetryPolicy.delayMsFor(retryAttempt)
            DebugLog.w(tag, "load failed ($why) — retry #$retryAttempt in ${delay}ms url=${LogUrl.redact(url)}")
            cancelRetry(view)
            val r = Runnable {
                pendingRetry = null
                // Re-request the URL rather than reload(): after an error the WebView's current
                // page is Chrome's error document, and reload() on some builds re-renders that
                // instead of fetching again. The exception is a failed IFRAME (reloadDocument): the
                // main document is our own wrapper and still intact, and loading the embed URL
                // top-level instead would trade the outage for YouTube's Error 153.
                try { if (reloadDocument) view.reload() else view.loadUrl(url!!) } catch (t: Throwable) {
                    DebugLog.e(tag, "retry load threw: ${t.message}")
                }
            }
            pendingRetry = r
            view.postDelayed(r, delay)
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                // The next HTML bundle's document, for the stub in the preload WebView (BundleAhead).
                if (request != null) com.remotedisplay.player.player.BundleAhead.serve(request)?.let { return it }
                if (request != null) signedPage?.invoke(request)?.let { return it }
                val serve = localMedia
                if (request != null && serve != null) {
                    try { serve(request)?.let { return it } } catch (t: Throwable) {
                        DebugLog.w(tag, "local media failed, using network: ${t.message}")
                    }
                }
                if (request != null) cutOff?.invoke(request)?.let { return it }
                return super.shouldInterceptRequest(view, request)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                /*
                 * A new load supersedes any retry we were holding. Without this, the player moving
                 * this WebView on to the next item — or tearing it down with about:blank — would
                 * still be chased by a pending reload of the PREVIOUS url, which lands seconds later
                 * and puts a frame back on screen that nothing is expecting.
                 */
                cancelRetry(view)
                failedThisLoad = false
                loadGeneration++
                super.onPageStarted(view, url, favicon)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                // A page that loaded is the end of the backoff: the next fault starts from 2s again,
                // so a screen that drops out for a moment recovers quickly rather than inheriting a
                // 30s wait from an outage hours ago.
                // Not for the YouTube wrapper (see below): it "finishes" even while its embed fails.
                val wrapper = url?.startsWith(EMBED_BASE) == true
                if (WebViewRetryPolicy.isRetryableUrl(url) && retryAttempt > 0 && !wrapper && !failedThisLoad) {
                    DebugLog.i(tag, "load recovered after $retryAttempt retry(s) url=${LogUrl.redact(url)}")
                }
                // Nor is the backoff reset for it: resetting here would pin an offline embed to the
                // 2s first retry forever. Its reset waits for the settled success below.
                if (WebViewRetryPolicy.isRetryableUrl(url) && !wrapper) retryAttempt = 0
                // onPageFinished also fires for Chrome's error document after a failed load; only a
                // load with no failure since onPageStarted is a success worth showing and reporting.
                // about:blank is a teardown, not content.
                if (!failedThisLoad && url != null && !url.startsWith("about:")) {
                    view?.alpha = 1f
                    /*
                     * The YouTube wrapper "finishes" before its embed iframe has even tried, so a
                     * success reported here would arrive just ahead of the iframe's failure every
                     * retry — and a run of failures that keeps being interrupted by successes never
                     * lasts long enough to bring up the standby cover. Wait for the iframe to settle.
                     */
                    val gen = ++loadGeneration
                    val report = Runnable {
                        if (gen == loadGeneration && !failedThisLoad) {
                            if (wrapper) {
                                if (retryAttempt > 0) DebugLog.i(tag, "embed recovered after $retryAttempt retry(s)")
                                retryAttempt = 0
                            }
                            try { onLoadState?.invoke(true) } catch (t: Throwable) { DebugLog.e(tag, "onLoadState threw: ${t.message}") }
                        }
                    }
                    if (wrapper) view?.postDelayed(report, EMBED_SETTLE_MS) else report.run()
                }
                super.onPageFinished(view, url)
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request == null) return
                val code = error?.errorCode ?: WebViewClient.ERROR_UNKNOWN
                // A YouTube item's main frame is our own data: wrapper and cannot fail; what fails
                // offline is the embed iframe inside it, which paints the same error page. For that
                // one subframe, a failure is the item failing.
                val embed = !request.isForMainFrame && isYoutubeEmbed(request.url?.toString())
                if (!request.isForMainFrame && !embed) return
                DebugLog.e(tag, "WebView load error $code ${error?.description} url=${LogUrl.redact(request.url?.toString())}${if (embed) " (embed)" else ""}")
                if (WebViewRetryPolicy.shouldRetryError(code)) {
                    markFailed(view)
                    scheduleRetry(view, request.url?.toString(), "error $code", reloadDocument = embed)
                }
            }

            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                if (request?.isForMainFrame != true) return
                val status = errorResponse?.statusCode ?: 0
                DebugLog.e(tag, "WebView HTTP $status url=${LogUrl.redact(request.url?.toString())}")
                if (WebViewRetryPolicy.shouldRetryHttp(status)) {
                    // A 502/503 here is a gateway or a server that is not up: as broken to a viewer
                    // as no network at all, so hidden the same way.
                    markFailed(view)
                    scheduleRetry(view, request.url?.toString(), "HTTP $status")
                }
            }

            /*
             * ⚠️ RENDERER DEATH MUST NOT KILL THE APP (API 26+). Without this override the default
             * returns false and Android kills the whole player process when a page's renderer
             * crashes or is reclaimed (WebView 83 does this on heavy sites). Returning true keeps the
             * process; the dead WebView must never be used again, so it is handed to its owner to
             * replace (or detached and destroyed here). Same contract as KioskSession.
             */
            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                DebugLog.e(tag, "WebView renderer gone (crash=${detail?.didCrash()}) — recovering")
                cancelRetry(view)
                if (view == null) return true
                try {
                    if (onRendererGone != null) onRendererGone(view) else discardDead(view)
                } catch (t: Throwable) {
                    DebugLog.e(tag, "renderer-gone recovery threw: ${t.message}")
                    discardDead(view)
                }
                return true
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(msg: ConsoleMessage?): Boolean {
                if (msg?.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    DebugLog.w(tag, "JS error: ${msg.message()} @${LogUrl.redact(msg.sourceId())}:${msg.lineNumber()}")
                }
                return super.onConsoleMessage(msg)
            }
        }
    }

    /**
     * Fully release a WebView that is being replaced or torn down: removing it from its parent alone
     * leaks its renderer, page timers and any media it is still playing. Stop, blank, detach, destroy.
     */
    fun release(view: WebView) {
        try { view.stopLoading() } catch (_: Throwable) {}
        try { view.loadUrl("about:blank") } catch (_: Throwable) {}
        try { (view.parent as? ViewGroup)?.removeView(view) } catch (_: Throwable) {}
        try { view.removeAllViews() } catch (_: Throwable) {}
        try { view.destroy() } catch (_: Throwable) {}
    }

    /** Detach a WebView whose renderer died and destroy it. Never load anything into it first. */
    fun discardDead(view: WebView) {
        try { (view.parent as? ViewGroup)?.removeView(view) } catch (_: Throwable) {}
        try { view.destroy() } catch (_: Throwable) {}
    }

    /** The embed iframe youtubeEmbedHtml builds: https://www.youtube.com/embed/<id>. */
    internal fun isYoutubeEmbed(url: String?): Boolean {
        if (url.isNullOrEmpty()) return false
        return url.startsWith("$YT_BASE/embed/") || url.startsWith("https://youtube.com/embed/")
    }

    fun extractYoutubeId(url: String): String? {
        val patterns = listOf(
            Regex("""embed/([A-Za-z0-9_-]{6,})"""),
            Regex("""[?&]v=([A-Za-z0-9_-]{6,})"""),
            Regex("""youtu\.be/([A-Za-z0-9_-]{6,})""")
        )
        for (p in patterns) p.find(url)?.let { return it.groupValues[1] }
        return null
    }

    /**
     * HTML wrapper for a YouTube embed. Loaded via loadDataWithBaseURL(YT_BASE, ...)
     * so the iframe has a valid youtube.com origin/referer (a bare loadUrl of the
     * embed gives Error 153 "player misconfigured"). Returns null if no video id.
     *
     * #129: the initial mute now comes from the per-item [muted] flag (was hardcoded
     * mute=1, which made YouTube un-unmuteable). The WebView sets
     * mediaPlaybackRequiresUserGesture=false, so mute=0 still autoplays WITH audio.
     * enablejsapi=1 lets the live device:mute-changed toggle drive the player via the
     * IFrame API postMessage bridge (MediaPlayerManager.setYoutubeMuted) without a
     * flicker-y reload.
     */
    fun youtubeEmbedHtml(url: String, muted: Boolean = true, bridgeToken: Long? = null): String? {
        val id = extractYoutubeId(url) ?: return null
        val mute = if (muted) 1 else 0
        // Vertical (Shorts) content is tagged st_aspect=vertical at ingest.
        val vertical = url.contains("st_aspect=vertical")
        // #624: with a bridgeToken the video plays to the end — no loop, and the IFrame API reports
        // its length and end through the STYoutube bridge (PlayToEnd.bridgeScript). Without one the
        // page is exactly what it was. origin is what the IFrame API checks postMessage against.
        val playToEnd = bridgeToken != null
        val loop = com.remotedisplay.player.player.PlayToEnd.loopParams(id, playToEnd)
        val origin = if (playToEnd) "&origin=" + java.net.URLEncoder.encode(EMBED_BASE, "UTF-8") else ""
        val src = "$YT_BASE/embed/$id?autoplay=1&mute=$mute&controls=0&rel=0&modestbranding=1$loop&playsinline=1&enablejsapi=1$origin"
        // Vertical: center a 9:16 iframe so it fills a portrait panel and pillarboxes
        // cleanly on landscape, instead of a 100%x100% landscape frame.
        val css = if (vertical)
            "html,body{margin:0;padding:0;height:100%;background:transparent;overflow:hidden;display:flex;align-items:center;justify-content:center}" +
            "iframe{display:block;height:100%;aspect-ratio:9/16;max-width:100%;border:0}"
        else
            "html,body{margin:0;padding:0;height:100%;background:transparent;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}"
        return "<!DOCTYPE html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
            "<style>$css</style>" +
            "</head><body><iframe" + (if (playToEnd) " id=\"st-yt\"" else "") + " src=\"$src\" allow=\"autoplay; encrypted-media\" allowfullscreen></iframe>" +
            com.remotedisplay.player.player.PlayToEnd.bridgeScript(bridgeToken) + "</body></html>"
    }
}
