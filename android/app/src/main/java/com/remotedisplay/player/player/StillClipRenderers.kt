package com.remotedisplay.player.player

import android.content.Context
import android.os.Handler
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.video.MediaCodecVideoRenderer
import androidx.media3.exoplayer.video.VideoRendererEventListener
import kotlin.math.max

/*
 * ONE DECODER FOR EVERY IMAGE CLIP (#904).
 *
 * An image shown through the native video plane is a looping H.264 clip the server made from it
 * (server/lib/still-video). Going from one image to the next, ExoPlayer keeps its decoder and asks
 * whether the next clip fits it. It sizes that decoder for the FIRST clip only: its exact width
 * and height, and an input buffer 1.5x that clip's largest frame. The next image is often a
 * different shape (a 3:2 photo is 3240x2160, a 16:9 one 3840x2160) or has more detail (a bigger
 * frame), so the decoder was released and a new 4K one created at most switches: a gap the cover
 * still has to hide, and the moment some TV SoCs fail (#333).
 *
 * So a decoder made for an image clip is sized for the largest one there can be: 3840x2160 (the
 * box the server fits every clip into) with the input buffer ExoPlayer would give a 4K stream (the
 * server keeps every frame within it, see intraBudget in convert.js). Every later image clip then
 * reuses it; clips of the same size even keep it without reconfiguring, since the server writes
 * the same SPS and PPS for them. Only when the decoder can adapt (adaptive playback) and is rated
 * for 4K: otherwise ExoPlayer's own sizing stands, exactly as before.
 */
object StillClip {
    const val MAX_WIDTH = 3840
    const val MAX_HEIGHT = 2160

    /**
     * An image clip: H.264 Constrained Baseline (codecs avc1.42C0xx, which no camera or editor
     * writes for real video) at one frame per second, as the server's still encoder makes it.
     */
    fun isStillClip(mimeType: String?, codecs: String?, frameRate: Float): Boolean =
        mimeType == MimeTypes.VIDEO_H264 &&
            codecs != null && codecs.startsWith("avc1.42C0", ignoreCase = true) &&
            frameRate > 0.5f && frameRate < 1.5f

    /**
     * Whether a switch from one image clip to the next can skip the cover still and let the video
     * plane keep showing the outgoing image until the incoming one renders. Only when the decoder
     * will be kept: the outgoing item is an image clip on the native plane and the player's decoder
     * is the one sized for every image clip. Then the plane holds a full-resolution picture
     * throughout, and covering it with the UI-size still is a visible drop in resolution. Anything
     * else may get a new decoder, and the plane can show black meanwhile, so it keeps the cover.
     */
    fun holdPlaneOnSwitch(outgoingIsImageClip: Boolean, onNativePlane: Boolean, decoderSizedForImageClips: Boolean): Boolean =
        outgoingIsImageClip && onNativePlane && decoderSizedForImageClips

    /** The input buffer media3 gives an H.264 stream of this size: half the raw 16-aligned picture. */
    fun h264MaxInputSize(width: Int, height: Int): Int =
        ((width + 15) / 16) * ((height + 15) / 16) * 16 * 16 * 3 / 4
}

@OptIn(UnstableApi::class)
class StillClipVideoRenderer(
    context: Context,
    codecAdapterFactory: MediaCodecAdapter.Factory,
    mediaCodecSelector: MediaCodecSelector,
    allowedJoiningTimeMs: Long,
    enableDecoderFallback: Boolean,
    eventHandler: Handler?,
    eventListener: VideoRendererEventListener?,
    maxDroppedFramesToNotify: Int,
) : MediaCodecVideoRenderer(
    context, codecAdapterFactory, mediaCodecSelector, allowedJoiningTimeMs, enableDecoderFallback,
    eventHandler, eventListener, maxDroppedFramesToNotify,
) {
    /**
     * True while the decoder that exists now was sized for every image clip, so the next image clip
     * will keep it. Written on the playback thread, read on the main thread.
     */
    @Volatile var decoderSizedForImageClips = false
        private set
    private var configuringForImageClips = false

    override fun getCodecMaxValues(codecInfo: MediaCodecInfo, format: Format, streamFormats: Array<Format>): CodecMaxValues {
        val base = super.getCodecMaxValues(codecInfo, format, streamFormats)
        configuringForImageClips = false
        if (!StillClip.isStillClip(format.sampleMimeType, format.codecs, format.frameRate)) return base
        // A decoder that cannot change size mid-stream cannot be reused across shapes anyway.
        if (!codecInfo.adaptive) return base
        if (!codecInfo.isVideoSizeAndRateSupportedV21(StillClip.MAX_WIDTH, StillClip.MAX_HEIGHT, format.frameRate.toDouble())) return base
        configuringForImageClips = true
        return CodecMaxValues(
            max(base.width, StillClip.MAX_WIDTH),
            max(base.height, StillClip.MAX_HEIGHT),
            max(base.inputSize, StillClip.h264MaxInputSize(StillClip.MAX_WIDTH, StillClip.MAX_HEIGHT)),
        )
    }

    // The flag follows the decoder that actually exists: set once it is created with the sizes
    // above, cleared when it is released (stop, an error, or a format it cannot take).
    override fun onCodecInitialized(
        name: String, configuration: MediaCodecAdapter.Configuration, initializedTimestampMs: Long, initializationDurationMs: Long,
    ) {
        super.onCodecInitialized(name, configuration, initializedTimestampMs, initializationDurationMs)
        decoderSizedForImageClips = configuringForImageClips
    }

    override fun onCodecReleased(name: String) {
        decoderSizedForImageClips = false
        super.onCodecReleased(name)
    }
}

