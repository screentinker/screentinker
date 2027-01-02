"""The ScreenTinker native Raspberry Pi player — process wiring.

Two threads, one rule each:
  * the Qt (main) thread owns the scene and every playback decision: Stage, PlaybackEngine, the
    PlaylistController timers, the power schedule, the trigger overlay;
  * the network thread runs one asyncio loop: the device socket, downloads, LAN listeners, the
    remote shell, OTA, http_request.
Crossing is explicit: on_ui(fn) queues onto Qt, on_net(coro) schedules onto the loop. Nothing else
may touch the other side's objects.

Every command — from the dashboard (device:command), the local LAN API, or a remote key — goes through
dispatch_command(), the single definition, as on Android (WebSocketService's one dispatch).
"""

import argparse
import asyncio
import base64
import collections
import json
import logging
import logging.handlers
import os
import re
import signal
import sys
import threading
import time
import urllib.parse

from PySide6.QtCore import QObject, QTimer, QUrl, Signal
from PySide6.QtGui import QGuiApplication
from PySide6.QtQuick import QQuickWindow  # noqa: F401 — makes rootObjects() come back as QQuickWindow (grabWindow)

from . import capabilities
from .trust import watch as trust_watch
from .trust.guard import TrustGuard, before_trouble, keep_history
from .logic import web_engine as WE
from .config import Config
from .logic import screen_share
from .logic import identify
from .logic import display_name
from .logic.kiosk import SessionQueue
from .logic.offline_play_queue import OfflinePlayQueue, make_play
from .net import device_http, onvif_relay
from .net.link import DeviceLink
from .net.safe_http import no_downgrade
from .net.triggers import TriggerManager
from .player.cache import ContentCache, DownloadCoordinator, trigger_content_ids
from .player.cover import LocalCover
from .player.engine import PlaybackEngine
from .player.slide_cache import SlidePageCache, media_entries, safe_id
from .platform import audio, brightness, deviceinfo, display, ops, privileged, shell
from .system.audience import AudienceController
from .system.os_health import OsHealth
from .system.power_schedule import PowerSchedule
from .system.presence import PresenceSensor
from .system.status_display import LastProblem, StatusDisplay
from .system.updater import Updater
from .ui.extras import QueueChimePlayer, SlideAudio, TriggerOverlay, new_frame_key, rtc_page
from .ui import codec_probe
from .ui.attract import AttractLoop
from .ui.kiosk import KioskSession
from .ui.stage import Stage
from .version import VERSION
from .ui.poster_scale import scale_poster


log = logging.getLogger("app")

# How far back a reported moment may lie (a cover command's `at`). The server applies the same bound.
MAX_AGO_MS = 120_000


def _ago_ms(at_ms, now_ms=None):
    """How long ago at_ms was, as the wire's ago_ms: the server subtracts it from its own clock, so a
    player whose clock is off still reports the right moment. 0 = now (or no moment given)."""
    if not at_ms:
        return 0
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    return int(min(max(0, now_ms - int(at_ms)), MAX_AGO_MS))

HERE = os.path.dirname(os.path.abspath(__file__))
EXIT_BY_OPERATOR = 42
# Windows: another player of the same instance already holds this session's lock. Not 0, so the helper
# can tell "a second copy was started by hand" from a clean exit and say so instead of backing off (#927).
EXIT_ALREADY_RUNNING = 43


class _UiPost(QObject):
    call = Signal(object)

    def __init__(self):
        super().__init__()
        self.call.connect(self._run)

    def _run(self, fn):
        try:
            fn()
        except Exception:
            log.exception("ui call failed")


class RemoteLogHandler(logging.Handler):
    """set_debug: mirror the player's own log to the dashboard's device log (Android DebugLog)."""

    def __init__(self, app):
        super().__init__(logging.INFO)
        self.app = app

    def emit(self, record):
        if self.app.debug_mirror and record.name not in ("link",):
            try:
                self.app.log_remote(record.levelname.lower(), record.name, record.getMessage(), mirror=True)
            except Exception:
                pass


