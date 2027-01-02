package com.remotedisplay.player.player

import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

data class PlaylistItem(
    val assignmentId: Int,
    val contentId: String,
    val filename: String,
    val mimeType: String,
    val filepath: String,
    val durationSec: Int,
    val fileSize: Long,
    val sortOrder: Int,
    val enabled: Boolean = true,
    val remoteUrl: String? = null,
    val muted: Boolean = false,
    val widgetId: String? = null,
    // Changes whenever the widget is edited. Carried into the render URL so an edited widget gets
    // a URL the player has not seen, which is what defeats the deliberate same-URL WebView reuse.
    val widgetRev: Long = 0L,
    // A meeting-room display's panel capability (server lib/rooms/service.js panelToken): lets the
    // page book the room. Carried in the render URL's FRAGMENT, which never reaches a server log.
    val widgetPanel: String = "",
    // Bumped by the server when an asset's BYTES change under a stable content id (the dashboard's
    // "replace file"). The cache is keyed on it: without one, a replaced asset would keep playing
    // the copy already on disk forever, because nothing about the id or the URL would differ.
    val contentRev: Long = 0L,
    val widgetType: String? = null,
    // The server's word that this widget's render page needs nothing but itself, its fonts and its
    // widget_media (server lib/widget-offline.js), so a held copy may play offline (OfflineGate.holdsPage).
    val widgetOffline: Boolean = false,
    // The widget's config JSON (as the server sends it: a string). Read for interactive webpage
    // items (#473, kiosk/KioskLogic.kt); every other widget renders from the server's render page.
    val widgetConfig: String? = null,
    val schedules: List<ScheduleEval.Block> = emptyList(),
    // Inclusive local play window (YYYY-MM-DDTHH:MM). Null = unbounded on that side.
    val playFrom: String? = null,
    val playUntil: String? = null,
    val logPlay: Boolean = true,
    val fitMode: String? = null,
    // Data-source "skip unless a field matches" condition + the resolved value bag (_ds) the server
    // attached for its slug. Fails open when the bag is missing. See ScheduleEval.conditionOk.
    val playWhen: ScheduleEval.Condition? = null,
    val dataBag: JSONObject? = null,
    val tags: List<String> = emptyList(),
    val meta: JSONObject? = null,
    val weight: Int = 1,
    // #624: YouTube only — move on when the video ends (PlayToEnd). The server sends it only when set.
    val playToEnd: Boolean = false,
    // #660: draw this widget or bundle see-through (WidgetUrls.transparentParam). Sent only when set.
    val transparentBg: Boolean = false,
    // 3.0 TV-safe video: the operator marked this file "already rotated for portrait screens", so a
    // portrait screen plays it as-is (MainActivity turns the video view back). Sent only when set.
    val videoPrerotated: Boolean = false,
    // Revision of the optional server-generated image-as-video variant for a high-resolution still.
    val imageAsVideoRevision: Long = 0L,
    // An rtsps:// camera whose certificate is self-signed: skip the certificate check (RtspSources).
    val tlsSelfSigned: Boolean = false,
    // A fisheye camera shown as a normal view, and its saved view (Fisheye, FisheyeGlView).
    val fisheye: Fisheye.Settings? = null,
    /* Slide voiceover + deck music bed. Metadata on the ITEM, not inside the slide document — a
     * player that only renders the widget iframe makes no sound, which is why this exists. */
    val slideAudio: SlideAudio? = null,
    // feat/transition-engine: the resolved GL transition this item plays INTO (null = hard cut).
    val transition: TransitionSpec? = null,
    // An emergency alert card: a change to the set of these is applied at once (see Interrupt).
    val interrupt: Boolean = false,
    // What proof of play records it as (PlayName): a widget's filename is null (QA devices-p6-4).
    val playName: String = filename
) {
    /*
     * ⚠️  WHICH ITEM THIS IS, FOR CONTINUITY — AND IT IS NOT contentId.
     *
     * Widget items carry contentId = "" (there is no content row behind them), so keying continuity
     * on contentId alone made every widget in a playlist the same item. On an all-widget playlist
     * `indexOfFirst { it.contentId == currentlyPlayingId }` matched INDEX 0 whatever was actually on
     * screen, so any edit snapped playback back to the first slide — and then returned without
     * re-rendering, so the screen kept showing the old one while the index said otherwise. That is
     * ⚠️ #234 in a new place: the fix there was to stop treating a changed field as a changed item,
     * and this is the same mistake from the other direction.
     *
     * Shaped like sig() above deliberately: a content item is "abc|", a widget item is "|w-123".
     * Both stable across an edit, and never equal to each other.
     */
    val itemKey: String get() = contentId + "|" + (widgetId ?: "")

    val isRemote: Boolean get() = !remoteUrl.isNullOrEmpty()
    // Widget assignments have a widget_id and no downloadable content file.
    val isWidget: Boolean get() = !widgetId.isNullOrEmpty()
}

