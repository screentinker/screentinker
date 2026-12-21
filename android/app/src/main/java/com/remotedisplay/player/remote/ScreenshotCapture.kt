package com.remotedisplay.player.remote

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Base64
import android.util.Log
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class ScreenshotCapture {

    private val mainHandler = Handler(Looper.getMainLooper())
    /*
     * Off-main-thread half of every capture: the PixelCopy callback and its timeout, compositing the
     * copied frame, and the JPEG encode. Everything PendingCopy holds is touched only on this thread.
     */
    private val workerThread = HandlerThread("ScreenshotWorker").apply { start() }
    private val worker = Handler(workerThread.looper)
    @Volatile private var released = false
    /*
     * Below API 34 only: where the blocking PixelCopy request runs (see requestSurfaceCopy), so a
     * copy that hangs holds up this thread and not [worker]. Started on first use.
     */
    private val copyHandlerLazy = lazy { Handler(HandlerThread("ScreenshotPixelCopy").apply { start() }.looper) }
    private val copyHandler by copyHandlerLazy
    /** A native-surface copy has been requested and PixelCopy has not called back yet. */
    private val copyInFlight = java.util.concurrent.atomic.AtomicBoolean(false)
    /** Scales the native-surface frame onto the capture (worker thread only). */
    private val framePaint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)

    /**
     * Capture the entire view hierarchy including video content, blocking the CALLING thread until
     * the image is encoded (at most 3 s). Meant for background callers (WebSocketService): on the
     * main thread it still works, but waits for the PixelCopy and the encode.
     */
    fun captureView(view: View, quality: Int = 40, surfaceView: (() -> SurfaceView?)? = null): String? {
        val latch = CountDownLatch(1)
        val result = java.util.concurrent.atomic.AtomicReference<String?>(null)
        captureViewAsync(view, quality, surfaceView) { result.set(it); latch.countDown() }
        try {
            latch.await(3, TimeUnit.SECONDS)
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
        }
        return result.get()
    }

    /**
     * Capture without blocking the main thread on the video frame. The view hierarchy is drawn on the
     * main thread (it must be); the native SurfaceView frame is read with PixelCopy and composited,
     * and the result encoded, on [worker]. [onResult] is called exactly once, usually on the worker
     * thread (or on the calling thread when the capture fails before reaching it).
     */
    private fun captureViewAsync(view: View, quality: Int, surfaceView: (() -> SurfaceView?)?, onResult: (String?) -> Unit) {
        if (released) { onResult(null); return }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            captureOnMainThread(view, quality, surfaceView, onResult)
        } else if (!mainHandler.post { captureOnMainThread(view, quality, surfaceView, onResult) }) {
            onResult(null)
        }
    }

    /**
     * Main-thread half: draws the view hierarchy + composites TextureView frames into the base bitmap.
     * With a native SurfaceView it starts a PixelCopy (non-blocking) and draws every view that sits
     * ABOVE the surface into a separate transparent overlay, so the worker can stack base → video
     * frame → overlay in the same order the screen shows them.
     */
    private fun captureOnMainThread(view: View, quality: Int, surfaceView: (() -> SurfaceView?)?, onResult: (String?) -> Unit) {
        var bitmap: Bitmap? = null
        var overlay: Bitmap? = null
        var pending: PendingCopy? = null
        try {
            val w = view.width
            val h = view.height
            if (w <= 0 || h <= 0) {
                Log.w("ScreenshotCapture", "View has no size: ${w}x${h}")
                onResult(null)
                return
            }

            /*
             * Draw straight at the size the image is sent at: encode() would scale anything wider
             * than ENCODE_MAX_WIDTH (after the upright turn) down to it anyway. A 1080p panel then
             * rasterizes a quarter of the pixels, and each bitmap is ~2 MB instead of ~8 MB. Every
             * draw below goes through this canvas scale, so positions stay in view coordinates.
             */
            val uprightW = if (uprightDeg % 180 != 0) h else w
            val scale = minOf(1f, ENCODE_MAX_WIDTH.toFloat() / uprightW)
            val bw = (w * scale).toInt().coerceAtLeast(1)
            val bh = (h * scale).toInt().coerceAtLeast(1)
            bitmap = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap).apply { scale(scale, scale) }

            // First draw the view hierarchy (gets UI elements, images, overlays)
            // Note: view.draw() renders TextureView areas as black since video
            // is in a separate hardware surface
            view.draw(canvas)

            /*
             * Native SurfaceView video (NativeVideoPlane): view.draw left a hole where it is, so read
             * it with PixelCopy, which completes on [worker]. Everything layered ABOVE it goes into a
             * transparent overlay, so the worker can stack base -> frame -> overlay in screen order.
             *
             * When the frame can't be read (surface hidden, API < 24, request refused; or later,
             * PixelCopy failing or timing out) the capture still goes out, with the video area
             * black, as before PixelCopy: a screenshot of everything else beats no screenshot.
             *
             * Not while another hardware surface is up: the #talk webcam (SurfaceViewRenderer,
             * media overlay) or a wipe (TransitionCompositor, z-on-top). PixelCopy of the content
             * surface can't see those and redrawAbove's view.draw leaves them blank, so the
             * screenshot would show the content frame where the screen shows the webcam or the wipe.
             * Black there is honest; the paused clip is not.
             */
            var top: Canvas = canvas
            val surface = surfaceView?.invoke()?.takeIf { it.isShown && it.width > 0 && it.height > 0 }
            if (surface != null && otherSurfaceShown(view, surface)) {
                Log.d("ScreenshotCapture", "Another hardware surface is up: native video left out")
            } else if (surface != null) {
                // Surface's own coords -> the scaled capture bitmap (the worker's canvas is unscaled).
                val surfaceToCapture = matrixTo(surface, view).apply { postScale(scale, scale) }
                pending = requestSurfaceCopy(surface, surfaceToCapture, quality, onResult)
                if (pending != null) {
                    overlay = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)   // transparent
                    top = Canvas(overlay).apply { scale(scale, scale) }
                    redrawAbove(surface, view, top)
                }
            }

            // Then composite TextureView content (video) ON TOP
            // This replaces the black areas where video should be
            val textureViews = mutableListOf<TextureView>()
            findAllTextureViews(view, textureViews)
            for (tv in textureViews) {
                // A share's frames are drawScreenShare's alone: it knows which tiles are on screen,
                // and a share hidden under a trigger (#845) sits in an INVISIBLE container whose
                // TextureViews are themselves still VISIBLE.
                if (tv is ShareVideoView) continue
                /*
                 * ⚠️ isShown, NOT visibility (#870). An image or the standby screen hides the video
                 * by setting its PlayerView container GONE; the TextureView inside it still reports
                 * VISIBLE and still holds the last decoded frame. Checking only the view's own flag
                 * pasted that stale frame over every capture, so the dashboard kept showing a video
                 * the screen had long stopped playing. isShown is false when any ancestor is hidden.
                 */
                if (!tv.isShown) {
                    Log.d("ScreenshotCapture", "Skipped hidden TextureView ${tv.width}x${tv.height}")
                    continue
                }
                if (tv.isAvailable) {
                    // At the capture's scale, not the view's full size: no point reading 8 MB
                    // to draw 2 MB. The preScale below maps it back onto the view either way.
                    val tvBitmap = tv.getBitmap((tv.width * scale).toInt().coerceAtLeast(1), (tv.height * scale).toInt().coerceAtLeast(1))
                    if (tvBitmap != null) {
                        // Place the frame through the SAME transform chain the hierarchy was drawn
                        // with, rather than an axis-aligned rect at getLocationInWindow().
                        //
                        // #236 gave a video-wall panel a mounting rotation, which puts a real
                        // rotation on an ancestor of this TextureView. An axis-aligned rect cannot
                        // express that, so the frame was pasted un-rotated at a position that fell
                        // outside the capture bitmap entirely — and what the dashboard received was
                        // the plain black that view.draw() leaves wherever a TextureView is, i.e. a
                        // panel that looks dead while it is happily playing. Verified on the
                        // emulator: at rotation 90 every remote screenshot of a video came back
                        // #010101 with zero variance, while rotation 0 was correct.
                        val m = matrixTo(tv, view)
                        // The surface bitmap is not required to match the view's size.
                        if (tvBitmap.width > 0 && tvBitmap.height > 0) {
                            m.preScale(tv.width.toFloat() / tvBitmap.width, tv.height.toFloat() / tvBitmap.height)
                        }
                        // A TextureView drawn after the native surface (e.g. a video layered over
                        // the full-screen clip) belongs in the overlay: in the base, the surface
                        // frame would be stacked over it.
                        val target = if (pending != null && surface != null && drawsAbove(tv, surface)) top else canvas
                        target.drawBitmap(tvBitmap, m, null)
                        tvBitmap.recycle()
                        Log.d("ScreenshotCapture", "Composited TextureView ${tv.width}x${tv.height} via $m")
                    }
                }
            }

            /*
             * The screen's HDMI input (player/LiveInput.kt) is a hardware video plane that nothing
             * can read — view.draw() leaves black where its TvView sits, and every system capture
             * fails outright while one is up. So paint a card in exactly its place, through the
             * same transform as the frames above. Everything AROUND it — the ads and the banner in
             * a zone layout, and any letterboxing beside them — is real, which is the whole point
             * of the dashboard screenshot.
             */
            val liveInputs = mutableListOf<View>()
            findAllTvViews(view, liveInputs)
            for (tv in liveInputs) {
                if (tv.visibility != View.VISIBLE || tv.width <= 0 || tv.height <= 0) continue
                top.save()
                top.concat(matrixTo(tv, view))
                drawLiveInputCard(top, tv.width.toFloat(), tv.height.toFloat())
                top.restore()
                // The card went on top of everything, but a zone layered ABOVE the input — a
                // channel logo, a lower-third — must stay above it in the screenshot too, as it is
                // on the screen. Redraw every view that comes after the input's branch in its
                // container (z_index order: ZoneManager.addZoneView).
                redrawAbove(tv, view, top)
            }

            drawScreenShare(view, top, scale)

            Log.i("ScreenshotCapture", "Composite capture: ${w}x${h}, ${textureViews.size} TextureView(s), ${liveInputs.size} live input(s)${if (pending != null) ", native surface pending" else ""}")
            val base: Bitmap = bitmap
            val above = overlay
            val copy = pending
            // Ownership moves to the worker from here: the catch below must not touch these.
            bitmap = null; overlay = null; pending = null
            if (copy != null && above != null) {
                if (!worker.post { copy.onOverlay(base, above) }) {
                    base.recycle(); above.recycle()
                    onResult(null)
                }
            } else if (!worker.post { onResult(encodeOrNull(base, quality)) }) {
                base.recycle()
                onResult(null)
            }
        } catch (e: Exception) {
            Log.e("ScreenshotCapture", "Capture failed: ${e.message}", e)
            bitmap?.recycle()
            overlay?.recycle()
            val copy = pending
            // A started copy owns onResult: it reports the failure once, on the worker.
            if (copy == null || !worker.post { copy.abort() }) onResult(null)
        }
    }

    /**
     * Start a PixelCopy of [surfaceView] into a fresh bitmap, delivered on [worker]. Returns null when
     * there is nothing to copy (API < 24, no valid surface) or an earlier copy is still in flight; a
     * request that fails later, or throws, reaches PendingCopy as a failed copy. Either way the
     * capture goes out without the video.
     *
     * ⚠️ Before API 34, PixelCopy.request is NOT asynchronous: it copies on the CALLING thread
     * ("TODO: Make this actually async" in the framework) and only posts the result to the handler.
     * Called from the main thread there, it froze the UI for the whole copy (25 to 850 ms on a 4K
     * box) on every capture. So below 34 the request runs on [copyHandler]'s own thread. Not on
     * [worker]: every capture posts its compose or encode there, so one copy that never returned
     * (a broken GPU or HWC driver) would hold up every later screenshot until the app restarted.
     * API 34+ copies asynchronously and is requested here directly.
     *
     * [copyInFlight]: while a copy has not called back, the next capture skips the video rather than
     * queue another copy (and another frame bitmap) behind one that may never finish.
     */
    private fun requestSurfaceCopy(
        surfaceView: SurfaceView, surfaceToCapture: android.graphics.Matrix, quality: Int, onResult: (String?) -> Unit,
    ): PendingCopy? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N || !surfaceView.holder.surface.isValid) return null
        if (!copyInFlight.compareAndSet(false, true)) {
            Log.w("ScreenshotCapture", "Previous SurfaceView PixelCopy still in flight: capturing without the video")
            return null
        }
        val copyWidth = minOf(surfaceView.width, ENCODE_MAX_WIDTH)
        val copyHeight = (surfaceView.height.toDouble() * copyWidth / surfaceView.width).toInt().coerceAtLeast(1)
        val frame = Bitmap.createBitmap(copyWidth, copyHeight, Bitmap.Config.ARGB_8888)
        val pending = PendingCopy(frame, surfaceToCapture, surfaceView.width, surfaceView.height, quality, onResult)
        val request = Runnable {
            try {
                PixelCopy.request(surfaceView, frame, { r -> pending.onCopied(r) }, worker)
            } catch (e: Exception) {
                Log.w("ScreenshotCapture", "SurfaceView PixelCopy request failed: ${e.message}")
                // PendingCopy's state is the worker's alone; the frame was never handed over.
                if (!worker.post { pending.onCopied(PixelCopy.ERROR_UNKNOWN) }) {
                    frame.recycle()
                    copyInFlight.set(false)
                }
            }
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            if (!copyHandler.post(request)) {
                frame.recycle()
                copyInFlight.set(false)
                return null
            }
        } else {
            request.run()
        }
        worker.postDelayed(pending.timeout, PIXEL_COPY_TIMEOUT_MS)
        return pending
    }

    /**
     * One capture waiting on two things (the PixelCopy outcome, and the main thread's base and
     * overlay) that may arrive in either order. Every method runs on [worker], so no locking: whichever
     * arrives second composites and encodes. [done] makes [onResult] fire exactly once, and makes a
     * late arrival recycle its own bitmaps instead.
     *
     * A copy that fails or times out does not fail the capture: it goes out without the frame (the
     * video area black). [frame] is only recycled once PixelCopy is finished with it: after a
     * timeout the copy may still be writing into it, so the late [onCopied] recycles it then.
     */
    private inner class PendingCopy(
        private val frame: Bitmap,
        /** The surface's own coordinates -> the capture bitmap's. */
        private val surfaceToCapture: android.graphics.Matrix,
        private val surfaceWidth: Int,
        private val surfaceHeight: Int,
        private val quality: Int,
        private val onResult: (String?) -> Unit,
    ) {
        /** null: PixelCopy not finished. true: [frame] holds the video. false: no frame to draw. */
        private var copied: Boolean? = null
        private var base: Bitmap? = null
        private var overlay: Bitmap? = null
        private var done = false

        val timeout = Runnable {
            if (!done && copied == null) {
                Log.w("ScreenshotCapture", "SurfaceView PixelCopy timed out: capturing without the video")
                copied = false   // frame still PixelCopy's; the late onCopied recycles it
                compose()
            }
        }

        fun onCopied(result: Int) {
            copyInFlight.set(false)   // PixelCopy is done with this request, however it ended
            // Already finished, or given up on by the timeout: the frame is ours to free now.
            if (done || copied == false) { frame.recycle(); return }
            if (result == PixelCopy.SUCCESS) {
                copied = true
            } else {
                Log.w("ScreenshotCapture", "SurfaceView PixelCopy failed ($result): capturing without the video")
                copied = false
                frame.recycle()
            }
            compose()
        }

        fun onOverlay(base: Bitmap, overlay: Bitmap) {
            if (done) { base.recycle(); overlay.recycle(); return }
            this.base = base; this.overlay = overlay
            compose()
        }

        /** The main-thread half failed after the copy was requested: no capture at all. */
        fun abort() {
            if (done) return
            finish()
            if (copied == true) frame.recycle()   // null: PixelCopy still owns it; false: already freed
            base?.recycle(); overlay?.recycle()
            base = null; overlay = null
            onResult(null)
        }

        private fun compose() {
            if (done) return
            val b = base ?: return
            val o = overlay ?: return
            val withFrame = copied ?: return
            finish()
            val result = try {
                // ⚠️ A plain local, not Canvas(b).apply {}: inside apply, `matrix` meant the CANVAS's
                // own (identity) matrix, which once made the concat a silent no-op and drew the
                // frame at 2x, so only its top-left quarter showed.
                val canvas = Canvas(b)
                if (withFrame) {
                    canvas.save()
                    canvas.concat(surfaceToCapture)
                    // The whole copy over the surface's own bounds; the concat takes it to the capture.
                    canvas.drawBitmap(frame, null, android.graphics.RectF(0f, 0f, surfaceWidth.toFloat(), surfaceHeight.toFloat()), framePaint)
                    canvas.restore()
                }
                canvas.drawBitmap(o, 0f, 0f, null)
                encodeOrNull(b, quality)   // recycles b
            } catch (e: Exception) {
                Log.e("ScreenshotCapture", "Compose failed: ${e.message}", e)
                b.recycle()
                null
            } finally {
                if (withFrame) frame.recycle()
                o.recycle()
                base = null; overlay = null
            }
            onResult(result)
        }

        private fun finish() {
            done = true
            worker.removeCallbacks(timeout)
        }
    }

    private fun encodeOrNull(bitmap: Bitmap, quality: Int): String? = try {
        encode(bitmap, quality)
    } catch (e: Exception) {
        Log.e("ScreenshotCapture", "Encode failed: ${e.message}", e)
        null
    }

    fun release() {
        released = true
        workerThread.quitSafely()
        if (copyHandlerLazy.isInitialized()) copyHandler.looper.quitSafely()
    }

    companion object {
        /**
         * Degrees every outgoing screenshot is turned so the dashboard sees the native-landscape
         * framebuffer it models (TransitionGeometry.screenshotUprightDeg). 0 on every landscape
         * panel. MainActivity.applyOrientation owns it; the three capture paths (view-draw,
         * MediaProjection, accessibility) all encode through [encode], so it is applied once, here.
         */
        @Volatile var uprightDeg: Int = 0

        /** Widest image sent (after the upright turn). The view capture draws at this size directly. */
        const val ENCODE_MAX_WIDTH = 960

        /**
         * How long a capture waits for the native SurfaceView frame. Off the main thread, so cheap.
         * A 4K box's PixelCopy of the native plane was measured at ~500 ms, so 500 dropped the video
         * from about every other capture; the blocking caller's own limit is 3 s.
         */
        private const val PIXEL_COPY_TIMEOUT_MS = 1_500L

        // Downscale to max width 960 + JPEG + base64. Shared by the view-capture path, the
        // MediaProjection path (ScreenCaptureService) and the #161 accessibility full-screen path
        // (PowerAccessibilityService.takeScreenshot). Recycles inputs.
        fun encode(bitmap: Bitmap, quality: Int): String {
            val deg = uprightDeg
            val upright = if (deg == 0) bitmap else {
                val m = android.graphics.Matrix().apply { postRotate(deg.toFloat()) }
                val r = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, m, true)
                if (r !== bitmap) bitmap.recycle()
                r
            }
            val toEncode = if (upright.width > ENCODE_MAX_WIDTH) {
                val scale = ENCODE_MAX_WIDTH.toFloat() / upright.width
                val h = (upright.height * scale).toInt()
                val scaled = Bitmap.createScaledBitmap(upright, ENCODE_MAX_WIDTH, h, true)
                if (scaled !== upright) upright.recycle()
                scaled
            } else {
                upright
            }
            val stream = ByteArrayOutputStream()
            toEncode.compress(Bitmap.CompressFormat.JPEG, quality, stream)
            val w = toEncode.width
            val h = toEncode.height
            toEncode.recycle()
            val result = Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP)
            Log.i("ScreenshotCapture", "Encoded ${w}x${h}, size=${result.length} chars")
            return result
        }
    }

    /**
     * The matrix mapping [view]'s own coordinates into [ancestor]'s, by walking up the parent chain
     * and concatenating each step the way the framework does when it draws a child: the child's own
     * matrix (rotation/scale/translation about its pivot) followed by its layout offset.
     *
     * Stops at [ancestor], or at the top of the View chain if it is never reached — a partial chain
     * still places the frame better than ignoring the transform completely.
     */
    private fun matrixTo(view: View, ancestor: View): android.graphics.Matrix {
        val out = android.graphics.Matrix()
        var v: View = view
        while (true) {
            val local = android.graphics.Matrix(v.matrix)     // translationX/Y + rotation about pivot
            local.postTranslate(v.left.toFloat(), v.top.toFloat())
            out.postConcat(local)                             // out = local * out  (child-first)
            val parent = v.parent
            if (parent !is View || parent === ancestor) break
            v = parent
        }
        return out
    }

    /** Any shown SurfaceView under [root] other than [except]: a hardware layer PixelCopy of [except] can't see. */
    private fun otherSurfaceShown(root: View, except: SurfaceView): Boolean {
        if (root is SurfaceView) return root !== except && root.isShown
        if (root is ViewGroup) for (i in 0 until root.childCount) if (otherSurfaceShown(root.getChildAt(i), except)) return true
        return false
    }

    /**
     * Whether [a] is drawn after [b]: at their lowest common ancestor, [a]'s branch comes later in
     * child order. The same ordering redrawAbove uses (child order, not Z/elevation).
     */
    private fun drawsAbove(a: View, b: View): Boolean {
        val chainB = generateSequence(b) { it.parent as? View }.toList()
        var child: View = a
        var parent = a.parent as? ViewGroup
        while (parent != null) {
            val i = chainB.indexOf(parent)
            if (i > 0) return parent.indexOfChild(child) > parent.indexOfChild(chainB[i - 1])
            child = parent
            parent = parent.parent as? ViewGroup
        }
        return false
    }

    private fun redrawAbove(target: View, root: View, canvas: Canvas) {
        var child: View = target
        while (true) {
            val parent = child.parent as? ViewGroup ?: return
            for (i in parent.indexOfChild(child) + 1 until parent.childCount) {
                val sib = parent.getChildAt(i)
                if (sib.visibility != View.VISIBLE || sib.width <= 0 || sib.height <= 0) continue
                canvas.save()
                canvas.concat(matrixTo(sib, root))
                sib.draw(canvas)
                canvas.restore()
            }
            if (parent === root) return
            child = parent
        }
    }

    private fun findAllTvViews(view: View, result: MutableList<View>) {
        if (view is android.media.tv.TvView) { result.add(view); return }
        if (view is ViewGroup) for (i in 0 until view.childCount) findAllTvViews(view.getChildAt(i), result)
    }

    private fun drawLiveInputCard(canvas: Canvas, w: Float, h: Float) {
        val bg = android.graphics.Paint().apply { color = android.graphics.Color.rgb(17, 17, 17) }
        canvas.drawRect(0f, 0f, w, h, bg)
        val edge = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            style = android.graphics.Paint.Style.STROKE; strokeWidth = maxOf(2f, minOf(w, h) / 200f)
            color = android.graphics.Color.rgb(70, 70, 70)
        }
        canvas.drawRect(0f, 0f, w, h, edge)
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = android.graphics.Color.rgb(221, 221, 221); textAlign = android.graphics.Paint.Align.CENTER
            isFakeBoldText = true; textSize = minOf(w / 14f, h / 6f)
        }
        canvas.drawText("Live HDMI input", w / 2f, h / 2f, p)
        p.isFakeBoldText = false; p.textSize *= 0.5f; p.color = android.graphics.Color.rgb(150, 150, 150)
        canvas.drawText("${w.toInt()}\u00d7${h.toInt()} \u00b7 can\u2019t be captured", w / 2f, h / 2f + p.textSize * 2f, p)
    }

    /*
     * 3.0 screen share: while a share is up the screen IS the share (ScreenShareOverlay), the same
     * rule as the web player's drawScreenShare. The TextureView pass above pasted the PAUSED content
     * video over the overlay's black, and the shares' own frames over their badges, so draw the
     * overlay again on top: its black + every visible tile's "Connecting to …"/badge, then each
     * visible tile's shared frame where it sits (several presenters: up to a 2x2 grid) with that
     * tile's badge back over it, then the views above the overlay (the compact meeting-room code).
     * Hidden tiles (another share spotlighted) are INVISIBLE, so neither pass draws them.
     */
    private fun drawScreenShare(root: View, canvas: Canvas, scale: Float) {
        val overlay = root.findViewWithTag<View>(ScreenShareOverlay.TAG) ?: return
        if (overlay.visibility != View.VISIBLE || overlay.width <= 0 || overlay.height <= 0) return
        canvas.save()
        canvas.concat(matrixTo(overlay, root))
        overlay.draw(canvas)
        canvas.restore()
        val group = overlay as? ViewGroup
        for (i in 0 until (group?.childCount ?: 0)) {
            val tile = group!!.getChildAt(i) as? ViewGroup ?: continue
            if (tile.visibility != View.VISIBLE || tile.width <= 0 || tile.height <= 0) continue
            val idx = (0 until tile.childCount).firstOrNull { tile.getChildAt(it) is ShareVideoView } ?: continue
            val sv = tile.getChildAt(idx) as ShareVideoView
            if (!sv.isAvailable || sv.visibility != View.VISIBLE) continue
            val bmp = sv.getBitmap((sv.width * scale).toInt().coerceAtLeast(1), (sv.height * scale).toInt().coerceAtLeast(1)) ?: continue
            val m = matrixTo(sv, root)
            if (bmp.width > 0 && bmp.height > 0) m.preScale(sv.width.toFloat() / bmp.width, sv.height.toFloat() / bmp.height)
            canvas.drawBitmap(bmp, m, null)
            bmp.recycle()
            // This tile's badge (and anything else layered above its video) back over the frame.
            for (k in idx + 1 until tile.childCount) {
                val c = tile.getChildAt(k)
                if (c.visibility != View.VISIBLE || c.width <= 0 || c.height <= 0) continue
                canvas.save()
                canvas.concat(matrixTo(c, root))
                c.draw(canvas)
                canvas.restore()
            }
        }
        redrawAbove(overlay, root, canvas)   // anything layered above the overlay
    }

    private fun findAllTextureViews(view: View, result: MutableList<TextureView>) {
        if (view is TextureView) {
            result.add(view)
            return
        }
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                findAllTextureViews(view.getChildAt(i), result)
            }
        }
    }
}
