package com.remotedisplay.player.telemetry

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.util.Log
import com.remotedisplay.player.admin.STPolicy
import org.json.JSONArray

/**
 * What THIS panel can actually do, right now.
 *
 * The dashboard used to offer every control to every display, so buttons that could never work on
 * a given panel sat there and did nothing when pressed. The server-side vocabulary lives in
 * `server/lib/player-capabilities.js`; these strings must match it exactly, because an unknown
 * name is dropped on arrival and a renamed one silently removes a control from every panel still
 * reporting the old spelling.
 *
 * ⚠️ Computed at REGISTRATION, not build time. Almost everything interesting here is runtime state
 * an APK cannot know about itself: accessibility gets switched on months after install, device
 * owner is granted by a provisioning flow, WRITE_SETTINGS is a per-device grant an operator may
 * revoke. A static list would be wrong on the same hardware from one boot to the next.
 *
 * The rule when uncertain is to UNDER-claim. A missing control is a support question; a control
 * that appears to work and does nothing is a bug report, and on a panel nobody can reach it is an
 * expensive one.
 */
object PlayerCapabilities {

    /**
     * The capability set for this device, as a JSON array ready to attach to the register payload.
     * Never throws: a failure here must not cost the panel its registration, so the worst case is
     * an empty declaration, which the server reads as "declares nothing meaningful".
     */
    fun declare(context: Context): JSONArray {
        val caps = mutableListOf<String>()
        try {
            val policy = STPolicy(context)
            val isOwner = policy.isDeviceOwner()
            val canInstall = policy.canInstallSilently()
            val canWriteSettings = try { Settings.System.canWrite(context) } catch (_: Throwable) { false }
            val accessibility = DeviceInfo(context).isAccessibilityEnabled()

            /*
             * A video wall played as one TV (player/WallZoneRenderer.kt, slide_sync). Slides put their motion on
             * the wall's clock with document.getAnimations, WebView 84. A screen that shows only signed pages
             * (trust/) cannot: the page for a wall is another page. Without this the whole wall plays as before.
             */
            val webView = com.remotedisplay.player.kiosk.WebViewVersion.chromeMajor(
                try { android.webkit.WebSettings.getDefaultUserAgent(context) } catch (_: Throwable) { null }) ?: 0
            val trust = com.remotedisplay.player.trust.Trust.get(context)
            if (webView >= 84 && !trust.enforce && !trust.locked) caps += "playback.wall_slides"

            // ---- always true on the Android player -------------------------------------------------
            // Every content type the playlist engine renders, plus the layout features built on it.
            caps += listOf(
                "playback.video", "playback.image", "playback.widget", "playback.youtube",
                // The player can consume these clips; the server still gates generation on the
                // display's native video plane and high-resolution output.
                "playback.image_as_video",
                // Live HLS channels (mime_type video/hls, an .m3u8 remote_url). ExoPlayer plays these
                // natively once media3-exoplayer-hls is on the classpath — this build bundles it — so
                // the claim is unconditional, exactly like playback.video/playback.youtube beside it.
                "playback.hls",
                // Native RTSP camera/stream playback via ExoPlayer + media3-exoplayer-rtsp (bundled).
                // Android-only capability: no browser/BrightSign/Tizen/e-ink player declares it, so the
                // server's strip keeps rtsp items off screens that cannot open rtsp://.
                "playback.rtsp",
                // rtsps:// cameras (RTSP over TLS), certificate checked unless the item says
                // tls_self_signed (player/RtspSources.kt). Separate so the server never sends rtsps
                // to a 3.0.1 player, which would open it as plain RTSP.
                "playback.rtsps",
                // A fisheye camera shown as a normal 16:9 view, steered by camera_view and touch
                // (player/FisheyeGlView.kt). Full-screen items; zones show the circle as it comes.
                "playback.fisheye",
                // The ONVIF relay (net/OnvifRelay.kt): this screen probes and talks to cameras on its own
                // LAN for the server, private addresses only. Needs nothing beyond INTERNET.
                "onvif.bridge",
                "playback.zones", "playback.transitions", "playback.pip",
                // 3.0 campaigns: a playlist whose items are whole layouts (player/CampaignPlayer.kt).
                // In no server baseline: an older APK gets the plain fallback list instead.
                "layout.campaign",
                // HOLD items (application/x-st-hold, hold://blank | hold://freeze): fullscreen
                // (MediaPlayerManager.holdFreeze/holdBlank on the item's timer, or the group/wall
                // tick), normal zones (ZoneManager) and wall zones. In no server baseline: an older
                // APK would skip one as an unknown type, so only this declaration lets them through.
                "playback.hold",
                // Zones on a VIDEO WALL (WallZoneRenderer): the wall's layout in percent of the
                // player rect, drawn in the wall-transformed stage, every zone on the shared clock
                // with the group scheduler's slot rule; no leader relay while active.
                "playback.wall_zones",
                // Mounting a server-flattened HTML bundle is the widget WebView with a different
                // URL, so this build can always do it. It says nothing about offline: nothing here
                // unpacks an archive, so a bundle needs the server even on a panel that caches media.
                "playback.bundle",
                // #473: webpage widgets with config.interactive render as walk-up kiosk pages.
                "playback.web_interactive",
                // Slide decks with a voiceover / music bed. SlideAudioPlayer owns two ExoPlayers of
                // its own, outside the widget WebView that draws the slide — so this build really
                // does make the sound. Note the android BASELINE in player-capabilities.js does NOT
                // grant it: a fielded panel on an older APK renders the slide silently, and would be
                // lying if the server claimed it on the panel's behalf. This line is how an updated
                // panel earns it.
                "playback.slide_audio",
                // Mute reaches the YouTube embed through the IFrame API bridge, not just <video>,
                // so this is a real claim rather than the half-truth the browser players carried.
                "audio.mute", "audio.volume",
                // Native view rotation: the ExoPlayer surface sits inside the rotated view, so video
                // turns with the graphics. No hardware-plane problem here.
                "display.rotation",
                // #964: the Identify overlay (remote/IdentifyOverlay.kt), drawn above playback.
                "display.identify",
                // Media on a USB drive / SD card (data/MediaStorage.kt, command set_media_storage).
                "storage.media_location",
                // Per-window overlay dim (WindowManager.LayoutParams.screenBrightness) — Tier 0, no
                // permission, works at any privilege level. Distinct from "system.brightness" below,
                // which writes the system-wide setting and DOES need WRITE_SETTINGS or owner.
                // Declared here because the android BASELINE already grants it: without this line an
                // updated panel replaces the baseline with a declared set that lacks it, and LOSES
                // the dim slider it had before it updated.
                "display.brightness",
                // Capture, at ANY privilege level. captureScreen() is a three-rung fallback —
                // MediaProjection (system-wide, needs consent), then the accessibility screenshot
                // API, then ScreenshotCapture.captureView, which is a plain view draw with no
                // permission check of any kind. The last rung is narrower than the others (the
                // player's own window, foreground only) but on a kiosk panel that window IS the
                // content, so the operator gets a picture rather than a refusal.
                //
                // Declared unconditionally for the same reason display.brightness is: the android
                // BASELINE grants both, and a declared set replaces the baseline rather than
                // merging with it. Gating on accessibility meant a panel LOST live view and
                // screenshots by updating, while the fallback that still served them kept working.
                // It also made granting MediaProjection invisible — consent was given, capture
                // genuinely started, and the server went on refusing because nothing re-declared.
                "remote.screenshot", "remote.stream",
                // Input is plain view dispatch and works regardless of privilege.
                "remote.input",
                // #talk: voice intercom (TalkService + AudioTalker). WebRTC audio over the same
                // go2rtc path as remote.stream; needs only RECORD_AUDIO, no MediaProjection.
                // remote.talk = can play the operator's audio/webcam (one-way / PA); remote.mic =
                // also has a microphone to send back (unlocks 2-way). Android has both.
                "remote.talk", "remote.mic",
                // 3.0 screen share: receive a person's screen peer to peer and show it fullscreen
                // (remote/ScreenShareReceiver + ScreenShareOverlay). The same bundled libwebrtc as
                // Talk, receive-only (no permission at all), so it holds on every panel this APK runs on.
                "remote.screen_share",
                // ...and several presenters at once: up to 4 tiled (2x2), one spotlighted full screen
                // with the others connected but hidden, and only one presenter's sound playing. Without
                // this the server never sends a second session to this screen.
                "remote.screen_share_tiles",
                // #312 follow-up: accept a server-URL rewrite from the dashboard, VERIFYING the new
                // address is reachable before committing and rolling back if not (see
                // WebSocketService's set_server_url handler). Declared because we do that
                // verify-then-commit, which is the whole reason the command is gated.
                "remote.set_server_url",
                // The player restarts itself; the OTA checker updates the APK.
                "system.restart_player", "system.self_update",
                // Clock-derived group sync is platform-independent.
                "sync.clock",
                // Content is cached to local storage and survives a server outage.
                "offline.cache",
                // #818: the player accepts the server-resolved UTC schedule timeline (offline_plan),
                // pre-caches every state's media, and transitions between scheduled playlists and
                // idle gaps while disconnected instead of replaying its last non-empty playlist past
                // the end of its schedule (OfflinePlan + MainActivity's plan driver). In no server
                // baseline: an older APK never sees the plan (the server strips it), so this
                // declaration is what earns it. Unconditional, like offline.cache above it.
                "offline.schedule_plan",
                // The player holds a suspension itself (SuspendGate): every engine stops, the card
                // stays, no proof-of-play, no offline replay. Without it the server sends the
                // one-item paused page instead of the suspended flag (server lib/paused-card.js).
                "player.suspend_hold",
                // Checks the signature that follows a playlist, report only (trust/TrustGuard).
                "playlist.verify",
                // 3.0 site cache: DownloadCoordinator tries the site's LAN cache box first and keeps
                // the bytes only if they hash to the origin's sha256 (ContentCache.fetchFromSiteCache),
                // falling back to the origin on any failure. Declared so the payload carries the box.
                "net.site_cache",
                // A meeting-room display's buttons work here: PlaylistController passes the page its
                // #panel capability. The server's no-show release waits for a screen with this.
                "room.panel",
                // App-UID `sh -c`. Deliberately NOT gated on device owner: it runs at any tier and
                // is the diagnostic path the dashboard already relies on. Gated server-side instead.
                "system.shell",
                // Device health, report only (telemetry/OsHealth.kt): the security patch date on every
                // device, a pending system update as device owner. Installs nothing.
                "system.os_health"
            )

            // ---- conditional on runtime state -------------------------------------------------------

            // The screen's own HDMI input as an item (LiveInput). Only when the system actually lists
            // an HDMI passthrough input this app can tune — a Fire TV Cube or an Android TV box with
            // HDMI in. A Fire TV Stick, a phone or a tablet has none, and the server's strip then
            // keeps live-input items off it rather than sending something it would only skip.
            try {
                if (com.remotedisplay.player.player.LiveInputPlayer.deviceHasInput(context)) caps += "playback.hdmi_in"
            } catch (_: Throwable) {}

            // #1174: a video codec this box has no decoder for (an Amlogic S905L3 on Android 9 has no
            // AV1, so a 1080p YouTube download plays as nothing). The list itself rides beside the
            // capabilities (WebSocketService.putIdentity, missing_video_codecs); the server then sends
            // such videos as H.264 copies. Nothing missing, or a probe that failed: not declared.
            try {
                if (missingVideoCodecs().isNotEmpty()) caps += "playback.missing_video_codecs"
            } catch (_: Throwable) {}

            // Audience counting: a camera this player could count with. A statement of ability only;
            // whether it counts is the organization's switch, sent in the payload.
            try {
                if (com.remotedisplay.player.audience.AudienceController.deviceHasCamera(context)) caps += "audience.camera"
            } catch (_: Throwable) {}

            // #1305: a Hisense display that answers on its own IP Control has both halves with no grant at all.
            val hisense = com.remotedisplay.player.power.HisensePanel.answered(context)

            // Display power is asymmetric and only honest when BOTH halves exist. screen_off needs
            // owner, device-admin FORCE_LOCK, or accessibility; screen_on now works anywhere via a
            // wake lock (WAKE_LOCK is a normal permission). So the binding constraint is the OFF
            // path — offering a control that sleeps a panel it cannot wake would be the worst
            // possible version of this feature.
            if (isOwner || policy.isAdminActive() || accessibility || hisense) caps += "display.power"

            /*
             * An UNATTENDED weekly backlight schedule. Declared under the SAME condition as
             * display.power and never on its own, because the asymmetry above becomes much more
             * expensive once nobody is pressing the button.
             *
             * The comment on display.power weighs "offering a control that sleeps a panel it cannot
             * wake" and settles it by requiring the OFF path. A schedule raises the stakes on the
             * other half: a panel that sleeps itself at 22:00 and cannot wake is not a dead button,
             * it is a site visit — and the screen looks like failed hardware until someone makes
             * one. Both halves are present here (wake is a wake lock, which needs only WAKE_LOCK,
             * held already), so the condition is the same; it is stated separately so that if the
             * two ever diverge, THIS one keeps the stricter test.
             *
             * The server gates set_power_schedule on this name rather than on display.power
             * precisely so a build that has one and not the other is never sent a schedule.
             */
            if (isOwner || policy.isAdminActive() || accessibility || hisense) caps += "display.power_schedule"

            /*
             * Device-side REST. UNCONDITIONAL: performing an HTTP request needs only INTERNET,
             * which this app already holds and cannot lose at runtime — unlike every other
             * capability in this block, which depends on a grant that can be taken away.
             *
             * It is declared here rather than in the static list above only to keep the whole
             * net.* surface in one place; there is no runtime condition to test. The SERVER still
             * gates the command on it, which is what stops a fielded player (declaring nothing,
             * falling back to a baseline that omits it) being sent something it would drop.
             */
            caps += "net.http_request"

            // #720: the Wi-Fi networks listed on the device page. HOW (owner / direct / suggestions) is
            // device_info.wifi_mode; the capability only says the player can manage them at all.
            if (com.remotedisplay.player.net.WifiNetworkManager.modeFor(context) != com.remotedisplay.player.net.WifiModeLogic.UNSUPPORTED) caps += "net.wifi"

            // Owner-only reboot. Off-owner it degrades to an accessibility power DIALOG, which needs
            // someone standing at the screen — not a remote capability.
            if (isOwner) caps += "system.reboot"

            // Silent lock-task. Off-owner startLockTask() gives screen pinning, which prompts for
            // confirmation — unusable on a panel with no input, so not claimed.
            if (isOwner) caps += "system.kiosk"

            // The privilege itself, declared as a capability. Every #161 Tier-2 command
            // (lock_now / power_menu / status_bar / block_uninstall / unblock_uninstall) gates on
            // this name. No player declared it, so the server accepts "system.kiosk" as a stand-in —
            // exact, because kiosk is itself owner-only, but a stand-in nonetheless. Declaring the
            // canonical name makes those refusals say what they mean and lets the stand-in retire.
            if (isOwner) caps += "system.device_owner"

            // Owner-only clock control.
            if (isOwner) caps += "system.time"

            // Silent install: device owner, or a foreign DPC that delegated the install scope.
            if (canInstall) caps += "system.install_apk"

            // System-wide brightness and screen-off timeout: WRITE_SETTINGS, or an owner writing the
            // setting directly. Per-window dimming works at any tier but is not what the operator
            // means by "brightness", so it does not earn the claim on its own.
            if (canWriteSettings || isOwner) caps += listOf("system.brightness", "system.screen_timeout")

            Log.i(TAG, "Capabilities: ${caps.size} declared (owner=$isOwner install=$canInstall " +
                "writeSettings=$canWriteSettings a11y=$accessibility)")
        } catch (e: Throwable) {
            // An empty array is honest here. Falling back to "everything" would put us straight back
            // to buttons that do nothing, which is the failure this whole model exists to remove.
            Log.w(TAG, "Capability detection failed: ${e.message}")
        }
        return JSONArray(caps)
    }