class PlaylistController(
    private val onItemChanged: (PlaylistItem?) -> Unit,
    private val onPlaylistEmpty: () -> Unit,
    private val onRequestRefresh: (() -> Unit)? = null,
    private val onNothingScheduled: (() -> Unit)? = null,
    // Screen-resilience: the defined "content isn't downloaded yet" waiting state, shown ONLY when
    // nothing has ever played (fresh device). Never used while content is on screen.
    private val onWaitingForContent: (() -> Unit)? = null,
    // Proof-of-play: emitted on each item show ("play_start") and when it's left ("play_end"),
    // so the caller can forward device:play-event to the server (populates play_logs / Reports).
    private val onPlayLog: ((event: String, item: PlaylistItem, completed: Boolean) -> Unit)? = null,
    // #234: playback position, persisted OUTSIDE this object so it survives the controller being
    // rebuilt with a new Activity. Null on both = today's behaviour (always start from the top).
    // QA pass 8 devices-p8-2: saved with the list's signature (PlaybackResume.listSig), so a different
    // list never resumes at this one's position.
    private val loadResume: (() -> Triple<Int, Long, String>?)? = null,
    private val saveResume: ((index: Int, atMs: Long, listSig: String) -> Unit)? = null
) {
    private companion object {
        const val CONTENT_RECHECK_MS = 3000L
        // Backstop against a busy-loop: an auto-advance is never scheduled faster than
        // this, so a bad/zero duration on any path can't peg the main thread (see #widget
        // zero-duration self-loop — a solo fullscreen widget with duration_sec=0).
        const val MIN_ADVANCE_MS = 500L
        const val OFFLINE_COVER_RECHECK_MS = 15_000L
    }

    private val items = mutableListOf<PlaylistItem>()
    private var currentIndex = -1
    // Proof-of-play: the item we last emitted a play_start for (so we can close it with play_end
    // on the next show). Only set for loggable items (never wall followers).
    private var loggedItem: PlaylistItem? = null
    private val handler = Handler(Looper.getMainLooper())
    private var advanceRunnable: Runnable? = null
    private var isRunning = false
    // #74/#75: per-item scheduling state
    @Volatile private var effectiveTimezone: String? = null
    private var retryRunnable: Runnable? = null
    private var playbackOrder: String = "sequential"
    private var playOrderState = PlayOrder.State()

    // #157: when a playlist update REMOVES the item currently on screen (e.g. it just expired),
    // we don't yank it off / restart — the current item plays out and we rotate into this stashed
    // list on the next advance. pendingSuccessorId is the item that followed the removed one (old
    // order) and still exists, so rotation continues where it left off instead of jumping to the top.
    // Solo playback only (never wallFollower/group-sync, whose advance isn't driven by next()).
    private var pendingItems: List<PlaylistItem>? = null
    private var pendingSuccessorId: String? = null

    // Screen-resilience: an item is playable only when its content is actually AVAILABLE
    // (widget / remote-stream / fully-downloaded local file). Injected by MainActivity (which owns
    // the cache); the default keeps every item playable so behavior is unchanged until it's set.
    private var contentReady: (PlaylistItem) -> Boolean = { true }
    fun setContentReadyCheck(f: (PlaylistItem) -> Boolean) { contentReady = f }

    /*
     * ⚠️ THE LAST-RESORT GATE: bytes we HAVE but cannot vouch for.
     *
     * contentReady above is strict, and has to be — it is what makes "cached for offline" compatible
     * with "and it still updates", by refusing a copy whose revision does not match what the
     * playlist is asking for. The failure was making that the ONLY question. An asset cached by a
     * build from before content revisions existed carries no revision sidecar, so it can never match,
     * and a panel whose disk is full of perfectly playable media sat on "Waiting for content" after
     * an OTA — reported from a fleet, with the operator's own log showing every file present.
     *
     * So there are two passes, in this order, and the order is the whole design: anything with a
     * CONFIRMED revision plays first, always, so a replaced asset still reaches the screen the moment
     * it lands. Only when nothing at all passes that bar do we ask the weaker question — is there
     * something here we could show? — instead of showing nothing. That is the same principle
     * ScheduleEval states two files away: a blank screen is worse than slightly stale content.
     *
     * Defaults to false, so a caller that never injects it keeps exactly the old behaviour.
     */
    private var contentUsable: (PlaylistItem) -> Boolean = { false }
    fun setContentUsableCheck(f: (PlaylistItem) -> Boolean) { contentUsable = f }

    // Offline fallback (OfflineGate): can this item load right now? Injected like the checks above;
    // the default always says yes, so a controller that is not given one behaves exactly as before.
    private var cannotLoad: (PlaylistItem) -> Boolean = { false }
    fun setOfflineCheck(f: (PlaylistItem) -> Boolean) { cannotLoad = f }

    // Slide audio. Injected like contentReady above, for the same reason: this class should not
    // know where the server URL is stored, and a controller with neither set still behaves exactly
    // as it did before the feature existed.
    private var serverBase: (() -> String)? = null
    fun setServerBase(f: () -> String) { serverBase = f }
    private var slideAudioPlayer: SlideAudioPlayer? = null
    fun setSlideAudioPlayer(p: SlideAudioPlayer?) { slideAudioPlayer = p }
    // True while a valid item is rendered on screen — so we NEVER blank it for a pending download.
    private var hasContentOnScreen = false

    /*
     * Default / standby content: a per-device, per-payload fallback IMAGE the server attaches
     * top-level as `default_content` (NOT an assignment). Shown ONLY in the two DEFINED idle states —
     * empty/no playlist, and "every item filtered out by its schedule" (LED-wall off-times) — in
     * place of the idle text. It is deliberately kept OUT of `items` and the structural fingerprint:
     * it must never restart playback, never rotate, and never be persisted into a snapshot as an
     * assignment. Null/absent => behaviour is exactly the old idle text.
     */
    private var defaultContent: JSONObject? = null
    // Guards against re-mounting the standby image on every idle re-check (the 30s daypart re-eval
    // and the empty-playlist paths all funnel through the emitters below). Reset whenever real
    // content takes the screen, or the default_content payload changes.
    private var defaultShowing = false
    fun setDefaultContent(json: JSONObject?) {
        // A distinct payload (or a clear) means the standby must be re-mounted on the next idle emit.
        if ((defaultContent?.toString() ?: "") != (json?.toString() ?: "")) defaultShowing = false
        defaultContent = json
    }

    /**
     * Build a synthetic PlaylistItem from default_content so the standby renders through the SAME
     * playItem() path as a normal single image (remote_url stream or cached-local file). Returns null
     * when there is no default, when it is not an image (only images are valid standby content — a
     * video standby falls back to the idle text), or when there is nothing renderable to point at.
     * default_content shape: {content_id, filename, mime_type, filepath, remote_url, file_size, content_rev}.
     */
    private fun buildDefaultItem(): PlaylistItem? {
        val dc = defaultContent ?: return null
        val mime = dc.optString("mime_type", "")
        if (!mime.startsWith("image/")) return null   // only images are shown as standby
        val remoteUrl = if (dc.isNull("remote_url")) null else dc.optString("remote_url", "").ifEmpty { null }
        val contentId = if (dc.isNull("content_id")) "" else dc.optString("content_id", "")
        // Needs something to render: a stream URL, or a content id whose bytes we can look up on disk.
        if (remoteUrl.isNullOrEmpty() && contentId.isEmpty()) return null
        return PlaylistItem(
            assignmentId = -1,      // synthetic: never a real assignment id
            contentId = contentId,
            filename = dc.optString("filename", "default"),
            mimeType = mime,
            filepath = if (dc.isNull("filepath")) "" else dc.optString("filepath", ""),
            durationSec = 0,
            fileSize = dc.optLong("file_size", 0),
            sortOrder = -1,
            remoteUrl = remoteUrl,
            contentRev = dc.optLong("content_rev", 0L)
        )
    }

    /**
     * Render the standby image for a DEFINED idle state. Returns true when it was shown (so the caller
     * suppresses the idle text), false to fall back to the idle text. A LOCAL default only renders
     * when its bytes are actually on disk (offline off-hours is the whole point) — otherwise playItem
     * would bounce into next() and loop; a REMOTE default streams and can't be cached.
     */
    private fun renderDefaultContent(): Boolean {
        /*
         * #871: every way out is logged. A cleared playlist that left the screen black or on its old
         * content printed nothing between "No items, nothing to start" and silence, so a report could
         * not say which check declined. Logged once per distinct reason, so the 30 s idle re-check
         * does not flood logcat with the same line.
         */
        val item = buildDefaultItem()
        if (item == null) {
            val dc = defaultContent
            logDefaultDecline(when {
                dc == null -> "no default_content in the payload"
                !dc.optString("mime_type", "").startsWith("image/") -> "default_content is ${dc.optString("mime_type", "?")}, not an image"
                else -> "default_content has neither a remote_url nor a content_id"
            })
            return false
        }
        if (!item.isRemote && !contentReady(item) && !contentUsable(item)) {
            logDefaultDecline("default_content ${item.contentId} (${item.filename}, rev ${item.contentRev}) is not in the content cache")
            return false
        }
        if (defaultShowing) {   // already up — don't re-mount on every idle re-check
            logDefaultDecline("standby already marked as showing (${item.filename}); not re-mounting")
            return true
        }
        lastDefaultDecline = null
        Log.i("PlaylistController", "Rendering default/standby content: ${item.filename}")
        onItemChanged(item)
        defaultShowing = true
        return true
    }

    private var lastDefaultDecline: String? = null
    private fun logDefaultDecline(reason: String) {
        if (reason == lastDefaultDecline) return
        lastDefaultDecline = reason
        Log.i("PlaylistController", "Default/standby content not rendered: $reason")
    }

    /** Empty/no-playlist idle state (a): standby image if present, else the idle text. */
    private fun emitPlaylistEmpty() {
        if (!renderDefaultContent()) onPlaylistEmpty()
    }

    // Video wall: followers don't self-advance — the leader's wall:sync drives the index.
    private var wallFollower = false

    /*
     * #473: a visitor is using an interactive web page. While HELD nothing moves the playlist on:
     * no advance timer, no deferred-swap deadline, and a playlist update is parked until release —
     * applying it mid-session would restart the item under someone filling in a form. release()
     * then applies whatever was parked and advances.
     */
    private var held = false
    private var parkedUpdate: Pair<JSONArray, String>? = null
    val isFollower: Boolean get() = wallFollower
    /** #1006: a visitor's session holds the playlist (the attract loop never starts over it). */
    val isHeld: Boolean get() = held

    private var heldKey: String? = null

    fun hold() {
        if (held) return
        held = true
        heldKey = currentItem?.itemKey
        cancelAdvance()
        Log.i("PlaylistController", "held on current item (interactive session)")
    }

    /*
     * #1006: the idle attract loop covers the screen. The base waits on the kiosk item (no advance)
     * until the loop ends; a wake replays the item so the kiosk home comes back fresh. Separate from
     * the hold: updates are NOT parked, and a new item ends the loop (MainActivity disarms it).
     */
    private var attractFrozen = false

    fun freezeForAttract() { attractFrozen = true; cancelAdvance() }

    fun unfreezeForAttract(replay: Boolean) {
        if (!attractFrozen) return
        attractFrozen = false
        if (replay && isRunning) playCurrentItem()
    }

    /** Clear a hold WITHOUT advancing (the caller is about to replace playback anyway). */
    fun dropHold() {
        held = false; heldKey = null; parkedUpdate = null
    }

    fun release() {
        if (!held) return
        held = false
        Log.i("PlaylistController", "released (interactive session over)")
        val parked = parkedUpdate
        parkedUpdate = null
        val key = heldKey
        heldKey = null
        if (parked != null) updatePlaylist(parked.first, parked.second)
        // Advance off the page the visitor used — unless applying the parked update already moved
        // playback elsewhere (it restarted, or the item was removed), which would make this a skip.
        if (currentItem?.itemKey == key) next()
    }
    // Wall-clock at which the current item started playing, for non-video sync position.
    private var itemStartedAt = 0L

    /*
     * #624: whether the screen's playback is driven by a shared clock (a sync group, or a wall), where
     * play to end is ignored and every item keeps its fixed duration. Wired by MainActivity, which owns
     * the group and wall controllers; false until then.
     */
    var syncDriven: () -> Boolean = { false }

    /** Whether [item] plays to the end here and now (PlayToEnd.applies). */
    fun playsToEnd(item: PlaylistItem): Boolean =
        !wallFollower && PlayToEnd.applies(item.mimeType, item.playToEnd, syncDriven(), items.size)

    /*
     * #649: a bundle asked to be skipped (MediaPlayerManager -> BundleSkip). The rules are BundleSkip's,
     * held to shared/bundle-skip-vectors.json; this applies them to the playlist. [onBundleLog] carries
     * the line to the dashboard's device log; [onPlaySkipped] retracts the play_start already sent.
     */
    var onBundleLog: (String) -> Unit = {}
    var onPlaySkipped: (PlaylistItem, Long) -> Unit = { _, _ -> }
    private val skipGuard = BundleSkip.Guard()
    private var skipAdvancing = false
    private var skipIgnoredLoggedAt = -1L   // itemStartedAt of the mount whose refusal was logged

    /** Whether some OTHER item could play now (non-consuming: the shuffle bag is left alone). */
    private fun canAdvanceFrom(index: Int): Boolean =
        items.indices.any { it != index && (playableNow(it) || playableStale(it)) }

    fun onBundleSkip(rawReason: String?) {
        val item = currentItem ?: return
        if (item.mimeType != ItemTiming.BUNDLE_MIME) return
        val reason = BundleSkip.sanitizeReason(rawReason)
        val verdict = skipGuard.decide("$currentIndex|${item.itemKey}", !held && canAdvanceFrom(currentIndex), wallFollower || syncDriven())
        if (verdict != "skip") {
            if (skipIgnoredLoggedAt != itemStartedAt) {
                skipIgnoredLoggedAt = itemStartedAt
                onBundleLog("skip ignored for \"${item.filename}\": ${BundleSkip.ignoredText(verdict)}")
            }
            return
        }
        onBundleLog("skipped \"${item.filename}\"" + (if (reason != null) " \u2014 $reason" else ""))
        // Proof-of-play: retract the start this item sent, and make sure no play_end follows for it.
        if (!wallFollower && loggedItem === item) {
            if (item.logPlay) onPlaySkipped(item, System.currentTimeMillis() - itemStartedAt)
            loggedItem = null
        }
        skipAdvancing = true
        try { next() } finally { skipAdvancing = false }
    }

    /** #624: the YouTube page reported the video's length: wait for the rest of it, plus slack. */
    fun onYoutubeLength(lengthSec: Double) {
        val item = currentItem ?: return
        if (!playsToEnd(item)) return
        val ms = PlayToEnd.safetyMs(lengthSec, System.currentTimeMillis() - itemStartedAt, slotMs(item)) ?: return
        scheduleAdvance(ms)
    }

    /** #624: the YouTube page reported that the video ended. */
    fun onYoutubeEnded() {
        val item = currentItem ?: return
        if (!playsToEnd(item)) return
        if (!PlayToEnd.endedCounts(System.currentTimeMillis() - itemStartedAt)) return
        Log.i("PlaylistController", "YouTube video ended: ${item.filename}")
        next()
    }

    val isPlaying: Boolean get() = isRunning && currentIndex >= 0

    /**
     * Enter/leave follower mode (video wall follower, or group sync). While it is ON no advance
     * timer is ever armed — playCurrentItem() skips scheduleAdvance() and the wall/group tick owns
     * the index instead.
     *
     * That makes BOTH edges stateful, and both were being ignored:
     *  - leaving, the flag was cleared but nothing re-armed the timer for the item already on
     *    screen, so the playlist sat on one frame forever (until the app restarted). Unchecking
     *    "sync" on a group froze every member showing an image.
     *  - entering, a timer armed by the previous playCurrentItem() stayed live and would fire a
     *    next() that fights the tick for the index.
     *
     * Video is exempt on the way out: it advances from its completion callback, which onVideoComplete
     * already gates on this same flag.
     */
    fun setWallFollower(b: Boolean) {
        val was = wallFollower
        wallFollower = b
        if (was == b) return
        if (b) { cancelAdvance(); return }
        val item = currentItem ?: return
        val delay = FollowerExit.resumeDelayMs(
            isRunning = isRunning,
            isImageOrWidget = endsOnTimer(item),
            slotMs = slotMs(item),
            elapsedMs = System.currentTimeMillis() - itemStartedAt
        ) ?: return
        Log.i("PlaylistController", "follower mode off — resuming self-advance in ${delay}ms")
        scheduleAdvance(delay)
    }

    /** Current playlist index (-1 if nothing is playing). */
    fun getIndex(): Int = currentIndex

    /** Wall-clock ms when the current item started; used for non-video sync position. */
    fun itemStartedAtMs(): Long = itemStartedAt

    /** Jump to an absolute index (wraps); used by wall followers tracking the leader. */
    fun gotoIndex(idx: Int) {
        if (items.isEmpty()) return
        val n = items.size
        val target = ((idx % n) + n) % n
        if (target == currentIndex) return
        currentIndex = target
        playCurrentItem()
    }

    /** #74/#75: device-effective IANA timezone for per-item schedule evaluation. */
    fun setTimezone(tz: String?) { effectiveTimezone = tz }

    val currentItem: PlaylistItem?
        get() = if (currentIndex in items.indices) items[currentIndex] else null

    // #group-sync double buffer: resolve an item by index (for preloading the next clip).
    fun itemAt(index: Int): PlaylistItem? = if (index in items.indices) items[index] else null

    /**
     * The item [next] will most likely play, for preloading it (PreloadPolicy), or null. Only in
     * sequential order: shuffle and weighted draw from a bag, and peeking must not consume it.
     * Best effort: a schedule window or a download can still change the pick by the boundary, which
     * only means the prepared item is not used.
     */
    fun peekNextItem(): PlaylistItem? {
        if (playbackOrder != "sequential" || held || attractFrozen || pendingItems != null) return null
        if (currentIndex !in items.indices) return null
        val idx = PlaylistSelection.nextPlayableOrStale(items.size, currentIndex, { playableNow(it) }, { playableStale(it) })
        return if (idx >= 0 && idx != currentIndex) items[idx] else null
    }

    val currentContentId: String?
        get() = currentItem?.contentId

    fun updatePlaylist(assignmentsJson: JSONArray, order: String = "sequential") {
        // An alert raised or cleared is never parked behind a visitor's session: drop the hold and
        // apply it (playing the card hides the interactive page, which closes its session record).
        if (held && interruptKeysOf(assignmentsJson) != Interrupt.keys(items)) {
            Log.i("PlaylistController", "emergency alert changed — ending the interactive hold")
            dropHold()
        }
        if (held) {
            Log.i("PlaylistController", "playlist update parked until the interactive session ends")
            parkedUpdate = assignmentsJson to order
            return
        }
        if (order != playbackOrder) playOrderState = PlayOrder.State()
        playbackOrder = when (order) { "shuffle", "weighted" -> order; else -> "sequential" }
        Log.i("PlaylistController", "Received JSONArray with ${assignmentsJson.length()} items")

        // Build new list
        val newItems = mutableListOf<PlaylistItem>()
        for (i in 0 until assignmentsJson.length()) {
            val obj = assignmentsJson.getJSONObject(i)
            newItems.add(
                PlaylistItem(
                    assignmentId = obj.optInt("id", 0),
                    // Tolerant: widget assignments have no content_id (getString threw).
                    contentId = if (obj.isNull("content_id")) "" else obj.optString("content_id", ""),
                    // isNull first: optString returns the STRING "null" for a JSON null (every widget).
                    filename = PlayName.str(obj, "filename", "unknown"),
                    mimeType = obj.optString("mime_type", "video/mp4"),
                    filepath = obj.optString("filepath", ""),
                    durationSec = obj.optInt("duration_sec", 10),
                    fileSize = obj.optLong("file_size", 0),
                    sortOrder = obj.optInt("sort_order", 0),
                    enabled = obj.optInt("enabled", 1) == 1,
                    remoteUrl = if (obj.isNull("remote_url")) null else obj.optString("remote_url", "").ifEmpty { null },
                    tlsSelfSigned = obj.optInt("tls_self_signed", 0) == 1,
                    fisheye = Fisheye.parse(obj.optJSONObject("fisheye")),
                    muted = obj.optInt("muted", 0) == 1,
                    widgetId = if (obj.isNull("widget_id")) null else obj.optString("widget_id", "").ifEmpty { null },
                    widgetRev = obj.optLong("widget_rev", 0L),
                    widgetPanel = if (obj.isNull("widget_panel")) "" else obj.optString("widget_panel", ""),
                    contentRev = obj.optLong("content_rev", 0L),
                    widgetType = if (obj.isNull("widget_type")) null else obj.optString("widget_type", "").ifEmpty { null },
                    widgetOffline = obj.optBoolean("widget_offline", false),
                    widgetConfig = when (val wc = obj.opt("widget_config")) {
                        is String -> wc.ifEmpty { null }
                        is JSONObject -> wc.toString()
                        else -> null
                    },
                    schedules = parseSchedules(obj.optJSONArray("schedules")),
                    playFrom = if (obj.isNull("play_from")) null else obj.optString("play_from", "").ifEmpty { null },
                    playUntil = if (obj.isNull("play_until")) null else obj.optString("play_until", "").ifEmpty { null },
                    logPlay = obj.optInt("log_play", 1) != 0,
                    fitMode = if (obj.isNull("fit_mode")) null else obj.optString("fit_mode", "").ifEmpty { null },
                    playWhen = ScheduleEval.parseCondition(obj.optJSONObject("play_when")),
                    dataBag = obj.optJSONObject("_ds"),
                    tags = parseTags(obj.optJSONArray("tags")),
                    meta = obj.optJSONObject("meta"),
                    weight = obj.optInt("weight", 1).coerceAtLeast(1),
                    playToEnd = obj.optInt("play_to_end", 0) == 1,
                    transparentBg = obj.optInt("transparent_bg", 0) == 1,
                    videoPrerotated = obj.optInt("video_prerotated", 0) == 1,
                    imageAsVideoRevision = obj.optLong("image_as_video_revision", 0L),
                    transition = Transitions.parse(obj.optJSONObject("transition")),
                    slideAudio = parseSlideAudio(obj.optJSONObject("audio")),
                    interrupt = obj.optBoolean("interrupt", false),
                    playName = PlayName.of(obj)
                )
            )
        }

        // Check if playlist actually changed (key on content OR widget id, since
        // widget items share an empty contentId).
        // #74/#75: a schedule edit changes playback even when content is identical, so
        // the change signature must include schedules (else updated blocks are dropped).
        // #129: include muted too, so a mute-only change (same content) re-renders with the
        // new flag instead of being de-duped (the real-time event handles the live toggle;
        // this makes a published mute persist across reloads).
        // Signature is STRUCTURAL only — content/widget identity, order, mute, schedules. durationSec is
        // deliberately EXCLUDED so a duration-only edit does NOT force a restart; instead it's applied
        // IN PLACE below (the #group-sync schedule tick + the solo advance timer read durationSec live),
        // so timing edits take effect without interrupting playback or resetting the index.
        // transition included so a transition-only edit re-renders instead of being de-duped (a
        // cached-playlist device otherwise silently ignores it — the web/Tizen fingerprint bug).
        // widgetRev for the same reason as muted and transition above: a widget's identity does not
        // change when it is EDITED, so a content edit produced a byte-identical signature, the
        // update was de-duped, and the player kept its old items — including the old rev, so the
        // render URL never changed and the WebView reuse held. The screen only caught up on an app
        // restart. Found on the emulator; the code read looked correct without it.
        // mimeType + remoteUrl are part of the structure: a live HLS channel is shaped exactly like a
        // remote MP4 / YouTube item (a remote_url + a video/* mime), so its identity is that URL and
        // that type. Including them means editing a channel's .m3u8 URL, or flipping a remote item's
        // mime, re-renders in place instead of being de-duped and silently ignored. durationSec stays
        // OUT on purpose — it is DWELL, applied live below without a restart.
        fun sig(it: PlaylistItem) = it.contentId + "|" + (it.widgetId ?: "") + "|" + it.mimeType + "|" + (it.remoteUrl ?: "") + "|" + it.widgetRev + "|" + (if (it.muted) "m" else "") + "|" +
            it.schedules.joinToString(";") { b ->
                b.days.sorted().joinToString(",") + "@" + b.start + "-" + b.end + ":" + (b.startDate ?: "") + "~" + (b.endDate ?: "")
            } + "|" + (it.playFrom ?: "") + "~" + (it.playUntil ?: "") + "|" + (if (it.enabled) "1" else "0") + "|" + (it.fitMode ?: "") + "|" + (it.transition?.sig() ?: "") +
            "|" + (it.playWhen?.let { c -> c.type + c.path + c.op + (c.value ?: "") } ?: "") +
            "|" + it.tags.joinToString(",") + "|" + (it.meta?.toString() ?: "") +
            // Whether an rtsps camera's certificate is checked changes how the stream connects, so a
            // flip must restart it; appended only when set, so no existing signature changes.
            (if (it.tlsSelfSigned) "|tls-self-signed" else "") +
            // A saved fisheye view or setting changed: appended only when set, like the flag above.
            (it.fisheye?.let { f -> "|fisheye:$f" } ?: "") +
            (if (it.transparentBg) "|t" else "") +
            // The still's video-plane copy: appended only when there is one, like the flags above.
            (if (it.imageAsVideoRevision > 0L) "|imageAsVideo:${it.imageAsVideoRevision}" else "")
        // Compared BEFORE items is replaced: an alert raised or cleared skips the deferral below.
        val interruptChanged = Interrupt.changed(Interrupt.keys(items), Interrupt.keys(newItems))
        val oldContentIds = items.map(::sig)
        val newContentIds = newItems.map(::sig)
        val playlistChanged = oldContentIds != newContentIds

        if (!playlistChanged && items.isNotEmpty()) {
            // In-place duration refresh: patch durationSec on the existing items so a duration edit
            // takes effect immediately without a restart. For a sync group this re-anchors the shared
            // schedule (all members recompute the new period together); for solo it's picked up on the
            // next advance. No index reset, no video reload.
            var durChanged = false
            for (i in items.indices) {
                val ni = newItems.getOrNull(i) ?: continue
                if (items[i].durationSec != ni.durationSec || items[i].weight != ni.weight || items[i].playToEnd != ni.playToEnd) {
                    items[i] = items[i].copy(durationSec = ni.durationSec, weight = ni.weight, playToEnd = ni.playToEnd)
                    durChanged = true
                }
            }
            Log.i("PlaylistController", if (durChanged) "Durations updated in place (${items.size} items), not interrupting" else "Playlist unchanged (${items.size} items), not interrupting playback")
            return
        }

        Log.i("PlaylistController", "Playlist changed: ${items.size} -> ${newItems.size} items")

        // Remember what's currently playing.
        // ⚠️ Captured BEFORE items is replaced below, and captured as a KEY rather than a contentId
        // so a widget item identifies itself. The rev rides along because it is the one field that
        // changes without changing which item this is — see the re-render below.
        val currentlyPlayingId = currentItem?.itemKey
        val currentlyPlayingRev = currentItem?.widgetRev ?: 0L
        val currentlyPlayingImageAsVideoRev = currentItem?.imageAsVideoRevision ?: 0L
        // How the playing item connects, if it is a live stream (see the in-place check below).
        val currentlyPlayingConnection = currentItem?.let { liveConnectionOf(it) }

        // #157: the item on screen was REMOVED (its only change is removal — e.g. it just expired).
        // In solo playback, don't interrupt it: keep it up, stash the new list, and rotate out on the
        // next natural advance (video end / image duration). Excludes wallFollower + group-sync, whose
        // advance is driven by their tick, not next() — deferring there would strand the swap.
        // An EMPTY new list is never a deferral candidate. Clearing a screen's playlist is an
        // explicit "stop showing that" from an operator, not an item rotating out — deferring it
        // meant selecting "no playlist" left the old content up indefinitely, which is the opposite
        // of what was asked for and looked like the setting had done nothing.
        // Nor is a ONE-ITEM outgoing playlist: it has no next item to rotate to (PendingSwap guard 3,
        // web/Tizen `outgoingNeverAdvances`), so its replacement is applied now.
        if (PendingSwap.shouldDefer(
                isRunning = isRunning,
                wallFollower = wallFollower,
                hasContentOnScreen = hasContentOnScreen,
                currentlyPlayingId = currentlyPlayingId,
                newContentIds = newItems.map { it.itemKey },
                interruptChanged = interruptChanged,
                // ⚠️ The OUTGOING list: `items` has not been replaced yet at this point.
                outgoingCount = items.size,
            )) {
            var succ: String? = null
            if (items.isNotEmpty()) {
                for (k in 1..items.size) {
                    val cid = items[(currentIndex + k) % items.size].itemKey
                    if (cid != currentlyPlayingId && newItems.any { it.itemKey == cid }) { succ = cid; break }
                }
            }
            pendingItems = newItems
            pendingSuccessorId = succ
            Log.i("PlaylistController", "Current item removed but still live — deferring rotation-out (successor=$succ)")
            armPendingSwapDeadline()
            return
        }
        if (interruptChanged) Log.i("PlaylistController", "Emergency alert raised/cleared — swapping now, not at the next advance")
        // A non-deferred structural update supersedes any pending swap.
        pendingItems = null
        pendingSuccessorId = null
        cancelPendingSwapDeadline()

        items.clear()
        items.addAll(newItems)

        if (items.isEmpty()) {
            currentIndex = -1
            cancelAdvance()
            emitPlaylistEmpty()
        } else if (isRunning) {
            // Try to keep playing the current item if it's still in the list
            if (currentlyPlayingId != null) {
                val newIndex = items.indexOfFirst { it.itemKey == currentlyPlayingId }
                if (newIndex >= 0 && hasContentOnScreen) {
                    // Current item still exists AND is genuinely on screen - don't interrupt, just update index.
                    currentIndex = newIndex
                    /*
                     * ⚠️ UNLESS THE ITEM IS THE SAME BUT ITS CONTENTS ARE NOT.
                     *
                     * A widget's identity does not change when it is edited — that is deliberate, and
                     * it is what lets an edit avoid restarting the playlist. But it means "same item"
                     * and "same thing on screen" stopped being the same question. widgetRev is the
                     * only field that separates them, so a rev that moved under a matching key is
                     * exactly the case where holding the WebView is wrong: the render URL changed,
                     * and returning here would leave the old slide up until the next natural advance.
                     *
                     * Re-rendering only this item is the narrow fix. The index is already correct, so
                     * playback continues from the same place — the operator sees their edit appear
                     * where it was, not the playlist jump back to the start.
                     */
                    if (items[newIndex].widgetRev != currentlyPlayingRev) {
                        Log.i("PlaylistController",
                            "Same item at $newIndex but widgetRev ${currentlyPlayingRev} -> ${items[newIndex].widgetRev} — re-rendering in place")
                        playCurrentItem()
                        return
                    }
                    // A payload can gain a ready variant without changing playlist identity. Refresh
                    // this item now so Android can switch from the original to its native-plane copy.
                    if (items[newIndex].imageAsVideoRevision != currentlyPlayingImageAsVideoRev &&
                        items[newIndex].mimeType.startsWith("image/")) {
                        Log.i("PlaylistController", "Same image item now has a ready image-as-video variant — updating in place")
                        onItemChanged(items[newIndex])
                        return
                    }
                    /*
                     * The same for a live stream whose URL or certificate setting was edited: the
                     * item keeps its key, and a live item never reaches a natural end, so without
                     * this a one-camera screen kept the old stream (or the old certificate rule)
                     * until a reboot.
                     */
                    if (currentlyPlayingConnection != null && liveConnectionOf(items[newIndex]) != currentlyPlayingConnection) {
                        Log.i("PlaylistController", "Same live item at $newIndex but its stream changed — reconnecting in place")
                        playCurrentItem()
                        return
                    }
                    Log.i("PlaylistController", "Current item still in playlist at index $newIndex, not interrupting")
                    return
                }
                // #162: if the item is still present but nothing is actually rendered (hasContentOnScreen
                // = false, e.g. content wasn't downloaded when we first tried), do NOT trust the stale
                // "playing" state — fall through to (re)pick a playable item and start below.
            }
            // Current item was removed or nothing was playing - start from the first
            // schedule-active AND downloaded item. Distinguish the two idle reasons: daypart
            // closed (nothing scheduled) => defined idle; scheduled-but-not-yet-downloaded =>
            // keep current content / waiting, never blank.
            val fp = firstPlayable()
            if (fp >= 0) { currentIndex = fp; playCurrentItem() }
            else if (firstActiveIndex() < 0) showNothingScheduled()
            else onContentNotReady()
        } else {
            currentIndex = 0
        }
    }

    /** The interrupt keys of a raw payload, for the hold check (which runs before parsing). */
    private fun interruptKeysOf(arr: JSONArray): Set<String> {
        val out = HashSet<String>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (!o.optBoolean("interrupt", false)) continue
            val cid = if (o.isNull("content_id")) "" else o.optString("content_id", "")
            val wid = if (o.isNull("widget_id")) "" else o.optString("widget_id", "")
            out.add("$cid|$wid")   // itemKey's shape
        }
        return out
    }

    fun removeContent(contentId: String) {
        val wasCurrentId = currentItem?.contentId
        items.removeAll { it.contentId == contentId }

        if (items.isEmpty()) {
            currentIndex = -1
            cancelAdvance()
            emitPlaylistEmpty()
        } else if (wasCurrentId == contentId) {
            if (currentIndex >= items.size) currentIndex = 0
            playCurrentItem()
        }
    }

    fun start() {
        isRunning = true
        if (items.isEmpty()) { emitPlaylistEmpty(); return }
        // #74/#75: begin on the first schedule-active item; daypart-closed => defined idle.
        if (firstActiveIndex() < 0) { showNothingScheduled(); return }
        // Screen-resilience: only start on an item whose content is downloaded; if the scheduled
        // content isn't ready yet, keep current/wait (never blank on a loading state).
        // #234: continue where we left off when this is a reload moments after playing (a new
        // Activity => a brand-new controller), not a genuine cold start. Scanning from 0 every time
        // is what pinned these playlists on their first item forever.
        val saved = try { loadResume?.invoke() } catch (_: Throwable) { null }
        // QA pass 8 devices-p8-2: only the same list carries on; another one starts at its first item.
        val from = PlaybackResume.startFrom(saved, items.map { it.itemKey }, System.currentTimeMillis())
        val idx = if (from > 0 && playableNow(from)) from
                  else if (from > 0) nextPlayable(from - 1)
                  else firstPlayable()
        if (from > 0) Log.i("PlaylistController", "Resuming at index $from (reload within resume window)")
        if (idx >= 0) { currentIndex = idx; playCurrentItem() } else onContentNotReady()
    }

    private fun listSig(): String = PlaybackResume.listSig(items.map { it.itemKey })

    fun startIfNeeded() {
        if (items.isEmpty()) {
            Log.i("PlaylistController", "No items, nothing to start")
            emitPlaylistEmpty()
            return
        }
        // #162: isRunning + a valid index are NOT proof the player is actually rendering. After a
        // restore, or an onContentNotReady (content still downloading when start() first ran),
        // isRunning stays true with a seeded currentIndex but NOTHING on screen — and the old guard
        // then blocked every retry, stranding the panel on "waiting for content" even after the
        // content finished downloading. Only short-circuit when an item is genuinely on screen;
        // otherwise fall through and (re)start so playback reliably begins/recovers.
        if (isRunning && currentIndex >= 0 && currentIndex < items.size && hasContentOnScreen) {
            Log.i("PlaylistController", "Already playing ${items[currentIndex].filename}, not restarting")
            return
        }
        Log.i("PlaylistController", "Starting playback")
        start()
    }

    fun stop() {
        held = false; heldKey = null; parkedUpdate = null   // a stop ends any interactive hold
        attractFrozen = false
        isRunning = false
        cancelAdvance()
        cancelRetry()
        cancelFaultRetry()
        cancelPendingSwapDeadline()   // else a stopped controller can still fire next()
        cancelCover(); offlineCoverShowing = false; failingSince = 0L
        hasContentOnScreen = false
        pendingItems = null
        pendingSuccessorId = null
        // Here and not in the per-item path: the bed has to survive an advance, and only a real
        // stop ends it.
        try { slideAudioPlayer?.stop() } catch (_: Throwable) {}
        // Proof-of-play: close the open row so its duration is recorded on shutdown/screen-off.
        loggedItem?.let { onPlayLog?.invoke("play_end", it, true) }
        loggedItem = null
    }

    fun next() {
        if (held || attractFrozen) return
        // #649: any end but a bundle's own skip, after a real run, closes the skip guard's pass.
        if (!skipAdvancing) skipGuard.ended(System.currentTimeMillis() - itemStartedAt)
        // #157: a deferred rotation-out — the just-finished item was removed (expired) while live.
        // Swap in the stashed list now and continue at the preserved successor (or first playable).
        pendingItems?.let { p ->
            pendingItems = null
            cancelPendingSwapDeadline()
            val succ = pendingSuccessorId; pendingSuccessorId = null
            items.clear(); items.addAll(p)
            if (items.isEmpty()) { currentIndex = -1; cancelAdvance(); emitPlaylistEmpty(); return }
            onRequestRefresh?.invoke()
            if (firstActiveIndex() < 0) { showNothingScheduled(); return }
            var idx = if (succ != null) items.indexOfFirst { it.contentId == succ } else -1
            if (idx < 0 || !playableNow(idx)) idx = firstPlayable()
            if (idx >= 0) { currentIndex = idx; playCurrentItem() } else onContentNotReady()
            return
        }
        if (items.isEmpty()) return
        // Request a playlist refresh between plays so new content gets picked up
        onRequestRefresh?.invoke()
        // #74/#75: daypart closed (nothing scheduled now) => defined idle.
        if (firstActiveIndex() < 0) { showNothingScheduled(); return }
        // Screen-resilience: advance to the next schedule-active AND downloaded item. Unready items
        // are SKIPPED (their background download continues), so a stalled/failed download of the
        // next content never blanks the screen — we keep looping the content we already have. If
        // NOTHING is downloaded yet, keep current content / show the waiting state, never blank.
        val idx = nextPlayable(currentIndex)
        if (idx >= 0) { currentIndex = idx; playCurrentItem() } else onContentNotReady()
    }

    fun onVideoComplete() {
        // Called when a video finishes naturally. Wall followers don't self-advance —
        // they hold (and loop) the leader's item until a wall:sync changes the index.
        // ⚠️ Completions ONLY. A fault goes through onVideoFault(): routing it here is what
        // switched every self-heal off in follower/group mode (#333).
        if (wallFollower) return
        next()
    }

    /**
     * #333: the video FAILED — a playback error, or the #297 watchdog saw the decoder wedge. See
     * PlaybackFault for the rule. Solo: skip it (unchanged). Follower / group member: the sync owns
     * the index, so keep it and re-mount the same item; the sync tick then snaps the position back
     * to the group. Re-mounting is the cold path (MediaPlayerManager has already dropped the
     * players a wedge left behind), which is the part of "restart the app" that actually fixed it.
     */
    private val fault = PlaybackFault()
    /** For a live item: what decides how it connects. Null for anything else. */
    private fun liveConnectionOf(it: PlaylistItem): String? =
        if (isLiveStream(it)) (it.remoteUrl ?: "") + "|" + it.mimeType + "|" + (if (it.tlsSelfSigned) "self-signed" else "verify") +
            (it.fisheye?.let { f -> "|$f" } ?: "") else null
    private val faultBackoff = FaultBackoff()
    private var faultRetry: Runnable? = null
    private fun cancelFaultRetry() { faultRetry?.let { handler.removeCallbacks(it) }; faultRetry = null }
    private fun onlyPlayableIsCurrent(): Boolean =
        currentIndex >= 0 && items.indices.count { playableNow(it) || playableStale(it) } == 1 &&
            (playableNow(currentIndex) || playableStale(currentIndex))

    /*
     * Set when the NEXT advance is caused by a fault rather than an item reaching its end, so the
     * outgoing item's play_end can say so. Consumed and cleared by playCurrentItem() at the moment
     * it emits, which is also what stops it leaking into a later, healthy advance.
     */
    private var advancingAfterFault = false

    fun onVideoFault() {
        when (fault.recovery(wallFollower, currentIndex, System.currentTimeMillis())) {
            PlaybackFault.Recovery.ADVANCE -> {
                advancingAfterFault = true
                // Skipping a broken item only helps when there is another to skip to. When the
                // failing item is the only one that can play (a one-camera playlist whose camera is
                // down, or refuses the certificate), next() lands on it again at once: that was ~60
                // reconnects a second against the camera. Back off instead (2, 4, 8, 15, then every
                // 30 s), as web pages do (WebViewRetryPolicy).
                if (onlyPlayableIsCurrent()) {
                    val wait = faultBackoff.next(System.currentTimeMillis())
                    Log.w("PlaylistController", "the only playable item failed — retrying ${currentItem?.filename} in ${wait}ms")
                    cancelFaultRetry()
                    faultRetry = Runnable { faultRetry = null; if (isRunning) next() }.also { handler.postDelayed(it, wait) }
                } else next()
            }
            PlaybackFault.Recovery.REPLAY_CURRENT -> {
                val item = currentItem ?: return
                Log.w("PlaylistController", "video fault in follower/group mode — replaying ${item.filename} (index $currentIndex)")
                playCurrentItem()
            }
            PlaybackFault.Recovery.HOLD ->
                Log.w("PlaylistController", "video fault in follower/group mode — just replayed index $currentIndex, holding")
        }
    }

    /**
     * Items whose turn ends on a TIMER rather than a completion callback.
     *
     * video/youtube belongs here and did not: it is played by loading an embed into a WebView, which
     * fires no completion event, so nothing ever advanced past it. playYoutube() even takes a
     * durationSec and never reads it. A playlist containing a YouTube item simply stopped there.
     *
     * That also stranded #157's deferred swap, which waits for "the next natural advance": assigning
     * a different playlist while a YouTube item was on screen deferred forever, so the change looked
     * like it had been ignored. Reported as "I assigned Playlist 2 and it kept showing the video".
     *
     * Local and remote non-YouTube video stay off this list — ExoPlayer reports STATE_ENDED and
     * onVideoComplete drives those, and a timer would cut a clip short.
     */
    private var pendingSwapRunnable: Runnable? = null

    /** Apply a deferred swap even if no advance arrives — see PENDING_SWAP_DEADLINE_MS. */
    private fun armPendingSwapDeadline() {
        cancelPendingSwapDeadline()
        pendingSwapRunnable = Runnable {
            if (pendingItems != null) {
                Log.w("PlaylistController", "Deferred playlist swap never got an advance — applying it now")
                next()
            }
        }
        handler.postDelayed(pendingSwapRunnable!!, PendingSwap.DEADLINE_MS)
    }

    private fun cancelPendingSwapDeadline() {
        pendingSwapRunnable?.let { handler.removeCallbacks(it) }
        pendingSwapRunnable = null
    }

    private fun endsOnTimer(item: PlaylistItem): Boolean =
        ItemTiming.endsOnTimer(item.mimeType, item.isWidget)

    /**
     * A live HLS channel: shaped exactly like a remote video (a remote_url + a video mime), but its
     * stream never reports STATE_ENDED, so onVideoComplete never fires. Timing is driven by DWELL
     * (durationSec = how long to stay on the channel), not by clip length. A dwell of 0/absent means
     * "stay until the schedule makes it ineligible"; a dwell > 0 advances on a timer like any item.
     */
    private fun isLiveStream(item: PlaylistItem): Boolean = item.mimeType == "video/hls" || item.mimeType == "video/rtsp" || LiveInput.isLiveInput(item.mimeType)

    private fun playCurrentItem() {
        cancelAdvance()
        cancelRetry()
        cancelFaultRetry()
        offlineCoverShowing = false
        val item = currentItem ?: return
        if (!OfflineGate.needsNetwork(item)) { failingSince = 0L; cancelCover() }
        itemStartedAt = System.currentTimeMillis()
        // #234: remember where we are so a controller rebuilt seconds from now can carry on.
        try { saveResume?.invoke(currentIndex, itemStartedAt, listSig()) } catch (_: Throwable) {}
        Log.i("PlaylistController", "Playing: ${item.filename} (index $currentIndex)")
        currentEndsAt = endsAtFor(item)
        // Slide audio: replaces the voiceover, leaves a bed playing when the id has not changed.
        try { slideAudioPlayer?.apply(item.slideAudio, item.muted || wallFollower) } catch (t: Throwable) {
            Log.w("PlaylistController", "slide audio failed: ${t.message}")
        }
        onItemChanged(item)
        hasContentOnScreen = true // a valid item is now rendered — protect it from being blanked
        defaultShowing = false    // real content is on screen; a later idle emit re-mounts the standby
        lastDefaultDecline = null // and a later decline is news again

        // Proof-of-play (parity with the web player): close the outgoing item and open this one.
        // Wall followers don't log — the leader's single row represents the whole wall.
        if (!wallFollower) {
            /*
             * ⚠️ NOT a hardcoded `true`. This passed the literal true, so `completed` could not be
             * false however badly playback went: a screen failing every item in ~2s wrote a perfect
             * run of completed=1, duration_sec=0 rows and Reports showed 100% completion for
             * content that never rendered a frame. See PlayEnd.
             */
            val completed = PlayEnd.completed(advancingAfterFault)
            // Cleared whether or not anything was emitted: a fault that advances onto an item with
            // logPlay off must not leave the flag armed for the next healthy advance.
            advancingAfterFault = false
            for ((event, it) in PlayLogStep.events(loggedItem, item)) onPlayLog?.invoke(event, it, if (event == "play_end") completed else false)
            loggedItem = if (item.logPlay) item else null
        }

        // For images and widgets, auto-advance after duration. For videos, wait
        // for the completion callback. Wall followers never auto-advance — the
        // leader's wall:sync index drives every switch.
        if (!wallFollower && endsOnTimer(item)) {
            // slotMs() floors a zero/negative duration to 10s (the max(1, duration||10)
            // contract shared with the web/Tizen players). A raw durationSec*1000 here let a
            // solo fullscreen widget with duration_sec=0 schedule a 0ms advance -> self-loop.
            // #624: a play-to-end YouTube item waits for the page to report the video's length
            // (onYoutubeLength) or its end (onYoutubeEnded); this timer is only the fallback.
            scheduleAdvance(if (playsToEnd(item)) PlayToEnd.waitMs(slotMs(item)) else slotMs(item))
        } else if (!wallFollower && isLiveStream(item)) {
            // Live HLS channel. It ends on NEITHER a timer (endsOnTimer is false for a video mime) nor
            // a completion callback (the stream never fires STATE_ENDED), so without one of these two
            // branches it would sit forever. durationSec is DWELL, not clip length:
            //   dwell > 0  -> a finite stay: advance on a timer like any timed item.
            //   dwell 0/absent -> stay on the channel until its schedule window closes (or an external
            //                     advance). scheduleLiveDwellRecheck() polls eligibility and skips the
            //                     instant it becomes ineligible, so it never spins.
            if (item.durationSec > 0) scheduleAdvance(item.durationSec.toLong() * 1000L)
            else scheduleLiveDwellRecheck()
        }
    }

    /**
     * When the item on screen will be replaced (epoch ms), or 0 when it has no end this controller
     * owns. A widget mount passes it to the page (WidgetUrls.fragment), so a slide plays its exits
     * just before the cut — at the length this playlist item says, whatever the deck said.
     */
    var currentEndsAt: Long = 0L
        private set

    /**
     * The same timer playCurrentItem arms below, as a moment. 0 for a follower (the leader ends it),
     * a play-to-end item (it ends when the video does), a hold (kiosk), and when nothing else is
     * playable: the same item is shown again, the WebView keeps the page, and an element that had
     * already left would stay gone.
     */
    private fun endsAtFor(item: PlaylistItem): Long {
        if (wallFollower || held || !item.isWidget || !endsOnTimer(item) || playsToEnd(item)) return 0L
        if (items.indices.count { playableNow(it) } < 2) return 0L
        return itemStartedAt + slotMs(item)
    }

    private fun scheduleAdvance(delayMs: Long) {
        cancelAdvance()
        if (held || attractFrozen) return
        // Backstop: never busy-loop, even if a future caller passes a tiny/zero delay.
        val safeDelayMs = maxOf(delayMs, MIN_ADVANCE_MS)
        advanceRunnable = Runnable { next() }
        handler.postDelayed(advanceRunnable!!, safeDelayMs)
    }

    private fun cancelAdvance() {
        advanceRunnable?.let { handler.removeCallbacks(it) }
        advanceRunnable = null
    }

    private fun cancelRetry() {
        retryRunnable?.let { handler.removeCallbacks(it) }
        retryRunnable = null
    }

    // #74/#75 schedule helpers ---------------------------------------------------
    private fun scheduleAllows(item: PlaylistItem): Boolean =
        try {
            if (!item.enabled) false
            else if (!ScheduleEval.isItemActiveNow(
                    item.schedules,
                    System.currentTimeMillis(),
                    effectiveTimezone,
                    ScheduleEval.windowOf(item.playFrom, item.playUntil)
                )) false
            else ScheduleEval.playWhenOk(item.playWhen, item.tags, item.meta, item.dataBag)
        } catch (e: Throwable) { true }

    // #group-sync schedule engine. Lay the deterministic playlist (each active item occupies a
    // CANONICAL slot, dayparted items skipped) on the server-disciplined clock and derive the target
    // (index, position). The slot formula MUST be byte-identical to the web and Tizen players
    // (max(1, duration_sec||10)*1000) or a mixed-platform group would diverge — so it deliberately
    // does NOT use this player's solo-playback duration clamp.
    // nextIndex + secToBoundary let the double buffer preload the upcoming clip a few seconds early.
    // For a single active slot, nextIndex == index (the caller skips preloading a self-loop).
    data class GroupTarget(val index: Int, val posSec: Float, val nextIndex: Int, val secToBoundary: Float)
    private fun slotMs(it: PlaylistItem): Long = (if (it.durationSec > 0) it.durationSec else 10).toLong() * 1000L
    fun groupScheduleTarget(syncedNowMs: Long): GroupTarget? {
        if (items.isEmpty()) return null
        // A dwell-0 live HLS channel is INFINITE (its stream never ends and it declares no finite
        // slot length). On the clock scheduler it would swallow the whole period and desync every
        // synced member, so it is INELIGIBLE here and skipped. A dwell>0 live channel has a finite
        // slot (its durationSec) and participates normally. Solo playback is unaffected — it never
        // calls this; it plays the channel and holds via scheduleLiveDwellRecheck().
        // The rule itself lives in WallZones.target, shared with every wall zone, so the group
        // scheduler and a wall layout can never disagree about where a timeline is.
        val t = WallZones.target(
            items.map { WallZones.SlotItem(it.durationSec, scheduleAllows(it), isLiveStream(it)) },
            syncedNowMs
        ) ?: return null
        return GroupTarget(t.index, t.posSec, t.nextIndex, t.secToBoundary)
    }

    // Playable NOW = schedule-active AND its content is downloaded/available — and, offline, not an
    // item that needs the network while something cached could take its turn (OfflineGate, point 1).
    private fun playableNow(i: Int): Boolean =
        i in items.indices && scheduleAllows(items[i]) && contentReady(items[i]) && !offlineSkip(i)

    /** Scheduled, and we hold bytes for it — but their revision could not be confirmed. */
    private fun playableStale(i: Int): Boolean =
        i in items.indices && scheduleAllows(items[i]) && contentUsable(items[i]) && !offlineSkip(i)

    private fun hasLocalBytes(it: PlaylistItem): Boolean = contentReady(it) || contentUsable(it)

    private fun offlineSkip(i: Int): Boolean =
        OfflineGate.shouldSkip(cannotLoad, items, i, ::scheduleAllows, ::hasLocalBytes)

    /*
     * OFFLINE FALLBACK, the half that reacts to an item ACTUALLY failing (OfflineGate, point 2).
     *
     * failingSince is the start of the current run of web-load failures, and it survives the playlist
     * re-showing the same failing item on its timer — that is what lets a 10-second widget still
     * reach the 30-second cover instead of restarting the count every turn. Cleared by a successful
     * load and by anything that does not need the network taking the screen.
     */
    private var failingSince = 0L
    private var offlineCoverShowing = false
    private var coverRunnable: Runnable? = null

    /** The fullscreen web item on screen failed to load (MainActivity, from WebViewSupport). */
    fun onNetworkItemFailed() {
        val item = currentItem ?: return
        if (!isRunning || held || wallFollower || offlineCoverShowing || !OfflineGate.needsNetwork(item)) return
        val now = System.currentTimeMillis()
        if (failingSince == 0L) failingSince = now
        // Something cached can play instead: give it the turn now. The failure has already been
        // recorded against this item, so the selection below passes over it (and over every network
        // item, if the server is unreachable too).
        if (OfflineGate.hasOfflineAlternative(items, ::scheduleAllows, ::hasLocalBytes)) {
            Log.i("PlaylistController", "offline: ${item.filename} failed to load — playing cached content instead")
            next()
            return
        }
        // Nothing cached: the page stays hidden and keeps retrying. After a sustained run, cover it
        // with the standby image if there is one (no standby = the hidden, retrying page is all
        // there is, which is still better than an error page).
        if (buildDefaultItem() == null) return
        if (OfflineGate.shouldCover(failingSince, now)) { showOfflineCover(); return }
        if (coverRunnable == null) {
            val r = Runnable {
                coverRunnable = null
                val cur = currentItem
                if (failingSince > 0L && cur != null && OfflineGate.needsNetwork(cur) && !offlineCoverShowing) showOfflineCover()
            }
            coverRunnable = r
            handler.postDelayed(r, maxOf(MIN_ADVANCE_MS, failingSince + OfflineGate.COVER_AFTER_MS - now))
        }
    }

    /** A web load succeeded: the run of failures is over. */
    fun onNetworkItemRecovered() {
        failingSince = 0L
        cancelCover()
    }

    private fun cancelCover() {
        coverRunnable?.let { handler.removeCallbacks(it) }
        coverRunnable = null
    }

    /*
     * Standby image over a web item that cannot load. Not an advance: currentIndex stays on the
     * failing item and no advance timer runs, so the playlist does not churn black-cover-black while
     * the network is gone. Every recheck asks two questions — could the item load now (the server is
     * reachable and its last failure has aged out: re-show it, which reloads it), or has something cached become playable (a download finished) — and
     * otherwise leaves the cover up.
     */
    private fun showOfflineCover() {
        val dflt = buildDefaultItem() ?: return
        if (!dflt.isRemote && !hasLocalBytes(dflt)) return
        Log.i("PlaylistController", "offline: covering ${currentItem?.filename} with the standby image")
        cancelAdvance()
        cancelCover()
        offlineCoverShowing = true
        onItemChanged(dflt)
        defaultShowing = false
        scheduleCoverRecheck()
    }

    private fun scheduleCoverRecheck() {
        cancelRetry()
        retryRunnable = Runnable {
            if (!isRunning || !offlineCoverShowing) return@Runnable
            when {
                currentItem?.let { !cannotLoad(it) } == true -> { Log.i("PlaylistController", "retrying ${currentItem?.filename}"); playCurrentItem() }
                OfflineGate.hasOfflineAlternative(items, ::scheduleAllows, ::hasLocalBytes) -> next()
                else -> scheduleCoverRecheck()
            }
        }
        handler.postDelayed(retryRunnable!!, OFFLINE_COVER_RECHECK_MS)
    }

    /*
     * Strict first, stale only if strict finds nothing. Every selection goes through these two so a
     * future call site cannot accidentally get one pass and not the other — which is precisely how
     * the single-pass version came to be the only behaviour.
     */
    private fun firstPlayable(): Int {
        if (playbackOrder == "shuffle" || playbackOrder == "weighted") {
            var from = -1
            repeat(items.size) {
                val cand = PlayOrder.nextIndex(items, from, ::scheduleAllows, playbackOrder, playOrderState)
                if (cand < 0) return -1
                if (playableNow(cand) || playableStale(cand)) return cand
                from = cand
            }
            return -1
        }
        return PlaylistSelection.firstPlayableOrStale(items.size, { playableNow(it) }, { playableStale(it) })
    }

    private fun nextPlayable(from: Int): Int {
        if (playbackOrder == "shuffle" || playbackOrder == "weighted") {
            var f = from
            repeat(items.size) {
                val cand = PlayOrder.nextIndex(items, f, ::scheduleAllows, playbackOrder, playOrderState)
                if (cand < 0) return -1
                if (playableNow(cand) || playableStale(cand)) return cand
                f = cand
            }
            return -1
        }
        return PlaylistSelection.nextPlayableOrStale(items.size, from, { playableNow(it) }, { playableStale(it) })
    }

    // Existence only — must not consume the shuffle bag.
    private fun firstActiveIndex(): Int {
        for (i in items.indices) if (scheduleAllows(items[i])) return i
        return -1
    }

    // Screen-resilience: the scheduled item(s) exist but their content isn't downloaded yet.
    // NEVER blank a screen that is already showing content — keep it and re-check soon (the
    // background download finishes, or the watchdog restores connectivity). Only show the defined
    // waiting/setup state on a fresh device that has never played anything.
    private fun onContentNotReady() {
        cancelAdvance()
        when (PlaylistSelection.whenNonePlayable(hasContentOnScreen)) {
            PlaylistSelection.NonePlayable.KEEP_CURRENT -> { /* leave current content on screen */ }
            PlaylistSelection.NonePlayable.SHOW_WAITING -> {
                hasContentOnScreen = false
                (onWaitingForContent ?: onNothingScheduled ?: onPlaylistEmpty)()
            }
        }
        scheduleContentRecheck()
    }

    // Re-evaluate playability shortly (a pending download may have finished / a daypart opened).
    // Faster than the schedule re-check because a finished download should play promptly.
    private fun scheduleContentRecheck() {
        cancelRetry()
        retryRunnable = Runnable {
            if (isRunning && items.isNotEmpty()) {
                if (firstActiveIndex() < 0) { showNothingScheduled(); return@Runnable }
                // Include currentIndex when nothing is on screen: there it is the intended START,
                // not a position that has had its turn. Skipping it dropped item 1 on every cold
                // start, because a fresh panel always gets the playlist before the media.
                val idx = PlaylistSelection.recheckIndex(items.size, currentIndex, hasContentOnScreen) { playableNow(it) }
                if (idx >= 0) { currentIndex = idx; playCurrentItem() } else onContentNotReady()
            }
        }
        handler.postDelayed(retryRunnable!!, CONTENT_RECHECK_MS)
    }

    // A dwell-0 live HLS channel has no advance timer and its stream never ends, so nothing would
    // otherwise move off it when its schedule window closes. Poll eligibility on the standard recheck
    // cadence: advance the moment scheduleAllows() flips false, otherwise leave the channel playing
    // untouched (no restart, no busy-loop). This is the ONLY thing that advances a dwell-0 live item.
    private fun scheduleLiveDwellRecheck() {
        cancelRetry()
        retryRunnable = Runnable {
            val item = currentItem
            if (isRunning && !wallFollower && item != null && isLiveStream(item) && item.durationSec <= 0) {
                if (!scheduleAllows(item)) next()
                else scheduleLiveDwellRecheck()
            }
        }
        handler.postDelayed(retryRunnable!!, CONTENT_RECHECK_MS)
    }

    // Every item filtered out: show the idle screen and re-check shortly, since a
    // daypart may open. (Boundary re-evaluation otherwise happens on advance.)
    private fun showNothingScheduled() {
        cancelAdvance()
        hasContentOnScreen = false // the daypart genuinely closed — a defined idle, not a blank-bug
        // Idle state (b): a playlist exists but every item is filtered out by its schedule (off-times).
        // Show the standby image when one is set, else the nothing-scheduled text.
        if (!renderDefaultContent()) (onNothingScheduled ?: onPlaylistEmpty)()
        cancelRetry()
        retryRunnable = Runnable {
            if (isRunning && items.isNotEmpty()) {
                val idx = firstActiveIndex()
                if (idx >= 0) { currentIndex = idx; playCurrentItem() } else showNothingScheduled()
            }
        }
        handler.postDelayed(retryRunnable!!, 30_000L)
    }

    /**
     * The audio block, with URLs made absolute.
     *
     * ⚠️ ABSOLUTE, ALWAYS. The server sends `/uploads/content/...`; ExoPlayer has no document to
     * resolve a relative path against and simply fails. serverBase is the same value every other
     * media path here is built on.
     */
    internal fun parseSlideAudio(o: JSONObject?): SlideAudio? {
        if (o == null) return null
        fun abs(u: String?): String? {
            if (u.isNullOrEmpty()) return null
            if (u.startsWith("http://") || u.startsWith("https://")) return u
            val base = (serverBase?.invoke() ?: "").trimEnd('/')
            return if (base.isEmpty()) null else base + u
        }
        val a = SlideAudio(
            voUrl = abs(if (o.isNull("vo_url")) null else o.optString("vo_url", "")),
            voVolume = o.optDouble("vo_volume", 1.0).toFloat(),
            musicId = if (o.isNull("music_id")) null else o.optString("music_id", "").ifEmpty { null },
            musicUrl = abs(if (o.isNull("music_url")) null else o.optString("music_url", "")),
            musicVolume = o.optDouble("music_volume", 0.4).toFloat(),
            musicAtMs = o.optDouble("music_at", -1.0).let { if (it >= 0) (it * 1000).toLong() else null },
        )
        return if (a.isEmpty) null else a
    }

    private fun parseTags(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "").trim()
            if (s.isNotEmpty()) out.add(s)
        }
        return out
    }

    private fun parseSchedules(arr: JSONArray?): List<ScheduleEval.Block> {
        if (arr == null) return emptyList()
        val out = ArrayList<ScheduleEval.Block>(arr.length())
        for (j in 0 until arr.length()) {
            val s = arr.getJSONObject(j)
            val d = s.getJSONArray("days")
            val days = HashSet<Int>(d.length())
            for (k in 0 until d.length()) days.add(d.getInt(k))
            out.add(
                ScheduleEval.Block(
                    days = days,
                    start = s.getString("start"),
                    end = s.getString("end"),
                    startDate = if (s.isNull("start_date")) null else s.optString("start_date").ifEmpty { null },
                    endDate = if (s.isNull("end_date")) null else s.optString("end_date").ifEmpty { null }
                )
            )
        }
        return out
    }
}

/**
 * Pure decision for re-arming self-advance when follower mode (video wall / group sync) is turned
 * off, extracted so it's unit-testable without a Handler or Android runtime — same seam pattern as
 * TierLogic / ManagedLogic.
 *
 * Returns the delay to schedule, or null when nothing should be armed. The remaining slot is
 * measured from when the item actually started, so leaving sync 8s into a 10s image advances in
 * ~2s rather than restarting the full duration. A slot that already elapsed yields 0 and the
 * caller's MIN_ADVANCE_MS backstop keeps it off a busy loop.
 */
object FollowerExit {
    fun resumeDelayMs(
        isRunning: Boolean,
        isImageOrWidget: Boolean,
        slotMs: Long,
        elapsedMs: Long
    ): Long? {
        if (!isRunning) return null          // nothing is playing; playCurrentItem() will arm it
        if (!isImageOrWidget) return null    // video advances from its completion callback
        return (slotMs - elapsedMs).coerceAtLeast(0L)
    }
}