class App:
    def __init__(self, args):
        self.args = args
        self.config = Config(args.state_dir)
        self.trust = TrustGuard(self.config, lambda level, msg: self.log_remote(level, "signing", msg))   # signing (trust/)
        if args.server:
            self.config.server_url = args.server
        self.trust.note_server(self.config.server_url)
        self.trust.forget_if_asked(int(self.config.system_value("forget_signer") or 0))
        self.trust.allow_shell = self.config.system_value("allow_remote_shell") is True
        self.qt = QGuiApplication.instance()
        self._operator_exit = False     # the on-screen "Exit player" was chosen (see run())
        self._reexec = None             # argv to exec after Qt exits: restart into an upgraded package
        self._post = _UiPost()
        self.stage = Stage(self)
        self.cache = ContentCache(os.path.join(self.config.state_dir, "content"))
        self.cache.check = self._file_arrived
        # A poster download or scaling cut off by the last shutdown leaves a source or a half-written
        # copy; nothing is in flight yet, so they go now (player/video_poster.py).
        try:
            self.cache.remove_poster_leftovers()
        except Exception:
            pass
        # #969: slide pages and their fonts (player/slide_cache.py); the media is in self.cache.
        self.slide_pages = SlidePageCache(os.path.join(self.config.state_dir, "slide_pages"))
        self.slide_pages.trust, self._page_tries = self.trust, {}
        self._slide_fetching = set()
        self._slide_session = None
        self.transitions_dir = self._find_transitions()
        self.engine = PlaybackEngine(self)
        self.slide_audio_player = SlideAudio(lambda: self.config.server_url)
        self.queue_chime_player = None  # created on the first chime (ui/extras.QueueChimePlayer)
        self.triggers_ui = TriggerOverlay(self)
        # Another app's window over this screen, reported on the local API (cover_start / cover_end).
        self.cover = LocalCover(lambda: self.engine.controller, self.overlay_play)
        # #845: any trigger on screen hides and silences the screen share (logic/screen_share.py).
        self.share_suppression = screen_share.Suppression(
            lambda: bool(self.stage.triggerVisible),
            lambda on: self.stage.rtcCommand.emit(screen_share.suppress_js(on)),
            lambda fn: QTimer.singleShot(0, fn))
        self.stage.triggerVisibleChanged.connect(self.share_suppression.poke)
        self.power = PowerSchedule(self.config, self._apply_power_schedule, lambda st: None)
        # #1311: a presence sensor on the header puts the screen in standby while nobody is there. An alert, a call or a shared
        # screen counts as somebody.
        self.presence = PresenceSensor(self.config, ops.input_pin, lambda off: self.set_blank(off, reason="presence"),
                                       lambda: bool(self.stage.triggerVisible) or self.talk_active or bool(self.share_id),
                                       lambda: self.power.state == "scheduled_off", self._report_info)
        self.loop = None
        self.link = DeviceLink(self.config, self)
        self.downloads = None
        self.triggers = None
        self.updater = None
        self.os_health = None
        self.pty = None
        self.poller = None
        self.play_queue = OfflinePlayQueue(path=os.path.join(self.config.state_dir, "offline-plays.json"))
        try:
            self.play_queue.load()
        except Exception:
            pass
        self._offline_open = None
        self._offline_ready = False        # registered on the current connection
        self._offline_flush_handle = None  # resends a batch that got no reply
        # The overlay's own lane (a trigger item or a cover), so its offline start never displaces the
        # base item's, and the server's support for overlay rows (play_log_overlays in the payload).
        self._offline_overlay_open = None
        self.overlay_types = frozenset()
        # #473 v2: interactive-page usage records (persisted, sent on ack) and incidents held offline.
        self.kiosk_sessions = SessionQueue(path=os.path.join(self.config.state_dir, "kiosk-sessions.json"))
        self.kiosk_sessions.load()
        self._kiosk_in_flight = False
        self._kiosk_errors = collections.deque(maxlen=10)
        # Audience counting (system/audience.py): needs the optional add-on; off unless the payload
        # turns it on. Counts only — queued here, sent on device:audience, dropped on the ack.
        self._audience_in_flight = False
        self.audience = AudienceController(
            self.config.state_dir, on_buckets=self.flush_audience,
            set_indicator=lambda on: self.on_ui(lambda: self.stage.set("audienceIndicator", on)),
            camera_override=self.config.system_value("audience_camera"))
        c = self.engine.controller
        self.kiosk = KioskSession(self.stage, self.config.state_dir, hold=c.hold, release=self._kiosk_released,
                                  skip=self.engine.kiosk_failed, error=self.send_kiosk_error, session_end=self._kiosk_session_end)
        self.kiosk.recover()
        # #1006: the idle attract loop over the kiosk item (ui/attract.py).
        self.attract = AttractLoop(self)
        self.stage.attract = self.attract
        self.kiosk.on_user_touch = self.attract.touched
        self.debug_mirror = False
        self.remote_streaming = False
        self._stream_timer = QTimer()
        self._stream_timer.setSingleShot(True)
        self._stream_timer.timeout.connect(self._stream_frame)
        self._brightness_supported = False
        # Whether the slide engine plays H.264 (ui/codec_probe.py): the last start's answer until this
        # start's probe has one, so the first register already declares what the engine can do.
        _h = self.config.get("slide_h264")
        self.slide_h264 = _h if isinstance(_h, bool) else None
        # #1281: whether the web engine plays H.264 at all (web pages, bundles, YouTube items), kept
        # the same way.
        _w = self.config.get("web_h264")
        self.web_h264 = _w if isinstance(_w, bool) else None
        # #1281: the opt-in WebView2 view for full-screen web items on Windows (ui/webview2_host.py),
        # created with the window in run(); until then only the wish is kept.
        self.webview2 = None
        self._web_engine_wanted = WE.wanted({}, self.config.system_value(WE.CONFIG_KEY), os.environ.get(WE.ENV_VAR))
        self._codec_probe = None
        self.blanked = False
        # Has this process told the hardware anything yet? A new process cannot know: the previous
        # one may have crashed with the monitor asleep (#1321), so the first set_blank always applies.
        self._power_applied = False
        self.talk_active = False
        self.live_active = False
        self.share_id = None            # 3.0 screen share: the session on screen, or None
        self.frame_key = new_frame_key()
        self.frames_port = None
        self.media_volume = self.config.get("media_volume", 1.0)
        self.window_brightness = self.config.get("window_brightness", -1.0)
        self.system_brightness = None
        self.screen_off_timeout_ms = self.config.get("screen_off_timeout_ms", 0)
        self.started_at = time.monotonic()
        logging.getLogger().addHandler(RemoteLogHandler(self))
        # A small SPI status screen, when one is attached (system/status_display.py). Off without one.
        self.last_problem = LastProblem()
        logging.getLogger().addHandler(self.last_problem)
        self.status_display = StatusDisplay(
            self.status_panel_snapshot, self.config.state_dir,
            setting=os.environ.get("ST_STATUS_DISPLAY") or self.config.system_value("status_display") or "auto")

    # ------------------------------------------------------------------ threads
    def on_ui(self, fn):
        self._post.call.emit(fn)

    def on_net(self, coro):
        if self.loop:
            return asyncio.run_coroutine_threadsafe(coro, self.loop)
        coro.close()
        return None

    def emit(self, event, payload):
        self.link.emit(event, payload)

    def _net_main(self):
        # ⚠️ Windows: the default ProactorEventLoop cannot create datagram endpoints, which the UDP
        # trigger listener needs. The selector loop can do everything this thread does (sockets, the
        # socket.io client, aiohttp, TCP servers); the Windows backend never uses asyncio subprocesses.
        loop = asyncio.SelectorEventLoop() if sys.platform == "win32" else asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        self.loop = asyncio.get_event_loop()
        self.downloads = DownloadCoordinator(self.cache, lambda: self.config.server_url,
                                             lambda cid, ok: self.on_ui(lambda: self.engine.on_download_result(cid, ok)))
        self.downloads.blocked = lambda: self.trust.locked
        self.triggers = TriggerManager(self)
        self.updater = Updater(self.config, self.emit, self.log_remote,
                               on_upgraded=lambda v: self.on_ui(lambda: self._restart_into_upgrade(v)))
        self.updater.blocked = lambda: self.trust.locked
        self.os_health = OsHealth(ops, deviceinfo.os_pretty(), self.emit, lambda: self.config.device_id, self.log_remote)
        self.pty = shell.PtyManager(self.link.aemit)
        self.poller = device_http.EndpointPoller(self.emit, lambda: not self.blanked, lambda: self.config.device_id)
        self.loop.run_until_complete(self._net_run())

    async def _net_run(self):
        """Verify first. The server is not contacted, and nothing plays, until this is done."""
        try:
            line, bad, late = await trust_watch.before_playing(self.trust, self.on_trust_note, self.config.get("trust_facts"), self.cache.cached_file, ask=self.trust.heard)
            log.info("verified before playing: lock service %s, %d wrong file(s), %d not checked in time", line, len(bad), late)
            self._wrong_files(bad)
        except Exception:
            log.exception("verify before playing")
        self.on_ui(self._begin_playback)
        self.loop.create_task(trust_watch.run(self.trust, self.on_trust_note))
        self.loop.create_task(self._net_startup())
        await self.link.run()

    def _begin_playback(self):
        """UI thread, once."""
        if not self._playing_allowed:
            self._playing_allowed = True
            self._status_changed("starting", None)
            self.engine.restore_cached()

    async def _net_startup(self):
        self._brightness_supported = await brightness.supported()
        await display.keep_awake()
        self.system_brightness = await brightness.get_level()
        v = await audio.get_volume()
        if v is not None:
            self.media_volume = v
        await self._start_frame_server()
        self.updater.start()
        self.os_health.start()
        cached = self.config.get("cached_payload")
        # Suspended: the cached payload's triggers must not arm a door that plays content.
        if isinstance(cached, dict) and not self.engine.suspension:
            await self._adopt_net_payload(cached)

    # ------------------------------------------------------------------ link handlers (net thread)
    def capabilities(self):
        caps = capabilities.declared_capabilities(self._brightness_supported)
        # A statement of ability only (the add-on is installed and a camera is there); whether it
        # counts is the organization's switch, sent in the payload.
        if self.audience.available:
            caps.append("audience.camera")
        # A wall played as one TV draws the slide from its own page: not on a screen that shows only signed ones.
        trust = getattr(self, "trust", None)
        if trust is not None and (trust.enforce or trust.locked):
            caps = [c for c in caps if c != "playback.wall_slides"]
        # The slide engine has no H.264 (the Windows build's QtWebEngine): slides' clips as WebM copies.
        if self.slide_h264 is False:
            caps.append(codec_probe.CAPABILITY)
        # #1281: a limit, not an ability. The web engine has no H.264 at all, so YouTube live streams
        # (H.264 only) stay black; the dashboard's device page says so. Not with WebView2 in use and
        # playing H.264 (the opt-in Windows view): there they play.
        wv = getattr(self, "webview2", None)
        if WE.declare_no_h264(self.web_h264, bool(wv is not None and wv.usable), wv.h264 if wv is not None else None):
            caps.append(codec_probe.NO_H264_CAPABILITY)
        return caps

    def _on_codec_probe(self, plays_h264, web_h264=None):
        """UI thread. A new answer is kept and declared at once; no answer keeps the last one."""
        self._codec_probe = None
        changed = False
        if plays_h264 is not None and plays_h264 != self.slide_h264:
            self.slide_h264 = plays_h264
            self.config.set("slide_h264", plays_h264)
            changed = True
        if web_h264 is not None and web_h264 != self.web_h264:
            self.web_h264 = web_h264
            self.config.set("web_h264", web_h264)
            changed = True
        if changed:
            self.link.request_refresh(force=True)

    @staticmethod
    def _back_on_top(win):
        try:
            from .platform.windows import display
            if win.isVisible() and display.back_on_top(int(win.winId())):
                log.info("window put back above the taskbar (it was over the player)")
        except Exception as e:
            log.warning("could not put the window back on top: %s", e)

    # ------------------------------------------------------------------ #1281 web engine
    def set_web_engine_wanted(self, payload):
        """From each payload (engine.on_payload): the dashboard's switch, unless ST_WEB_ENGINE or the
        admin config's `web_engine` says otherwise (logic/web_engine.wanted)."""
        self._web_engine_wanted = WE.wanted(payload, self.config.system_value(WE.CONFIG_KEY), os.environ.get(WE.ENV_VAR))
        if self.webview2 is not None:
            self.webview2.set_wanted(self._web_engine_wanted)

    def _start_web_engine_host(self, win):
        from .ui import webview2_host
        host = webview2_host.WebView2Host(self.stage, self.config.state_dir, on_state=self._on_web_engine_state,
                                          log_remote=self.log_remote)
        self.webview2 = host
        self.stage.native_overlay = host
        if sys.platform == "win32":
            # When that window appears or goes, Windows can put the taskbar over the player again.
            host.on_window_change = lambda: [QTimer.singleShot(ms, lambda: self._back_on_top(win)) for ms in (150, 1500)]
        self.stage._tell_overlay()        # the status card is up at start: covered from the beginning
        # The page is on screen only while its slot is the main surface's item, full screen and upright.
        self.stage.clearSurface.connect(lambda sid: host.hide() if sid == "main" else None)
        self.stage.layoutModeChanged.connect(lambda: host.hide() if self.stage.layoutMode != "single" else None)
        self.stage.rotationChanged.connect(lambda: host.drop("the screen was rotated") if self.stage.rotation else self._web_engine_handover())
        # Picture-in-picture would be under the native window: the page goes back to QtWebEngine.
        self.stage.pipsChanged.connect(lambda: host.drop("picture-in-picture is up") if self.stage.pips else self._web_engine_handover())
        for sig in (win.xChanged, win.yChanged, win.widthChanged, win.heightChanged):
            sig.connect(lambda *_: host.on_geometry_changed())
        host.set_wanted(self._web_engine_wanted)

    def _web_engine_handover(self):
        """WebView2 is ready, or what kept the page out of it (a turned screen, picture-in-picture) is
        gone: it takes the item on screen, which may be the only one and stay for hours."""
        try:
            self.engine.handover_to_webview2()
        except Exception:
            log.exception("WebView2 handover")

    def _on_web_engine_state(self, state, h264, why):
        """UI thread. WebView2 started, failed or was switched off: declare what holds now, and when
        it is ready, hand it the item already on screen (engine.handover_to_webview2)."""
        log.info("web engine: WebView2 %s%s", state, (" (%s)" % why) if why else "")
        if state == "ready":
            App._web_engine_handover(self)
        # A refresh is dropped while the socket is not up (net/link.refresh_register); the register on
        # connect carries the new answer then. A second one shortly after covers a register that was
        # already on its way with the old answer.
        self.link.request_refresh(force=True)
        QTimer.singleShot(15000, lambda: self.link.request_refresh(force=True))

    def device_info(self):
        w = self.stage.window
        scr = (w.screen() if w is not None else None) or QGuiApplication.primaryScreen()
        size = scr.size() if scr else None
        dpr = scr.devicePixelRatio() if scr else 1.0
        info = {
            # ⚠️ EMPTY on purpose: a non-empty android_version is how the server's platformFamily()
            # recognises Android. The OS goes in hardware_os_version.
            "android_version": "",
            "app_version": VERSION,
            "screen_width": int(size.width() * dpr) if size else 0,
            "screen_height": int(size.height() * dpr) if size else 0,
            "render_width": w.width() if w else 0,
            "render_height": w.height() if w else 0,
            "tier": 0,
            "device_owner": False,
            "foreign_device_owner": False,
            "can_install_silently": privileged.available(),
            "can_write_settings": self._brightness_supported,
            "overlay_granted": True,
            "accessibility_enabled": False,
            "media_volume": self.media_volume,
            "system_brightness": self.system_brightness,
            "window_brightness": self.window_brightness,
            "screen_off_timeout_ms": self.screen_off_timeout_ms,
            "presence_sensor": self.presence.info(),
            "capture_mode": "view",
            # Preload the next item: what the engine prepares right now (logic/preload.py).
            "preload_effective": self._preload_effective_info(),
            "hardware_model": deviceinfo.model(),
            "hardware_serial": deviceinfo.serial(),
            "hardware_os_version": deviceinfo.os_pretty(),
        }
        edid = deviceinfo.primary_edid_b64()
        if edid:
            info["hardware_edid"] = edid
        if self.updater:
            info.update(self.updater.info_fields())
        return info

    def display_power_state(self):
        return self.power.state

    def on_status(self, what, detail):
        if what == "connected":
            self._offline_link("connect")
        self.on_ui(lambda: self._status_changed(what, detail))

    def on_disconnected(self):
        self._offline_link("disconnect")
        self.on_ui(lambda: self._set_streaming(False))
        if self.pty:
            asyncio.ensure_future(self.pty.close_all("device_offline"))

    def on_registered(self, device_id, paired):
        self._offline_link("registered")   # DeviceLink flushes the offline backlog right after this
        self.on_ui(self.engine.on_registered)
        self.on_ui(lambda: self._status_changed("registered", paired))
        # #473 v2: sessions queued while offline (or before this boot), and incidents held offline.
        self._kiosk_in_flight = False
        self.flush_kiosk_sessions()
        self._flush_kiosk_errors()
        self._audience_in_flight = False
        self.flush_audience()

    def on_paired(self, device_id, name):
        self.on_ui(lambda: self.stage.set("pairingQr", ""))
        self.on_ui(lambda: self._status_changed("paired", name))

    def on_pair_link(self, rows):
        """#962: the QR deep link beside the pairing code (logic/pair_link.py); None hides it."""
        text = "\n".join(rows) if rows else ""
        self.on_ui(lambda: self.stage.set("pairingQr", text))

    def on_unpaired(self, reason):
        self.stop_audience()
        self.on_ui(lambda: self._status_changed("unpaired", reason))

    def stop_audience(self):
        """Unpaired or deleted (any reason, any thread): the camera stops NOW — no organization is
        asking for counts any more — and the saved payload forgets the switch, so a restart before the
        panel is paired again cannot turn it back on. The controller is thread-safe."""
        self.audience.on_payload({})
        cached = self.config.get("cached_payload")
        if isinstance(cached, dict) and "audience" in cached:
            self.config.set("cached_payload", {k: v for k, v in cached.items() if k != "audience"})

    def on_deleted(self):
        """Deleted on the dashboard (net thread): drop every downloaded asset and bundle render
        EXCEPT trigger media. Trigger items are not in a playlist and must fire from local disk the
        instant they arrive; the routine prune reclaims them later if a new payload drops them."""
        self.stop_audience()            # before the wipe: privacy first, even if the wipe fails
        engine = getattr(self, "engine", None)
        keep = trigger_content_ids(getattr(engine, "payload", None))
        removed = self.cache.prune(keep)
        bundles = getattr(engine, "bundles", None)
        if bundles is not None:
            for n in os.listdir(bundles.root):
                if n.split(".", 1)[0] in keep:
                    continue
                try:
                    os.unlink(os.path.join(bundles.root, n))
                    removed += 1
                except OSError:
                    pass
        pages = getattr(self, "slide_pages", None)
        if pages is not None:
            removed += pages.wipe()
        log.info("device deleted on server: removed %d downloaded file(s)", removed)

    def on_offline_ack(self, d):
        """device:play-offline-ack: drop what the server settled, then send the next batch (if any)."""
        if self.play_queue.on_ack(d):
            self.play_queue.save()
        return self.flush_offline_plays()

    def _offline_link(self, state):
        """'connect' / 'disconnect' / 'registered'. A reply to a batch sent before a connect or a
        disconnect can no longer arrive, so that batch is forgotten (its plays stay queued)."""
        self._offline_ready = state == "registered"
        if state != "registered":
            h, self._offline_flush_handle = self._offline_flush_handle, None
            if h is not None:
                h.cancel()
            self.play_queue.connection_changed()

    def request_refresh(self):
        self.link.request_refresh()

    def synced_now_ms(self):
        return self.link.synced_now_ms()

    def wall_now_ms(self):
        return self.link.wall_now_ms()

    def on_event(self, event, d):
        """Every app-level server event, on the net thread."""
        d = d if isinstance(d, dict) else {}
        if event == "device:playlist-update":
            signed = d.get("signed")
            if signed is not None:                    # The playlist is INSIDE the signed text
                try:
                    d = json.loads(signed["m"])["payload"]
                    if not isinstance(d, dict):
                        raise ValueError("no playlist in it")
                except (TypeError, KeyError, ValueError) as e:
                    log.warning("unreadable signed playlist: %s", e)
                    return
                why, facts = self.trust.on_signature(signed, self.config.device_id)     # a few ms, so right here: order matters
                if why == "ok":
                    self.config.set("trust_facts", facts)       # what downloads and the next start are checked against
                    asyncio.ensure_future(self._check_files(facts))
                elif self.trust.enforce:
                    return                                      # keep the last good content
            elif not self.trust.on_unsigned():
                return
            self._remember_playlist(d, signed)
            asyncio.ensure_future(self._adopt_net_payload(d))
            self.on_ui(lambda: self._adopt_ui_payload(d))
        elif event == "device:command":
            typ = str(d.get("type") or "")
            payload = d.get("payload") if isinstance(d.get("payload"), dict) else {}
            if typ == "set_server_url":
                payload = dict(payload, _signed=d.get("signed"))
            self.on_ui(lambda: self.dispatch_command(typ, payload, source="dashboard"))
        elif event == "device:content-delete":
            cid = str(d.get("content_id") or "")
            if cid:
                self.downloads.forget(cid)
                self.on_ui(lambda: self.engine.remove_content(cid))
        elif event == "device:screenshot-request":
            self.on_ui(self._send_screenshot)
        elif event == "device:remote-start":
            self.on_ui(lambda: self._set_streaming(True))
        elif event == "device:remote-stop":
            self.on_ui(lambda: self._set_streaming(False))
        elif event == "device:remote-touch":
            self.on_ui(lambda: self._remote_touch(d))
        elif event == "device:remote-key":
            self.on_ui(lambda: self._remote_key(str(d.get("keycode") or "")))
        elif event == "device:mute-changed":
            self.on_ui(lambda: self.engine.set_muted_for(str(d.get("content_id") or ""), bool(d.get("muted")),
                                                         str(d.get("widget_id") or "")))
        elif event == "device:pip-show":
            self.on_ui(lambda: self._pip_show(d))
        elif event == "device:pip-clear":
            self.on_ui(lambda: self._pip_clear(d.get("pip_id")))
        elif event == "device:trigger-wire":
            if isinstance(d.get("text"), str):
                self.triggers.handle(d["text"].strip(), d.get("source") or "server", d.get("sourceIp") or "server")
        elif event in ("wall:sync",):
            self.on_ui(lambda: self.engine.on_wall_sync(d))
        elif event in ("wall:sync-request",):
            self.on_ui(lambda: self.engine.on_wall_sync_request(d))
        elif event == "group:resync":
            self.on_ui(self.engine.group_resync)
        elif event == "device:live-publish":
            self.on_ui(lambda: self._live_publish(d))
        elif event == "device:talk-start":
            self.on_ui(lambda: self._talk_start(d))
        elif event == "device:talk-stop":
            self.on_ui(self._talk_stop)
        elif event == "device:screenshare-start":
            self.on_ui(lambda: self._share_start(d))
        elif event == "device:screenshare-stop":
            self.on_ui(lambda: self._share_stop(d))
        elif event == "device:screenshare-code":
            self.on_ui(lambda: self._share_code(d))
        elif event == "device:pty-open":
            asyncio.ensure_future(self.pty.open(d))
        elif event == "device:pty-input":
            self.pty.input(d)
        elif event == "device:pty-resize":
            self.pty.resize(d)
        elif event == "device:pty-close":
            asyncio.ensure_future(self.pty.close(d))
        elif event == "device:kiosk-sessions-ack":
            self._on_kiosk_ack(d)
        elif event == "device:audience-ack":
            self._on_audience_ack(d)

    # ------------------------------------------------------------------ signing (trust/)
    def on_trust_note(self, note):
        """Net thread. From the lock service only, never by way of the server: a new screen has not seen any note yet, so a
        hacked server could play it an old lock that was lifted long ago."""
        did = self.trust.on_note(note)
        if did == "lock":
            self._take_down()
            then = before_trouble(self.config.get("trust_history"), note)
            safe = self.trust.offline_safe(self.config.get("cached_payload") if then is None else then, lambda cid: self.cache.cached_file(cid) is not None,
                                           lambda a: self.slide_pages.for_lock(a, self._page_key(a)))
            self.config.set("cached_payload", safe)          # a restart while locked plays the same
            if self._playing_allowed:
                asyncio.ensure_future(self._adopt_net_payload(safe))
                if any(a.get("widget_id") for a in safe["assignments"]):
                    # A page that stays up would still be the one the server gave: everything is started anew.
                    none = {k: v for k, v in safe.items() if k != "default_content"}
                    none["assignments"] = []
                    self.on_ui(lambda: self._adopt_ui_payload(none))
                self.on_ui(lambda: self._adopt_ui_payload(safe))
        elif did == "retired":
            self.log_remote("warn", "signing", "the main release key is cancelled")
        elif did == "unlock" and self._playing_allowed:
            self.link.reconnect_soon()                       # register again: a fresh playlist
        log.warning("trust note: %s", did)

    def _take_down(self):
        """Net thread. A lock also ends what the server had put up or opened, and its own "stop" is ignored from here."""
        for ev, d in (("device:pip-clear", {}), ("device:screenshare-stop", {}), ("device:talk-stop", {}),
                      ("device:live-publish", {"action": "stop"}), ("device:remote-stop", {})):
            try:
                self.on_event(ev, d)
            except Exception:
                log.exception("lock: %s", ev)
        asyncio.ensure_future(self.pty.close_all("locked"))

    def _remember_playlist(self, d, signed):
        """Net thread: what a lock can go back to (trust/guard.before_trouble)."""
        try:
            at = json.loads(signed["m"])["seq"] if signed else None
            was = self.config.get("trust_history")
            now = keep_history(was, at if type(at) is int else int(time.time() * 1000), self.trust.offline_safe(d, lambda cid: True, lambda a: True))
            if now != was:
                self.config.set("trust_history", now)
        except (TypeError, KeyError, ValueError) as e:
            log.warning("playlist history: %s", e)

    @staticmethod
    def _page_key(a):
        from .player.engine import PlaybackEngine
        from .player.items import Item
        return PlaybackEngine.slide_key(Item.parse(a))

    def _history_pages(self):
        return {self._page_key(a) for e in self.config.get("trust_history") or [] for a in (e.get("p") or {}).get("assignments") or []
                if isinstance(a, dict) and a.get("widget_id") and safe_id(a.get("widget_id"))}

    def _history_files(self):
        """Their files stay on disk, or there would be nothing to go back to."""
        out = set()
        for e in self.config.get("trust_history") or []:
            p = e.get("p") or {}
            out.update(str(a.get("content_id")) for a in (p.get("assignments") or []) + [p.get("default_content") or {}] if a.get("content_id"))
            out.update(m.content_id for m in media_entries(p.get("assignments")).values())
        return out

    def _wrong_files(self, bad):
        """Net thread. Blocking on: gone, and fetched again. The item is skipped until the right file is here."""
        for cid in bad:
            self.log_remote("warn", "signing", "%s this file, it is not the signed one: %s"
                            % ("REFUSED" if self.trust.enforce else "would refuse", cid))
            self.trust.refused("%s this file" % ("REFUSED" if self.trust.enforce else "would refuse"))
            if self.trust.enforce:
                self.cache.delete(cid)
        if bad and self.trust.enforce and self._playing_allowed:
            self.ensure_downloads(self._wanted, prune=False)

    def _file_arrived(self, cid, rev, part, final):
        """Worker thread, before a finished download takes its place in the cache: is it the signed one?"""
        f = (self.config.get("trust_facts") or {}).get(cid)
        if not f or (f.get("rev") and rev and int(rev) != f["rev"]) or trust_watch.sha_of(part, known_as=final) == f.get("sha256"):
            return True
        self.log_remote("warn", "signing", "%s this download, it is not the signed file: %s"
                        % ("REFUSED" if self.trust.enforce else "would refuse", cid))
        self.trust.refused("%s this download" % ("REFUSED" if self.trust.enforce else "would refuse"))
        if self.trust.enforce:                              # again soon, not only at the next routine refresh
            self.loop.call_soon_threadsafe(self.loop.call_later, 16, lambda: self.ensure_downloads(self._wanted, prune=False))
        return not self.trust.enforce

    async def _check_files(self, facts):
        try:
            self._wrong_files(await asyncio.to_thread(trust_watch.wrong_files, facts, self.cache.cached_file))
        except RuntimeError as e:                           # the player is closing
            log.info("file check stopped: %s", e)

    async def _adopt_net_payload(self, d):
        """The parts of a payload that live on the network thread."""
        await self.triggers.on_payload(d)
        self.poller.update(d.get("endpoints"))

    def _adopt_ui_payload(self, d):
        # An older server stores every play row as 'playlist' and could never close a cover's row, so
        # overlay rows are sent only to a server that says it takes them. Cut-short ends need nothing.
        ov = d.get("play_log_overlays")
        self.overlay_types = frozenset(t for t in ov if isinstance(t, str)) if isinstance(ov, list) else frozenset()
        self.power.update(d.get("power_schedule"))
        self.triggers_ui.prepare(d.get("triggers"))
        self.engine.on_payload(d)
        self.audience.on_payload(d)

    # ------------------------------------------------------------------ downloads (any thread)
    _wanted = ()

    def ensure_downloads(self, want, prune):
        if prune:
            self._wanted = list(want)          # the whole playlist's files: what _wrong_files asks for again
        def go():
            keep = set()
            for cid, filename, mime, rev in want:
                keep.add(cid)
                self.downloads.ensure(cid, filename, mime, rev)
            if prune and keep:
                keep |= {c for c in self.downloads.in_flight} | self._history_files()
                self.cache.prune(keep)
        if self.loop:
            self.loop.call_soon_threadsafe(go)

    def screen_pixels(self):
        """This screen's size in physical pixels (what device_info reports), or (0, 0). UI thread."""
        try:
            w = self.stage.window
            scr = (w.screen() if w is not None else None) or QGuiApplication.primaryScreen()
            if scr is None:
                return 0, 0
            size, dpr = scr.size(), scr.devicePixelRatio()
            return int(size.width() * dpr), int(size.height() * dpr)
        except Exception:
            return 0, 0

    def ensure_posters(self, posters):
        """A slide video's first-frame still for each Poster (player/video_poster.py): downloaded once,
        scaled to this screen in a worker thread, answered to the slide from disk (slide_cache.resolve).
        Keyed by the screen's long and short side, so a changed screen gets a new copy. Called on the
        UI thread (the screen is read here); the work runs on the network loop."""
        from .player import video_poster as VP
        sw, sh = self.screen_pixels()
        long_, short = VP.screen_key(sw, sh)
        if long_ <= 0 or short <= 0:
            return
        server = (self.config.server_url or "").rstrip("/")
        jobs = [(p.content_id, p.rev, "%s/api/content/%s/poster?rev=%d" % (server, urllib.parse.quote(p.content_id, safe=""), p.rev))
                for p in posters]

        def scale(src, out):
            return scale_poster(src, out, long_, short)

        def go():
            for cid, rev, url in jobs:
                self.downloads.ensure_poster(cid, rev, url, long_, short, scale)
        if self.loop and jobs:
            self.loop.call_soon_threadsafe(go)

    def ensure_slide_pages(self, keys, prune):
        """#969: hold every listed slide's page and fonts (player/slide_cache.py). One sweep per key
        at a time; a failed one is simply tried again with the next payload or refresh. When a page
        lands, a slide on screen keeps its server copy; the next mount loads it from disk."""
        keys = set() if self.trust.locked else set(keys)

        async def one(key):
            import aiohttp
            try:
                if self._slide_session is None or self._slide_session.closed:
                    self._slide_session = aiohttp.ClientSession(headers={"User-Agent": "ScreenTinker-Pi"}, trace_configs=[no_downgrade()])
                if await self.slide_pages.fetch(self._slide_session, self.config.server_url,
                                                self.config.device_id or "", key):
                    log.info("slide %s rev %d held%s", key.widget_id, key.rev,
                             "" if self.slide_pages.is_ready(key) else " (a font is still missing)")
                    if self.trust.enforce:
                        self.on_ui(self.engine.on_page_checked)
                elif self.trust.enforce and self._page_tries.get(key, 0) < 40:     # again soon, not only at the next refresh
                    self._page_tries[key] = self._page_tries.get(key, 0) + 1
                    self.loop.call_later(min(300, 15 * self._page_tries[key]), lambda: self.ensure_slide_pages({key}, prune=False))
            except Exception:
                log.exception("slide page %s", key.widget_id)
            finally:
                self._slide_fetching.discard(key)

        def go():
            for key in keys:
                if key in self._slide_fetching or self.slide_pages.is_ready(key):
                    continue
                self._slide_fetching.add(key)
                self.loop.create_task(one(key))
            if prune and keys:
                self.slide_pages.prune(keys | self._slide_fetching | self._history_pages())
        if self.loop:
            self.loop.call_soon_threadsafe(go)

    BUNDLE_RETRY_SEC = 60

    def fetch_bundle(self, cid, rev):
        """One fetch per bundle at a time, and a failed one not retried for BUNDLE_RETRY_SEC: prepare()
        and item_dict() call this on every payload, so without the guard a slow or refusing server got
        a new request per bundle per payload (review on #1278). Set/dict operations only, safe under
        the GIL across the Qt and network threads."""
        key = (cid, int(rev or 0))
        busy = self.__dict__.setdefault("_bundle_fetching", set())
        failed = self.__dict__.setdefault("_bundle_failed", {})
        if key in busy or time.monotonic() - failed.get(key, -1e9) < self.BUNDLE_RETRY_SEC:
            return
        busy.add(key)

        async def go():
            import aiohttp
            url = "%s/api/content/%s/bundle?rev=%d" % (self.config.server_url, cid, int(rev or 0))
            ok = False
            try:
                async with aiohttp.ClientSession(trace_configs=[no_downgrade()]) as s:
                    async with s.get(url, timeout=aiohttp.ClientTimeout(total=60)) as r:
                        if r.status == 200:
                            html = await r.text()
                            self.engine.bundles.put(cid, rev, html)
                            ok = True
                        else:
                            log.info("bundle %s fetch: HTTP %s", cid, r.status)
            except Exception as e:
                log.info("bundle %s fetch failed: %s", cid, e)
            finally:
                if ok:
                    failed.pop(key, None)
                else:
                    failed[key] = time.monotonic()
                busy.discard(key)
        try:
            started = self.on_net(go())
        except Exception:
            busy.discard(key)
            raise
        if started is None:               # no network loop: on_net closed it unrun
            busy.discard(key)

    # ------------------------------------------------------------------ proof of play
    def play_event(self, event, item, completed, at_ms=None):
        """at_ms: when it really happened (epoch ms), for an end that is reported a moment late (a
        cover command names the moment the cover went up). None = now."""
        cid = item.content_id or item.widget_id or ""
        if event == "play_start":
            self.audience.set_item("content" if item.content_id else "widget", cid or None)
        # Live only once this socket is registered: before that the server refuses the event (it was
        # lost), so the play is recorded as an offline one instead (release review M-2).
        if self.link.connected and getattr(self.link, "registered", True):
            o, self._offline_open = self._offline_open, None
            if event != "play_start" and o and o[0] == cid:
                # Started offline (or before the register finished), ended online: the server never
                # saw the start, so a bare play_end would close nothing. Queue it whole and flush, as
                # the web, Tizen and Android players do (QA devices-p7-4).
                self.play_queue.add(make_play(self.play_queue.new_id(), o[2], content_id=cid or None, content_name=o[1],
                                              ended_at=int(time.time()), completed=bool(completed)))
                self.play_queue.save()
                self.on_net(self.flush_offline_plays())
                return
            p = {"device_id": self.config.device_id, "event": event, "content_id": cid or None,
                 "content_name": display_name.item_name(item)}
            if event == "play_start":
                p["duration_sec"] = item.duration_sec if item.duration_sec > 0 else None
            else:
                p["completed"] = bool(completed)
            ago = _ago_ms(at_ms)
            if ago:
                p["ago_ms"] = ago
            self.emit("device:play-event", p)
            return
        # Offline: remember the start; on leaving, queue the whole play. An end with no matching start
        # is DISCARDED — a fabricated start time in a customer report is worse than a missing row.
        now = int(at_ms / 1000) if at_ms else int(time.time())
        if event == "play_start":
            self._offline_open = (cid, display_name.item_name(item), now)
        else:
            o, self._offline_open = self._offline_open, None
            if o and o[0] == cid:
                self.play_queue.add(make_play(self.play_queue.new_id(), o[2], content_id=cid or None, content_name=o[1],
                                              ended_at=max(now, o[2]), completed=bool(completed)))
                self.play_queue.save()

    def overlay_play(self, event, trigger_type, name, overlay_id=None, overlay_name=None, content_id=None,
                     completed=True, at_ms=None):
        """A play row for what covers the screen rather than the playlist (Qt thread): an item a
        trigger overlay shows (trigger_type 'trigger', with the trigger's id and name), or a cover
        another app reported through the local API ('cover', with its name and optional reference).
        Same device:play-event path and offline queue as every other play."""
        if trigger_type not in self.overlay_types or self.engine.suspension:
            return
        name = (name or "").strip()[:200] or ("Trigger" if trigger_type == "trigger" else "Cover")
        if self.link.connected:
            self._offline_overlay_open = None
            p = {"device_id": self.config.device_id, "event": event, "content_id": content_id or None,
                 "content_name": name, "trigger_type": trigger_type,
                 "overlay_id": overlay_id or None, "overlay_name": overlay_name or None}
            if event == "play_end":
                p["completed"] = bool(completed)
            ago = _ago_ms(at_ms)
            if ago:
                p["ago_ms"] = ago
            self.emit("device:play-event", p)
            return
        now = int(at_ms / 1000) if at_ms else int(time.time())
        key = (trigger_type, content_id or "", overlay_id or "")
        if event == "play_start":
            self._offline_overlay_open = (key, name, overlay_name, now)
            return
        o, self._offline_overlay_open = self._offline_overlay_open, None
        if o and o[0] == key:
            self.play_queue.add(make_play(self.play_queue.new_id(), o[3], content_id=content_id or None, content_name=o[1],
                                          ended_at=max(now, o[3]), completed=bool(completed),
                                          trigger_type=trigger_type, overlay_id=overlay_id,
                                          overlay_name=o[2]))
            self.play_queue.save()

    def play_skipped(self, item, elapsed_ms):
        """#649: a bundle asked to be skipped, so its play was not a play. Live: play_end skipped=true (the
        server deletes the row; an older one records it incomplete). Offline: the start is dropped."""
        cid = item.content_id or item.widget_id or ""
        if not (self.link.connected and getattr(self.link, "registered", True)):
            self._offline_open = None
            return
        self.emit("device:play-event", {"device_id": self.config.device_id, "event": "play_end",
                                        "content_id": cid or None, "content_name": display_name.item_name(item),
                                        "completed": False, "skipped": True, "elapsed_ms": int(max(0, elapsed_ms))})

    def campaign_play_start(self, item, zone_id, layout_id):
        """3.0 campaigns: a play_start for an item a campaign step shows, carrying the zone and the
        layout it played in (web campaignLogPlay). Online only and start only, as the web and Android
        players do: these plays are not queued offline (the single-item controller's are)."""
        if not (self.link.connected and getattr(self.link, "registered", True)):
            return
        raw = item.raw or {}
        p = {"device_id": self.config.device_id, "event": "play_start",
             "content_id": (item.content_id or item.widget_id or None),
             "content_name": display_name.item_name(item),
             "duration_sec": item.duration_sec if item.duration_sec > 0 else None,
             "zone_id": zone_id or None, "layout_id": layout_id or None}
        if item.widget_id:
            p["widget_id"] = item.widget_id
        self.emit("device:play-event", p)

    def layout_start(self, layout_id, name, duration_sec):
        """3.0 campaigns: a layout went on screen for a campaign step (web campaignLogLayout). Online only."""
        if not (self.link.connected and getattr(self.link, "registered", True)) or not layout_id:
            return
        self.emit("device:play-event", {"device_id": self.config.device_id, "event": "layout_start",
                                        "layout_id": layout_id, "content_name": name or None,
                                        "duration_sec": duration_sec or None})

    async def flush_offline_plays(self):
        """Send the backlog, one batch at a time, each kept until the server's reply accounts for it
        (logic/offline_play_queue.py next_batch / on_ack). A batch with no reply, or one aemit could
        not send, goes again after a timeout; the server de-duplicates by client_event_id.

        ⚠️ NEVER clear on a timer: until 3.4.x the batch was dropped 4 s after sending, even when
        aemit returned False, and a send into a dying socket lost up to 500 plays for good."""
        h, self._offline_flush_handle = self._offline_flush_handle, None
        if h is not None:
            h.cancel()
        if self.play_queue.size() == 0 or not self.link.connected or not self._offline_ready:
            return
        out = self.play_queue.next_batch(time.monotonic())
        if out:
            sent = await self.link.aemit("device:play-event", {"device_id": self.config.device_id, "event": "play_offline",
                                                                "plays": out["plays"], "batch_id": out["batch_id"]})
            log.info("offline plays: %s %d (%d queued)", "sent" if sent else "could not send", len(out["plays"]),
                     self.play_queue.size())
        wait = self.play_queue.wait_sec(time.monotonic())
        if wait >= 0 and self.loop is not None:
            self._offline_flush_handle = self.loop.call_later(
                wait + 0.05, lambda: asyncio.ensure_future(self.flush_offline_plays()))

    # ------------------------------------------------------------------ #473 v2 interactive pages
    def _kiosk_session_end(self, r):
        self.kiosk_sessions.add(r)
        try:
            self.kiosk_sessions.save()
        except OSError as e:
            log.warning("kiosk session queue not saved: %s", e)
        self.flush_kiosk_sessions()

    def flush_kiosk_sessions(self):
        """Send queued sessions, one batch at a time (any thread). A record leaves the queue only on
        device:kiosk-sessions-ack; a lost ack means the batch is resent, and the server ignores the
        duplicates (it keys on the record id)."""
        if self._kiosk_in_flight or not self.link.connected or not self.config.device_id:
            return
        batch = self.kiosk_sessions.peek()
        if not batch:
            return
        self._kiosk_in_flight = True
        self.emit("device:kiosk-sessions", {"device_id": self.config.device_id, "sessions": batch})
        log.info("device:kiosk-sessions: %d record(s)", len(batch))
        if self.loop:
            # An older server never acks: stop waiting after a while so a later flush can retry.
            self.loop.call_soon_threadsafe(lambda: self.loop.call_later(30, self._kiosk_ack_timeout))

    def _kiosk_ack_timeout(self):
        self._kiosk_in_flight = False

    def _on_kiosk_ack(self, d):
        ids = [i for i in (d.get("ids") or []) if isinstance(i, str) and i]
        self.kiosk_sessions.ack(ids)
        try:
            self.kiosk_sessions.save()
        except OSError:
            pass
        self._kiosk_in_flight = False
        if ids and self.kiosk_sessions.size():
            self.flush_kiosk_sessions()

    # ------------------------------------------------------------------ audience counting
    def flush_audience(self):
        """Send queued per-minute counts, one batch at a time (any thread). A bucket leaves the queue
        only on device:audience-ack, which names what the server stored or refused for good; a lost
        ack means a resend, and the server keys on device + minute + item."""
        if self._audience_in_flight or not self.link.connected or not self.config.device_id:
            return
        batch = self.audience.peek()
        if not batch:
            return
        self._audience_in_flight = True
        self.emit("device:audience", {"device_id": self.config.device_id, "buckets": batch})
        if self.loop:
            # An older server never acks: stop waiting after a while so a later flush can retry.
            self.loop.call_soon_threadsafe(lambda: self.loop.call_later(30, self._audience_ack_timeout))

    def _audience_ack_timeout(self):
        self._audience_in_flight = False

    def _on_audience_ack(self, d):
        ids = [i for i in (d.get("ids") or []) if isinstance(i, str) and i]
        left = self.audience.ack(ids)
        self._audience_in_flight = False
        if ids and left:
            self.flush_audience()

    def send_kiosk_error(self, reason, detail):
        """A failed interactive page, as a dashboard incident (already throttled by the caller).
        ⚠️ The commonest failure is "no network", exactly when it cannot be sent: the last few are held
        in memory and sent after the next registration."""
        d = str(detail or "")[:400]
        if self.link.connected and self.config.device_id:
            self._emit_web_error(reason, d)
            return
        suffix = " (while offline)"
        self._kiosk_errors.append((reason, d[:400 - len(suffix)] + suffix))

    def _flush_kiosk_errors(self):
        while self._kiosk_errors:
            r, d = self._kiosk_errors.popleft()
            self._emit_web_error(r, d)

    def _emit_web_error(self, reason, detail):
        self.emit("device:event", {"device_id": self.config.device_id, "type": "web_error",
                                   "reason": reason, "detail": detail})
        log.info("device:event web_error (%s)", reason)

    # ------------------------------------------------------------------ remote log
    def log_remote(self, level, tag, message, mirror=False):
        if not mirror:
            getattr(log, "warning" if level == "warn" else level if level in ("info", "error", "debug") else "info")(
                "[%s] %s", tag, message)
        if self.config.device_id and (mirror or self.debug_mirror or level in ("warn", "error")):
            self.emit("device:log", {"device_id": self.config.device_id, "tag": tag, "level": level,
                                     "message": str(message)[:2000]})

    # ------------------------------------------------------------------ status screen
    def _status_changed(self, what, detail):
        self._last_status = (what, detail)
        ip = deviceinfo.local_ips()[0] or "no network"
        self.stage.set("footer", "%s · %s · v%s" % (self.config.server_url or "no server", ip, VERSION))
        self.stage.set("hasPin", bool(self.config.settings_pin))
        self._refresh_menu()
        if what in ("paired", "registered", "connect_failed", "disconnected", "starting") \
                and self.engine.suspension:
            # The suspension card stays up through reconnects; only a non-suspended payload lifts it.
            self.engine.show_suspension()
            return
        if what == "no_server":
            problem = self.config.system_config_problem
            if problem:
                log.error("no server: %s", problem)
                self.show_status("config.json has a mistake", problem)
            else:
                self.show_status("No server configured", ops.no_server_hint())
        elif what == "enrolling":
            # #1194: an enrollment key from the installer is being exchanged for this panel's identity.
            self.show_status("Adding this display to its workspace", "Using the enrollment key from the installer")
        elif what == "pairing":
            self.stage.set("pairingCode", str(detail or ""))
            if not self.engine.playing or not self.engine.controller.has_content_on_screen:
                self.show_status("Enter this code in the dashboard to pair this display",
                                 "Dashboard → Displays → Add display")
        elif what == "paired":
            self.stage.set("pairingCode", "")
            # ⚠️ The server sends device:paired on EVERY reconnect of a paired panel, not just the
            # first pairing. Showing this unconditionally put "Waiting for content…" over a playlist
            # that was playing fine, until its next item change (found in the Pi e2e run).
            if not self._content_on_screen():
                self.show_status("Paired as %s" % detail, "Waiting for content…")
        elif what == "unpaired":
            # The suspension belonged to the old pairing.
            self.engine.suspension = None
            self.config.set("suspended", None)
            self.engine.stop_all()
            self.stage.set("pairingCode", self.config.get("pairing_code") or "")
            self.show_status("This display needs to be paired again", "")
        elif what == "registered" and detail:
            if not self.engine.controller.has_content_on_screen and self.engine.mode == "single" \
                    and not self.engine.controller.items:
                self.show_status("Connected", "Waiting for content…")
        elif what in ("connect_failed", "disconnected") and not self.engine.controller.has_content_on_screen \
                and self.engine.mode == "single":
            self.show_status("Offline — reconnecting", str(detail or ""))

    def _content_on_screen(self):
        return self.engine.mode in ("zones", "wallzones") or self.engine.controller.has_content_on_screen

    def _watch_gl_flavour(self, win):
        """Tell the shader library whether the GL context is OpenGL ES, which decides the GLSL
        variants it bakes (player/transitions.py bake_profile). Read on the render thread once Qt has
        created the context (DirectConnection: the context is only current there)."""
        from PySide6.QtCore import Qt

        def check():
            try:
                gles = _context_is_gles()
            except Exception as e:
                log.warning("could not tell GL from GLES (%s); keeping the desktop bake", e)
                return
            self.on_ui(lambda: self.engine.shaders.set_gles(gles))
        win.sceneGraphInitialized.connect(check, Qt.ConnectionType.DirectConnection)
        if win.isSceneGraphInitialized():
            # ⚠️ Already up, so the signal has fired: on eglfs (Pi Lite) the scene graph initialises
            # synchronously, before this runs. Read the window's ACTUAL surface format. NOT
            # QOpenGLContext.openGLModuleType(): Debian's Qt reports LibGL there although the live
            # context is OpenGL ES 3.1 (measured on a Pi 4), so it would pick the wrong bake.
            from PySide6.QtGui import QSurfaceFormat
            self.engine.shaders.set_gles(
                win.format().renderableType() == QSurfaceFormat.RenderableType.OpenGLES)

    def show_status(self, title, detail=""):
        if self.trust.locked:              # Signing (trust/): "Waiting for content" would send people looking for a fault
            title, detail = "Paused for safety", "This screen comes back by itself."
        self.stage.set("statusTitle", title)
        self.stage.set("statusDetail", detail)
        self.stage.set("statusVisible", True)

    def hide_status(self):
        self.stage.set("statusVisible", False)

    # ------------------------------------------------------------------ commands (Qt thread)
    def dispatch_command(self, typ, p, source="dashboard"):
        log.info("command %s from %s", typ, source)
        p = p if isinstance(p, dict) else {}
        h = getattr(self, "_cmd_" + typ, None)
        if h is None:
            self.log_remote("info", "command", "%s is not supported on this player" % typ)
            return
        try:
            h(p)
        except Exception as e:
            log.exception("command %s", typ)
            self.log_remote("warn", "command", "%s failed: %s" % (typ, e))

    def _preload_effective_info(self):
        try:
            v = self.engine.preload_reported()
            self.engine._preload_sent = v
            return v
        except Exception:
            return None

    def _report_info(self):
        if self.config.device_id:
            self.emit("device:info", {"device_id": self.config.device_id, "device_info": self.device_info()})

    def _cmd_refresh(self, p):
        self.link.reconnect_soon()

    def _cmd_launch(self, p):
        self.set_blank(False, reason="launch")
        w = self.stage.window
        if w:
            w.showFullScreen()
            w.raise_()
            w.requestActivate()

    def _cmd_screen_on(self, p):
        self.power.note_manual_screen_on()
        self.presence.switched(True, by_hand=True)
        self.set_blank(False, reason="manual")

    def _cmd_camera_view(self, p):
        # A fisheye camera on screen: point its view, or back to the saved one (player/engine.py).
        self.engine.camera_view(p or {})

    def _cmd_screen_off(self, p):
        self.power.note_manual_screen_off()
        self.presence.switched(False, by_hand=True)
        self.set_blank(True, reason="manual")

    _cmd_lock_now = _cmd_screen_off

    def _cmd_identify(self, p):
        """#964: the screen's name and a QR to its dashboard page, over the content for a few
        seconds (ui/qml/Identify.qml). A second identify replaces the first and restarts the timer."""
        name, rows, secs = identify.parse(p)
        self.stage.set("identifyQr", "\n".join(rows) if rows else "")
        self.stage.set("identifyName", name or " ")
        t = getattr(self, "_identify_timer", None)
        if t is None:
            t = QTimer()                   # App is not a QObject; kept alive on self
            t.setSingleShot(True)
            t.timeout.connect(self._identify_hide)
            self._identify_timer = t
        t.start(secs * 1000)

    def _identify_hide(self):
        self.stage.set("identifyName", "")
        self.stage.set("identifyQr", "")

    def _cmd_reboot(self, p):
        self.log_remote("info", "command", "rebooting")
        self.emit("device:exit", {"device_id": self.config.device_id, "reason": "clean_exit", "detail": "reboot"})
        self.on_net(self._op_log("reboot", ops.reboot()))   # says so when it waits for an OS install

    def _cmd_shutdown(self, p):
        self.log_remote("info", "command", "shutting down")
        self.emit("device:exit", {"device_id": self.config.device_id, "reason": "clean_exit", "detail": "shutdown"})
        self.on_net(self._op_log("shutdown", ops.poweroff()))

    def _cmd_power_menu(self, p):
        self.stage.openMenu.emit(2)

    def _cmd_settings(self, p):
        self.stage.openMenu.emit(2)

    def _cmd_kiosk_lock(self, p):
        self.config.set("kiosk_locked", True)
        self._refresh_menu()

    def _cmd_kiosk_unlock(self, p):
        self.config.set("kiosk_locked", False)
        self._refresh_menu()

    def _cmd_status_bar(self, p):
        self.log_remote("info", "command", "status_bar: the Pi player is always fullscreen; nothing to hide")

    def _cmd_block_uninstall(self, p):
        self.on_net(self._op_log("block_uninstall", ops.block_uninstall(True)))

    def _cmd_unblock_uninstall(self, p):
        self.on_net(self._op_log("unblock_uninstall", ops.block_uninstall(False)))

    async def _op_log(self, label, coro):
        ok, out = await coro
        self.log_remote("info" if ok else "warn", "command", "%s: %s" % (label, out or ("ok" if ok else "failed")))
        return ok

    def _cmd_set_time(self, p):
        ms = p.get("millis") or p.get("time_ms") or p.get("time")
        if ms is None:
            return
        self.on_net(self._op_log("set_time", ops.set_time(int(ms))))

    def _cmd_set_timezone(self, p):
        tz = str(p.get("timezone") or "")
        if tz:
            self.on_net(self._set_timezone(tz))

    async def _set_timezone(self, tz):
        # ⚠️ Changing the OS zone does not change OURS: glibc loads the zone once per process, so the
        # player kept the old one until it restarted. Log times were off, and so were schedules on a
        # device with no zone of its own (they fall back to the process's local time).
        ok = await self._op_log("set_timezone", ops.set_timezone(tz))
        if ok:
            reload_local_zone()
        return ok

    def _cmd_update(self, p):
        self.on_net(self.updater.check(forced=True))

    def _cmd_os_update(self, p):
        """Install pending OS updates through the root helper (server lib/device-health.js). The
        helper runs detached and reboots if the OS needs it; how it went is in the next health
        report, which this player sends ~90 s after it comes back up."""
        mode = p.get("mode")
        if mode not in ("security", "all") or not hasattr(ops, "os_upgrade"):
            self.log_remote("warn", "os_update", "os_update: unsupported mode or player")
            return
        reboot = p.get("reboot") is not False
        self.log_remote("info", "os_update", "installing %s OS updates%s%s" % (
            "security" if mode == "security" else "all", " (scheduled)" if p.get("scheduled") else "",
            ", rebooting after if needed" if reboot else ""))
        self.on_net(self._os_update(mode, reboot))

    async def _os_update(self, mode, reboot):
        if await self._op_log("os_update", ops.os_upgrade(mode, reboot)) and self.os_health:
            # Tell the dashboard it is running (the helper has written its state file by now).
            await asyncio.sleep(5)
            self.os_health.check_now(refresh=False)

    def _cmd_os_health_check(self, p):
        if self.os_health and self.loop:
            self.loop.call_soon_threadsafe(self.os_health.check_now)

    def _cmd_clear_update_cache(self, p):
        self.loop.call_soon_threadsafe(self.updater.clear_cache)

    def _cmd_install_apk(self, p):
        url = str(p.get("url") or "")
        self.on_net(self.updater.install_url(url))

    def _cmd_shell(self, p):
        cmd = str(p.get("cmd") or "")
        if not cmd:
            return

        async def go():
            out, code = await shell.run_one_shot(cmd)
            await self.link.aemit("device:shell-result", {"device_id": self.config.device_id, "cmd": cmd,
                                                          "output": out, "exit": code})
        self.on_net(go())

    def _cmd_set_volume(self, p):
        try:
            level = max(0.0, min(1.0, float(p.get("level"))))
        except (TypeError, ValueError):
            return

        async def go():
            how = await audio.set_volume(level)
            # With no system mixer the player's own output carries it, so the command never no-ops.
            self.on_ui(lambda: self.stage.set("volume", 1.0 if how else level))
            self.media_volume = level
            self.config.set("media_volume", level)
            self._report_info()
        self.on_net(go())

    def _cmd_set_brightness(self, p):
        try:
            level = float(p.get("level"))
        except (TypeError, ValueError):
            return
        self.window_brightness = level
        self.config.set("window_brightness", level)
        # -1 = follow the system: no dimming. Otherwise dim with black; never fully black (that is
        # screen_off's job, and a panel an operator cannot see is a panel they cannot fix).
        self.stage.set("dim", 0.0 if level < 0 else max(0.0, min(0.9, 1.0 - level)))
        self._report_info()

    def _cmd_set_system_brightness(self, p):
        try:
            level = max(0.0, min(1.0, float(p.get("level"))))
        except (TypeError, ValueError):
            return

        async def go():
            done = await brightness.set_level(level)
            if not done:
                self.log_remote("warn", "command", "set_system_brightness: no backlight or DDC/CI monitor found")
            self.system_brightness = level
            self._report_info()
        self.on_net(go())

    def _cmd_set_screen_timeout(self, p):
        try:
            ms = int(p.get("ms", p.get("timeout_ms", 0)))
        except (TypeError, ValueError):
            return
        self.screen_off_timeout_ms = ms
        self.config.set("screen_off_timeout_ms", ms)

        async def go():
            ok, out = await ops.set_screen_timeout(ms)
            if not ok:
                self.log_remote("warn", "command", "set_screen_timeout: %s" % out)
            self._report_info()
        self.on_net(go())

    def _cmd_set_presence_sensor(self, p):
        self.presence.update(p.get("sensor"))
        self._report_info()

    def _cmd_set_power_schedule(self, p):
        self.power.update(p.get("schedule"))

    def _cmd_http_request(self, p):
        async def go():
            res = await device_http.perform(p)
            res["device_id"] = self.config.device_id
            await self.link.aemit("device:http-result", res)
        self.on_net(go())

    def _cmd_onvif_relay(self, p):
        # The server's ONVIF bridge (server/lib/onvif/relay.js): probe / soap / get on THIS network,
        # every limit enforced in net/onvif_relay.py. Exactly one device:onvif-result per request.
        async def go():
            res = await onvif_relay.perform(p)
            res["device_id"] = self.config.device_id
            await self.link.aemit("device:onvif-result", res)
        self.on_net(go())

    def _cmd_set_debug(self, p):
        self.debug_mirror = bool(p.get("enabled"))
        self.log_remote("info", "Debug", "debug log mirroring %s" % ("on" if self.debug_mirror else "off"), mirror=True)

    _cmd_pip_debug = _cmd_set_debug

    def _cmd_enable_system_capture(self, p):
        self.log_remote("info", "command", "screen capture needs no consent on this player (capture_mode=view)")

    def _cmd_set_server_url(self, p):
        p = dict(p)
        signed = p.pop("_signed", None)
        url = str(p.get("url") or "").strip().rstrip("/")
        if not url or not re.match(r"^https?://", url) or url == self.config.server_url:
            self.log_remote("warn", "set_server_url", "rejected: %r" % url)
            return

        async def go():
            import aiohttp
            ok = False
            # Nothing is sent to the new address, not even the "are you a server?" question,
            # before the signature checks out.
            if self.trust.moves_must_be_signed:
                why = await asyncio.to_thread(self.trust.check_move, signed, p, self.config.device_id)
                if why != "ok":
                    self.trust.refused("REFUSED move: " + why)
                    self.log_remote("warn", "set_server_url", "REFUSED %s: %s; keeping %s" % (url, why, self.config.server_url))
                    return
            for attempt in range(2):
                try:
                    async with aiohttp.ClientSession() as s:
                        async with s.get(url + "/api/status", allow_redirects=False,
                                         timeout=aiohttp.ClientTimeout(total=6)) as r:
                            body = await r.text()
                            if 200 <= r.status < 300 and any(k in body for k in ('"version"', '"features"', '"status"')):
                                ok = True
                                break
                except Exception:
                    pass
                await asyncio.sleep(1.2)
            if ok:
                self.config.server_url = url
                self.trust.moved(url, signed)
                self.log_remote("info", "set_server_url", "verified %s — switching" % url)
                self.link.reconnect_soon()
                self.on_ui(lambda: self.stage.toast.emit("Server changed to %s" % url))
            else:
                self.log_remote("warn", "set_server_url", "%s did not answer as a ScreenTinker server — keeping %s"
                                % (url, self.config.server_url))
        self.on_net(go())

    # ------------------------------------------------------------------ screen power
    def set_blank(self, off, reason="manual"):
        if off == self.blanked and self._power_applied:
            return
        self._power_applied = True
        self.blanked = off
        self.stage.set("blank", off)
        self.audience.set_visible(not off)      # nobody can look at a dark screen
        self.restore_mute()

        async def go():
            detail = await display.set_power(not off)
            if not off:
                await display.keep_awake()
            await self.link.aemit("device:event", {"device_id": self.config.device_id,
                                                   "type": "display_off" if off else "display_on",
                                                   "reason": reason, "detail": detail})
        self.on_net(go())

    def _apply_power_schedule(self, off):
        self.presence.switched(not off, by_hand=False)
        self.set_blank(off, reason="schedule")

    def may_be_heard(self):
        """May anything on this screen make a sound right now, apart from each item's own mute: the
        screen is on, no talk/PA call, no screen share, no trigger alarm over the content."""
        return not (self.blanked or self.talk_active or bool(self.share_id) or bool(self.stage.triggerVisible))

    def restore_mute(self):
        muted = not self.may_be_heard()
        self.stage.set("muted", muted)
        self.slide_audio_player.set_master(1.0, muted)

    def content_volume(self):
        """The in-app gain every item plays at (stage.volume: 1.0 while the system mixer holds the
        device volume, else the level set_volume could not give the mixer)."""
        try:
            v = float(self.stage.volume)
        except (TypeError, ValueError):
            return 1.0
        return max(0.0, min(1.0, v)) if v == v else 1.0

    def play_queue_chime(self, volume, where):
        """The "Now serving" chime, already allowed by engine.on_queue_chime (ui/extras.QueueChimePlayer)."""
        if self.queue_chime_player is None:
            self.queue_chime_player = QueueChimePlayer()
        if self.queue_chime_player.play(volume):
            self.log_remote("info", "QueueChime", "chime (%s) at %d%%" % (where, round(volume * 100)))
        else:
            self.log_remote("warn", "QueueChime", "chime (%s) could not play: no usable audio output" % where)

    # ------------------------------------------------------------------ screenshots / remote
    def _capture(self):
        return self.stage.screenshot_jpeg_b64()

    def _send_screenshot(self):
        b64 = self._capture()
        if b64:
            self.emit("device:screenshot", {"device_id": self.config.device_id, "image_b64": b64})

    def _set_streaming(self, on):
        self.remote_streaming = on
        if on:
            self._stream_timer.start(0)
        else:
            self._stream_timer.stop()

    def _stream_frame(self):
        if not self.remote_streaming:
            return
        t0 = time.monotonic()
        self._send_screenshot()
        took = (time.monotonic() - t0) * 1000
        # Android CaptureThrottle: next = clamp(captureMs * 3, 350, 1200).
        self._stream_timer.start(int(max(350, min(1200, took * 3))))

    def _nudge_capture(self):
        if self.remote_streaming:
            self._stream_timer.start(350)

    def _remote_touch(self, d):
        if self.kiosk.session_active:
            log.info("remote touch refused: interactive session in progress")
            return
        steps = self.stage.inject_touch(d.get("x", 0), d.get("y", 0), str(d.get("action") or "tap"),
                                        d.get("x2"), d.get("y2"), d.get("duration"))
        delay = 0
        for etype, pos, wait in steps:
            delay += wait
            QTimer.singleShot(delay, lambda e=etype, q=pos: self.stage.send_mouse(e, q))
        QTimer.singleShot(delay + 50, self._nudge_capture)

    def _remote_key(self, keycode):
        if self.kiosk.session_active:
            log.info("remote key refused: interactive session in progress")
            return
        if keycode == "KEYCODE_POWER":
            self.stage.openMenu.emit(2)
        elif keycode == "KEYCODE_HOME":
            self._cmd_launch({})
            if not self.engine.suspension:
                self.engine.controller.start_if_needed()
        elif keycode in ("KEYCODE_VOLUME_UP", "KEYCODE_VOLUME_DOWN"):
            step = 0.1 if keycode.endswith("UP") else -0.1
            self._cmd_set_volume({"level": max(0.0, min(1.0, (self.media_volume or 0) + step))})
        elif keycode in ("KEYCODE_APP_SWITCH", "KEYCODE_MENU", "KEYCODE_SETTINGS"):
            self.stage.openMenu.emit(1)
        else:
            self.stage.inject_key(keycode)
        QTimer.singleShot(50, self._nudge_capture)

    # ------------------------------------------------------------------ PiP
    def _pip_show(self, d):
        pid = str(d.get("pip_id") or "pip")
        uri = str(d.get("uri") or "")
        if uri.startswith("/"):
            uri = self.config.server_url + uri
        pip = dict(d, pip_id=pid, uri=uri, type="web" if d.get("type") == "web" else "image")
        pips = [x for x in self.stage.pips if x.get("pip_id") != pid] + [pip]
        self.stage.set("pips", pips)

    def _pip_clear(self, pid):
        self.stage.set("pips", [] if not pid else [x for x in self.stage.pips if x.get("pip_id") != str(pid)])

    def on_pip_closed(self, pid):
        self._pip_clear(pid)

    def _kiosk_released(self):
        """A visitor session ended (#473 release). #1006: the attract clock counts again from now,
        as on the web player; the release itself is unchanged."""
        attract = getattr(self, "attract", None)
        if attract is not None:
            attract.touched()
        self.engine.controller.release()

    # ------------------------------------------------------------------ triggers (Qt thread)
    def trigger_show(self, trigger):
        self.attract.end("trigger fired")      # #1006: a trigger outranks the attract loop
        self.triggers_ui.show(trigger)

    def trigger_hide(self):
        self.triggers_ui.hide()

    def triggers_hide_now(self):
        self.triggers_ui.hide()

    def triggers_once_finished(self):
        c = self.triggers.controller
        c.stop("played once")
        c.promote()

    def status_panel_snapshot(self):
        """What the SPI status screen shows about the player (Qt thread; logic/status_panel.py)."""
        what = (getattr(self, "_last_status", None) or (None, None))[0]
        if not self.config.server_url:
            state = "no_server"
        elif what == "unpaired":
            state = "unpaired"
        elif self.link.connected:
            state = "online" if self.config.is_paired else "pairing"
        elif what in (None, "starting"):
            state = "starting"
        else:
            state = "offline"
        if self.engine.mode in ("zones", "wallzones"):
            playing = getattr(self.engine, "zones_label", None) or display_name.ZONES
        else:
            c = self.engine.controller
            it = c.current_item if c.has_content_on_screen else None
            playing = display_name.item_name(it) if it is not None else ""
        return {"state": state, "pairing_code": self.config.get("pairing_code") or "",
                "name": self.config.get("device_name") or "", "server": self.config.server_url,
                "playing": playing, "blanked": self.blanked, "version": VERSION,
                "last_error": self.last_problem.last}

    def local_status(self):
        cover = getattr(self, "cover", None)
        return {"ok": True, "device_id": self.config.device_id, "name": self.config.get("device_name"),
                "app_version": VERSION, "connected": self.link.connected,
                "screen": "off" if self.blanked else "on",
                "cover": cover.status() if cover else None,
                "uptime_ms": int((time.monotonic() - self.started_at) * 1000)}

    def cover_command(self, typ, payload):
        """cover_start / cover_end from the local API (Qt thread): another app's window covers this
        screen, or no longer does (player/cover.py)."""
        what = self.cover.command(typ, payload)
        log.info("local API %s: %s", typ, what)

    # ------------------------------------------------------------------ talk + live video
    def _ensure_rtc(self):
        if not self.stage.rtcActive:
            self.stage.set("rtcBaseUrl", self.config.server_url + "/")
            self.stage.set("rtcHtml", rtc_page("ws://127.0.0.1:%s/frames?k=%s" % (self.frames_port, self.frame_key)))
            self.stage.set("rtcActive", True)
            return 1500      # give the page time to load the server's modules
        return 0

    def _rtc_js(self, js, delay):
        QTimer.singleShot(delay, lambda: self.stage.rtcCommand.emit(js))

    def _creds_json(self, extra):
        import json
        base = {"deviceId": self.config.device_id, "deviceToken": self.config.device_token,
                "serverUrl": self.config.server_url}
        base.update(extra)
        return json.dumps(base)

    def _talk_start(self, d):
        if not self.config.device_token:
            return
        self.talk_active = True
        self.restore_mute()
        delay = self._ensure_rtc()
        opts = {"mode": "listen" if d.get("mode") == "listen" else "device", "duplex": bool(d.get("duplex")),
                "scope": d.get("scope")}
        if d.get("iceServers"):
            opts["iceServers"] = d["iceServers"]
        self._rtc_js("ST.talkStart(%s)" % self._creds_json(opts), delay)

    def _talk_stop(self):
        self.talk_active = False
        self.restore_mute()
        self.stage.rtcCommand.emit("ST.talkStop()")
        self._maybe_close_rtc()

    def _live_publish(self, d):
        if d.get("action") == "stop":
            self.live_active = False
            self.stage.rtcCommand.emit("ST.liveStop()")
            self._maybe_close_rtc()
            return
        if d.get("action") != "start" or not self.config.device_token or not self.frames_port:
            return
        self.live_active = True
        delay = self._ensure_rtc()
        opts = {}
        if d.get("iceServers"):
            opts["iceServers"] = d["iceServers"]
        self._rtc_js("ST.liveStart(%s)" % self._creds_json(opts), delay)

    def _maybe_close_rtc(self):
        def idle():
            return not self.talk_active and not self.live_active and not self.share_id
        if idle():
            QTimer.singleShot(1000, lambda: idle() and self.stage.set("rtcActive", False))

    # ------------------------------------------------------------------ 3.0 screen share
    # The receiver is the server's own /player/screen-share.js in the WebRTC page (ui/rtc_page.py), so
    # this panel speaks the web player's protocol byte for byte, and its fullscreen overlay and
    # "Shared by" badge are the web player's. logic/screen_share.py decides what to do with the
    # events. The content keeps playing underneath, muted, and is visible again when the share ends
    # however it ends (the page reports "[rtc] share stopped <reason>", see on_rtc_log).
    def _share_start(self, d):
        opts = screen_share.start_opts(d)
        if not opts or not self.config.device_token:
            return
        self.share_id = opts["sessionId"]
        self.stage.set("shareActive", True)
        self.restore_mute()
        delay = self._ensure_rtc()
        # #845: a share that starts under a trigger starts hidden and silent. Read when the call is
        # made, not now: the page may still be loading (delay) and the trigger may change meanwhile.
        QTimer.singleShot(delay, lambda: self.stage.rtcCommand.emit("ST.shareStart(%s)" % self._creds_json(
            dict(opts, suppress=self.share_suppression.wanted()))))

    def _share_stop(self, d):
        stop_id = d.get("session_id") if isinstance(d.get("session_id"), str) else None
        if not screen_share.stop_applies(self.share_id, stop_id):
            return
        import json
        reason = d.get("reason") if isinstance(d.get("reason"), str) else "stopped"
        self.stage.rtcCommand.emit("ST.shareStop(%s, %s)" % (json.dumps(self.share_id), json.dumps(reason)))
        self._share_ended()

    def _share_ended(self):
        self.share_id = None
        self.stage.set("shareActive", False)
        self.restore_mute()
        self._maybe_close_rtc()

    def _share_code(self, d):
        """The meeting-room code (ui/qml/ShareCode.qml). The QR arrives as a PNG data URL; it is
        written to the state dir and shown from there, so the badge never fetches anything."""
        parsed = screen_share.parse_code(d)
        if not parsed:
            self.stage.set("shareCode", "")
            return
        code, shown, qr = parsed
        url = ""
        if qr:
            try:
                path = os.path.join(self.config.state_dir, "share-qr.png")
                with open(path, "wb") as f:
                    f.write(qr)
                self._share_qr_n = getattr(self, "_share_qr_n", 0) + 1
                url = QUrl.fromLocalFile(path).toString() + "?n=%d" % self._share_qr_n   # defeat the image cache
            except OSError:
                url = ""
        self.stage.set("shareCodeQr", url)
        self.stage.set("shareCodeUrl", shown)
        self.stage.set("shareCode", code)

    def on_rtc_log(self, msg):
        parts = msg.split(" ", 3)
        if len(parts) >= 3 and parts[1] == "talk-state":
            st, reason = parts[2], (parts[3] if len(parts) > 3 else "") or None
            self.emit("device:talk-state", {"device_id": self.config.device_id, "device_token": self.config.device_token,
                                            "state": st, "reason": reason})
            if st == "stopped":
                self.talk_active = False
                self.restore_mute()
        elif len(parts) >= 3 and parts[1] == "live" and parts[2] == "stopped":
            self.live_active = False
        elif len(parts) >= 4 and parts[1] == "share" and parts[2] in ("stopped", "unsupported"):
            # The page ended the share itself (sharer left, connection failed, time limit, …). Only
            # for the share on screen: a replaced one reports its end after its successor started.
            if self.share_id and screen_share.stop_applies(self.share_id, parts[3].split(" ", 1)[0] or "-"):
                self._share_ended()
        if self.debug_mirror:
            self.log_remote("info", "rtc", msg, mirror=True)

    async def _start_frame_server(self):
        """ws://127.0.0.1:<port>/frames — JPEG frames of the scene for the live publisher. Loopback only
        and keyed: any local process could otherwise watch the screen."""
        from aiohttp import web

        async def frames(request):
            if request.query.get("k") != self.frame_key:
                return web.Response(status=403)
            ws = web.WebSocketResponse(max_msg_size=0)
            await ws.prepare(request)
            loop = asyncio.get_running_loop()
            while not ws.closed and self.live_active:
                fut = loop.create_future()
                self.on_ui(lambda: loop.call_soon_threadsafe(fut.set_result, self.stage.frame_jpeg()))
                try:
                    data = await asyncio.wait_for(fut, timeout=2)
                except asyncio.TimeoutError:
                    continue
                if data:
                    await ws.send_bytes(data)
                await asyncio.sleep(1 / 12)
            await ws.close()
            return ws

        wapp = web.Application()
        wapp.router.add_get("/frames", frames)
        runner = web.AppRunner(wapp, access_log=None)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        self.frames_port = site._server.sockets[0].getsockname()[1]

    # ------------------------------------------------------------------ on-device menu
    def _refresh_menu(self):
        acts = [{"id": "refresh", "label": "Reload content"},
                {"id": "repair", "label": "Forget pairing and re-pair"}]
        # Only where the privileged helper exists (it is what reboots): a Mac, or a source checkout,
        # would otherwise show two buttons that do nothing.
        if privileged.available():
            acts += [{"id": "reboot", "label": "Reboot"}, {"id": "shutdown", "label": "Shut down"}]
        if not self.config.get("kiosk_locked"):
            acts.append({"id": "exit", "label": "Exit player"})
        self.stage.set("menuActions", acts)

    def check_pin(self, pin):
        want = self.config.settings_pin
        return bool(want) and pin == want

    def on_menu_action(self, aid):
        if aid == "refresh":
            self._cmd_refresh({})
        elif aid == "repair":
            self.config.clear_identity()
            self.emit("device:self-unpair", {"device_id": self.config.device_id})
            self.link.reconnect_soon()
        elif aid == "reboot":
            self._cmd_reboot({})
        elif aid == "shutdown":
            self._cmd_shutdown({})
        elif aid == "exit" and not self.config.get("kiosk_locked"):
            self.emit("device:exit", {"device_id": self.config.device_id, "reason": "clean_exit", "detail": "menu"})
            # 42 = "an operator chose to exit": the Windows helper's watchdog stands down instead of
            # relaunching (winhelper/service.py EXIT_BY_OPERATOR). A backend may name its own code:
            # launchd can only tell "clean" (0) from "not", so macOS stays down on 0.
            code = getattr(ops, "EXIT_BY_OPERATOR", EXIT_BY_OPERATOR)
            self._operator_exit = True
            QTimer.singleShot(300, lambda: self.qt.exit(code))

    def _restart_into_upgrade(self, version):
        """An upgraded package is on disk and nothing restarted us (desktop mode has no supervisor):
        leave Qt cleanly, then run() execs the new package in this same session (pid, display,
        log file). Where the platform cannot, stay up on the old code rather than exit."""
        argv = getattr(ops, "reexec_argv", lambda a: None)(sys.argv[1:])
        if not argv:
            return
        self.emit("device:exit", {"device_id": self.config.device_id, "reason": "clean_exit", "detail": "upgrade %s" % version})
        self._reexec = argv
        QTimer.singleShot(500, lambda: self.qt.exit(0))

    # ------------------------------------------------------------------ Stage callbacks
    def on_slot_event(self, surface, token, event, detail):
        self.engine.on_slot_event(surface, token, event, detail)

    def on_slot_position(self, surface, token, pos, dur):
        self.engine.on_slot_position(surface, token, pos, dur)

    def slide_audio(self, item):
        self.slide_audio_player.apply(item.audio, item.muted or self.engine.controller.wall_follower)

    # ------------------------------------------------------------------ boot
    def _find_transitions(self):
        for p in (os.path.join(HERE, "transitions"), os.path.join(HERE, "..", "..", "shared", "Transitions"),
                  "/usr/share/screentinker-pi/transitions"):
            if os.path.isdir(p):
                return os.path.abspath(p)
        return os.path.join(HERE, "transitions")

    def run(self, engine):
        roots = engine.rootObjects()
        if not roots:
            log.error("QML failed to load")
            return 1
        win = roots[0]
        self.stage.window = win
        try:
            self._start_web_engine_host(win)
        except Exception:
            log.exception("web engine host")
        # Ask the slide engine whether it plays H.264 (ui/codec_probe.py); QtWebEngine is up by now.
        self._codec_probe = codec_probe.CodecProbe(self._on_codec_probe)
        self._codec_probe.start()
        # #473: every press/touch/key on the window is activity for an interactive page's idle clock.
        win.installEventFilter(self.stage)
        # ⚠️ Shader transitions need a GPU scene graph. Qt Quick silently falls back to its SOFTWARE
        # adaptation where no GL/Vulkan is available (a VM, a Pi with the KMS driver disabled, a broken
        # Mesa), and there ShaderEffect draws NOTHING while ShaderEffectSource.hideSource still hides
        # both slots — every transition became ~2 s of black (seen on the arm64 test VM). Detect it
        # once and let the runner crossfade instead, which the software renderer does support.
        try:
            from PySide6.QtQuick import QSGRendererInterface
            api = win.rendererInterface().graphicsApi()
            self.stage.set("shadersSupported", api != QSGRendererInterface.GraphicsApi.Software)
            log.info("scene graph: %s (shader transitions %s)", api.name,
                     "on" if self.stage.shadersSupported else "off: crossfade")
            if api == QSGRendererInterface.GraphicsApi.OpenGL:
                self._watch_gl_flavour(win)
        except Exception as e:
            log.warning("could not read the scene-graph backend (%s); assuming GPU", e)
        # --display / ST_DISPLAY: put the window on that output before going full screen there.
        # N, @X,Y or a name (ui/screen_pick.py). When the wanted monitor is not there (off at boot), the
        # window waits on the primary and moves the moment it appears; if it goes away, back to the
        # primary. Two players on one PC (#927) each keep to their own output this way.
        from .ui import screen_pick
        spec = screen_pick.wanted(getattr(self.args, "display", None))
        if spec is not None:
            def place(_=None):
                try:
                    target = screen_pick.pick(QGuiApplication.screens(), QGuiApplication.primaryScreen(), spec)
                    if target is None or (win.screen() is target and win.geometry() == target.geometry()):
                        return
                    from PySide6.QtGui import QWindow
                    was_full = bool(win.visibility() == QWindow.Visibility.FullScreen)
                    if was_full:
                        win.showNormal()
                    win.setScreen(target)
                    win.setGeometry(target.geometry())
                    if was_full:
                        win.showFullScreen()
                    found = screen_pick.find(QGuiApplication.screens(), spec) is target
                    log.info("display %s: %s %s%s", spec, target.name(), target.geometry(),
                             "" if found else " (not connected: on the primary until it appears)")
                except Exception as e:
                    log.warning("could not place the window on display %s: %s", spec, e)
            place()
            self.qt.screenAdded.connect(place)
            self.qt.screenRemoved.connect(place)
            self.qt.primaryScreenChanged.connect(place)
            for s in QGuiApplication.screens():
                s.geometryChanged.connect(place)
            self.qt.screenAdded.connect(lambda s: s.geometryChanged.connect(place))

            # #927: the player placed itself on the right monitor, then ended up elsewhere with no screen
            # change Qt could report (Windows moving windows around sign-in; Xibo did the same there,
            # even launched late). So check every few seconds and put it back, saying so once per move.
            moved = {"last": None}

            def keep_on_screen():
                try:
                    target = screen_pick.pick(QGuiApplication.screens(), QGuiApplication.primaryScreen(), spec)
                    if target is None:
                        return
                    g = win.geometry()
                    t = target.geometry()
                    if not screen_pick.window_is_off(
                            (g.x(), g.y(), g.width(), g.height()), (t.x(), t.y(), t.width(), t.height())):
                        moved["last"] = None
                        return
                    where = (win.screen().name() if win.screen() else "?", g.x(), g.y(), g.width(), g.height())
                    if where != moved["last"]:
                        log.warning("display %s: the window was moved to %s %s,%s %sx%s; putting it back "
                                    "on %s", spec, *where, target.name())
                        moved["last"] = where
                    place()
                except Exception as e:
                    log.warning("could not check the window on display %s: %s", spec, e)
            self._keep_on_screen = QTimer()
            self._keep_on_screen.timeout.connect(keep_on_screen)
            self._keep_on_screen.start(5000)
        if not self.args.windowed:
            if sys.platform == "win32":
                # Fullscreen alone sits UNDER the taskbar and Start menu on Windows (seen in the VM);
                # a kiosk surface must be topmost.
                from PySide6.QtCore import Qt
                win.setFlags(win.flags() | Qt.WindowType.WindowStaysOnTopHint)
            win.showFullScreen()
            win.raise_()
            win.requestActivate()
            if sys.platform == "win32":
                # Windows refuses the focus to a player that was started again in the background (after a
                # crash or an update) and flashes its taskbar button, which puts the taskbar over the
                # content. Go back on top, without taking the focus, and only in the first half minute.
                for ms in (1000, 3000, 8000, 15000, 30000):
                    QTimer.singleShot(ms, lambda: self._back_on_top(win))
        self._status_changed("starting", None)
        self.show_status("Verifying…", "")
        self.power.start()
        self.presence.start()
        self.stage.set("dim", 0.0 if self.window_brightness < 0 else max(0.0, min(0.9, 1.0 - self.window_brightness)))
        # Cold start from the cached playlist BEFORE the network: a site with its WAN down comes up
        # showing what it had.
        # But not before trust/watch.before_playing has looked (at most 8 s). The timer is the
        # backstop: whatever goes wrong in the check, the screen starts.
        self._playing_allowed = False
        QTimer.singleShot(12000, self._begin_playback)
        self.status_display.start()
        threading.Thread(target=self._net_main, name="net", daemon=True).start()
        rc = self.qt.exec()
        if self.webview2 is not None:
            self.webview2.shutdown()
        self.audience.shutdown()      # faces still in view leave now; the partial minute is queued
        # #1252: a large offline backlog is written at most once a minute; write what is pending now.
        try:
            self.play_queue.save(force=True)
        except Exception:
            pass
        # A backend whose supervisor only tells "clean" from "not" (macOS launchd) turns a clean quit
        # nobody chose from the menu into one that brings the player back while the kiosk is locked.
        final = getattr(ops, "final_exit_code", None)
        if final is not None:
            rc = final(rc, self._operator_exit, bool(self.config.get("kiosk_locked")))
        if self._reexec:
            logging.getLogger("app").info("restarting into the upgraded package: %s", " ".join(self._reexec))
            sys.stdout.flush()
            sys.stderr.flush()
            os.execv(self._reexec[0], self._reexec)
        return rc


