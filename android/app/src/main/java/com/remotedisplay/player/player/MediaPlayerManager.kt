package com.remotedisplay.player.player

import android.content.Context
import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.graphics.drawable.BitmapDrawable
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import android.view.TextureView
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ImageView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.remotedisplay.player.util.ImageLoader
import java.io.File

class MediaPlayerManager(
    private val context: Context,
    /** The usual video view (TextureView): part of the UI layer, so it rotates, wipes and screenshots. */
    private val texturePlayerView: PlayerView,
    private val imageView: ImageView,
    youtubeWebView: WebView? = null,
    private val onVideoComplete: () -> Unit,
    /*
     * #333: a video that FAILED (playback error, wedged decoder), as opposed to one that finished.
     * Kept apart from onVideoComplete because the two are gated differently downstream: a
     * follower / group member ignores a completion (the sync owns the index) but must recover
     * from a fault. Defaults to onVideoComplete for callers that never sync (zones).
     */
    private val onVideoFault: () -> Unit = onVideoComplete,
    private val onImageError: (() -> Unit)? = null,
    // feat/transition-engine: the full-screen GL overlay that plays a from->to wipe. Null = no
    // transitions (every render hard-cuts, exactly as before).
    private val transitionView: TransitionGLView? = null,
    // #624 play to end: the YouTube wrapper reported the video's length (seconds) / that it ended.
    // Only for the page currently mounted (see YoutubeBridge); always on the main thread.
    private val onYoutubeLength: (Double) -> Unit = {},
    private val onYoutubeEnded: () -> Unit = {},
    // #649: the bundle on screen asked to be skipped (BundleSkip); the raw reason, unsanitised.
    // Always on the main thread, and only for the bundle mounted now.
    private val onBundleSkip: (String?) -> Unit = {},
    /** The native video plane (SurfaceView), see [NativeVideoPlane]. Null = never used. */
    private val nativePlayerView: PlayerView? = null
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    // The fullscreen web surface. A var: if its renderer dies it is replaced by a fresh WebView in
    // the same slot (replaceDeadWebView), because a WebView whose renderer is gone is unusable.
    private var youtubeWebView: WebView? = youtubeWebView

    /*
     * The video view the current clip plays in: [texturePlayerView], or [nativePlayerView] when the
     * display opted into the native plane and the clip is eligible (NativeVideoPlane.eligible). Every
     * show/hide below goes through this, so the other one is always GONE and detached.
     */
    private var playerView: PlayerView = texturePlayerView
    private var nativeVideo = false
    private var counterTurnDeg = 0f
    private var imageAsVideoActive = false
    private var imageAsVideoFallback: (() -> Unit)? = null

    private fun clearImageAsVideoState() {
        imageAsVideoActive = false
        imageAsVideoFallback = null
    }

    /** The display's "native 4K video" setting, from the playlist payload. Applies from the next clip. */
    fun setNativeVideo(enabled: Boolean) {
        if (nativeVideo == enabled) return
        nativeVideo = enabled
        if (!enabled) fallbackFromImageAsVideo("native video plane disabled")
        Log.i("MediaPlayerManager", "native video plane ${if (enabled) "ON" else "off"}${if (enabled && nativePlayerView == null) " (no native view: ignored)" else ""}")
        // A clip playing now moves over at once: a single looping 4K clip never remounts, so "from
        // the next clip" would mean never. ExoPlayer follows its PlayerView to the new surface.
        if (currentType == MediaType.VIDEO && !audioOnly && !fisheyePlayer) {
            val want = nativeEligible(fisheye = false, audio = false)
            if (want != (playerView !== texturePlayerView)) {
                selectVideoView(want)
                playerView.visibility = android.view.View.VISIBLE
            }
        }
    }

    private fun nativeEligible(fisheye: Boolean, audio: Boolean): Boolean = NativeVideoPlane.eligible(
        enabled = nativeVideo, hasNativeView = nativePlayerView != null, wallMode = wallMode,
        stageRotationDeg = stageRotation, counterTurnDeg = counterTurnDeg, fisheye = fisheye, audioOnly = audio)

    /** Point the active player at the view this clip needs. A no-op when it is already there. */
    private fun selectVideoView(native: Boolean) {
        val target = if (native) nativePlayerView ?: texturePlayerView else texturePlayerView
        if (target === playerView) return
        val old = playerView
        try { old.player = null } catch (_: Throwable) {}
        old.visibility = android.view.View.GONE
        playerView = target
        try { target.setKeepContentOnPlayerReset(true) } catch (_: Throwable) {}
        target.player = exoPlayer
        applyVideoFit()
        Log.i("MediaPlayerManager", "video view -> ${if (target === texturePlayerView) "texture" else "native plane (SurfaceView)"}")
    }

    /*
     * #624: the wrapper page's way to report a play-to-end video's length and end (PlayToEnd.bridgeScript).
     * Each page carries the mountGeneration it was loaded under, so a call from a page that has since
     * been replaced (or from a stale timer inside it) changes nothing. JavaScript bridges are also
     * reachable from the YouTube iframe; the worst such a call could do is move the playlist on.
     */
    private inner class YoutubeBridge {
        @android.webkit.JavascriptInterface
        fun duration(token: Long, sec: Double) {
            mainHandler.post { if (token == mountGeneration && currentType == MediaType.YOUTUBE) onYoutubeLength(sec) }
        }

        @android.webkit.JavascriptInterface
        fun ended(token: Long) {
            mainHandler.post { if (token == mountGeneration && currentType == MediaType.YOUTUBE) onYoutubeEnded() }
        }
    }
    private var youtubeBridgeInstalled = false

    /*
     * #649: the bundle document's way to say "skip me" (BundleSkip.inject). The interface is visible to
     * every page and frame this WebView loads, so a call counts only with the random token of the
     * bundle mounted NOW, under the mount it was loaded in: a replaced bundle, a widget, or a frame the
     * bundle embeds cannot know it.
     */
    private inner class BundleSkipBridge {
        @android.webkit.JavascriptInterface
        fun skip(token: String?, reason: String?) {
            mainHandler.post {
                if (bundleMount.accepts(token, mountGeneration) && currentType == MediaType.WIDGET) onBundleSkip(reason)
                else spareBundle.onSkipWhileHidden(token, reason)
            }
        }
    }
    private var bundleBridgeInstalled = false

    // The stub of a bundle built ahead says it has written its document (BundleAhead.BRIDGE).
    private inner class BundleAheadBridge {
        @android.webkit.JavascriptInterface
        fun written(id: String?) { mainHandler.post { onBundleAheadWritten(id) } }
    }
    // The "Now serving" chime bridge (QueueChimeBridge), installed once on the shared WebView.
    private var chimeBridgeInstalled = false
    /** The full-screen widget's own mute (its item's flag, or the live mute toggle). Set before showWidget. */
    var widgetMuted = false
    private val tokenRandom = java.security.SecureRandom()
    private val bundleMount = BundleSkip.MountToken {
        val b = ByteArray(16); tokenRandom.nextBytes(b)
        b.joinToString("") { "%02x".format(it) }
    }
    private var exoPlayer: ExoPlayer? = null
    /*
     * An uploaded AUDIO item is on the player (MediaKind). It is still MediaType.VIDEO, deliberately:
     * every rule that applies to a clip (live mute, wall/trigger/talk mute, the stall watchdog, the
     * group/wall position sync, hold freeze, backgrounding) applies to it unchanged. What differs is
     * the picture: the PlayerView is hidden and the ImageView shows the now-playing card. Cleared by
     * every mount (the currentType setter), so only an audio mount leaves it set.
     */
    private var audioOnly = false
    private var currentType: MediaType = MediaType.NONE
        set(value) {
            field = value
            audioOnly = false
            // Anything that is not the fisheye camera takes the screen back from its GL view.
            if (value != MediaType.VIDEO) hideFisheye()
        }
    // The URL the widget WebView currently has loaded, so re-showing the same widget can be a
    // no-op. Cleared whenever anything else takes the surface (see clearWidgetUrl callers).
    private var currentWidgetUrl: String? = null

    /*
     * Whether the fullscreen web frame (widget, YouTube, bundle) loaded or failed, for the offline
     * fallback (OfflineGate). Tagged with the mount it belongs to: a load still finishing for an item
     * the playlist has already left must not be read as news about the one on screen now.
     */
    var onWebLoadState: ((ok: Boolean) -> Unit)? = null
    /*
     * The fullscreen WebView's renderer died (WebViewSupport.onRenderProcessGone). Put a fresh WebView
     * in its place in the layout (same id, params, visibility), destroy the dead one, forget what the
     * old one had installed/loaded, and treat the item as faulted so the playlist recovers (advance,
     * or back off and retry when it is the only playable item) instead of the process dying.
     */
    private val webRendererGone: (WebView) -> Unit = { dead -> replaceDeadWebView(dead) }

    private fun replaceDeadWebView(dead: WebView) {
        // The preload WebView shares the renderer: dropped, never replaced (the next item rebuilds it).
        if (dead === spareWebView) {
            spareWebView = null; spareBase = null; spareFailed = false
            (dead.parent as? android.view.ViewGroup)?.removeView(dead)
        }
        if (dead !== youtubeWebView) { com.remotedisplay.player.util.WebViewSupport.discardDead(dead); return }
        val parent = dead.parent as? android.view.ViewGroup
        val fresh = try { WebView(context) } catch (t: Throwable) { Log.e("MediaPlayerManager", "replacement WebView failed: ${t.message}"); null }
        if (parent != null && fresh != null) {
            // The replacement must handle the NEXT renderer death itself: until the next full-screen
            // item configured it, a second crash found it unhandled and Chromium killed the app.
            configureFullscreen(fresh, "Fullscreen")
            fresh.id = dead.id
            fresh.visibility = dead.visibility
            parent.addView(fresh, parent.indexOfChild(dead), dead.layoutParams)
        }
        com.remotedisplay.player.util.WebViewSupport.discardDead(dead)
        youtubeWebView = if (parent != null) fresh else null
        youtubeBridgeInstalled = false
        bundleBridgeInstalled = false
        chimeBridgeInstalled = false
        currentWidgetUrl = null
        val web = currentType == MediaType.YOUTUBE || currentType == MediaType.WIDGET
        Log.w("MediaPlayerManager", "fullscreen WebView renderer gone — replaced (onScreen=$web)")
        if (web) { val gen = mountGeneration; mainHandler.post { if (gen == mountGeneration) onVideoFault() } }
    }

    private val webLoadState: (Boolean) -> Unit = { ok ->
        val gen = mountGeneration
        if (currentType == MediaType.YOUTUBE || currentType == MediaType.WIDGET) {
            mainHandler.post { if (gen == mountGeneration) onWebLoadState?.invoke(ok) }
        }
    }
    // Wall mode: followers must stay muted even as the leader's sync switches them
    // to a new (possibly unmuted) item, so the mute has to survive each playVideo.
    private var wallMute = false
    /*
     * ⚠️ Base audio while a TRIGGER overlay covers the screen. Separate from wallMute because the
     * two are different facts with different lifetimes — a wall follower is silent permanently, a
     * base playlist is silent for the duration of an alarm — and OR-ing them at each use site is
     * what makes both survive a playVideo. The web player learned this as `baseAudioSuppressed`:
     * a per-element write is undone by the next item mount, so the flag has to be consulted where
     * the volume is DECIDED, not applied once when the trigger fires.
     */
    private var triggerMute = false
    // #group-sync loop state, tracked so it can be applied to a freshly-swapped double-buffer player.
    private var videoLooping = false
    // #group-sync double buffer: a second ExoPlayer that pre-opens/pre-buffers the NEXT clip so the
    // boundary switch is a warm swap (~100-300ms) instead of a cold prepare (~1-2s black hold). Only
    // engaged when preloadVideo() is called ahead of a boundary (group sync); the wall/solo paths are
    // untouched (they never preload, so playVideo takes the normal cold path).
    private var preloadPlayer: ExoPlayer? = null
    // #333: which clip is parked, and whether the parked player may be promoted. See PreloadSlot.
    private val preloadSlot = PreloadSlot()
    // Throwaway offscreen surface for the preload player: it forces the preload clip to decode frame 0
    // and populate its video size BEFORE the swap, so PlayerView doesn't reset the aspect to "fill"
    // (a one-frame landscape stretch) while it waits for the new player's first video-size report.
    private var warmTexture: SurfaceTexture? = null
    private var warmSurface: Surface? = null

    enum class MediaType { NONE, VIDEO, IMAGE, YOUTUBE, WIDGET, LIVE_INPUT }

    init {
        setupExoPlayer()
        /*
         * ⚠️ THE LAYOUT'S WEBVIEW HANDLES A RENDERER CRASH FROM THE START (#883). activity_main.xml
         * inflates it at launch, but it only got WebViewSupport's client the first time something
         * played full screen. Every WebView in the app shares one renderer, and when it dies Chromium
         * kills the WHOLE APP if any WebView still attached does not handle it. So a screen that
         * started straight into a zone layout or a PiP crashed on the first renderer death, even
         * though every zone handled it. Configured here, before anything else can create a renderer.
         */
        youtubeWebView?.let { configureFullscreen(it, "Fullscreen") }
    }

    /*
     * Every full-screen WebView is configured through here: its load state reaches the playlist only
     * while it IS the full-screen one, so the preload WebView building the next slide (spareWebView)
     * can never report a failed load against the item on screen. The lambda captures the view, so
     * after a swap each one routes correctly with no reconfiguration.
     */
    private fun configureFullscreen(wv: WebView, tag: String) {
        com.remotedisplay.player.util.WebViewSupport.configure(wv, tag,
            { ok -> if (wv === youtubeWebView) { webLoadState(ok) } else if (wv === spareWebView) { spareFailed = !ok } },
            webRendererGone)
    }

    // ---------------------------------------------------------------- preload the next item
    // (docs/player-preload.md, PreloadPolicy). Driven by MainActivity.preloadNext; all main thread.

    /*
     * The next slide, built ahead in a second WebView under the full-screen one, INVISIBLE (laid out
     * at full size so the slide fits itself, but never drawn). Loaded with the hold fragment
     * (WidgetUrls.holdFragment, server lib/slide-render.js HOLD_SCRIPT): entrances, exits and clips
     * wait. showWidget swaps it in and calls window.__stGo(end). One page at most.
     */
    private var spareWebView: WebView? = null
    private var spareBase: String? = null      // the render URL without its fragment
    // The page being built failed to load (configure hides it and retries): it is not swapped in, so
    // the normal load path shows the item and reports the failure as it always did.
    private var spareFailed = false

    // The HTML bundle built ahead: its bridge token (adopted when it is shown, BundleSkip.MountToken),
    // whether it has drawn, whether it is waited for, and a skip it asked for while hidden.
    private val spareBundle = SpareBundleState()
    // The reveal of a bundle that came up before it had drawn (AHEAD_DRAW_WAIT_MS), and its mount.
    private var aheadTimeout: Runnable? = null
    private var aheadGeneration = Long.MIN_VALUE

    /** The second WebView, created on first use under the full-screen one; null when it cannot be. */
    private fun spareView(): WebView? {
        spareWebView?.let { return it }
        val main = youtubeWebView ?: return null
        val parent = main.parent as? android.view.ViewGroup ?: return null
        return try {
            WebView(context).also { fresh ->
                configureFullscreen(fresh, "Preload")
                fresh.visibility = android.view.View.INVISIBLE
                parent.addView(fresh, parent.indexOfChild(main), main.layoutParams)
                spareWebView = fresh
            }
        } catch (t: Throwable) { Log.w("MediaPlayerManager", "preload WebView failed: ${t.message}"); null }
    }

    fun prerenderSlide(base: String, holdFragment: String) {
        if (spareBase == base && spareWebView != null) return
        val wv = spareView() ?: return
        cancelAheadWait(loadInstead = true)
        spareBase = base
        spareFailed = false
        spareBundle.clear()
        BundleAhead.clear()
        wv.settings.mediaPlaybackRequiresUserGesture = false   // as every page on screen (a bundle spare set it)
        wv.visibility = android.view.View.INVISIBLE
        wv.loadUrl(base + holdFragment)
        Log.i("MediaPlayerManager", "Building the next slide ahead: $base")
    }

    /*
     * The next HTML bundle (#649 document, BundleCache), built ahead in the second WebView exactly as
     * showBundle would load it: same document, same null base URL (so the bundle's origin, storage
     * and CORS behave as they always did), its own bridge token. The view stays INVISIBLE until
     * showBundleAhead swaps it in. [key] is showBundle's key. MainActivity builds only bundles
     * without media of their own (BundleAhead.holdsMedia): this page runs while it waits.
     */
    fun prerenderBundle(html: String, key: String) {
        val base = BUNDLE_SPARE_PREFIX + key
        if (spareBase == base && spareWebView != null) return
        // A single-bundle playlist re-shows the bundle on screen; showBundle keeps it without a reload.
        if (currentType == MediaType.WIDGET && currentWidgetUrl == key) { dropSpare(); return }
        val wv = spareView() ?: return
        cancelAheadWait(loadInstead = true)
        val token = bundleMount.issue()
        spareBase = base
        spareFailed = false
        spareBundle.build(token, key)
        // A safety net behind holdsMedia: while hidden, nothing on this page may start playing on its
        // own. Lifted when it is shown (swapInSpareBundle); a page only ever gets that gesture then.
        wv.settings.mediaPlaybackRequiresUserGesture = true
        wv.visibility = android.view.View.INVISIBLE
        // Installed before the load, so it applies to this document.
        wv.addJavascriptInterface(BundleSkipBridge(), BundleSkip.BRIDGE)
        wv.addJavascriptInterface(BundleAheadBridge(), BundleAhead.BRIDGE)
        // The document reaches the WebView off the main thread (BundleAhead); this loads a stub.
        BundleAhead.prepare(token) { BundleSkip.inject(html, token).toByteArray(Charsets.UTF_8) }
        wv.loadDataWithBaseURL(null, BundleAhead.stub(token), "text/html", "UTF-8", null)
        Log.i("MediaPlayerManager", "Building the next HTML bundle ahead: $key")
    }

    /** A bundle built ahead is dropped and its WebView freed (memory pressure); a slide stays. */
    fun dropBundleSpare() {
        if (spareBundle.token == null) return
        Log.i("MediaPlayerManager", "Memory is low: dropping the HTML bundle built ahead")
        dropSpare(destroy = true)
    }

    /** Forget the page being built; [destroy] also frees the second WebView (stage off, release). */
    fun dropSpare(destroy: Boolean = false) {
        val wv = spareWebView
        // A bundle waiting to be revealed from this page loads the normal way instead.
        cancelAheadWait(loadInstead = true)
        spareBase = null
        spareFailed = false
        spareBundle.clear()
        BundleAhead.clear()
        if (wv == null) return
        if (destroy) {
            spareWebView = null
            (wv.parent as? android.view.ViewGroup)?.removeView(wv)
            try { wv.destroy() } catch (_: Throwable) {}
        } else {
            try { wv.loadUrl("about:blank") } catch (_: Throwable) {}
        }
    }

    /*
     * Show the page built ahead for [url] if there is one: the two WebViews trade places (and the
     * layout id, which MainActivity and the wall renderer look the full-screen one up by), the
     * prepared page starts with the end the playlist named, the old one becomes the next spare.
     * Returns false when nothing was prepared for this URL.
     */
    private fun swapInSpare(url: String): Boolean {
        if (spareBase == null || url.substringBefore('#') != spareBase || spareFailed) return false
        val end = Regex("(?:^|[#&])st-end=(\\d{10,16})(?:&|$)").find(url.substringAfter('#', ""))?.groupValues?.get(1) ?: "0"
        val spare = swapViews() ?: return false
        spare.evaluateJavascript("window.__stGo&&window.__stGo($end)", null)
        Log.i("MediaPlayerManager", "Showing the slide built ahead: ${url.substringBefore('#')}")
        return true
    }

    /** The HTML bundle built ahead for [key], swapped in: its token and hidden skip; null when none was (or it failed). */
    private fun swapInSpareBundle(key: String): SpareBundleState.Revealed? {
        val token = spareBundle.token ?: return null
        if (spareBase != BUNDLE_SPARE_PREFIX + key || spareFailed) return null
        // Still the empty stub (its document not fetched yet): the old way is the faster one now.
        if (!BundleAhead.served(token)) { dropSpare(); return null }
        val revealed = spareBundle.reveal()
        val shown = swapViews() ?: return null
        shown.settings.mediaPlaybackRequiresUserGesture = false   // on screen: as every page (prerenderBundle)
        bundleBridgeInstalled = true   // prerenderBundle installed it on this view
        Log.i("MediaPlayerManager", "Showing the HTML bundle built ahead: $key")
        return revealed
    }

    /*
     * The two WebViews trade places: the spare becomes the full-screen one (with its layout id), the
     * old one goes blank and becomes the next spare. Null when there is no spare to swap in.
     */
    private fun swapViews(): WebView? {
        val spare = spareWebView ?: return null
        val main = youtubeWebView ?: return null
        val mainId = main.id
        main.id = android.view.View.NO_ID
        spare.id = mainId
        spare.visibility = android.view.View.VISIBLE
        main.visibility = android.view.View.INVISIBLE
        try { main.loadUrl("about:blank") } catch (_: Throwable) {}
        youtubeWebView = spare
        spareWebView = main
        spareBase = null
        spareFailed = false
        spareBundle.clear()
        BundleAhead.clear()
        // Bridges were installed on the other view; each show path re-installs what it needs.
        youtubeBridgeInstalled = false
        bundleBridgeInstalled = false
        chimeBridgeInstalled = false
        return spare
    }

    // The next image, decoded ahead off the main thread. showImage takes it when the file matches.
    private var warmImagePath: String? = null
    private var warmImage: Bitmap? = null
    private var warmImageSeq = 0

    fun preloadImage(file: File) {
        val path = file.absolutePath
        if (warmImagePath == path) return
        val seq = ++warmImageSeq
        warmImagePath = path
        warmImage = null
        val (w, h) = decodeBox()
        Thread {
            val bmp = try { ImageLoader.decodeFile(file, w, h) } catch (_: Throwable) { null }
            mainHandler.post { if (seq == warmImageSeq && warmImagePath == path) warmImage = bmp }
        }.start()
    }

    private fun takeWarmImage(file: File): Bitmap? {
        val bmp = if (warmImagePath == file.absolutePath) warmImage else null
        warmImagePath = null; warmImage = null; warmImageSeq++
        return bmp
    }

    /** Everything prepared ahead goes (the stage was lowered, the playlist changed). */
    fun dropPreloads(destroySpare: Boolean = false) {
        dropSpare(destroySpare)
        warmImagePath = null; warmImage = null; warmImageSeq++
    }

    // Build a player with the shared end/error listener so BOTH the active and the preload player
    // advance/self-heal identically once either is the visible one.
    // StillClip: one decoder for every image clip on the native plane (#904).
    private fun buildPlayer(): ExoPlayer = buildStillClipAwarePlayer(context).also { player ->
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                // Only the ACTIVE (view-attached) player drives advance; ignore the preload player's
                // own state changes (it's parked with playWhenReady=false and never ENDs while parked).
                // A still on the video plane loops until the playlist moves on: it never "ends"
                // (a looping change elsewhere must not cut an image short).
                // Not while a bundle built ahead is waited for: it already took this clip's turn.
                if (spareBundle.waiting) return
                if (playbackState == Player.STATE_ENDED && player === exoPlayer && !imageAsVideoActive) onVideoComplete()
            }
            // Root-2: a corrupt/undecodable video used to freeze the playlist forever — only
            // STATE_ENDED advanced, and an error goes to STATE_IDLE, so onVideoComplete never
            // fired. A playback error is a FAULT (#333): the solo path still advances past it
            // (mirrors the web/.wgt onerror -> advance), a follower re-mounts instead.
            override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                if (player === exoPlayer) {
                    if (imageAsVideoActive) {
                        fallbackFromImageAsVideo("image-as-video variant playback error (${error.errorCodeName})")
                        return
                    }
                    Log.e("MediaPlayerManager", "Playback error (${error.errorCodeName}) — recovering: ${error.message}")
                    onVideoFault()
                    return
                }
                /*
                 * #333: the PARKED player failed — typically DECODER_INIT_FAILED / resources
                 * reclaimed, because the preload is the one moment this app asks a TV SoC for a
                 * second hardware decoder. This used to be dropped on the floor, and the boundary
                 * then promoted the dead player (see PreloadSlot). Forget the file so the
                 * boundary takes the cold path, and let go of whatever the failed prepare holds.
                 */
                Log.w("MediaPlayerManager", "Preload failed (${error.errorCodeName}) — next boundary takes the cold path: ${error.message}")
                preloadSlot.fail()
                try { player.clearMediaItems() } catch (_: Throwable) {}
            }

            /*
             * #298: the ONLY trustworthy signal that the decoder is putting real pixels on the
             * surface. Everything before this point can be an uninitialised buffer, so the still
             * frame stays over the top until this fires.
             */
            override fun onRenderedFirstFrame() {
                if (player === exoPlayer) clearSwitchCover()
            }
        })
    }

    private fun setupExoPlayer() {
        /*
         * ⚠️ #298, THE GREEN SCREEN. This line used to be the whole story, with the comment "hold
         * the last frame instead of flashing black during a reset/prepare". Turning the shutter off
         * does stop the black flash — but it does NOT hold the last frame. It uncovers the video
         * surface, and with surface_type=texture_view the buffer behind it during a decoder
         * reconfiguration is whatever the SoC left there: on several TV chipsets that is
         * uninitialised YUV, which paints SOLID GREEN. That is exactly the report — TVs only, at
         * the switch to the next video, unaffected by re-encoding the file, gone on a loop restart
         * (no reconfiguration). The freeze-frame is now painted explicitly by coverSwitchGap()
         * into the ImageView above this surface, so the promise in the old comment is actually
         * kept, and the shutter is re-armed for the case where no frame could be captured.
         */
        try { playerView.setKeepContentOnPlayerReset(true) } catch (e: Throwable) {}
        exoPlayer = buildPlayer().also { playerView.player = it }
    }

    // ---------------------------------------------------------------- #298: cover the switch gap

    /** Generation that owns the cover, so a mount of something else cannot have it pulled away. */
    private var coverGeneration: Long = -1L
    /** #1240: fade the cover out over this long once the clip renders (0 = drop it at once). */
    private var coverFadeMs = 0

    private val clearCoverTimeout = Runnable { clearSwitchCover() }

    /**
     * Paint the frame that is on screen NOW into the ImageView (which the layout stacks above the
     * PlayerView) and leave it there until the decoder renders its first real frame.
     *
     * Must be called before currentType is changed, since captureCurrentFrame() reads it to decide
     * where the pixels come from.
     */
    /*
     * ⚠️ ONE REUSED, HALF-SIZE BITMAP. The obvious implementation calls captureCurrentFrame(), which
     * allocates a fresh full-resolution bitmap — ~8MB on a 1080p panel and ~33MB on a 4K one, every
     * single video switch. Transitions can afford that because they are opt-in and occasional; this
     * runs on every mount, on the memory-constrained TV sticks that are already the ones failing.
     * Half resolution is invisible behind a ~200ms gap, and reusing the buffer means the steady
     * state allocates nothing at all.
     */
    private var coverBitmap: Bitmap? = null

    /** The screen's background colour (#325/#660, MainActivity.applyBackground). The cover is filled with it. */
    var stageBackgroundColor: Int = android.graphics.Color.BLACK

    /*
     * While the ImageView covers a switch, its empty area is filled with the screen's background.
     * A picture that does not fill the screen (a 600x815 image, a letterboxed frame) leaves the rest
     * of the ImageView transparent, and the incoming video rendering underneath showed around it for
     * the frame or two before onRenderedFirstFrame took the cover down. Filled with the same colour
     * the screen shows there anyway, the cover looks unchanged and hides the video until it goes.
     */
    private fun setCoverBackdrop(on: Boolean) {
        try { if (on) imageView.setBackgroundColor(stageBackgroundColor) else imageView.background = null } catch (_: Throwable) {}
    }

    /** The cover fade (#1240) cut short by whatever takes the ImageView next; it shows at full strength again. */
    private fun stopCoverFade() {
        try { imageView.animate().cancel(); imageView.alpha = 1f } catch (_: Throwable) {}
    }

    private fun captureCoverFrame(): Bitmap? = try {
        val tv = playerView.videoSurfaceView as? TextureView
        if (tv == null || !tv.isAvailable || tv.width <= 0 || tv.height <= 0) null
        else {
            val w = (tv.width / 2).coerceAtLeast(1)
            val h = (tv.height / 2).coerceAtLeast(1)
            val reuse = coverBitmap
            val target = if (reuse != null && !reuse.isRecycled && reuse.width == w && reuse.height == h) reuse
                else Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).also { coverBitmap = it }
            tv.getBitmap(target)
        }
    } catch (e: Throwable) { null }

    /**
     * [incomingStill]: what to cover with when the outgoing frame cannot be grabbed (the native
     * SurfaceView has no TextureView to read). A still bound for the video plane passes its own image
     * at UI size, so a switch between two of them shows that image instead of black (#904).
     */
    /*
     * [preferStill]: cover with [incomingStill] even when the outgoing frame could be grabbed. After a
     * wipe the screen already shows the incoming clip's first frame (the wipe's `to`); covering the
     * cold prepare with the OUTGOING frame flashed the old clip back for a moment (#1240).
     * [fadeMs]: once the clip renders, fade the cover out over it instead of dropping it (the
     * default Crossfade, see VideoChange). 0 = drop it, as before.
     */
    private fun coverSwitchGap(generation: Long, incomingStill: Bitmap? = null, preferStill: Boolean = false, fadeMs: Int = 0) {
        stopCoverFade()
        coverFadeMs = 0
        /*
         * Coming from an IMAGE there is nothing to capture: the ImageView is already showing the
         * right pixels. Leaving it visible is both the correct still and free.
         */
        // Coming from an audio item the ImageView is showing its now-playing card, which is the
        // right still for exactly the same reason.
        if (!preferStill && (currentType == MediaType.IMAGE || audioOnly) && imageView.drawable != null) {
            coverGeneration = generation
            coverFadeMs = fadeMs
            setCoverBackdrop(true)
            mainHandler.removeCallbacks(clearCoverTimeout)
            mainHandler.postDelayed(clearCoverTimeout, COVER_MAX_MS)
            return
        }
        val grabbed = if (!preferStill && currentType == MediaType.VIDEO && !audioOnly) captureCoverFrame() else null
        val frame = grabbed ?: incomingStill
        if (frame == null) {
            /*
             * ⚠️ NOTHING TO HOLD, SO GO BACK TO BLACK. With no still to cover it, leaving the
             * shutter off is what shows the green buffer. A brief black hold is the lesser fault,
             * and it is what every build before the shutter was disabled did.
             */
            try { playerView.setKeepContentOnPlayerReset(false) } catch (e: Throwable) {}
            return
        }
        coverGeneration = generation
        coverFadeMs = fadeMs
        setCoverBackdrop(true)
        /*
         * #1240: framed the way the picture was on screen. A grabbed frame is the TextureView's, so it
         * takes the outgoing clip's fit (VideoChange.outgoingFit); the wipe's last frame is the raw
         * first frame of the incoming clip, so it takes the incoming fit. Left as whatever the last
         * image set, a cover clip was covered letterboxed: bars for the length of the switch.
         */
        if (grabbed != null) imageView.scaleType = scaleTypeFor(VideoChange.outgoingFit(false, shownImageFit, shownVideoFit))
        else if (preferStill) imageView.scaleType = scaleTypeFor(FullScreenFit.effective(itemFit, wallMode))
        imageView.setImageBitmap(frame)
        imageView.visibility = android.view.View.VISIBLE
        try { playerView.setKeepContentOnPlayerReset(true) } catch (e: Throwable) {}
        /*
         * A decoder that never renders would otherwise leave the still up forever, so the video
         * plays inaudibly behind a photo. The stall watchdog below eventually advances, but the
         * cover must not outlive a couple of seconds of gap regardless.
         */
        mainHandler.removeCallbacks(clearCoverTimeout)
        mainHandler.postDelayed(clearCoverTimeout, COVER_MAX_MS)
    }

    private fun clearSwitchCover() {
        if (coverGeneration != mountGeneration) return   // something else owns the ImageView now
        coverGeneration = -1L
        val fade = coverFadeMs
        coverFadeMs = 0
        mainHandler.removeCallbacks(clearCoverTimeout)
        if (currentType != MediaType.VIDEO) { setCoverBackdrop(false); return }   // an image mount already took it over
        if (fade > 0 && imageView.visibility == android.view.View.VISIBLE && !audioOnly) {
            /*
             * #1240, the default Crossfade: the clip is rendering under the held frame now, so fade
             * the frame out over it (Crossfade.glsl's smoothstep). The clip plays all the way through.
             * A mount during the fade cancels it (stopCoverFade) and owns the ImageView from there.
             */
            val gen = mountGeneration
            imageView.animate().alpha(0f).setDuration(fade.toLong())
                .setInterpolator { VideoChange.ease(it) }
                .withEndAction {
                    imageView.alpha = 1f
                    if (gen == mountGeneration && currentType == MediaType.VIDEO) {
                        setCoverBackdrop(false)
                        imageView.visibility = android.view.View.GONE
                    }
                }
                .start()
            return
        }
        setCoverBackdrop(false)
        imageView.visibility = android.view.View.GONE
        /*
         * Deliberately NOT setImageBitmap(null): the drawable may be the reused cover buffer, and
         * it may equally be the bitmap an image mount still owns. Hiding the view is enough, and
         * dropping the reference is what would force the next capture to allocate again.
         */
    }

    // -------------------------------------------------------------- #297: the wedged-decoder poll

    /*
     * ⚠️ THE FREEZE HAS NO EVENT. A video advances on STATE_ENDED or on a playback error; a decoder
     * that wedges reports neither, so "playback freezes, only restarting the app helps". The same
     * shape as the stranded-decode freeze documented at mountGeneration below — the difference is
     * that one had a signal to guard and this one has to be observed.
     */
    private val stall = PlaybackStall()

    private val stallTick = object : Runnable {
        override fun run() {
            val p = exoPlayer
            if (p != null && currentType == MediaType.VIDEO) {
                val wedged = try {
                    stall.tick(SystemClock.elapsedRealtime(), p.playbackState, p.playWhenReady, p.currentPosition)
                } catch (e: Throwable) { false }
                if (wedged) {
                    Log.w("MediaPlayerManager", "Playback stalled with no error or end — recovering")
                    resetPlayersAfterWedge()
                    // A still on the video plane falls back to the original image, as on an error,
                    // instead of being skipped.
                    if (imageAsVideoActive) fallbackFromImageAsVideo("image-as-video variant stalled")
                    else onVideoFault()
                }
            } else {
                stall.reset()
            }
            mainHandler.postDelayed(this, STALL_POLL_MS)
        }
    }

    private companion object {
        const val STALL_POLL_MS = 2_000L
        const val COVER_MAX_MS = 2_500L
        // spareBase of a bundle built ahead: never a URL, so a slide can never match it.
        const val BUNDLE_SPARE_PREFIX = "bundle:"
        // How long the item on screen stays while a bundle built ahead finishes drawing.
        const val AHEAD_DRAW_WAIT_MS = 1_000L
    }

    /*
     * #333: a wedged decoder is in an unknown state, and on the Xiaomi P1s the wedge was CAUSED by
     * the second decoder the double buffer asked for. "Restart the app" is what recovered it in the
     * field, and the part of a restart that matters is fresh players — so build one. Both players
     * go: the parked one because it is the extra decoder, the active one because reusing a wedged
     * codec is what a plain re-prepare would do. The preload slot is cleared with it, so the
     * re-mount that follows (onVideoFault -> replay) takes the cold path on a player that owns the
     * decoder outright.
     */
    private fun resetPlayersAfterWedge() {
        preloadPlayer?.let { p -> try { p.release() } catch (_: Throwable) {} }
        preloadPlayer = null
        preloadSlot.clear()
        exoPlayer?.let { p -> try { p.release() } catch (_: Throwable) {} }
        exoPlayer = buildPlayer().also { playerView.player = it }
        stall.reset()
    }

    /*
     * ⚠️ STARTED HERE, NOT FROM setupExoPlayer(). setupExoPlayer() runs from the init block at the
     * top of the class, and Kotlin initialises properties in declaration order — stallTick is
     * declared above but assigned after that init runs, so posting it from there hands the Handler
     * a null Runnable and the player crashes on construction. That is the same shape as the boot
     * TDZ that shipped in 1.9.32 and threw on every start, so it gets its own init block, below
     * everything it touches.
     */
    init {
        mainHandler.postDelayed(stallTick, STALL_POLL_MS)
    }

    // #129: remembered so the live device:mute-changed toggle knows YouTube's current
    // state and the IFrame API bridge can flip it without reloading the embed.
    private var youtubeMuted = false

    /*
     * The CURRENT item's own mute (its payload flag, or the live dashboard toggle), kept apart from
     * the wall/trigger/talk silencers. Every volume decision goes through effectiveMuted(), so a
     * silencer clearing re-derives from this rather than forcing full volume, and a derived mute is
     * never written back into it.
     */
    private var itemMuted = false
    private fun effectiveMuted(): Boolean = EffectiveMute.of(itemMuted, wallMute, triggerMute, talkMute)
    /** A mount records the item's own mute and returns the effective verdict for its volume. */
    private fun mountMuted(muted: Boolean): Boolean { itemMuted = muted; return effectiveMuted() }

    /** Re-apply the effective mute to whatever is playing now (a silencer or the item's mute changed). */
    private fun applyEffectiveMute() {
        val m = effectiveMuted()
        exoPlayer?.volume = if (m) 0f else 1f
        when (currentType) {
            MediaType.YOUTUBE -> setYoutubeMuted(m)
            MediaType.LIVE_INPUT -> liveInput?.setMuted(m)
            else -> {}
        }
    }

    // ---- feat/transition-engine: GL wipe helpers. Every failure path returns false/null so the caller
    // hard-cuts (never a blank frame). Solo fullscreen only — suppressed for wall followers and group/
    // loop sync (they own their own frame timing). ----
    private fun transitionsActive(): Boolean = transitionView != null && !wallMute && !videoLooping

    /*
     * #344 — the stage/screen geometry a wipe is fitted to, pushed from MainActivity.applyOrientation.
     *
     * The overlay draws onto an UNROTATED, screen-sized surface, so the fit must be done in stage
     * space and rotated into screen space here (see fitTransitionBitmapRotated). We take these numbers
     * from the orientation code rather than the overlay's own measured size, because the overlay is
     * GONE until play() and a GONE view measures 0 — reading it was what hard-cut every wipe (#344).
     * Zero until the first orientation is applied, so a wipe hard-cuts rather than fitting to nothing.
     */
    @Volatile private var stageW = 0
    @Volatile private var stageH = 0
    @Volatile private var screenW = 0
    @Volatile private var screenH = 0
    @Volatile private var stageRotation = 0f
    private var geomWarned = false

    /*
     * #477: the box a still is DECODED against is the stage, not displayMetrics. On a rotated
     * (portrait) mount the stage is the transpose of the panel - 600x1024 on a 1024x600 screen - while
     * displayMetrics keeps reporting 1024x600, so a portrait photo was subsampled to fit a landscape
     * box and then enlarged ~2x onto the stage (1080x1920 -> 270x480). Before the first orientation
     * pass there is no stage yet, and the screen is the best guess.
     */
    private fun decodeBox(): Pair<Int, Int> {
        val w = stageW; val h = stageH
        return if (w > 0 && h > 0) w to h
        else ImageLoader.screenWidth(context) to ImageLoader.screenHeight(context)
    }

    fun setTransitionStage(stageW: Int, stageH: Int, screenW: Int, screenH: Int, rotationDeg: Float) {
        this.stageW = stageW; this.stageH = stageH
        this.screenW = screenW; this.screenH = screenH
        this.stageRotation = rotationDeg
        geomWarned = false   // a real geometry change resets the one-shot diagnostic
    }

    // The frame on screen now, as a bitmap, for the wipe's `from`. Image -> the ImageView bitmap; video
    // -> the ExoPlayer TextureView's current frame. Null (youtube/widget/none/unavailable) -> hard cut.
    private fun captureCurrentFrame(): Bitmap? = try {
        when (currentType) {
            MediaType.IMAGE -> (imageView.drawable as? BitmapDrawable)?.bitmap
            // An audio item shows its card in the ImageView; its hidden TextureView holds a stale frame.
            MediaType.VIDEO -> if (audioOnly) (imageView.drawable as? BitmapDrawable)?.bitmap
                else (playerView.videoSurfaceView as? TextureView)?.let { tv ->
                    if (tv.isAvailable && tv.width > 0 && tv.height > 0) tv.bitmap else null
                }
            else -> null
        }
    } catch (e: Throwable) { null }

    // Pick one effect at random (variety) and resolve its wrapped fragment source + params. Null if the
    // shader isn't in assets -> hard cut.
    private fun pickEffect(spec: TransitionSpec): Pair<String, Map<String, Float>>? {
        val e = Transitions.pick(spec) ?: return null
        val src = TransitionGlsl.loadSource(context.assets, e.shader) ?: return null
        return TransitionGlsl.fragmentFor(src) to e.params
    }

    // Run a from->to wipe, then `swap` (the plain mount) on completion. Returns false if it can't start
    // (the caller must then swap immediately). `swap` is the SAME plain mount the no-transition path uses.
    private fun runWipe(toBitmap: Bitmap, spec: TransitionSpec?, from: Bitmap?, swap: () -> Unit): Boolean {
        val view = transitionView
        if (view == null || spec == null || from == null || !transitionsActive()) return false
        val picked = pickEffect(spec) ?: return false
        /*
         * #344 — fit to the KNOWN stage/screen geometry, NOT the overlay's measured size.
         *
         * #326 changed this to read view.width/height, meaning to use "the stage's own box". But the
         * overlay is GONE until play() and a GONE view measures 0, so the old `w<=0` guard fired on
         * EVERY wipe and hard-cut before play() was ever reached — transitions silently stopped
         * working in all orientations. And even once shown, its size went stale after a rotation
         * because a GONE view is skipped by later layout passes. So we take the geometry from the
         * orientation code (setTransitionStage) instead, and fit in stage space + rotate into the
         * screen box, which the overlay (on the unrotated content root) then draws 1:1.
         */
        val sw = stageW; val sh = stageH; val cw = screenW; val ch = screenH; val rot = stageRotation
        if (sw <= 0 || sh <= 0 || cw <= 0 || ch <= 0) return false   // geometry not applied yet -> hard cut
        // The invariant #344 asked for: the rotated stage box MUST equal the screen box we draw onto.
        // If it does not, we would fit to the wrong thing (the exact silent fault) -> hard-cut and log once.
        if (!TransitionGeometry.rotatedStageMatchesScreen(sw, sh, cw, ch, rot.toInt())) {
            if (!geomWarned) { geomWarned = true; Log.w("MediaPlayerManager", "wipe geometry mismatch: stage ${sw}x${sh} rot ${rot} vs screen ${cw}x${ch} — hard-cutting") }
            return false
        }
        // Diagnostic cross-check against the overlay's own surface once it is laid out. Never blocks
        // the wipe (the surface is 0 while GONE); just surfaces drift this whole class of bug hides.
        val vw = view.width; val vh = view.height
        if (vw > 0 && vh > 0 && (vw != cw || vh != ch) && !geomWarned) {
            geomWarned = true; Log.w("MediaPlayerManager", "wipe surface ${vw}x${vh} != screen box ${cw}x${ch}")
        }
        val fromFit: Bitmap; val toFit: Bitmap
        try {
            // The outgoing image is the raw bitmap, framed by the fit it was mounted with; a captured
            // video frame is already view-sized. The incoming frame takes the next item's fit (#769).
            // #1240: a captured video frame is the TextureView's, which is the clip's own shape for
            // contain and cover: it takes the fit the clip was shown with (VideoChange.outgoingFit).
            // Framed as contain, a cover clip got bars for the whole wipe. What the frames leave
            // uncovered is the screen's background colour, as on screen, not black.
            val fromFrame = VideoChange.outgoingFit(currentType == MediaType.IMAGE, shownImageFit, shownVideoFit)
            fromFit = fitTransitionBitmapRotated(from, sw, sh, cw, ch, rot, fromFrame, stageBackgroundColor)
            toFit = fitTransitionBitmapRotated(toBitmap, sw, sh, cw, ch, rot, FullScreenFit.effective(itemFit, wallMode), stageBackgroundColor)
        } catch (e: Throwable) { Log.w("MediaPlayerManager", "wipe fit failed: ${e.message}"); return false }
        view.play(fromFit, toFit, picked.first, picked.second, spec.durationMs) { swap() }
        return true
    }

    // Extract a local video's first frame as a bitmap (the wipe's `to` for image->video / video->video).
    // Blocking — call off the main thread. Null on any failure -> hard cut.
    private fun extractFirstFrame(path: String): Bitmap? {
        val r = MediaMetadataRetriever()
        return try {
            r.setDataSource(path)
            r.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
        } catch (e: Throwable) { Log.w("MediaPlayerManager", "first-frame extract failed: ${e.message}"); null }
        finally { try { r.release() } catch (_: Throwable) {} }
    }

    // Plain image mount (visibility flip + set bitmap). Shared by the transition-done swap and the
    // no-transition hard cut.
    private fun mountImageBitmap(bitmap: Bitmap) {
        mountGeneration++
        clearImageAsVideoState()
        stopYoutubeIfPlaying()
        stopLiveInputIfPlaying()
        currentType = MediaType.IMAGE
        currentWidgetUrl = null   // surface reused - a later widget show must reload
        playerView.visibility = android.view.View.GONE
        // #769: the scale type changes with the bitmap, not before, so a wipe's outgoing image keeps
        // its own framing until the swap.
        shownImageFit = FullScreenFit.effective(itemFit, wallMode)
        stopCoverFade()
        imageView.scaleType = scaleTypeFor(shownImageFit)
        setCoverBackdrop(false)   // an image shows the screen's background around it, not a cover's fill
        imageView.visibility = android.view.View.VISIBLE
        youtubeWebView?.visibility = android.view.View.GONE
        exoPlayer?.stop()
        try { imageView.setImageBitmap(bitmap) }
        catch (e: Throwable) { Log.e("MediaPlayerManager", "setImageBitmap failed: ${e.message}"); onImageError?.invoke() }
    }

    /**
     * Stop a YouTube embed that is being switched away from.
     *
     * Hiding the WebView does NOT stop it — visibility is not playback state, so the video kept
     * running behind the next item and its audio carried on over the top. Reported after YouTube
     * items started advancing at all (before that they never ended, so nothing ever switched away
     * from one and this could not surface): "even when the picture is there the sound from the
     * video continues playing".
     *
     * Blanking is what stop() already does, and it is safe here because playYoutube always reloads
     * the embed from scratch anyway. Guarded on the OUTGOING type so it must be called before
     * currentType is reassigned, and so it never blanks a widget that is being reused.
     */
    /*
     * The screen's HDMI input (LiveInput). Created on first use, in the same parent as the video
     * surface and directly above it, so it gets the stage's rotation and sits under the overlays.
     * Released by every other mount path BEFORE it claims the surface — the input holds a hardware
     * session, and leaving it tuned would keep the cable box's picture on the video plane under
     * whatever plays next.
     */
    private var liveInput: LiveInputPlayer? = null

    private fun liveInputPlayer(): LiveInputPlayer? {
        liveInput?.let { return it }
        val parent = playerView.parent as? android.view.ViewGroup ?: return null
        return LiveInputPlayer(context, parent, parent.indexOfChild(playerView) + 1) { reason ->
            Log.w("MediaPlayerManager", "live input failed ($reason) — treating as a playback fault")
            mainHandler.post { onVideoFault() }
        }.also { liveInput = it }
    }

    private fun stopLiveInputIfPlaying() {
        if (currentType != MediaType.LIVE_INPUT) return
        liveInput?.stop()
    }

    /** Play the screen's HDMI input (hdmi://<port>). False when this device has no such input. */
    fun playLiveInput(url: String, muted: Boolean = false): Boolean {
        clearImageAsVideoState()
        Log.i("MediaPlayerManager", "Playing live input: $url")
        mountGeneration++
        stopYoutubeIfPlaying()
        exoPlayer?.stop()
        val player = liveInputPlayer() ?: return false
        playerView.visibility = android.view.View.GONE
        imageView.visibility = android.view.View.GONE
        youtubeWebView?.visibility = android.view.View.GONE
        currentType = MediaType.LIVE_INPUT
        currentWidgetUrl = null
        return player.play(url, mountMuted(muted))
    }

    /** True while the HDMI input is on screen — screenshots show a placeholder (it is not capturable). */
    fun isShowingLiveInput(): Boolean = currentType == MediaType.LIVE_INPUT

    private fun stopYoutubeIfPlaying() {
        if (currentType != MediaType.YOUTUBE) return
        youtubeWebView?.loadUrl("about:blank")
    }

    fun playYoutube(embedUrl: String, durationSec: Int = 0, muted: Boolean = false, playToEnd: Boolean = false) {
        clearImageAsVideoState()
        Log.i("MediaPlayerManager", "Playing YouTube: $embedUrl (muted=$muted, playToEnd=$playToEnd)")
        mountGeneration++
        stopLiveInputIfPlaying()
        currentType = MediaType.YOUTUBE
        currentWidgetUrl = null   // surface reused - a later widget show must reload
        youtubeMuted = mountMuted(muted)

        playerView.visibility = android.view.View.GONE
        imageView.visibility = android.view.View.GONE
        youtubeWebView?.visibility = android.view.View.VISIBLE

        exoPlayer?.stop()

        youtubeWebView?.apply {
            // configure() leaves it transparent (#660): the letterbox shows what is behind it.
            configureFullscreen(this, "YouTube")
            // Installed once; it takes effect from the next page load, which is the one below.
            if (!youtubeBridgeInstalled) { addJavascriptInterface(YoutubeBridge(), PlayToEnd.BRIDGE); youtubeBridgeInstalled = true }
            // Load via an embed wrapper with a valid youtube.com origin (Error 153 fix).
            // #129: initial mute comes from the per-item flag (no longer hardcoded).
            // #624: a play-to-end page reports back under this mount's generation.
            val html = com.remotedisplay.player.util.WebViewSupport.youtubeEmbedHtml(embedUrl, youtubeMuted, if (playToEnd) mountGeneration else null)
            if (html != null) loadDataWithBaseURL(com.remotedisplay.player.util.WebViewSupport.EMBED_BASE, html, "text/html", "UTF-8", null)
            else loadUrl(embedUrl)
        }
    }

    // #129: live mute for the YouTube embed via the IFrame API postMessage bridge
    // (enablejsapi=1 is set on the embed). Avoids a full reload of the player, which
    // would restart the video and flicker. Main thread only (WebView access).
    private fun setYoutubeMuted(muted: Boolean) {
        youtubeMuted = muted
        postYoutubeCommand(if (muted) "mute" else "unMute")
    }

    /** Send one IFrame-API command to the embed. Main thread only (WebView access). */
    private fun postYoutubeCommand(func: String) {
        val js = "(function(){try{var f=document.querySelector('iframe');" +
            "if(f&&f.contentWindow){f.contentWindow.postMessage(" +
            "JSON.stringify({event:'command',func:'$func',args:[]}),'*');}}catch(e){}})()"
        youtubeWebView?.let { wv -> wv.post { try { wv.evaluateJavascript(js, null) } catch (_: Throwable) {} } }
    }

    /**
     * The app is going to the background. Stop making noise.
     *
     * A WebView keeps running when its Activity stops — nothing in the lifecycle pauses it — so a
     * YouTube embed carried on playing with the app closed and the audio kept coming out of the
     * panel: "I closed the app and I can still hear the sound... I force stop the app and then open
     * again." A signage player that is not on screen must be silent.
     *
     * Pause rather than blank, so returning to the foreground resumes in place instead of
     * restarting the clip. pauseTimers() is process-wide, which is fine here (one WebView) and is
     * what actually stops the embed's own scripted playback.
     */
    fun onAppBackgrounded() {
        if (currentType == MediaType.YOUTUBE) postYoutubeCommand("pauseVideo")
        youtubeWebView?.let { wv -> wv.post { try { wv.onPause(); wv.pauseTimers() } catch (_: Throwable) {} } }
        exoPlayer?.pause()
    }

    /** Back in the foreground: undo onAppBackgrounded. */
    fun onAppForegrounded() {
        youtubeWebView?.let { wv -> wv.post { try { wv.resumeTimers(); wv.onResume() } catch (_: Throwable) {} } }
        if (currentType == MediaType.YOUTUBE) postYoutubeCommand("playVideo")
        if (currentType == MediaType.VIDEO && !isFrozen()) exoPlayer?.play()
    }

    // Fullscreen widget render (single-zone / "fullscreen" layouts). Reuses the
    // full-screen WebView; ZoneManager handles widgets in multi-zone layouts.
    fun showWidget(url: String, muted: Boolean = widgetMuted) {
        clearImageAsVideoState()
        widgetMuted = muted
        // A solo-widget playlist re-shows the SAME item every duration_sec, and a playlist refresh
        // re-issues the current item too. Re-navigating the WebView for a URL it already has is a
        // visible flash, and it destroys widget state - a half-typed directory search, scroll
        // position, anything the viewer was doing. Widgets refresh their own data client-side
        // (directory-search polls the board's data.json every 30s), so the reload buys nothing.
        // Make the show idempotent: same URL + widget already on screen => leave it running.
        if (currentType == MediaType.WIDGET && url == currentWidgetUrl && youtubeWebView != null) {
            Log.i("MediaPlayerManager", "Widget already showing, not reloading: $url")
            youtubeWebView?.visibility = android.view.View.VISIBLE
            return
        }
        Log.i("MediaPlayerManager", "Showing widget: $url")
        mountGeneration++
        stopLiveInputIfPlaying()
        // The next slide was built ahead (prerenderSlide): show that page instead of loading this one.
        if (swapInSpare(url)) {
            currentType = MediaType.WIDGET
            currentWidgetUrl = url
            playerView.visibility = android.view.View.GONE
            imageView.visibility = android.view.View.GONE
            exoPlayer?.stop()
            return
        }
        currentType = MediaType.WIDGET
        currentWidgetUrl = url

        playerView.visibility = android.view.View.GONE
        imageView.visibility = android.view.View.GONE
        youtubeWebView?.visibility = android.view.View.VISIBLE

        exoPlayer?.stop()

        youtubeWebView?.apply {
            configureFullscreen(this, "Widget")
            if (!chimeBridgeInstalled) {
                // Asked at the moment of each call: only a widget render page on screen now, on a
                // screen that may be heard (QueueChimeBridge: this WebView also shows YouTube and bundles).
                addJavascriptInterface(QueueChimeBridge("full screen", {
                    currentType == MediaType.WIDGET && QueueChime.isWidgetPage(currentWidgetUrl) && !widgetMuted && mayBeHeard()
                }), QueueChime.BRIDGE)
                chimeBridgeInstalled = true
            }
            loadUrl(url)
        }
    }

    /**
     * Show a flattened HTML bundle from a string rather than a URL.
     *
     * ⚠️ loadDataWithBaseURL WITH A NULL BASE URL, DELIBERATELY. A null base gives the document an
     * OPAQUE origin, so operator-uploaded bundle scripts cannot reach this app's WebView storage or
     * issue same-origin requests against the ScreenTinker server — the same isolation the web
     * player gets from `sandbox="allow-scripts"`. Passing the server URL as the base would be the
     * obvious way to "make relative paths work" and would hand a bundle the server's origin; there
     * are no relative paths left to fix, because the server already inlined everything.
     *
     * Idempotent on [key] for the reason showWidget is idempotent on its URL: a solo-item playlist
     * re-shows the same item every duration_sec, and re-loading a running document restarts any
     * animation or state it was holding.
     */
    /*
     * Show the page prerenderBundle built for [key], if it is ready: false when there is none, and
     * the caller loads the bundle as before. MainActivity asks this BEFORE it reads the bundle from
     * the cache, since that read (several MB, main thread) is wasted when the page is already built,
     * and it is time the last frame of a video before it stays on screen.
     */
    fun showBundleAhead(key: String): Boolean {
        val token = spareBundle.token ?: return false
        if (spareBase != BUNDLE_SPARE_PREFIX + key || spareFailed || !BundleAhead.served(token)) return false
        if (currentType == MediaType.WIDGET && key == currentWidgetUrl) return false
        val gen = ++mountGeneration
        if (spareBundle.requestShow()) return revealBundleAhead(key, gen, afterWait = false)
        /*
         * Written but not drawn yet: what is on screen stays until the page has drawn, for at most
         * AHEAD_DRAW_WAIT_MS. Then it is shown as it is, which is still further along than a load
         * started now. A clip on screen holds its frame and goes quiet (pause), and its end no
         * longer advances the playlist (the bundle has its turn already). stop(), a new item and
         * dropSpare end the wait (cancelAheadWait).
         */
        Log.i("MediaPlayerManager", "Waiting for the HTML bundle built ahead to draw: $key")
        aheadGeneration = gen
        if (currentType == MediaType.VIDEO) exoPlayer?.playWhenReady = false
        val timeout = Runnable {
            aheadTimeout = null
            if (gen == mountGeneration && spareBundle.waiting) revealBundleAhead(key, gen, afterWait = true)
        }
        aheadTimeout = timeout
        mainHandler.postDelayed(timeout, AHEAD_DRAW_WAIT_MS)
        return true
    }

    /** Called by MainActivity: a bundle that waited to draw and then could not be shown, to load now. */
    var onBundleAheadLost: ((key: String) -> Unit)? = null

    /*
     * End a wait for a bundle built ahead. [loadInstead]: the page it waited for is gone (dropped,
     * replaced), so the bundle loads the normal way; without it (stop, hold blank) nothing follows.
     */
    private fun cancelAheadWait(loadInstead: Boolean) {
        aheadTimeout?.let { mainHandler.removeCallbacks(it) }
        aheadTimeout = null
        if (!spareBundle.waiting) return
        val key = spareBundle.key
        val gen = aheadGeneration
        spareBundle.cancelWait()
        if (loadInstead && key != null) mainHandler.post { if (gen == mountGeneration) onBundleAheadLost?.invoke(key) }
    }

    private fun revealBundleAhead(key: String, gen: Long, afterWait: Boolean): Boolean {
        aheadTimeout?.let { mainHandler.removeCallbacks(it) }
        aheadTimeout = null
        if (gen != mountGeneration) { spareBundle.cancelWait(); return false }
        clearImageAsVideoState()
        stopLiveInputIfPlaying()
        val revealed = swapInSpareBundle(key)
        if (revealed?.token == null) {
            spareBundle.cancelWait()
            // Right away, the caller loads it; after a wait, nobody else will.
            if (afterWait) onBundleAheadLost?.invoke(key)
            return false
        }
        bundleMount.adopt(revealed.token, mountGeneration)
        currentType = MediaType.WIDGET
        currentWidgetUrl = key
        playerView.visibility = android.view.View.GONE
        imageView.visibility = android.view.View.GONE
        exoPlayer?.stop()
        // The skip it asked for while hidden (refused then, the token was not adopted), honoured now.
        if (revealed.skip) {
            val shown = mountGeneration
            mainHandler.post {
                if (bundleMount.accepts(revealed.token, shown) && currentType == MediaType.WIDGET) onBundleSkip(revealed.reason)
            }
        }
        return true
    }

    /* The stub wrote its document: once the WebView has a frame of it, the bundle counts as drawn. */
    private fun onBundleAheadWritten(id: String?) {
        val wv = spareWebView ?: return
        if (!spareBundle.isFor(id)) return
        wv.postVisualStateCallback(0L, object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) {
                if (spareWebView !== wv) return
                val key = spareBundle.key
                if (spareBundle.onDrawn(id) && key != null && aheadGeneration == mountGeneration) {
                    revealBundleAhead(key, mountGeneration, afterWait = true)
                }
            }
        })
    }

    fun showBundle(html: String, key: String) {
        clearImageAsVideoState()
        if (currentType == MediaType.WIDGET && key == currentWidgetUrl && youtubeWebView != null) {
            Log.i("MediaPlayerManager", "Bundle already showing, not reloading: $key")
            youtubeWebView?.visibility = android.view.View.VISIBLE
            return
        }
        mountGeneration++
        stopLiveInputIfPlaying()
        Log.i("MediaPlayerManager", "Showing HTML bundle: $key (${html.length} chars)")
        currentType = MediaType.WIDGET
        currentWidgetUrl = key

        playerView.visibility = android.view.View.GONE
        imageView.visibility = android.view.View.GONE
        youtubeWebView?.visibility = android.view.View.VISIBLE

        exoPlayer?.stop()

        // #649: this mount's token; the bridge is installed once and applies from this load on.
        val token = bundleMount.mount(mountGeneration)
        youtubeWebView?.apply {
            com.remotedisplay.player.util.WebViewSupport.configure(this, "Bundle", webLoadState, webRendererGone)
            if (!bundleBridgeInstalled) { addJavascriptInterface(BundleSkipBridge(), BundleSkip.BRIDGE); bundleBridgeInstalled = true }
            loadDataWithBaseURL(null, BundleSkip.inject(html, token), "text/html", "UTF-8", null)
        }
    }

    /*
     * ⚠️ A FISHEYE CAMERA PLAYS ON A PLAYER OF ITS OWN, INTO A VIEW OF ITS OWN. Its player decodes into
     * FisheyeGlView's SurfaceTexture (not PlayerView), which re-projects every frame to a normal view.
     * The player is rebuilt when a fisheye item starts and again when anything else follows one
     * (fisheyePlayer), so an ordinary video never lands on a player wired to the GL view, and a warm
     * swap never parks that player as the next preload.
     */
    private var fisheyePlayer = false
    private var fisheyeGl: FisheyeGlView? = null

    /** The view the fisheye camera on screen is showing, for camera_view and touch; null otherwise. */
    var fisheyeView: Fisheye.View? = null
        get() = if (currentType == MediaType.VIDEO) field else null   // an image or page has replaced it
        private set

    private fun rebuildActivePlayer(fisheye: Fisheye.View?) {
        exoPlayer?.let { p -> try { p.release() } catch (_: Throwable) {} }
        val p = buildPlayer()
        exoPlayer = p
        fisheyePlayer = fisheye != null
        stall.reset()
        if (fisheye == null) {
            hideFisheye()
            playerView.player = p
            return
        }
        playerView.player = null
        val gl = fisheyeGl ?: FisheyeGlView(context).also { v ->
            fisheyeGl = v
            val parent = playerView.parent as android.view.ViewGroup
            parent.addView(v, parent.indexOfChild(playerView) + 1,
                android.view.ViewGroup.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT))
        }
        fisheye.onChange = { gl.redraw() }
        gl.view = fisheye
        gl.visibility = android.view.View.VISIBLE
        p.addListener(object : Player.Listener {
            override fun onVideoSizeChanged(size: androidx.media3.common.VideoSize) {
                if (size.width > 0 && size.height > 0) gl.setImageSize(size.width, size.height)
            }
        })
        gl.surface?.let { p.setVideoSurface(it) }
        gl.onSurfaceReady = { s -> if (exoPlayer === p && s != null) p.setVideoSurface(s) }
    }

    private fun hideFisheye() {
        fisheyeGl?.let { it.visibility = android.view.View.GONE; it.view = null }
    }

    fun playVideoFromUrl(url: String, muted: Boolean = false, tlsSelfSigned: Boolean = false, fisheye: Fisheye.View? = null,
                         audioCard: Bitmap? = null) {
        clearImageAsVideoState()
        // Redacted: a camera URL can carry its password (rtsp://user:pass@cam).
        Log.i("MediaPlayerManager", "Streaming ${if (audioCard != null) "audio" else "video"} from URL: ${RtspUrl.redact(url)} (muted=$muted${if (fisheye != null) ", fisheye" else ""})")
        mountGeneration++
        selectVideoView(nativeEligible(fisheye = fisheye != null, audio = audioCard != null))
        if (fisheye != null || fisheyePlayer) rebuildActivePlayer(fisheye)
        fisheyeView = fisheye
        stopYoutubeIfPlaying()
        stopLiveInputIfPlaying()
        currentType = MediaType.VIDEO
        currentWidgetUrl = null   // surface reused - a later widget show must reload

        if (audioCard != null) showAudioCard(audioCard) else {
            playerView.visibility = android.view.View.VISIBLE
            imageView.visibility = android.view.View.GONE
        }
        youtubeWebView?.visibility = android.view.View.GONE

        exoPlayer?.apply {
            volume = if (mountMuted(muted)) 0f else 1f
            repeatMode = if (videoLooping) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
            val item = MediaItem.fromUri(Uri.parse(url))
            if (url.startsWith("rtsp://", ignoreCase = true) || url.startsWith("rtsps://", ignoreCase = true)) {
                // RTSP/RTSPS camera: TCP-interleaved, TLS for rtsps (RtspSources). A dead camera lands
                // in a player error -> onVideoComplete skips it, same as HLS.
                setMediaSource(RtspSources.create(url, tlsSelfSigned))
            } else {
                setMediaItem(item)   // ExoPlayer infers HLS/DASH/progressive from the URL/content
            }
            prepare()
            playWhenReady = true
        }
    }

    /**
     * Bumped by every request to put something on screen. An async decode captures it and drops its
     * result if the value has moved on — the same drop-if-replaced token PipOverlay.loadImageInto
     * already carries.
     *
     * Without it a slow remote image (ImageLoader allows 10s connect + 30s read, against a slot
     * that is usually 10s) finished long after the playlist had advanced and mounted itself over
     * whatever was playing. If that was a video, the mount also called exoPlayer.stop(), which
     * lands in STATE_IDLE — and the advance listener only fires onVideoComplete on STATE_ENDED or a
     * playback error, so no advance was ever scheduled and the playlist stopped for good. The 60s
     * refresh could not rescue it either: the playlist signature was unchanged, so the update
     * returned early.
     */
    private var mountGeneration: Long = 0L

    fun showImageFromUrl(url: String, transition: TransitionSpec? = null) {
        clearImageAsVideoState()
        Log.i("MediaPlayerManager", "Loading remote image: $url")
        // Capture the outgoing frame NOW, on the main thread, before the decode thread swaps it out.
        val from = if (transition != null) captureCurrentFrame() else null
        val myGeneration = ++mountGeneration
        Thread {
            val bitmap = decodeBox().let { (w, h) -> ImageLoader.decodeUrl(url, w, h) }
            mainHandler.post {
                // Something else has been asked for since this decode started — including the
                // error branch, whose onImageError posts next() and would otherwise cut short
                // whatever is now playing.
                if (myGeneration != mountGeneration) {
                    Log.i("MediaPlayerManager", "Dropping stale image decode: $url")
                    return@post
                }
                if (bitmap == null) {
                    Log.w("MediaPlayerManager", "Skipping unloadable remote image: $url")
                    onImageError?.invoke(); return@post
                }
                if (!runWipe(bitmap, transition, from) { mountImageBitmap(bitmap) }) mountImageBitmap(bitmap)
            }
        }.start()
    }

    /**
     * #group-sync double buffer: pre-open/pre-buffer the NEXT clip on the parked second player so the
     * upcoming boundary switch (playVideo of the same file) is a warm swap instead of a cold prepare.
     * Cheap to call every tick — it no-ops if this file is already the preloaded one. Main thread only.
     */
    fun preloadVideo(file: File) {
        if (preloadSlot.isParked(file.absolutePath)) return
        val p = preloadPlayer ?: buildPlayer().also { preloadPlayer = it }
        if (warmSurface == null) { warmTexture = SurfaceTexture(0).apply { setDefaultBufferSize(16, 16) }; warmSurface = Surface(warmTexture) }
        p.apply {
            setVideoSurface(warmSurface)                  // decode frame 0 offscreen -> video size known pre-swap
            volume = 0f                                   // silent while parked; real volume set on swap
            repeatMode = if (videoLooping) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
            setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
            playWhenReady = false                         // buffer/parse/decode-frame-0 now, don't start
            prepare()
        }
        preloadSlot.park(file.absolutePath)
        Log.i("MediaPlayerManager", "Preloaded next video: ${file.name}")
    }

    /**
     * An uploaded audio file (MediaKind), full screen: it plays on the clip player, so mute, the
     * end/error callbacks, looping and the group/wall sync all behave as for a video, and the screen
     * shows the now-playing card. A transition wipes into the card (it is a picture we already have).
     */
    fun playAudio(file: File, muted: Boolean = false, title: String, transition: TransitionSpec? = null) {
        val card = audioCardFor(title)
        if (card == null) { mountVideo(file, muted); return }
        if (transition != null && transitionsActive()) {
            val from = captureCurrentFrame()
            if (runWipe(card, transition, from) { mountVideo(file, muted, card) }) return
        }
        mountVideo(file, muted, card)
    }

    /** A remote audio URL (MediaKind) full screen: streamed like a remote video, on the card. */
    fun playAudioFromUrl(url: String, muted: Boolean = false, title: String) {
        playVideoFromUrl(url, muted, audioCard = audioCardFor(title))
    }

    private fun audioCardFor(title: String): Bitmap? = try {
        decodeBox().let { (w, h) -> AudioCard.render(w, h, title) }
    } catch (e: Throwable) { Log.w("MediaPlayerManager", "audio card render failed: ${e.message}"); null }

    /*
     * Put the now-playing card up and take the video surface away. Call AFTER currentType is set (the
     * setter clears audioOnly). Any #298 cover is abandoned: an audio file never renders a first
     * frame, so onRenderedFirstFrame would never take it down and the outgoing still would sit there
     * for COVER_MAX_MS instead of the card.
     */
    private fun showAudioCard(card: Bitmap) {
        audioOnly = true
        coverGeneration = -1L
        mainHandler.removeCallbacks(clearCoverTimeout)
        playerView.visibility = android.view.View.GONE
        stopCoverFade()
        imageView.scaleType = ImageView.ScaleType.CENTER_CROP   // the card is drawn at the stage's aspect
        setCoverBackdrop(false)
        try { imageView.setImageBitmap(card) } catch (e: Throwable) { Log.e("MediaPlayerManager", "audio card mount failed: ${e.message}") }
        imageView.visibility = android.view.View.VISIBLE
    }

    fun playVideo(file: File, muted: Boolean = false, transition: TransitionSpec? = null) {
        // image->video / video->video wipe: extract the incoming clip's first frame OFF the main thread,
        // wipe from the outgoing frame into it, then warm-mount the real video (which starts from frame 0,
        // matching the wipe's `to`). Any failure hard-cuts to the plain mount. Local files only — remote
        // streams (playVideoFromUrl) keep the plain path. A clip bound for the native plane hard-cuts
        // in: the wipe overlay and a SurfaceView do not stack reliably, and nothing could wipe back
        // out of it anyway (no TextureView frame to grab).
        if (transition != null && transitionsActive() && !nativeEligible(fisheye = false, audio = false)) {
            // One effect per change, picked here, so the live fade and the wipe never disagree.
            val effect = Transitions.pick(transition)
            // #1240: the default Crossfade fades the held outgoing frame out over the clip, which is
            // already playing (VideoChange). From a picture we hold: a clip's frame or an image.
            if (VideoChange.fadesLive(effect) && (currentType == MediaType.VIDEO || currentType == MediaType.IMAGE)) {
                mountVideo(file, muted, fadeMs = transition.durationMs)
                return
            }
            val spec = if (effect != null) TransitionSpec(listOf(effect), transition.durationMs) else transition
            val from = captureCurrentFrame()
            if (from != null) {
                Thread {
                    val toBmp = extractFirstFrame(file.absolutePath)
                    mainHandler.post {
                        // The wipe ends on the clip's first frame: that is what covers the prepare
                        // after it, not the outgoing frame again (#1240).
                        if (toBmp != null && runWipe(toBmp, spec, from) { mountVideo(file, muted, wipeTo = toBmp) }) return@post
                        mountVideo(file, muted)
                    }
                }.start()
                return
            }
        }
        mountVideo(file, muted)
    }

    private fun mountVideo(
        file: File, muted: Boolean = false, audioCard: Bitmap? = null,
        imageAsVideo: Boolean = false, imageStill: Bitmap? = null, onImageFallback: (() -> Unit)? = null,
        holdPlane: Boolean = false,
        wipeTo: Bitmap? = null, fadeMs: Int = 0,
    ) {
        clearImageAsVideoState()
        val myGeneration = ++mountGeneration
        // #298: grab the outgoing frame BEFORE currentType moves — captureCurrentFrame() reads it.
        // Not for audio: it shows its card at once and never renders a frame to take a cover down.
        // holdPlane (#904): image clip to image clip on a kept decoder, where the plane itself holds
        // the outgoing picture at full resolution until the incoming one renders; no cover needed.
        if (holdPlane) {
            try { playerView.setKeepContentOnPlayerReset(true) } catch (_: Throwable) {}
        } else if (audioCard == null) coverSwitchGap(myGeneration, wipeTo ?: imageStill, preferStill = wipeTo != null, fadeMs = fadeMs)
        // The cover above framed the OUTGOING clip with its own fit; from here the incoming one is shown.
        shownVideoFit = FullScreenFit.effective(itemFit, wallMode)
        if (imageAsVideo) {
            // Set BEFORE the player starts, so its loop and fault handling treat it as a still.
            imageAsVideoActive = true
            imageAsVideoFallback = onImageFallback
        }
        // After the cover: coverSwitchGap grabs the OUTGOING frame from the view it is still in.
        selectVideoView(nativeEligible(fisheye = false, audio = audioCard != null))
        stall.reset()             // a new item starts its own stall clock
        stopYoutubeIfPlaying()
        stopLiveInputIfPlaying()
        currentType = MediaType.VIDEO
        currentWidgetUrl = null   // surface reused - a later widget show must reload

        // Show player. The ImageView stays up as the freeze-frame if coverSwitchGap took it, and is
        // hidden again by onRenderedFirstFrame. Audio: the card instead, and no video surface.
        if (audioCard != null) showAudioCard(audioCard) else {
            playerView.visibility = android.view.View.VISIBLE
            if (coverGeneration != myGeneration) imageView.visibility = android.view.View.GONE
        }
        youtubeWebView?.visibility = android.view.View.GONE

        // Warm swap: if this exact file was preloaded, promote the parked player instead of a cold
        // prepare — the container is already open/buffered so the first frame renders near-instantly.
        fisheyeView = null
        val pp = preloadPlayer
        val claim = if (pp == null) PreloadSlot.Claim.COLD
                    else preloadSlot.claim(file.absolutePath, playerIsIdle = pp.playbackState == Player.STATE_IDLE)
        if (pp != null && claim != PreloadSlot.Claim.COLD) {
            Log.i("MediaPlayerManager", "Playing video (warm swap${if (claim == PreloadSlot.Claim.WARM_NEEDS_PREPARE) ", re-preparing" else ""}): ${file.name}")
            val old = exoPlayer
            exoPlayer = pp
            preloadPlayer = old
            pp.apply {
                volume = if (mountMuted(muted)) 0f else 1f
                repeatMode = if (videoLooping) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
                // #333: a parked player that is still IDLE was never prepared (or lost its
                // prepare); playWhenReady alone would leave it sitting on 0:00 forever.
                if (claim == PreloadSlot.Claim.WARM_NEEDS_PREPARE) prepare()
                playWhenReady = true
            }
            playerView.player = pp
            if (fisheyePlayer) {
                // The outgoing player decoded into the fisheye view: never reuse it for a file.
                try { old?.release() } catch (_: Throwable) {}
                preloadPlayer = null
                fisheyePlayer = false
                hideFisheye()
            } else {
                // Park the previous active player as the new preload slot (idle until the next preloadVideo).
                old?.apply { playWhenReady = false; clearMediaItems() }
            }
            return
        }
        if (fisheyePlayer) rebuildActivePlayer(null)

        Log.i("MediaPlayerManager", "Playing ${if (imageAsVideo) "image as video" else if (audioCard != null) "audio" else "video"}: ${file.absolutePath} (muted=$muted)")
        exoPlayer?.apply {
            volume = if (imageAsVideo || mountMuted(muted)) 0f else 1f
            repeatMode = if (imageAsVideo || videoLooping) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
            setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
            prepare()
            playWhenReady = true
        }
    }

    fun showImage(file: File, transition: TransitionSpec? = null) {
        clearImageAsVideoState()
        Log.i("MediaPlayerManager", "Showing image: ${file.absolutePath}")
        // Decoded ahead (preloadImage) when this was the next item; otherwise decoded now, as before.
        val bitmap = takeWarmImage(file) ?: decodeBox().let { (w, h) -> ImageLoader.decodeFile(file, w, h) }
        if (bitmap == null) {
            Log.w("MediaPlayerManager", "Skipping unloadable image: ${file.name}")
            onImageError?.invoke()
            return
        }
        // Capture the outgoing frame (image or the video's TextureView) BEFORE the swap; decode above
        // doesn't touch the views, so it still reflects what's on screen. Wipe into the image, else hard cut.
        val from = if (transition != null) captureCurrentFrame() else null
        if (!runWipe(bitmap, transition, from) { mountImageBitmap(bitmap) }) mountImageBitmap(bitmap)
    }

    /*
     * A HOLD on the whole screen (Hold). FREEZE keeps the outgoing frame up, paused: the clip is
     * paused in place, so isPlayingVideo() turns false and neither the group tick nor a wall
     * follower's relay seeks it, the stall watchdog stands down (it only watches a player told to
     * play), and coming back to the foreground does not resume it. An image or a page simply stays.
     * The next mount of anything ends it like any other item.
     */
    private var frozenGeneration = -1L

    fun holdFreeze() {
        frozenGeneration = mountGeneration
        stall.reset()
        when (currentType) {
            MediaType.VIDEO -> try { exoPlayer?.playWhenReady = false } catch (_: Throwable) {}
            MediaType.YOUTUBE -> postYoutubeCommand("pauseVideo")
            else -> {}
        }
    }

    /** HOLD blank: clear to the background. stop() alone keeps the last video frame on the surface. */
    fun holdBlank() {
        mountGeneration++
        stop()
        playerView.visibility = android.view.View.GONE
        nativePlayerView?.visibility = android.view.View.GONE
        imageView.visibility = android.view.View.GONE
    }

    private fun isFrozen(): Boolean = frozenGeneration == mountGeneration

    fun stop() {
        cancelAheadWait(loadInstead = false)
        stall.reset()
        clearImageAsVideoState()
        exoPlayer?.stop()
        // #870: a stopped player's TextureView keeps its last frame. Left VISIBLE, it stayed on the
        // idle screen and in every screenshot; every video mount sets it VISIBLE again.
        playerView.visibility = android.view.View.GONE
        imageView.setImageBitmap(null)
        youtubeWebView?.loadUrl("about:blank")
        youtubeWebView?.visibility = android.view.View.GONE
        stopLiveInputIfPlaying()
        currentType = MediaType.NONE
        currentWidgetUrl = null   // surface reused - a later widget show must reload
    }

    fun release() {
        dropPreloads(destroySpare = true)
        liveInput?.release(); liveInput = null
        coverBitmap = null
        mainHandler.removeCallbacks(stallTick)
        mainHandler.removeCallbacks(clearCoverTimeout)
        exoPlayer?.release()
        exoPlayer = null
        preloadPlayer?.release()
        preloadPlayer = null
        preloadSlot.clear()
        warmSurface?.release(); warmSurface = null
        warmTexture?.release(); warmTexture = null
    }

    fun isPlayingVideo(): Boolean = currentType == MediaType.VIDEO && !imageAsVideoActive && (exoPlayer?.isPlaying == true)
    fun isPlayingImageAsVideo(): Boolean = imageAsVideoActive

    /**
     * True while the full-screen item is on the native SurfaceView plane, so screenshots must read
     * it with PixelCopy (view.draw leaves it black). Covers both 4K clips and 4K images, which play
     * as a looping server-generated clip (playImageAsVideoVariantFromFile -> mountVideo) on the same
     * plane. False for audio, and once an image falls back to the ImageView (currentType moves).
     * Main thread.
     */
    fun isUsingNativeVideoPlane(): Boolean =
        currentType == MediaType.VIDEO && !audioOnly && playerView === nativePlayerView

    private fun fallbackFromImageAsVideo(reason: String) {
        if (!imageAsVideoActive) return
        imageAsVideoActive = false
        val fallback = imageAsVideoFallback
        imageAsVideoFallback = null
        Log.w("MediaPlayerManager", "$reason; showing original image")
        fallback?.invoke()
    }

    /**
     * Play a server-generated still through the native video surface. The playlist continues to own
     * image timing; this short clip loops until the next item is mounted.
     */
    fun playImageAsVideoVariantFromFile(file: java.io.File, original: java.io.File?, fitMode: String?, onFallback: () -> Unit): Boolean {
        if (!nativeEligible(fisheye = false, audio = false)) return false
        setItemFit(fitMode)
        /*
         * ONE mount path: mountVideo tears down a fisheye player, resets the stall clock and claims a
         * parked preload exactly as for any clip (the copy of that logic here skipped all three).
         * The cover is the image itself at UI size, only when the outgoing item is on the native plane
         * (nothing to grab there); from an image the ImageView already shows the right pixels.
         */
        /*
         * Image clip to image clip on a decoder sized for all of them: the decoder is kept, and the
         * plane shows the outgoing image at full resolution until the incoming one renders. The
         * UI-size still on top would only be a visible drop in resolution between the two (#904).
         */
        val holdPlane = StillClip.holdPlaneOnSwitch(
            outgoingIsImageClip = currentType == MediaType.VIDEO && imageAsVideoActive,
            onNativePlane = nativePlayerView != null && playerView === nativePlayerView,
            decoderSizedForImageClips = exoPlayer?.decoderSizedForImageClips() == true,
        )
        val still = if (!holdPlane && currentType == MediaType.VIDEO && !audioOnly && original != null)
            decodeBox().let { (w, h) -> ImageLoader.decodeFile(original, w, h) } else null
        if (holdPlane) Log.i("MediaPlayerManager", "Image clip switch: holding the video plane (decoder kept)")
        mountVideo(file, muted = true, imageAsVideo = true, imageStill = still, onImageFallback = onFallback, holdPlane = holdPlane)
        return true
    }

    // #129: live per-item mute. Applies a dashboard mute toggle to the CURRENTLY playing
    // item in real time (decoupled from a playlist reload). Native video -> ExoPlayer
    // volume; YouTube -> the IFrame API mute()/unMute() bridge (setYoutubeMuted), which
    // previously this method ignored so YouTube could never be un/muted live. Images/
    // widgets are silent. Persistence across the next play comes from the playlist
    // payload's per-item `muted` (honored in playVideo/playYoutube). Main thread only.
    // The toggle changes only the item's OWN mute; wall/trigger/talk still hold (effectiveMuted).
    fun setVideoMuted(muted: Boolean) {
        itemMuted = muted
        if (currentType == MediaType.WIDGET) widgetMuted = muted   // the queue chime (QueueChimeBridge)
        when (currentType) {
            // #129: YouTube was a no-op here once; it goes through the same derivation now.
            MediaType.VIDEO, MediaType.YOUTUBE, MediaType.LIVE_INPUT -> applyEffectiveMute()
            else -> {}
        }
    }

    // ---- Video-wall (wall:sync) accessors. All must be called on the main thread. ----

    /** Current video position in ms (0 when no video). */
    fun currentPositionMs(): Long = exoPlayer?.currentPosition ?: 0L

    /** Video duration in ms, or -1 when unknown/unprepared. */
    fun durationMs(): Long {
        val d = exoPlayer?.duration ?: C.TIME_UNSET
        return if (d == C.TIME_UNSET) -1L else d
    }

    /** Exact (frame-accurate) seek for the follower drift controller's hard-seek path. */
    fun seekExact(positionMs: Long) {
        exoPlayer?.apply {
            setSeekParameters(SeekParameters.EXACT)
            seekTo(positionMs)
        }
    }

    /** Playback rate — followers nudge ±3% to converge on the leader's clock. */
    fun setSpeed(rate: Float) { exoPlayer?.setPlaybackSpeed(rate) }

    /**
     * Wall follower mute. Persists across item switches (the leader's sync can move a
     * follower to an unmuted item, and N copies of the same audio out of phase flange),
     * and enforces the mute on whatever is playing right now.
     */
    fun setWallMute(mute: Boolean) {
        wallMute = mute
        applyEffectiveMute()
    }

    /**
     * Silence the BASE playlist while a trigger overlay covers the screen, and restore it after.
     *
     * ⚠️ Restoring re-derives from the flags rather than forcing 1f: an item an operator muted, or
     * a wall follower, must stay silent when the alarm clears. Forcing full volume here would be a
     * fifth rule that immediately disagreed with the four already in force.
     */
    fun setTriggerMute(mute: Boolean) {
        if (triggerMute == mute) return
        triggerMute = mute
        applyEffectiveMute()
    }

    /**
     * #talk: duck the content while a voice call / PA announcement is active on this device, so the
     * announcement is heard. Mutes the base video + YouTube (and pauses the video for a visible cue),
     * restoring on clear. A separate flag from triggerMute so the two never clobber each other. The
     * talk audio itself plays through the WebRTC AudioTrack (a different stream), untouched by this.
     */
    private var talkMute = false
    private var talkPausedByUs = false
    /**
     * May anything on this screen make a sound right now, apart from each item's own mute: not a wall
     * follower, no trigger alarm covering the screen, no talk/PA call. The queue chime asks this
     * (in a zone too, through ZoneManager.mayBeHeard).
     */
    fun mayBeHeard(): Boolean = !(wallMute || triggerMute || talkMute)

    fun setTalkMute(mute: Boolean) {
        if (talkMute == mute) return
        talkMute = mute
        applyEffectiveMute()
        // Pause the video for a clear "announcement in progress" cue; only resume what WE paused, so
        // a player parked for another reason (group-sync buffering) is left alone.
        try {
            val p = exoPlayer ?: return
            if (mute) { if (p.playWhenReady) { p.playWhenReady = false; talkPausedByUs = true } }
            else if (talkPausedByUs) { p.playWhenReady = true; talkPausedByUs = false }
        } catch (_: Throwable) {}
    }

    /**
     * Loop the current video for wall followers so they never freeze on the last frame
     * if the leader's next index sync is slightly late; the leader plays through normally.
     */
    fun setVideoLooping(loop: Boolean) {
        videoLooping = loop
        // A still on the video plane always loops: the playlist owns its timing, not the clip's 60 s.
        exoPlayer?.repeatMode = if (loop || imageAsVideoActive) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
        preloadPlayer?.repeatMode = if (loop) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_OFF
    }

    /**
     * 3.0 TV-safe video: turn the video view back by [deg] (90 / 270) inside the rotated stage, so a
     * file the operator already turned for portrait screens fills the physical [screenW]x[screenH]
     * panel upright instead of being turned a second time. 0 restores the normal full-stage view.
     * The view is sized to the SCREEN and centred on the stage (which is [screenH]x[screenW] when
     * swapped); rotating about its own centre then cancels the stage's turn exactly.
     */
    fun setVideoCounterTurn(deg: Float, screenW: Int, screenH: Int) {
        // Always the texture view: a counter-turned clip never goes to the native plane (a
        // SurfaceView ignores the rotation), see NativeVideoPlane.
        counterTurnDeg = deg
        val v = texturePlayerView
        val lp = v.layoutParams ?: return
        if (deg == 0f) {
            if (v.rotation == 0f && lp.width == android.view.ViewGroup.LayoutParams.MATCH_PARENT) return
            lp.width = android.view.ViewGroup.LayoutParams.MATCH_PARENT
            lp.height = android.view.ViewGroup.LayoutParams.MATCH_PARENT
            v.layoutParams = lp
            v.rotation = 0f
            v.translationX = 0f
            v.translationY = 0f
            return
        }
        lp.width = screenW
        lp.height = screenH
        v.layoutParams = lp
        v.translationX = (screenH - screenW) / 2f
        v.translationY = (screenW - screenH) / 2f
        v.rotation = -deg
    }

    /**
     * In wall mode the content fills its slice (object-fit:fill parity with the web/Tizen
     * players); restore the default fit on exit.
     */
    fun setWallMode(enabled: Boolean) {
        wallMode = enabled
        itemFit = null              // a wall / group change starts from the default fit
        applyVideoFit()
        shownImageFit = FullScreenFit.effective(null, enabled)
        imageView.scaleType = scaleTypeFor(shownImageFit)
    }

    /*
     * #769 — the playlist item's fit_mode for full-screen playback (Fit / Fill / Stretch). Call it
     * before showing each full-screen image or video. Video takes it now (the player view is
     * re-mounted for every clip); an image takes it at mountImageBitmap. A wall still fills.
     */
    private var wallMode = false
    private var itemFit: String? = null
    private var shownImageFit = FullScreenFit.CONTAIN
    // #1240: the fit the clip on screen was mounted with (its TextureView has that shape).
    private var shownVideoFit = FullScreenFit.CONTAIN

    fun setItemFit(fitMode: String?) {
        itemFit = fitMode
        applyVideoFit()
    }

    private fun applyVideoFit() {
        playerView.resizeMode = when (FullScreenFit.effective(itemFit, wallMode)) {
            FullScreenFit.FILL -> AspectRatioFrameLayout.RESIZE_MODE_FILL
            FullScreenFit.COVER -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            else -> AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
    }

    private fun scaleTypeFor(fit: String): ImageView.ScaleType = when (fit) {
        FullScreenFit.FILL -> ImageView.ScaleType.FIT_XY
        FullScreenFit.COVER -> ImageView.ScaleType.CENTER_CROP
        else -> ImageView.ScaleType.FIT_CENTER
    }
}
