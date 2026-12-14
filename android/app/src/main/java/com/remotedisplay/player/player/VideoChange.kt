package com.remotedisplay.player.player

/*
 * #1240: how a full-screen change INTO a video is drawn. Pure, so VideoChangeTest covers it; the
 * wiring is MediaPlayerManager.playVideo / coverSwitchGap / runWipe.
 *
 * A GL wipe blends two still pictures: the outgoing frame and the incoming clip's first frame,
 * extracted from the file. So with a wipe the clip coming in stood still for the whole wipe and
 * only started once it ended ("the player pauses, runs the transition, then starts the video").
 * The default transition is a plain Crossfade, which needs no shader at all: the outgoing frame is
 * already held over the video view while the next clip loads (#298), so the clip starts playing
 * underneath and that still is faded out over it. The clip is moving for the whole fade.
 */
object VideoChange {
    /** The shader id of the default transition (shared/Transitions/Crossfade.glsl). */
    const val CROSSFADE = "Crossfade"

    /**
     * Whether [effect] plays as a fade of the held outgoing frame over the playing clip. Only a
     * plain Crossfade: one that dips to black on the way is a different picture, and keeps the wipe.
     */
    fun fadesLive(effect: TransitionEffect?): Boolean =
        effect != null && effect.shader == CROSSFADE && (effect.params["dipToBlack"] ?: 0f) <= 0.001f

    /**
     * The fit a grabbed frame of the OUTGOING clip is framed with again. The video TextureView has the
     * clip's own shape for contain (RESIZE_MODE_FIT) and for cover (RESIZE_MODE_ZOOM, where it is
     * larger than the screen and the screen crops it), and the screen's shape for fill. Its picture
     * therefore looks right only with the fit the clip was shown with. Framed as contain, a cover
     * clip got bars at the edges for the length of the change that it never had on screen.
     */
    fun outgoingFit(outgoingIsImage: Boolean, shownImageFit: String, shownVideoFit: String): String =
        FullScreenFit.normalize(if (outgoingIsImage) shownImageFit else shownVideoFit)

    /** Crossfade.glsl's easing at its default ease = 1: smoothstep, slow in and slow out. */
    fun ease(p: Float): Float {
        val t = if (p.isNaN()) 0f else p.coerceIn(0f, 1f)
        return t * t * (3f - 2f * t)
    }
}