    /*
     * #1174: the source codecs the server can make an H.264 copy of, by the name the server uses
     * (server/lib/video-variants.js H264_SOURCE_CODECS), and the MIME type MediaCodecList lists a
     * decoder under. String literals on purpose: MediaFormat.MIMETYPE_VIDEO_AV1 is API 29, minSdk 23.
     */
    private val PROBED_VIDEO_CODECS = linkedMapOf(
        "av1" to "video/av01",
        "vp9" to "video/x-vnd.on2.vp9",
        "hevc" to "video/hevc",
    )

    @Volatile private var missingCodecsCache: List<String>? = null

    /**
     * Which of av1 / vp9 / hevc this device has NO decoder for (hardware or software), probed once
     * from MediaCodecList: the decoders a box has do not change while the app runs. Empty when every
     * one is there, and also when the probe itself fails: under-claim, so the server keeps sending
     * the originals exactly as before.
     */
    fun missingVideoCodecs(): List<String> {
        missingCodecsCache?.let { return it }
        val missing = mutableListOf<String>()
        try {
            val infos = android.media.MediaCodecList(android.media.MediaCodecList.REGULAR_CODECS).codecInfos
            for ((name, mime) in PROBED_VIDEO_CODECS) {
                val hasDecoder = infos.any { info ->
                    !info.isEncoder && info.supportedTypes.any { it.equals(mime, ignoreCase = true) }
                }
                if (!hasDecoder) missing += name
            }
        } catch (e: Throwable) {
            Log.w(TAG, "Video decoder probe failed: ${e.message}")
            return emptyList()
        }
        Log.i(TAG, "Video decoders missing: ${if (missing.isEmpty()) "none" else missing.joinToString(",")}")
        missingCodecsCache = missing
        return missing
    }

    /** The list for the register payload (`missing_video_codecs`). Never throws. */
    fun missingVideoCodecsJson(): JSONArray =
        try { JSONArray(missingVideoCodecs()) } catch (_: Throwable) { JSONArray() }

    private const val TAG = "PlayerCapabilities"
}

/*
 * Deliberately NOT declared on Android, so the dashboard stops offering them:
 *
 *   display.resolution  Setting the output mode needs system/root. The panel runs at whatever the
 *                       display negotiated and an app cannot change it.
 *   sync.native         Frame-accurate hardware sync is a BrightSign SyncManager feature. Android's
 *                       clock-derived group sync is declared instead, which is what it actually has.
 */