/** The image-clip renderer of each player built by [buildStillClipAwarePlayer]. */
private val stillClipRenderers = java.util.WeakHashMap<ExoPlayer, StillClipVideoRenderer>()

/** True when this player's current decoder is the one sized for every image clip. Main thread. */
fun ExoPlayer.decoderSizedForImageClips(): Boolean =
    synchronized(stillClipRenderers) { stillClipRenderers[this] }?.decoderSizedForImageClips == true

/** ExoPlayer's default renderers, with the video one able to keep its decoder across image clips. */
@OptIn(UnstableApi::class)
class StillClipRenderersFactory(context: Context) : DefaultRenderersFactory(context) {
    /** The renderer built for the player, once ExoPlayer.Builder.build() has asked for it. */
    var videoRenderer: StillClipVideoRenderer? = null
        private set

    override fun buildVideoRenderers(
        context: Context,
        extensionRendererMode: Int,
        mediaCodecSelector: MediaCodecSelector,
        enableDecoderFallback: Boolean,
        eventHandler: Handler,
        eventListener: VideoRendererEventListener,
        allowedVideoJoiningTimeMs: Long,
        out: ArrayList<Renderer>,
    ) {
        val start = out.size
        super.buildVideoRenderers(
            context, extensionRendererMode, mediaCodecSelector, enableDecoderFallback, eventHandler,
            eventListener, allowedVideoJoiningTimeMs, out,
        )
        // Swap only the MediaCodec renderer; any extension renderer the default added stays.
        val i = (start until out.size).firstOrNull { out[it].javaClass == MediaCodecVideoRenderer::class.java } ?: return
        out[i] = StillClipVideoRenderer(
            context, codecAdapterFactory, mediaCodecSelector, allowedVideoJoiningTimeMs, enableDecoderFallback,
            eventHandler, eventListener, MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY,
        ).also { videoRenderer = it }
    }
}

/** Log, for image clips only, whether the switch kept the decoder: the thing to check on a box. */
@OptIn(UnstableApi::class)
fun logStillClipDecoderReuse(format: Format, evaluation: DecoderReuseEvaluation?) {
    if (!StillClip.isStillClip(format.sampleMimeType, format.codecs, format.frameRate)) return
    val what = when {
        evaluation == null -> "new decoder"
        evaluation.result == DecoderReuseEvaluation.REUSE_RESULT_YES_WITHOUT_RECONFIGURATION -> "decoder kept"
        evaluation.result == DecoderReuseEvaluation.REUSE_RESULT_YES_WITH_RECONFIGURATION -> "decoder kept, reconfigured"
        evaluation.result == DecoderReuseEvaluation.REUSE_RESULT_YES_WITH_FLUSH -> "decoder kept, flushed"
        else -> "decoder replaced (discard reasons 0x${Integer.toHexString(evaluation.discardReasons)})"
    }
    Log.i("MediaPlayerManager", "Image clip ${format.width}x${format.height}: $what")
}

/** The player MediaPlayerManager plays everything on: default renderers plus the two above. */
@OptIn(UnstableApi::class)
fun buildStillClipAwarePlayer(context: Context): ExoPlayer {
    val factory = StillClipRenderersFactory(context)
    return ExoPlayer.Builder(context, factory).build().also { player ->
        factory.videoRenderer?.let { r -> synchronized(stillClipRenderers) { stillClipRenderers[player] = r } }
        player.addAnalyticsListener(object : AnalyticsListener {
            override fun onVideoInputFormatChanged(
                eventTime: AnalyticsListener.EventTime, format: Format, decoderReuseEvaluation: DecoderReuseEvaluation?,
            ) = logStillClipDecoderReuse(format, decoderReuseEvaluation)
        })
    }
}