def reload_local_zone():
    """Make this process pick up a time zone the OS just switched to (no-op where there is no tzset)."""
    if hasattr(time, "tzset"):
        time.tzset()


def _context_is_gles():
    """On the render thread with the scene graph's context current: is it OpenGL ES?"""
    from PySide6.QtGui import QOpenGLContext
    ctx = QOpenGLContext.currentContext()
    if ctx is not None:
        return ctx.isOpenGLES()
    return QOpenGLContext.openGLModuleType() == QOpenGLContext.OpenGLModuleType.LibGLES


def instance_name(arg=None, env=None):
    """--instance / ST_INSTANCE: '' for the one player a machine normally has, else a short name for a
    second (third…) player on the same machine (#927). None when the name is not allowed."""
    raw = arg if arg is not None else (env if env is not None else os.environ.get("ST_INSTANCE", ""))
    name = (raw or "").strip()
    if not name:
        return ""
    return name if re.fullmatch(r"[A-Za-z0-9_-]{1,32}", name) else None


def instance_state_dir(base, name):
    """Each extra player keeps its own pairing, cache and log under <state>/players/<name>; the first
    player stays where it always was, so adding a second never re-pairs the first."""
    return os.path.join(base, "players", name) if name else base


def _single_instance(name=""):
    """One player per Windows session AND instance: the helper's watchdog and a manual start must not
    race two players onto one screen (and into one socket identity). A named mutex dies with the
    process. A second player (#927) runs under its own --instance, so its own mutex."""
    import ctypes
    k32 = ctypes.windll.kernel32
    global _instance_mutex
    _instance_mutex = k32.CreateMutexW(None, False, "Local\\ScreenTinkerPlayer" + ("-" + name if name else ""))
    return k32.GetLastError() != 183   # ERROR_ALREADY_EXISTS


_instance_mutex = None


def main(argv=None):
    """Entry point. ⚠️ A fatal error must EXIT, logged, never hang: the Windows watchdog relaunches a
    player that exits but cannot tell a crashed one sitting behind an error dialog from a healthy one."""
    try:
        return _main(argv)
    except SystemExit:
        raise
    except BaseException:
        logging.getLogger("app").exception("fatal error; exiting so the supervisor restarts the player")
        return 1


def _main(argv=None):
    ap = argparse.ArgumentParser(prog="screentinker-pi")
    ap.add_argument("--server", help="server URL (overrides the stored one)")
    ap.add_argument("--state-dir", help="where pairing/cache/state live")
    ap.add_argument("--windowed", action="store_true", help="do not go fullscreen (development)")
    ap.add_argument("--display", help="which screen to use: N (0 = the first), @X,Y (the screen containing that "
                                      "desktop point) or part of its name/serial; default the primary; or ST_DISPLAY")
    ap.add_argument("--instance", help="run a second (third...) player on this machine with its own pairing "
                                       "and state, e.g. 2; or ST_INSTANCE")
    ap.add_argument("--install-autostart", action="store_true",
                    help="start this player at login and keep it running (macOS LaunchAgent)")
    ap.add_argument("--remove-autostart", action="store_true", help="undo --install-autostart")
    ap.add_argument("--verbose", "-v", action="store_true")
    ap.add_argument("--audience-check", nargs="?", const="", metavar="CLIP",
                    help="check the audience-counting add-on (and count faces in CLIP), then exit")
    args = ap.parse_args(argv)
    inst = instance_name(args.instance)
    if inst is None:
        print("--instance must be 1-32 letters, digits, '-' or '_'", file=sys.stderr)
        return 2
    if inst:
        os.environ["ST_INSTANCE"] = inst          # deviceinfo.fingerprint(): a distinct identity per player
        if not args.state_dir:
            from .config import default_state_dir
            args.state_dir = instance_state_dir(default_state_dir(), inst)
    if args.install_autostart or args.remove_autostart:
        if not hasattr(ops, "install_autostart"):
            print("autostart is set up by the installer on this OS")
            return 2
        if args.remove_autostart:
            print("removed" if ops.remove_autostart() else "was not installed")
            return 0
        print("installed:", ops.install_autostart(args.server))
        return 0
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if sys.stderr is None or getattr(sys, "frozen", False):
        # A windowed build (ScreenTinker.exe) has no console: without a file the log goes nowhere
        # and a field failure leaves no trace. <state>/player.log, 2 MB x 3.
        from .config import default_state_dir
        d = args.state_dir or default_state_dir()
        os.makedirs(d, exist_ok=True)
        fh = logging.handlers.RotatingFileHandler(os.path.join(d, "player.log"), maxBytes=2_000_000,
                                                  backupCount=3, encoding="utf-8")
        fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
        logging.getLogger().addHandler(fh)
        if sys.stderr is None:
            sys.stderr = open(os.devnull, "w")     # libraries that print must not crash on None
        if sys.stdout is None:
            sys.stdout = open(os.devnull, "w")
    for noisy in ("socketio", "engineio", "aiohttp.access"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    if args.audience_check is not None:
        import json as _json
        from .system.audience import self_check
        result = self_check(args.audience_check or None)
        line = _json.dumps(result)
        log.info("audience check: %s", line)
        print(line)
        return 0 if result.get("addon") else 3

    if sys.platform == "win32" and not _single_instance(inst):
        log.info("another player%s is already running in this session; exiting",
                 (" (instance %s)" % inst) if inst else "")
        return EXIT_ALREADY_RUNNING
    if not args.display and not os.environ.get("ST_DISPLAY", "").strip():
        # Started without --display (the Start menu, a Startup shortcut): use this instance's own entry
        # in config.json's "players", so it still lands on its monitor (#927).
        from .config import configured_display, system_config
        d = configured_display(system_config(), inst)
        if d:
            args.display = d
            log.info("display %s from config.json's players list", d)
    if hasattr(ops, "single_instance"):
        from .config import default_state_dir
        if not ops.single_instance(args.state_dir or default_state_dir()):
            log.info("another player is already running for this user; exiting")
            return 0

    # Qt's own warnings (QML errors, shader failures, multimedia) go to stderr by default — which a
    # windowed Windows build discards. Route them into the player log.
    from PySide6.QtCore import QtMsgType, qInstallMessageHandler
    qtlog = logging.getLogger("qt")
    _lvl = {QtMsgType.QtDebugMsg: logging.DEBUG, QtMsgType.QtInfoMsg: logging.INFO,
            QtMsgType.QtWarningMsg: logging.WARNING, QtMsgType.QtCriticalMsg: logging.ERROR,
            QtMsgType.QtFatalMsg: logging.CRITICAL}

    def _qt_msg(mode, ctx, msg):
        if "neither a QObject" in msg:          # PySide6 registration noise, one line per WebEngine type
            return
        if "WebEngineProfilePrototype" in msg:  # Qt >= 6.9 nags on every off-the-record kiosk profile (#473)
            return
        qtlog.log(_lvl.get(mode, logging.INFO), "%s", msg)
    qInstallMessageHandler(_qt_msg)

    # WebEngine must be initialised before the application object exists.
    try:
        from PySide6.QtWebEngineQuick import QtWebEngineQuick
    except ImportError as e:
        # PySide6 6.10+ ships QtWebEngine as a separate wheel, so a pip install of Essentials and
        # Addons alone has none (QA pass 3, players-7). Say what to install instead of a traceback.
        raise SystemExit(
            "ScreenTinker needs Qt WebEngine for Python (%s). Install it with "
            "'pip install PySide6-WebEngine' (Debian: python3-pyside6.qtwebenginequick)." % e)
    from .logic import fd_limit, malloc_pools
    malloc_pools.limit()                # before anything starts a thread
    fd_limit.raise_limit()              # before Chromium, which settles for 8192
    os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--autoplay-policy=no-user-gesture-required")
    from .ui import slide_scheme
    slide_scheme.register()             # #969: before initialize(), Qt reads the scheme list once
    QtWebEngineQuick.initialize()
    # Not our own options: Qt's X11 plugin takes --display for the X server to use, and dies on "HDMI-A-2".
    qt = QGuiApplication(sys.argv[:1])
    qt.setApplicationName("ScreenTinker")
    # #833: Qt 6.8.1/6.8.2 as Debian builds it has no video shaders for OpenGL ES 2.0 GPUs (Pi 3):
    # video decodes but never draws. Must run before the first VideoOutput is created.
    from .player import qt_video_shaders
    qt_video_shaders.install()
    app = App(args)
    app.slide_scheme = slide_scheme.install(app.engine.resolve_slide_url)

    from PySide6.QtQml import QQmlApplicationEngine
    engine = QQmlApplicationEngine()
    engine.rootContext().setContextProperty("stage", app.stage)
    # A kiosk Mac or a Pi desktop shows the arrow over content otherwise; it comes back while someone
    # is moving the mouse (Main.qml reports the moves). Input injection does not need it.
    idle_cursor = None
    if not args.windowed and getattr(ops, "HIDE_CURSOR", False):
        from .ui.idle_cursor import IdleCursor
        idle_cursor = IdleCursor(qt)
    engine.rootContext().setContextProperty("idleCursor", idle_cursor)
    engine.load(QUrl.fromLocalFile(os.path.join(HERE, "ui", "qml", "Main.qml")))
    signal.signal(signal.SIGTERM, lambda *a: qt.exit(0))
    signal.signal(signal.SIGINT, lambda *a: qt.exit(0))
    # Let Python see SIGTERM while Qt's loop runs.
    tick = QTimer()
    tick.start(500)
    tick.timeout.connect(lambda: None)
    return app.run(engine)
