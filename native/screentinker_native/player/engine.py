"""The playback engine — Android MainActivity's playlist half, on the Qt thread.

Inputs: device:playlist-update payloads (and the cached one on a cold start), slot events from QML,
wall/group sync messages. Outputs: showItem() calls on the Stage, and device:* events through the
app's emit(). It owns:

  * layout selection with Android's priority: wall > multi-zone (>1 zone) > single;
  * the solo PlaylistController, the per-zone rotators (ZoneRunner), wall + group sync;
  * the download queue for everything the payload references (playlist, default content, triggers);
  * turning an Item into what a Slot can render (cache file, stream, widget URL, YouTube embed,
    bundle document) — never a black frame: an unplayable item advances, it does not sit there.
"""

import hashlib
import json
import logging
import os
import pathlib
import re
import sys
import threading
import time
import urllib.parse

from PySide6.QtCore import Qt, QTimer

from ..logic import bundle_skip as BS
from ..logic import campaign as campaign_logic
from ..logic import queue_chime as QC
from ..logic import transparent_bg as TB
from ..logic import kiosk as kiosk_logic
from ..logic import playlist_logic as PL
from ..logic import fisheye as fisheye_logic
from ..logic import rtsp_relay
from ..logic import rtsp_tls
from ..logic import schedule_eval
from ..logic import wall_zones as wz
from ..logic.wall_clock import mono_ms, unix_ms
from ..logic import display_name
from ..logic import preload as PRE
from ..logic import zone_health as ZH
from ..logic import web_engine as WE
from . import slide_cache as SC
from . import video_poster as VP
from . import transitions
from .campaign import CampaignPlayer
from .controller import PlaylistController
from .items import BUNDLE_MIME, Item, slot_ms

log = logging.getLogger("engine")

EMBED_BASE = "https://screentinker.com"
YT_BASE = "https://www.youtube.com"
PRELOAD_LEAD_SEC = 6.0
SEEK_COOLDOWN_MS = 1200
ZONE_HEALTH_TICK_MS = 2000       # how often a zone's video is checked for a stall (logic/zone_health.py)
LIVE_RECHECK_MS = 3000
WALL_ZONE_TICK_MS = 250


def youtube_id(url):
    for p in (r"embed/([A-Za-z0-9_-]{6,})", r"[?&]v=([A-Za-z0-9_-]{6,})", r"youtu\.be/([A-Za-z0-9_-]{6,})",
              r"shorts/([A-Za-z0-9_-]{6,})"):
        m = re.search(p, url or "")
        if m:
            return m.group(1)
    return None


# #624: QtWebEngine has no Android-style JavaScript bridge, so a play-to-end page reports through the
# console instead: Slot.qml turns these lines into slot events ("yt_length", "ended"), which reach the
# engine with the slot's item token — the same token check every other slot event gets.
YT_CONSOLE_SHIM = ("<script>window.STYoutube={duration:function(t,d){console.log('ST_YT duration '+d)},"
                   "ended:function(t){console.log('ST_YT ended')}};</script>")


def audio_title(filename):
    """The "now playing" card's title: the file name without its extension."""
    base = str(filename or "")
    return re.sub(r"\.[A-Za-z0-9]{2,4}$", "", base) or base


def audio_card(it):
    """Slot fields for an audio item. `card` (a dark "now playing" card with a music note and the
    title) is on by default; a zone turns it off and the audio plays with no picture."""
    return {"card": True, "title": audio_title(it.filename)}


def youtube_html(url, muted, play_to_end=False):
    """Android WebViewSupport.youtubeEmbedHtml, byte-compatible when the video loops. Loaded with a
    screentinker.com base so the iframe has a valid origin (a bare embed load gives YouTube's Error 153).
    `play_to_end` (#624): no loop, and the IFrame API reports the length and the end (YT_CONSOLE_SHIM)."""
    vid = youtube_id(url)
    if not vid:
        return None
    vertical = "st_aspect=vertical" in (url or "")
    origin = ("&origin=" + urllib.parse.quote(EMBED_BASE, safe="")) if play_to_end else ""
    src = ("%s/embed/%s?autoplay=1&mute=%d&controls=0&rel=0&modestbranding=1%s"
           "&playsinline=1&enablejsapi=1%s") % (YT_BASE, vid, 1 if muted else 0,
                                                PL.youtube_loop_params(vid, play_to_end), origin)
    if vertical:
        css = ("html,body{margin:0;padding:0;height:100%;background:transparent;overflow:hidden;display:flex;"
               "align-items:center;justify-content:center}iframe{display:block;height:100%;aspect-ratio:9/16;"
               "max-width:100%;border:0}")
    else:
        css = ("html,body{margin:0;padding:0;height:100%;background:transparent;overflow:hidden}"
               "iframe{display:block;width:100%;height:100%;border:0}")
    return ('<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<style>%s</style></head><body><iframe%s src="%s" allow="autoplay; encrypted-media" allowfullscreen>'
            '</iframe>%s</body></html>') % (css, ' id="st-yt"' if play_to_end else "", src,
                                            (YT_CONSOLE_SHIM + PL.youtube_bridge_script(0)) if play_to_end else "")


def orientation_rot(o, window_portrait):
    """Android TransitionGeometry.orientationRotSwap: rotation for an orientation string against the
    panel's own shape (a native-portrait panel needs a different turn for the same setting)."""
    want_portrait = o in ("portrait", "portrait-flipped")
    flipped = o in ("landscape-flipped", "portrait-flipped")
    swap = want_portrait != window_portrait
    if not swap:
        return 180 if flipped else 0
    return 270 if flipped else 90


class BundleCache:
    """Flattened HTML bundles (/api/content/:id/bundle?rev=), 24 MB budget, oldest evicted first."""
    MAX_BYTES = 24 * 1024 * 1024

    def __init__(self, root):
        self.root = root
        os.makedirs(root, exist_ok=True)

    def path(self, cid, rev):
        return os.path.join(self.root, "%s.%s.html" % (re.sub(r"[^A-Za-z0-9_-]", "_", cid), int(rev or 0)))

    def get(self, cid, rev):
        try:
            with open(self.path(cid, rev), encoding="utf-8") as f:
                return f.read()
        except OSError:
            return None

    def put(self, cid, rev, html):
        p = self.path(cid, rev)
        with open(p + ".tmp", "w", encoding="utf-8") as f:
            f.write(html)
        os.replace(p + ".tmp", p)
        files = sorted((os.path.join(self.root, n) for n in os.listdir(self.root) if n.endswith(".html")),
                       key=lambda q: os.path.getmtime(q))
        total = sum(os.path.getsize(q) for q in files)
        while files and total > self.MAX_BYTES:
            q = files.pop(0)
            total -= os.path.getsize(q)
            os.unlink(q)


def webview2_spec(engine, it, d, surface):
    """#1281: what to hand the WebView2 host (ui/webview2_host.py) for this item, or None to keep it in
    QtWebEngine: the switch is on, the host works and the item may go there
    (logic/web_engine.routable). The Surface then gets an empty "external" slot and the host draws
    the page above it."""
    host = getattr(getattr(engine, "app", None), "webview2", None)
    if host is None or str(d.get("source") or "").startswith(SC.LOCAL_ORIGIN):   # only QtWebEngine reads that
        return None
    if not host.usable:
        if getattr(host, "wanted", False):
            _log_route(engine, it, surface, "WebView2 is %s" % getattr(host, "state", "not ready"))
        return None
    if it.key in getattr(engine, "_wv2_refused", ()):
        _log_route(engine, it, surface, "its page failed in WebView2 since the last playlist")
        return None
    controller = getattr(engine, "controller", None)
    why = WE.why_not(d.get("kind"), youtube=it.mime_type == "video/youtube", bundle=it.is_bundle,
                     widget_type=str((it.raw or {}).get("widget_type") or ""),
                     slide=bool(it.is_widget and SC.is_slide(it.raw)), surface=surface,
                     mode=getattr(engine, "mode", "single"), wall=bool(getattr(engine, "wall", None)),
                     group=bool(getattr(engine, "group_id", None)),
                     follower=bool(getattr(controller, "wall_follower", False)),
                     rotation=getattr(engine.stage, "rotation", 0), pip=bool(getattr(engine.stage, "pips", None)))
    _log_route(engine, it, surface, why)
    if why is not None:
        return None
    return {"kind": d.get("kind"), "html": d.get("html"), "baseUrl": d.get("baseUrl"),
            "source": d.get("source"), "muted": bool(d.get("muted"))}


def _log_route(engine, it, surface, why):
    """One line each time an item's WebView2 verdict changes (not on every re-show of a lone item),
    so a test on a real screen can tell "not routed, because ..." from "routed, but not shown"."""
    if surface != "main":
        return
    seen = getattr(engine, "_wv2_route_log", None)
    if not isinstance(seen, dict):
        return
    if seen.get(it.key) == why:
        return
    seen[it.key] = why
    name = it.filename or it.widget_id or it.content_id or "item"
    if why is None:
        log.info("WebView2: showing %s", name)
    else:
        log.info("WebView2: %s stays in QtWebEngine (%s)", name, why)


class ZoneRunner:
    """One zone's rotation (Android ZoneManager.showZoneItem): its own index, a duration timer for
    images/widgets (max(1, duration || 10) s, the web player's rule), video advancing on end, a lone
    clip looping, and a scheduled zone that keeps cycling even with one active item so its windows
    re-evaluate. A zone's video is kept alive by logic/zone_health.py: a failed or frozen clip moves a
    rotating zone on, and a lone one is reconnected in place with a backoff."""

    def __init__(self, engine, zone, items):
        self.e = engine
        self.zone = zone
        self.items = items
        self.sid = "zone:" + zone["id"]
        self.index = -1
        self.token = None
        self.to_end = False                # #624: the item shown plays to the end
        self.started_ms = 0.0
        self.timer = QTimer()
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self.advance)
        self.multi = len(items) > 1 or any(
            (i.raw.get("schedules") or i.raw.get("play_from") or i.raw.get("play_until")) for i in items)
        self.skip_guard = BS.Guard()       # #649: this zone's own pass
        self._skip_advancing = False
        self._skip_ignored_at = None
        # 3.0 campaigns (player/campaign.py): on_show(item) records each item the zone shows (proof
        # of play with zone_id + layout_id); a full-screen step's lone clip plays ONCE to its end
        # (lone_clip_loops False) and reports it through on_end(event).
        self.on_show = None
        self.lone_clip_loops = True
        self.on_end = None
        self.health = ZH.ZoneHealth()
        self.health_timer = QTimer()
        self.health_timer.setInterval(ZONE_HEALTH_TICK_MS)
        self.health_timer.timeout.connect(self._health_tick)

    def stop(self):
        self.timer.stop()
        self.health_timer.stop()
        self.health.reset()

    def _health_tick(self):
        """Every couple of seconds while a clip is on: has the position stopped moving?"""
        v = getattr(self.e, "video_pos", {}).get(self.sid)
        pos = v[0] if v and v[3] == self.token else None
        wait = self.health.observe(time.monotonic() * 1000, pos)
        if wait is not None:
            self._recover(wait, "stalled")

    def _recover(self, wait_ms, why):
        """A failed or frozen clip: a rotating zone moves on now; a lone item is reconnected after the backoff."""
        it = self.items[self.index] if 0 <= self.index < len(self.items) else None
        self.e.app.log_remote("warn", "Zone", "'%s': %s %s%s" % (
            self.zone.get("name") or self.zone.get("id"), it.filename if it else "item", why,
            "" if self.multi else ", reconnecting in %d s" % (wait_ms // 1000)))
        if self.multi:
            self.advance()
            return
        token = self.token
        def again():
            if self.token != token or self.index < 0:
                return                     # replaced in the meantime
            self.health.reconnected()
            self.show(self.index)
        QTimer.singleShot(int(wait_ms), again)

    @staticmethod
    def sig_of(items):
        return json.dumps([i.sig() for i in items])

    def items_sig(self):
        return self.sig_of(self.items)

    def _next_active(self, frm):
        n = len(self.items)
        for k in range(n):
            idx = (frm + k) % n
            if self.e.allows(self.items[idx]):
                return idx
        return -1

    def show(self, frm=0):
        self.timer.stop()
        self.health_timer.stop()
        self.health.reset()                # a new item (or the same one again): watch it from scratch
        if not self._skip_advancing and self.index >= 0:
            self.skip_guard.ended(time.monotonic() * 1000 - self.started_ms)
        self._skip_advancing = False
        idx = self._next_active(frm) if self.items else -1
        if idx < 0:
            self.e.stage.clearSurface.emit(self.sid)
            self.timer.start(30_000)       # a daypart may open
            self.index = -1
            return
        waiting = getattr(self.e, "page_waiting", lambda _it: False)
        if waiting(self.items[idx]):
            # Signing (trust/): not checked yet, or refused. Another item if there is one; else the
            # zone keeps what it has, and starts when the page arrives (on_page_checked) or in 3 s.
            n = len(self.items)
            idx = next((j for j in ((idx + k) % n for k in range(1, n))
                        if self.e.allows(self.items[j]) and not waiting(self.items[j])), -1)
            if idx < 0:
                self.index = -1
                self.timer.start(3000)
                return
        prev, self.index = self.index, idx
        it = self.items[idx]
        if self.on_show is not None:
            try:
                self.on_show(it)
            except Exception:
                log.debug("zone play log failed", exc_info=True)   # never let logging stop a zone
        if wz.is_hold(it):
            # A HOLD: nothing new for its duration — keep the zone's picture paused, or blank it.
            # Never "unknown type -> skip": that silently shortens the timeline the hold exists for.
            self.e.apply_hold(self.sid, it)
            self.token = None
            if self.multi:
                self.timer.start(int(slot_ms(it)))
            return
        # A zone transitions only into a DIFFERENT item, after its first: a zone left with one
        # playable item (the rest dayparted out) re-shows it every dwell, and must not play an
        # effect into itself.
        # #624: a play-to-end YouTube item moves the zone on when the video ends (a one-item zone loops).
        self.to_end = self.multi and it.mime_type == PL.YOUTUBE_MIME and bool(it.play_to_end)
        self.started_ms = time.monotonic() * 1000
        # st-end for a slide's exits: only a rotating zone reaches an end, and a widget's zone timer
        # is slot_ms (below), measured from now.
        ends_at = int(time.time() * 1000 + slot_ms(it)) if self.multi and it.is_widget else 0
        rendered = self.e.render(it, surface=self.sid, loop=(not self.multi and not it.is_live and self.lone_clip_loops),
                                 fit=it.fit_mode or self.zone.get("fit_mode") or "cover",
                                 transition=prev >= 0 and idx != prev, play_to_end=self.to_end,
                                 ends_at=ends_at)
        if rendered is None:
            if self.multi:
                self.timer.start(1000)
            return
        self.token = rendered
        # Watch a clip for a stall (a widget or an image has no position to watch).
        if it.is_clip and not it.is_widget:
            self.health_timer.start()
        if not self.multi:
            return
        # ⚠️ A widget arrives with no mime_type and Item defaults it to video/mp4, so is_clip asks
        # is_widget first: a web page never sends "ended", and a zone that waited for one never rotated.
        # Audio is a clip too: it advances on "ended" like a video.
        if it.is_clip:
            if it.is_live:
                if it.duration_sec > 0:
                    self.timer.start(it.duration_sec * 1000)
                else:
                    self.timer.start(LIVE_RECHECK_MS)
            # non-live video advances on "ended"; no timer
        elif self.to_end:
            self.timer.start(PL.play_to_end_wait_ms(slot_ms(it)))
        else:
            self.timer.start(int(slot_ms(it)))

    def advance(self):
        if self.index >= 0 and self.items:
            it = self.items[self.index]
            # A dwell-0 live stream only moves when it stops being the active pick.
            if it.is_live and it.duration_sec <= 0 and self._next_active(self.index) == self.index and self.multi:
                self.timer.start(LIVE_RECHECK_MS)
                return
        self.show((self.index + 1) if self.index >= 0 else 0)

    def on_bundle_skip(self, token, raw_reason):
        """#649: this zone's bundle asked to be skipped: the zone moves on, the others keep their timers."""
        if token != self.token or self.index < 0:
            return
        it = self.items[self.index]
        if not it.is_bundle:
            return
        can = any(i != self.index and self.e.allows(x) for i, x in enumerate(self.items))
        verdict = self.skip_guard.decide("%d|%s" % (self.index, it.key), can, False)
        if verdict != "skip":
            if self._skip_ignored_at != self.started_ms:
                self._skip_ignored_at = self.started_ms
                self.e.app.log_remote("info", "bundle", 'skip ignored for "%s": %s' % (it.filename, BS.ignored_text(verdict)), mirror=True)
            return
        reason = BS.sanitize_reason(raw_reason)
        self.e.app.log_remote("info", "bundle", 'skipped "%s" in zone "%s"%s' % (
            it.filename, self.zone.get("name") or self.zone.get("id"), (" \u2014 " + reason) if reason else ""), mirror=True)
        self._skip_advancing = True
        self.show(self.index + 1)

    def on_event(self, token, event, detail=""):
        if token != self.token:
            return
        elapsed = time.monotonic() * 1000 - self.started_ms
        if event == "yt_length":
            if self.to_end:
                ms = PL.play_to_end_safety_ms(detail, elapsed, slot_ms(self.items[self.index]))
                if ms is not None:
                    self.timer.start(int(ms))
            return
        if event == "ended" and self.to_end and not PL.play_to_end_ended_counts(elapsed):
            return                         # an ENDED in the first seconds is spurious (#215)
        if event == "ended":
            self.health_timer.stop()       # a clip that ended on purpose is not a frozen one
        if event in ("ended", "failed") and self.multi:
            self.advance()
        elif event in ("ended", "failed") and self.on_end is not None:
            self.on_end(event)
        elif event == "failed":
            # A lone item that failed used to sit there until the player restarted: reconnect it.
            wait = self.health.error(time.monotonic() * 1000)
            if wait is not None:
                self._recover(wait, "failed")


class WallZone:
    """One zone of a wall layout that this panel can see (see logic/wall_zones.py). No timer of its
    own: the engine's 4 Hz tick places every zone on the shared clock."""

    def __init__(self, zone, audio):
        self.zone = zone                   # the server's layout_zones row
        self.zid = str(zone.get("id"))
        self.sid = "zone:" + self.zid
        self.audio = audio
        self.reset()

    def reset(self):
        self.key = None                    # index|sig|cycle of what is mounted (None = mount next tick)
        self.index = -1
        self.token = None                  # token of what is on the surface (None = nothing)
        self.video = False                 # a clip the tick keeps on the clock
        self.align_pending = True
        self.last_seek = 0
        self.speed = 1.0
        self.loop = None                   # decided once the clip's duration is known
        self.want_dl = False
        self.next_key = None               # one canvas: what the back slot was given ahead of its time


class PlaybackEngine:
    def __init__(self, app):
        self.app = app
        self.config = app.config
        self.stage = app.stage
        self.cache = app.cache
        self.bundles = BundleCache(os.path.join(app.config.state_dir, "bundles"))
        self.shaders = transitions.ShaderLibrary(app.transitions_dir, os.path.join(app.config.state_dir, "shaders"))
        self.controller = PlaylistController(
            on_item_changed=self._on_item_changed,
            on_playlist_empty=self._idle_no_content,
            on_request_refresh=app.request_refresh,
            on_nothing_scheduled=lambda: self._idle("Nothing scheduled right now", ""),
            on_waiting_for_content=lambda: self._idle("Waiting for content", "Downloading…"),
            on_play_log=self._on_play_log,
            load_resume=self._load_resume, save_resume=self._save_resume)
        self.controller.content_ready = self._ready
        self.controller.on_covered = self._prepare_behind_cover
        # #624: play to end is ignored while a shared clock drives the screen (a wall or a sync group).
        self.controller.sync_driven = lambda: bool(self.wall or self.group_id)
        self.controller.content_usable = self._usable
        # #649: a bundle's skip, to the device log and proof of play.
        self.controller.on_bundle_log = lambda msg: app.log_remote("info", "bundle", msg, mirror=True)
        self.controller.on_play_skipped = lambda it, ms: app.play_skipped(it, ms)
        self.skip_tokens = {}              # render token -> the bundle page's skip token (#649)
        # The "Now serving" chime (logic/queue_chime.py): render token -> {token, src} of the
        # widget mounted with it, and one gate for the whole player (two widgets on one queue chime once).
        self.chime_mounts = {}
        self.chime_gate = QC.Gate()
        self.timezone = None
        self.mode = "single"
        self.zones_label = None            # what a multi-zone layout is called (announce_zones)
        self.zones = []
        self.zone_runners = {}
        self.main_token = None
        self.main_item = None
        self.token_seq = 0
        self.tokens = {}                   # token -> (surface, Item)
        self.surface_token = {}            # surface -> the token last rendered there (rtsps relay)
        self.fisheye_views = {}            # surface -> logic.fisheye.View of the fisheye camera there
        self.acked = set()
        self.orientation = None
        self.wall = None                   # {'id','leader','group':bool}
        self._wall_panel = False           # the last payload had a wall_config
        self.group_id = None
        self.video_pos = {}                # surface -> (pos_ms, dur_ms, at)
        self.speed = 1.0
        self.last_seek = 0
        self.align_pending = True
        self.last_aligned = -1
        self.preloaded_for = -1
        # Preload the next item (logic/preload.py): the stage the last payload set, and a one-shot
        # timer that prepares the next item a moment after each full-screen item starts.
        self.preload_stage = PRE.STANDARD
        self.preload_timer = QTimer()
        self.preload_timer.setSingleShot(True)
        self.preload_timer.setInterval(1500)
        self.preload_timer.timeout.connect(self._preload_next)
        self.sync_timer = QTimer()
        self.sync_timer.setInterval(250)
        self.sync_timer.timeout.connect(self._sync_tick)
        self.trigger_items = []
        # #969: filepath -> MediaEntry of every slide's media in the current payload (slide_cache).
        self.slide_media = {}
        self.slide_posters = {}
        self.payload = None
        self.playing = False
        # {reason, message, detail} while the account is suspended (trial expired / over the screen
        # limit), else None. Persisted so a reboot comes back on the card, not the cached playlist
        # (which is kept, with its media: an upgrade resumes at once). Only a live, non-suspended
        # payload clears it.
        s = self.config.get("suspended")
        self.suspension = s if isinstance(s, dict) else None
        # Wall zones (a wall with a layout): the visible zones, their items, the shared-clock tick.
        self.wz_zones = []
        self.wz_buckets = {}
        self.wz_key = None
        self.wz_config = None
        self.wz_timer = QTimer()
        self.wz_timer.setInterval(WALL_ZONE_TICK_MS)
        self.wz_timer.timeout.connect(self._wz_tick)
        # One canvas: set for the moment the next item begins, so the cut is on time and not on the tick.
        self.wz_cut = QTimer()
        self.wz_cut.setSingleShot(True)
        self.wz_cut.setTimerType(Qt.TimerType.PreciseTimer)
        self.wz_cut.timeout.connect(self._wz_tick)
        self._wz_sound_on = False
        self._wz_told = 0.0
        # 3.0 campaigns: whole layouts switching with full-screen items (player/campaign.py).
        self.campaign_player = CampaignPlayer(self)
        # #1281: keys of items whose page failed in WebView2 this payload: QtWebEngine shows them.
        self._wv2_refused = set()
        self._wv2_route_log = {}           # item key -> the last WebView2 verdict logged (_log_route)

    # ------------------------------------------------------------------ helpers
    def allows(self, item):
        return schedule_eval.item_should_play(item.raw, int(time.time() * 1000), self.timezone)

    def _ready(self, it):
        if it.is_widget or it.is_remote or it.is_bundle:
            return True
        return bool(it.content_id) and self.cache.is_ready(it.content_id, it.content_rev)

    def _usable(self, it):
        return bool(it.content_id) and self.cache.is_usable(it.content_id)

    def _load_resume(self):
        r = self.config.get("resume")
        return (int(r[0]), int(r[1])) if isinstance(r, list) and len(r) == 2 else None

    def _save_resume(self, idx, at):
        self.config.set("resume", [idx, at])

    def _kiosk(self):
        return getattr(self.app, "kiosk", None)

    def _hide_kiosk(self):
        # #1006: the kiosk item is leaving, so its attract loop (if any) goes too, resuming nothing.
        att = getattr(self.app, "attract", None)
        if att is not None:
            att.disarm("the kiosk item left the screen")
        k = self._kiosk()
        if k is not None:
            k.hide()

    def _held_interactive_slide(self, it):
        """An interactive slide (server ws/deviceSocket.js asInteractiveSlides: a slide sent as an
        interactive webpage) whose page and fonts are on disk (#969)."""
        pages = getattr(getattr(self, "app", None), "slide_pages", None)
        raw = it.raw if isinstance(it.raw, dict) else {}
        return bool(it.is_widget and raw.get("interactive_slide") is True and pages is not None
                    and SC.safe_id(it.widget_id) and SC.holds_page(raw) and pages.is_ready(self.slide_key(it)))

    def kiosk_failed(self):
        """The kiosk's page could not be shown and nobody was using it (ui/kiosk.py skip). An
        interactive slide held on disk plays from there for the rest of its turn; anything else
        advances, as before."""
        it = self.main_item
        if it is not None and self.main_token is None and self._held_interactive_slide(it) \
                and self.kiosk_config(it) is not None:
            self._on_item_changed(it)
            return
        self.controller.next()

    def kiosk_config(self, it):
        """#473: the interactive config for this item when it may play interactively HERE, else None.
        Fullscreen only: in zones, on a video wall, in a synced group or as a follower one screen
        cannot hold the shared timeline, so there the item renders passively as today."""
        if not it.is_widget or self._kiosk() is None:
            return None
        cfg = kiosk_logic.parse(it.widget_type, it.raw.get("widget_config"))
        if cfg is None:
            return None
        if it.raw.get("interactive_slide") is True and self._must_check(it) and (self.app.trust.enforce or self.app.trust.locked):
            return None                        # the kiosk would load the page itself, unchecked: it plays as a slide
        if self.mode != "single" or self.wall or self.group_id or self.controller.wall_follower:
            return None
        return cfg

    def _idle_no_content(self):
        # A wall panel plays the wall's content and the server refuses a playlist on the panel itself,
        # so "assign a playlist to this display" would send the operator to a control that says no.
        if self._wall_panel:
            self._idle("No content assigned", "This screen is part of a video wall with nothing assigned yet.")
        else:
            self._idle("No content assigned", "Assign a playlist to this display from the dashboard.")

    def _idle(self, title, detail):
        self._hide_kiosk()
        aud = getattr(self.app, "audience", None)
        if aud is not None:
            aud.set_item("none", None)
        if self.mode == "single":
            self.stage.clearSurface.emit("main")
        self.app.show_status(title, detail)

    # ------------------------------------------------------------------ payload
    def on_payload(self, p, from_cache=False):
        if not isinstance(p, dict):
            return
        if p.get("suspended"):
            # Its assignments (if any) are the server's paused page for players that ignore the flag:
            # never rendered, cached, downloaded or pruned against here.
            # stop_all() first: the item on screen closes its play (a real play that just ended).
            self.stop_all()
            self.suspension = {"reason": p.get("reason"), "message": p.get("message"), "detail": p.get("detail")}
            self.config.set("suspended", self.suspension)
            self.show_suspension()
            return
        if self.suspension:
            if from_cache:
                self.show_suspension()      # a cached playlist never lifts it; only the server does
                return
            self.suspension = None
            self.config.set("suspended", None)
        self.payload = p
        self.timezone = p.get("timezone") or None
        self.controller.set_timezone(self.timezone)
        self.stage.set("background", p.get("background_color") or "black")
        self.preload_stage = PRE.from_payload(p)   # absent = Standard, never "off"
        # #1281: the per-screen web engine switch (the environment and admin config override it).
        self._wv2_refused.clear()
        want = getattr(self.app, "set_web_engine_wanted", None)
        if want is not None:
            want(p)
        if not PRE.warms_images(self._preload_effective()):
            self.stage.prepareItem.emit("main", {})  # drop anything prepared
            if self.controller.covered:
                self._prepare_behind_cover()          # ...but keep the next item ready behind a cover
        # Tell the server what it now prepares once this payload (wall, group) is fully applied.
        QTimer.singleShot(0, self._maybe_report_preload)
        self.controller.set_default_content(p.get("default_content"))
        self.shaders.set_custom(p.get("custom_shaders"))
        self._apply_orientation(p.get("orientation"))
        assignments = [a for a in (p.get("assignments") or []) if isinstance(a, dict)]
        wall = p.get("wall_config") if isinstance(p.get("wall_config"), dict) else None
        self._wall_panel = wall is not None   # read by _idle_no_content
        layout = p.get("layout") if isinstance(p.get("layout"), dict) else None
        zones = [z for z in (layout or {}).get("zones") or [] if isinstance(z, dict)]
        group = (p.get("group_sync") or {}).get("group_id") if isinstance(p.get("group_sync"), dict) else None
        # 3.0 campaigns: sent only because capabilities.py declares layout.campaign, and never with a
        # wall or a synced group (one shared clock), where the fallback in `assignments` plays.
        camp = campaign_logic.parse(p) if not wall and not group else None
        self._queue_downloads(p, assignments, campaign_logic.items(camp))
        if (assignments or camp is not None) and not from_cache:
            self.config.set("cached_payload", p)   # the campaign rides in it: a cold start resumes it offline

        if camp is not None:
            self._exit_wall()
            self._exit_group()
            if not self.campaign_player.apply(camp):
                log.info("campaign unchanged")
            return
        if self.campaign_player.active:
            log.info("campaign ended: back to the playlist")
            self.campaign_player.stop()
            self._zone_spec_sig = None       # the normal path below rebuilds every zone from scratch

        if group and not wall and self.group_id is None:
            # ⚠️ BEFORE update_playlist: a held controller would PARK this payload, and joining the
            # group drops the hold — and the parked list with it — leaving the follower ticking over
            # the old items until the next push. End the visitor's session (wiped) first.
            self._hide_kiosk()
            self.controller.drop_hold()
        if wall:
            on_canvas = wz.active(wall, zones)
            self._apply_wall(wall, relay=not on_canvas)
            if on_canvas:
                # The WALL's layout: every zone on the shared clock, drawn on the wall canvas.
                self._enter_wall_zones(wall, zones, assignments)
                self.announce_zones(layout)
                return
            self._enter_single()
        else:
            self._exit_wall()
            if len(zones) > 1:
                self._enter_zones(zones, assignments)
                self._exit_group()
                self.announce_zones(layout)
                return
            self._enter_single()
        if self.controller.held and self.controller.interrupts_changed(assignments):
            # An emergency alert raised or cleared is never parked behind a visitor's session: end the
            # session (wiped) and drop the hold, as joining a group does, so it applies now.
            log.info("emergency alert changed: ending the interactive session")
            self._hide_kiosk()
            self.controller.drop_hold()
        att = getattr(self.app, "attract", None)
        if att is not None and att.showing and \
                [i.sig() for i in self.controller.items] != [Item.parse(a).sig() for a in assignments]:
            att.end("playlist changed")        # #1006: the loop ends before the new playlist applies
        self.controller.update_playlist(assignments, p.get("playback_order") or "sequential")
        if group and not wall:
            if not self.playing:
                # ⚠️ The SCHEDULE picks the first item in a sync group, not the solo start(): running
                # both mounted the item twice at boot (seen on the arm64 VM — a video would restart).
                # current_index -1 so the first tick's goto_index always mounts, even for index 0.
                self.playing = True
                self.controller.is_running = True
                self.controller.current_index = -1
            self._enter_group(group)
            if not self.controller.has_content_on_screen and self.controller.current_index < 0:
                # Nothing schedulable on the group clock (every item dayparted out): the solo rules
                # own the idle states (standby image, "nothing scheduled").
                self.controller.start()
            return
        if not wall:
            self._exit_group()
        if not self.playing:
            self.playing = True
            self.controller.start()
        else:
            self.controller.start_if_needed()

    def _apply_orientation(self, o):
        if self.wall:
            return
        win = self.stage.window
        portrait = bool(win and win.height() > win.width())
        self.stage.set("rotation", orientation_rot(o or "landscape", portrait))
        self.orientation = o

    def screenshot_upright_deg(self):
        win = self.stage.window
        portrait = bool(win and win.height() > win.width())
        exp = orientation_rot(self.orientation or "landscape", False)
        app = orientation_rot(self.orientation or "landscape", portrait)
        return ((exp - app) % 360 + 360) % 360

    def _queue_downloads(self, p, assignments, campaign_items=()):
        """`campaign_items`: every item a campaign can show (logic/campaign.items), downloaded and kept
        like playlist items, so the next layout is on disk before the switch."""
        campaign_items = [a for a in campaign_items if isinstance(a, dict)]
        want = []
        for a in assignments + campaign_items:
            it = Item.parse(a)
            if it.content_id and not it.is_remote and not it.is_widget and not it.is_bundle \
                    and it.mime_type != "video/youtube" and not wz.is_hold(it):
                want.append((it.content_id, it.filename, it.mime_type, it.content_rev))
        dc = p.get("default_content")
        if isinstance(dc, dict) and dc.get("content_id") and not dc.get("remote_url"):
            want.append((dc["content_id"], dc.get("filename") or "", dc.get("mime_type") or "", dc.get("content_rev") or 0))
        self.trigger_items = []
        trigger_assignments = []
        for t in p.get("triggers") or []:
            for a in (t or {}).get("items") or []:
                if isinstance(a, dict):
                    trigger_assignments.append(a)
                if isinstance(a, dict) and a.get("content_id") and a.get("mime_type") != "video/youtube" \
                        and a.get("mime_type") != wz.HOLD_MIME:
                    want.append((a["content_id"], a.get("filename") or "", a.get("mime_type") or "", a.get("content_rev") or 0))
        # #1006: the idle attract playlists play offline too: downloaded and kept like trigger media.
        attract = p.get("attract_playlists")
        for lst in (attract.values() if isinstance(attract, dict) else []):
            for a in lst if isinstance(lst, list) else []:
                if isinstance(a, dict):
                    trigger_assignments.append(a)
                if isinstance(a, dict) and a.get("content_id") and not a.get("remote_url") \
                        and a.get("mime_type") != "video/youtube" and a.get("mime_type") != wz.HOLD_MIME:
                    want.append((a["content_id"], a.get("filename") or "", a.get("mime_type") or "", a.get("content_rev") or 0))
        # #969: a slide's own photos and clips, downloaded and kept like any playlist file (the
        # filepath carries the extension the cache names the file by), and its page and fonts.
        slides = [a for a in assignments + campaign_items + trigger_assignments if SC.holds_page(a)]
        self.slide_media = SC.media_entries(slides)
        for e in self.slide_media.values():
            want.append((e.content_id, e.filepath, e.mime_type, e.rev))
        # A slide video's first-frame still, scaled for this screen (player/video_poster.py).
        self.slide_posters = VP.poster_entries(slides)
        if self.slide_posters and hasattr(self.app, "ensure_posters"):
            self.app.ensure_posters(list(self.slide_posters.values()))
        prune = bool(assignments or campaign_items)
        self.app.ensure_downloads(want, prune=prune)
        if hasattr(self.app, "ensure_slide_pages"):
            keys = {self.slide_key(Item.parse(a)) for a in slides if SC.safe_id(a.get("widget_id"))}
            if wz.one_canvas(p.get("wall_config")):       # played as one TV: another page of the same slide (_wz_dict)
                keys |= {SC.PageKey(k.widget_id, k.rev, k.transparent, wall=True) for k in
                         (self.slide_key(Item.parse(a)) for a in assignments if a.get("widget_type") == "slide" and SC.safe_id(a.get("widget_id")))}
            for a in assignments + campaign_items + trigger_assignments:
                it = Item.parse(a) if a.get("widget_id") or a.get("mime_type") == BUNDLE_MIME else None
                if it is not None and self._must_check(it):
                    keys.add(self.slide_key(it))
            self.app.ensure_slide_pages(keys, prune=prune)

    # ------------------------------------------------------------------ slides (#969)
    @staticmethod
    def slide_key(it):
        if it.is_bundle:
            return SC.PageKey(it.content_id, int(it.content_rev or 0), bool(it.transparent_bg), wide=True, bundle=True)
        return SC.PageKey(it.widget_id, it.widget_rev, bool(it.transparent_bg), wide=not SC.holds_page(it.raw))

    def _must_check(self, it):
        """Signing (trust/): this server signs its widget pages, so this one is fetched and checked before it is shown."""
        t = getattr(getattr(self, "app", None), "trust", None)
        return bool(t is not None and (SC.safe_id(it.widget_id) if it.is_widget else it.is_bundle and SC.safe_id(it.content_id))
                    and (t.signs or t.enforce or t.locked))

    def page_waiting(self, it):
        """Blocking is on and there is no checked page for this widget, not even an earlier one."""
        pages = getattr(getattr(self, "app", None), "slide_pages", None)
        return bool(pages is not None and self._must_check(it) and (self.app.trust.enforce or self.app.trust.locked)
                    and pages.best(self.slide_key(it)) is None)

    def on_page_checked(self):
        """A page has just arrived: whatever was waiting for one can start."""
        if self.suspension:
            return
        if self.playing and self.mode == "single":
            self.controller.start_if_needed()
        elif self.mode == "zones":
            for r in self.zone_runners.values():
                if r.index < 0:
                    r.show(0)

    def slide_media_file(self, entry):
        """The cached file of a slide's media entry at the revision the payload lists, or None."""
        if entry and self.cache.is_ready(entry.content_id, entry.rev):
            return self.cache.cached_file(entry.content_id)
        return None

    def slide_poster_file(self, poster):
        """This screen's scaled copy of a slide video's still at the listed revision, or None."""
        return self.cache.cached_poster(poster.content_id, poster.rev) if poster else None

    def resolve_slide_url(self, url):
        """The st-slide handler's answer for `url` (ui/slide_scheme.py). UI thread."""
        return SC.resolve(url, self.config.server_url, self.config.device_id, self.app.slide_pages,
                          self.slide_media, self.slide_media_file,
                          poster_index=self.slide_posters, poster_file=self.slide_poster_file)

    def on_download_result(self, cid, ok):
        if cid not in self.acked:
            self.acked.add(cid)
            self.app.emit("device:content-ack", {"device_id": self.config.device_id, "content_id": cid,
                                                 "status": "ready" if ok else "failed"})
        if self.suspension:
            return          # a late download must not restart a zone or the player under the card
        if ok and self.playing and self.mode == "single":
            self.controller.start_if_needed()
        if ok and self.mode == "zones":
            for r in self.zone_runners.values():
                if r.index < 0 or any(i.content_id == cid for i in r.items):
                    if r.index < 0:
                        r.show(0)

    def on_registered(self):
        self.acked.clear()      # a fresh session re-acks (Android clears the dedupe on register)

    # ------------------------------------------------------------------ modes
    def _enter_single(self):
        if self.mode == "wallzones":
            self._stop_wall_zones()
        if self.mode == "zones":
            for r in self.zone_runners.values():
                r.stop()
            self.zone_runners.clear()
            self.stage.set("zones", [])
        self.mode = "single"
        self.stage.set("layoutMode", "single")

    def announce_zones(self, layout):
        """A multi-zone layout is on screen: name it to the dashboard (QA hands4-1). No single item is
        "what is playing", so the card and the status screen read the layout's name, else
        "Multi-zone layout", instead of whatever played full screen last ("unknown")."""
        self.zones_label = display_name.layout_name(layout)
        self.app.emit("device:playback-state", {"device_id": self.config.device_id,
                                                 "current_content_id": "",
                                                 "content_name": self.zones_label,
                                                 "position_sec": 0})

    def _enter_zones(self, zones, assignments):
        spec = [{"id": str(z.get("id")), "name": z.get("name") or "",
                 "x": float(z.get("x_percent") or 0), "y": float(z.get("y_percent") or 0),
                 "w": float(z.get("width_percent") or 100), "h": float(z.get("height_percent") or 100),
                 "z": int(z.get("z_index") or 0), "fit_mode": z.get("fit_mode") or "cover",
                 # ⚠️ NO FILL in a layout zone (#657). Every zone is saved with background_color
                 # "#000000" (the layout editor's default), and the web player and Android never paint
                 # it, so a zone is see-through: a full-screen zone holding a transparent PNG is a
                 # frame over the zones beneath. Painted here, that zone was a black sheet with the
                 # PNG on it, and a logo's transparent corners were black. Wall zones keep their colour
                 # (_enter_wall_zones), as the web player's wall renderer does.
                 "bg": ""} for z in zones]
        items = [Item.parse(a) for a in assignments]
        spec_sig = json.dumps(spec, sort_keys=True)
        # ⚠️ Same layout, different items: re-render ONLY the zones whose own items changed. This used
        # to restart every zone on any change, and a weather widget's data refresh bumps its rev every
        # few minutes, so a camera in the next zone reconnected and went black each time (seen on a
        # Pi 5: the whole screen blanked every 16 min while only the weather card had changed).
        same_layout = self.mode == "zones" and getattr(self, "_zone_spec_sig", None) == spec_sig
        if self.mode == "wallzones":
            self._stop_wall_zones()
        if self.mode == "single":
            self._hide_kiosk()               # interactive pages render passively in a zone
            self.controller.stop()
            self.playing = False
            self.stage.clearSurface.emit("main")
        old_runners = dict(self.zone_runners) if same_layout else {}
        if not same_layout:
            for r in self.zone_runners.values():
                r.stop()
        self.zone_runners.clear()
        self._zone_spec_sig = spec_sig
        self.mode = "zones"
        self.stage.set("zones", spec)
        self.stage.set("layoutMode", "zones")
        self.app.hide_status()
        valid = {z["id"] for z in spec}
        largest = max(spec, key=lambda z: z["w"] * z["h"])
        by_zone = {}
        for it in items:
            zid = it.zone_id
            if zid is not None and zid not in valid:
                self.app.log_remote("warn", "Zone", "orphan zone_id=%s item=%s -> fallback zone '%s'" % (
                    zid, it.filename, largest["name"]))
                zid = largest["id"]
            by_zone.setdefault(zid, []).append(it)
        for lst in by_zone.values():
            lst.sort(key=lambda i: i.sort_order)
        unassigned_used = False
        # Zone surfaces are created by the QML Repeater on the next frame; start rotation after it.
        runners = []
        for z in sorted(spec, key=lambda z: z["z"]):
            zi = by_zone.get(z["id"])
            if zi is None and not unassigned_used:
                unassigned_used = True
                zi = by_zone.get(None) or []
            old = old_runners.pop(z["id"], None)
            if not zi:
                if old is not None:
                    old.stop()
                    self.stage.clearSurface.emit(old.sid)
                continue
            if old is not None and old.items_sig() == ZoneRunner.sig_of(zi):
                # Unchanged zone: keep what is on screen and its timer; take the fresh item objects
                # so a duration-only edit applies at the next dwell.
                old.items = zi
                self.zone_runners[z["id"]] = old
                continue
            if old is not None:
                old.stop()
            r = ZoneRunner(self, z, zi)
            self.zone_runners[z["id"]] = r
            runners.append(r)
        for old in old_runners.values():     # a zone left with nothing (defensive; spec is unchanged)
            old.stop()
            self.stage.clearSurface.emit(old.sid)
        # Only runners still in place: a campaign step that moved on in between must not draw.
        QTimer.singleShot(0, lambda: [r.show(0) for r in runners if self.zone_runners.get(r.zone["id"]) is r])

    # ------------------------------------------------------------------ rendering
    def _new_token(self, surface, item):
        self.token_seq += 1
        tok = "t%d" % self.token_seq
        self.tokens[tok] = (surface, item)
        if len(self.tokens) > 64:
            for k in list(self.tokens)[:32]:
                self.tokens.pop(k, None)
        return tok

    def item_dict(self, it, fit=None, loop=False, muted=None, play_to_end=False, ends_at=0):
        """Item -> the dict a Slot renders, or None when there is nothing renderable. `muted` overrides
        the wall rule (wall zones decide sound per zone). `ends_at` (epoch ms, 0 = none): when this
        widget will be replaced, handed to the page as `st-end` in the URL fragment so a slide can
        play its exits before the cut (server lib/slide-render.js EXIT_SCRIPT). A fragment never
        reaches the server, so no cache key changes."""
        server = self.config.server_url
        if muted is None:
            muted = bool(it.muted) or bool(self.wall and not self.wall["leader"] and not self.wall["group"])
        # A plain wall stretches the one item over the canvas; wall ZONES keep their own fit.
        stretch = bool(self.wall and not self.wall["group"] and self.mode != "wallzones")
        # ⚠️ Fullscreen with no fit of its own ("Layout" in the dashboard) is CONTAIN — the whole
        # picture — as on Android (MediaPlayerManager RESIZE_MODE_FIT) and the web player. This was
        # cover: barely visible on a landscape panel, but a landscape video on a screen turned to
        # portrait showed only its middle third. Zones pass their own fit (their default is cover).
        d = {"fit": "fill" if stretch else (fit or it.fit_mode or "contain"),
             "muted": muted, "loop": loop, "live": it.is_live}
        pages = getattr(getattr(self, "app", None), "slide_pages", None)
        if it.is_widget and pages is not None and SC.holds_page(it.raw) and pages.is_ready(self.slide_key(it)):
            # #969: page and fonts on disk: load it from st-slide, which answers its media from the
            # content cache too (anything not held yet goes to the server, as before).
            d.update(kind="web", source=SC.local_url(self.slide_key(it)))
            return d
        if it.is_widget and pages is not None and self._must_check(it):
            key = pages.best(self.slide_key(it))
            if key is not None:
                src = SC.local_url(key, self.config.device_id)
                panel = (it.raw or {}).get("widget_panel")
                frag = ["panel=" + urllib.parse.quote(panel, safe="")] if isinstance(panel, str) and panel else []
                frag += ["st-end=%d" % ends_at] if ends_at else []
                d.update(kind="web", source=src + ("#" + "&".join(frag) if frag else ""))
                return d
            if self.app.trust.enforce or self.app.trust.locked:
                return None                    # not checked yet, or refused: nothing the server could swap is shown
        if it.is_widget:
            q = ("?device=" + urllib.parse.quote(self.config.device_id)) if self.config.device_id else "?d="
            src = "%s/api/widgets/%s/render%s&rev=%d%s" % (server, it.widget_id, q, it.widget_rev, TB.param(it.transparent_bg))
            # A meeting-room display's panel capability (server/lib/rooms/service.js panelToken) rides in
            # the FRAGMENT: it lets the page book the room, and a fragment never reaches a server log.
            panel = (it.raw or {}).get("widget_panel")
            if isinstance(panel, str) and panel:
                src += "#panel=" + urllib.parse.quote(panel, safe="")
            if ends_at:
                src += ("&" if "#" in src else "#") + "st-end=%d" % ends_at
            d.update(kind="web", source=src)
            return d
        if it.is_bundle:
            # Signing (trust/): a bundle's page is code like a widget's, checked the same way. Blocking on: that page or nothing.
            must = pages is not None and self._must_check(it)
            html = pages.page_text(self.slide_key(it)) if must else None
            if html is None:
                if must and (self.app.trust.enforce or self.app.trust.locked):
                    return None
                html = self.bundles.get(it.content_id, it.content_rev)
            if html is None:
                self.app.fetch_bundle(it.content_id, it.content_rev)
                d.update(kind="web", source="%s/api/content/%s/bundle?rev=%d%s" % (server, it.content_id, it.content_rev, TB.param(it.transparent_bg)))
            else:
                # #649: the page may ask to be skipped, with this mount's token (logic/bundle_skip.py).
                skip_token = BS.new_token()
                if it.transparent_bg:
                    html = TB.force(html)   # #660: the cache holds the plain document
                d.update(kind="html", html=BS.inject(html, skip_token), baseUrl=server + "/", skipToken=skip_token)
            return d
        if it.mime_type == "video/youtube" and it.remote_url:
            html = youtube_html(it.remote_url, muted, play_to_end=play_to_end)
            if html:
                d.update(kind="youtube", html=html, baseUrl=EMBED_BASE, source=it.remote_url)
            else:
                d.update(kind="web", source=it.remote_url)
            return d
        if it.is_remote:
            if it.is_audio:
                d.update(kind="audio", source=it.remote_url, **audio_card(it))
            elif it.mime_type.startswith("video/"):
                d.update(kind="video", source=it.remote_url, holdEnd=not loop and not it.is_live)
            elif it.mime_type.startswith("image/"):
                d.update(kind="image", source=it.remote_url)
            else:
                return None
            return d
        path = self.cache.cached_file(it.content_id) if it.content_id else None
        if not path:
            return None
        src = pathlib.Path(path).as_uri()   # file:///C:/... on Windows; "file://"+path is not a URL there
        if it.is_audio:
            d.update(kind="audio", source=src, **audio_card(it))
        elif it.mime_type.startswith("video/"):
            d.update(kind="video", source=src, holdEnd=not loop)
        elif it.mime_type.startswith("image/"):
            d.update(kind="image", source=src)
        else:
            return None
        return d

    def render(self, it, surface="main", loop=False, fit=None, transition=None, play_to_end=False, ends_at=0):
        """`transition`: whether the item's transition plays — by default on the main surface only.
        Layout zones pass it (each zone's Surface has its own TransitionRunner, so zones transition
        independently). Wall zones never come through here: they cut on the shared wall clock."""
        d = self.item_dict(it, fit=fit, loop=loop, play_to_end=play_to_end, ends_at=ends_at)
        if d is None:
            return None
        if surface.startswith("zone:"):
            d["card"] = False              # audio in a zone plays with no picture
        tok = self._new_token(surface, it)
        d["token"] = tok
        skip_token = d.pop("skipToken", None)
        if skip_token:
            self.skip_tokens[tok] = skip_token
            while len(self.skip_tokens) > 64:
                self.skip_tokens.pop(next(iter(self.skip_tokens)))
        self._attach_chime(tok, it, d)
        if transition is None:
            transition = surface == "main"
        tr = self.shaders.resolve(it.transition) if transition else None
        if tr:
            d["transition"] = tr
        self.surface_token[surface] = tok
        spec = webview2_spec(self, it, d, surface)
        if spec is not None:
            # The empty slot first, so a page that is ready at once (the same page again) finds it.
            self.stage.showItem.emit(surface, {"kind": "external", "token": tok, "source": d.get("source") or "",
                                               "muted": d.get("muted", False), "fit": d.get("fit"),
                                               "loop": False, "live": False})
            if self.app.webview2.load(tok, spec, self._external_ready, self._external_event, self._external_failed):
                return tok
            # Not taken after all (WebView2 failed just now): the same token in QtWebEngine.
        self._attach_fisheye(surface, it, d)
        if it.is_live and rtsp_tls.is_rtsps(it.remote_url):
            self._relay_camera_then_show(surface, tok, d, it)
            return tok
        self.stage.showItem.emit(surface, d)
        return tok

    # ------------------------------------------------------------------ #1281 WebView2 (opt-in)
    def _external_ready(self, tok):
        sid = self.tokens.get(tok, ("main", None))[0]
        self.stage.externalReady.emit(sid, tok)

    def _external_event(self, tok, event, detail):
        sid = self.tokens.get(tok, ("main", None))[0]
        self.on_slot_event(sid, tok, event, detail)

    def handover_to_webview2(self):
        """WebView2 just became usable (ui/webview2_host.py READY: at start, or the switch turned on
        by a payload): the item on screen, if WebView2 may show it and QtWebEngine has it now, is
        rendered again so WebView2 takes it. The mirror of _external_failed. Without this a lone item
        rendered before WebView2 was ready stayed in QtWebEngine (black for a live stream) until
        something rendered it again. True when it was handed over."""
        host = getattr(self.app, "webview2", None)
        it, tok = self.main_item, self.main_token
        if host is None or not host.usable or it is None or tok is None or self.mode != "single":
            return False
        if host.is_current(tok):
            return False
        d = self.item_dict(it, loop=False, play_to_end=self.controller.plays_to_end(it),
                           ends_at=self.controller.current_ends_at)
        if d is None or webview2_spec(self, it, d, "main") is None:
            return False
        new = self.render(it, "main", loop=False, play_to_end=self.controller.plays_to_end(it),
                          ends_at=self.controller.current_ends_at)
        if new is None:
            return False
        self.main_token = new
        log.info("WebView2: handed the item on screen over (%s)", it.filename or it.widget_id or "item")
        return True

    def _external_failed(self, tok, why, refuse=True):
        """The WebView2 page of `tok` cannot be shown (it failed, or WebView2 went away): if it is still
        the main item, show it again in QtWebEngine, as it would have been without the switch.
        `refuse`: this page failed in WebView2, so it is not handed back until the next playlist."""
        it = self.main_item
        if tok != self.main_token or it is None or self.mode != "single":
            return
        if refuse:
            self._wv2_refused.add(it.key)
        self.app.log_remote("warn", "Player", "WebView2: %s; %s plays in the built-in engine" % (why, it.filename or it.widget_id or "item"))
        new = self.render(it, "main", loop=False, play_to_end=self.controller.plays_to_end(it),
                          ends_at=self.controller.current_ends_at)
        if new is not None:
            self.main_token = new

    def _attach_chime(self, tok, it, d):
        """A widget page gets window.STQueueChime (logic/queue_chime.py): Slot.qml runs `chimeJs` in
        the page after each load of THIS render page, and on_queue_chime honours a call only with
        this mount's token. Never on the trigger overlay (it does not come through here)."""
        if not it.is_widget or d.get("kind") != "web" or not QC.is_widget_page(d.get("source")):
            return
        ct = QC.new_token()
        self.chime_mounts[tok] = {"token": ct, "src": d["source"]}
        while len(self.chime_mounts) > 64:
            self.chime_mounts.pop(next(iter(self.chime_mounts)))
        d["chimeJs"] = QC.bridge_script(ct)

    def _attach_fisheye(self, surface, it, d):
        """A fisheye camera (the item's `fisheye`, logic/fisheye.py) is drawn as a normal view by a
        ShaderEffect in Slot.qml. Its live view is kept per surface for camera_view and touch. Without
        a shader backend or qsb the picture is shown as it comes, the circle, rather than not at all."""
        if not (it.is_live and it.fisheye):
            self.fisheye_views.pop(surface, None)
            return
        qsb = self.shaders.bake_fragment("fisheye", fisheye_logic.FRAGMENT_440)
        if not qsb:
            self.fisheye_views.pop(surface, None)
            log.warning("fisheye view unavailable (no shader baker): showing the camera as it comes")
            return
        view = fisheye_logic.View(it.fisheye, it.content_id)
        self.fisheye_views[surface] = view
        d["fisheye"] = dict(view.qml(), qsb=pathlib.Path(qsb).as_uri())

    def camera_view(self, p):
        """The camera_view command: point every fisheye camera on screen showing p['content_id'] (all
        of them when it is absent), or put it back on its saved view."""
        cid = (p or {}).get("content_id")
        num = lambda k: p.get(k) if isinstance(p.get(k), (int, float)) and not isinstance(p.get(k), bool) else None
        for surface, view in list(self.fisheye_views.items()):
            if cid and view.content_id and cid != view.content_id:
                continue
            if p.get("reset") is True:
                view.reset()
            else:
                view.set(num("pan"), num("tilt"), num("zoom"))
            self.stage.control.emit(surface, {"fisheye": view.qml()})

    def on_fisheye_touch(self, surface, detail):
        """Touch on a fisheye camera (Slot.qml, only when the item allows it): "drag dx dy aspect",
        "pinch scale" or "reset"."""
        view = self.fisheye_views.get(surface)
        if view is None or not view.saved.get("touch"):
            return
        parts = (detail or "").split()
        try:
            if parts[0] == "drag":
                view.drag(float(parts[1]), float(parts[2]), float(parts[3]))
            elif parts[0] == "pinch":
                view.pinch(float(parts[1]))
            elif parts[0] == "reset":
                view.reset()
            else:
                return
        except (IndexError, ValueError):
            return
        self.stage.control.emit(surface, {"fisheye": view.qml()})

    def _relay_camera_then_show(self, surface, tok, d, it):
        """rtsps: Qt is never given the camera's URL, because FFmpeg would accept any certificate and
        send the camera's login to whoever answered. The TLS connection is made here on a worker
        thread (certificate checked unless the item is tls_self_signed) and handed to Qt as plain
        RTSP on loopback (logic/rtsp_relay.py), so the checked connection is the one that plays."""
        self.stage.clearSurface.emit(surface)
        relay = rtsp_relay.RtspsRelay(it.remote_url, it.tls_self_signed)

        def work():
            try:
                local, why = relay.open(), ""
            except (rtsp_tls.CameraTlsError, OSError) as e:
                local, why = None, str(e)
            self.app.on_ui(lambda: done(local, why))

        def done(local, why):
            if self.surface_token.get(surface) != tok:
                relay.close()                             # something else is on that surface now
                return
            if local:
                self.stage.showItem.emit(surface, dict(d, source=local))
            else:
                log.warning("camera %s refused: %s", rtsp_tls.redact(it.remote_url), why)
                self.on_slot_event(surface, tok, "failed", why)

        threading.Thread(target=work, name="rtsps-connect", daemon=True).start()

    def _on_item_changed(self, it):
        self.app.hide_status()
        self.app.slide_audio(it)
        # #473: an interactive webpage item plays in its own fresh view (ui/kiosk.py), loading the
        # site TOP-LEVEL so its forms, cookies and navigation work and the allowlist can see them.
        cfg = self.kiosk_config(it)
        key = "%s|%d" % (it.key, it.widget_rev)
        if cfg is not None and self._held_interactive_slide(it):
            k = self._kiosk()
            if getattr(k, "failed_recently", None) and k.failed_recently(key):
                # The live page failed (the server is unreachable): the slide plays from its held
                # copy, passively, as any slide does offline, until the kiosk's back-off lets it
                # try the live page again. Before, it was skipped every loop (QA pass 3, players-4).
                log.info("interactive slide %s: live page unavailable, playing its held copy", it.widget_id)
                cfg = None
        if cfg is not None:
            self.stage.clearSurface.emit("main")      # nothing keeps playing underneath it
            self.main_token, self.main_item = None, it
            self._kiosk().show(key, cfg, it.widget_id)
            att = getattr(self.app, "attract", None)
            if att is not None:
                att.on_kiosk_shown(key, it)     # #1006: arm (or keep) the idle attract clock
            self.app.emit("device:playback-state", {"device_id": self.config.device_id,
                                                     "current_content_id": it.widget_id or "",
                                                     "content_name": display_name.item_name(it),
                                                     "position_sec": 0})
            return
        self._hide_kiosk()
        if wz.is_hold(it):
            # FREEZE keeps the outgoing frame, paused — and main_token None, so neither the group tick
            # nor the wall relay seeks it; BLANK clears to the background. The controller times it
            # (playlist_logic.ends_on_timer), or a schedule-driven follower's tick moves it on.
            self.apply_hold("main", it)
            self.main_token, self.main_item = None, it
            self.app.emit("device:playback-state", {"device_id": self.config.device_id,
                                                     "current_content_id": it.content_id or "",
                                                     "content_name": display_name.item_name(it),
                                                     "position_sec": 0})
            return
        # Group/wall followers loop video (and audio) so they never freeze between leader updates.
        loop = bool(self.controller.wall_follower and (it.mime_type.startswith("video/") or it.is_audio))
        tok = self.render(it, "main", loop=loop, play_to_end=self.controller.plays_to_end(it),
                          ends_at=self.controller.current_ends_at)
        if tok is None:
            if it.content_id and not it.is_remote:
                self.app.ensure_downloads([(it.content_id, it.filename, it.mime_type, it.content_rev)], prune=False)
            log.info("not renderable now (%s %s): advancing", it.filename, it.mime_type)
            QTimer.singleShot(0, self.controller.next)
            return
        self.main_token, self.main_item = tok, it
        self.align_pending = True
        self.app.emit("device:playback-state", {"device_id": self.config.device_id,
                                                 "current_content_id": it.content_id or it.widget_id or "",
                                                 "content_name": display_name.item_name(it),
                                                 "position_sec": 0})
        self.preload_timer.start()

    def _preload_effective(self):
        return PRE.effective(self.preload_stage)

    def preload_reported(self):
        """What this player prepares right now, for device_info.preload_effective: the effective
        stage, or OFF where _preload_next never prepares (a wall, a synced group, zones, a follower)."""
        eff = self._preload_effective()
        if eff != PRE.OFF and (self.mode != "single" or self.wall or self.group_id
                               or self.controller.wall_follower):
            return PRE.OFF
        return eff

    def _maybe_report_preload(self):
        try:
            now = self.preload_reported()
            if now != getattr(self, "_preload_sent", None):
                self._preload_sent = now
                self.app._report_info()
        except Exception:
            log.debug("preload report failed", exc_info=True)

    def _prepare_behind_cover(self):
        """The screen is now covered (the price card, a trigger overlay): get the next item ready
        behind the cover, a clip included, whatever the preload stage. The cover usually ends with
        next(), and without this the next clip only starts loading then, so the covered ad stays on
        screen for the second or two a cold load takes on a slow player."""
        QTimer.singleShot(0, lambda: self._preload_next(PRE.ALL))

    def _preload_next(self, eff=None):
        """Load the next item into the main surface's back slot ahead of its turn (Surface.qml
        prepare): a slide in hold (server HOLD_SCRIPT), an image, and on "all" a clip paused on its
        first frame. Only full screen in sequential order: a wall, a synced group, a follower and
        zones have their own boundaries. `eff` overrides the payload's stage (a cover, above)."""
        eff = eff or self._preload_effective()
        if (not PRE.warms_images(eff) or self.mode != "single" or self.wall or self.group_id
                or self.controller.wall_follower or self.suspension):
            return
        nxt = self.controller.peek_next()
        d = self.item_dict(nxt, loop=False) if nxt is not None else None
        ok = d is not None and (
            (d.get("kind") == "web" and nxt.is_widget and SC.is_slide(nxt.raw)) or
            (d.get("kind") == "image" and not nxt.is_remote) or
            (d.get("kind") == "video" and PRE.warms_video(eff) and not nxt.is_remote and not nxt.is_live))
        if not ok:
            self.stage.prepareItem.emit("main", {})
            return
        if d["kind"] == "web":
            d["source"] = PRE.hold_fragment(d["source"], PRE.warms_video(eff))
        d["prepared"] = True
        d["token"] = self._new_token("main", nxt)
        log.info("preparing the next item ahead: %s (%s)", nxt.filename, d["kind"])
        self.stage.prepareItem.emit("main", d)

    def apply_hold(self, sid, it):
        """Show a hold item on a surface: freeze = pause what is there and keep it; blank = clear."""
        if wz.hold_mode(it) == "freeze":
            self.stage.control.emit(sid, {"pause": True})
        else:
            self.stage.clearSurface.emit(sid)

    def on_slot_event(self, surface, token, event, detail):
        if surface == "main" and event == "shown":
            host = getattr(self.app, "webview2", None)
            if host is not None:
                host.on_main_shown(token)     # #1281: ours shows, anything else hides the WebView2 page
        if event == "fisheye_touch":
            self.on_fisheye_touch(surface, detail)
            return
        if event == "queue_chime":
            self.on_queue_chime(surface, token, detail)
            return
        if event == "bundle_skip":
            # #649: honoured only with the skip token of THIS render, from a layout zone or the main
            # surface; never on wall zones (the shared clock) or the trigger overlay.
            ok, reason = BS.parse_console(BS.CONSOLE_PREFIX + (detail or ""), self.skip_tokens.get(token))
            if not ok or (surface.startswith("zone:") and self.mode == "wallzones"):
                return
            if surface.startswith("zone:"):
                r = self.zone_runners.get(surface[5:])
                if r:
                    r.on_bundle_skip(token, reason)
            elif surface == "main" and token == self.main_token:
                self.controller.on_bundle_skip(reason)
            return
        if surface.startswith("zone:") and self.mode == "wallzones":
            self._wz_event(surface, token, event, detail)
            return
        if surface.startswith("zone:"):
            r = self.zone_runners.get(surface[5:])
            if r:
                r.on_event(token, event, detail)
            if event == "failed":
                self.app.log_remote("warn", "Zone", "%s: %s" % (surface, detail))
            return
        if surface == "trigger":
            self.app.triggers_ui.on_slot_event(token, event, detail)
            return
        if surface == "attract":
            att = getattr(self.app, "attract", None)
            if att is not None:
                att.on_slot_event(token, event, detail)
            return
        if token != self.main_token:
            return
        it = self.main_item
        if event == "ended":
            if it and it.mime_type == "video/youtube":
                self.controller.on_youtube_ended()       # #624: only a play-to-end page reports this
            else:
                self.controller.on_video_complete()
        elif event == "yt_length":
            self.controller.on_youtube_length(detail)
        elif event == "failed":
            self.app.log_remote("warn", "Player", "playback failed: %s (%s)" % (it.filename if it else "?", rtsp_tls.redact(detail)))
            if it and (it.mime_type.startswith("video/") or it.is_audio):
                self.controller.close_play_log(False)
                self.controller.on_video_fault()
            else:
                self.controller.close_play_log(False)
                self.controller.next()

    def on_queue_chime(self, surface, token, detail):
        """The "Now serving" widget asked for its chime (logic/queue_chime.py, Slot.qml). Played only
        when every rule below holds, at the moment of the call; anything else is refused and logged."""
        mount = self.chime_mounts.get(token)
        ok, raw, url = QC.parse_console(detail, mount["token"] if mount else None)
        if not ok:
            return                         # not this mount's bridge: a stale page or a frame inside it
        where = surface
        why = self.queue_chime_refusal(surface, token, url)
        if why:
            self.app.log_remote("info", "QueueChime", "chime refused (%s): %s" % (where, why))
            return
        v = QC.volume(raw) * self.app.content_volume()
        if not v > 0:
            return
        if not self.chime_gate.admit():
            return                         # a burst of calls is one chime
        self.app.play_queue_chime(v, where)

    def queue_chime_refusal(self, surface, token, url):
        """Why the widget mounted with `token` on `surface` may NOT chime now, or None when it may.
        The same decision every other sound on this player obeys: the item's own mute (and the live
        mute toggle), a video-wall follower, the wall zone audio rule, and the screen-wide silence
        (screen off, talk/PA call, screen share, trigger alarm: app.may_be_heard)."""
        mount = self.chime_mounts.get(token)
        held = self.tokens.get(token)
        if mount is None or held is None or held[0] != surface or self.surface_token.get(surface) != token:
            return "not the widget on screen"
        it = held[1]
        if not it.is_widget:
            return "not the widget on screen"
        if surface == "main":
            if self.mode != "single" or token != self.main_token:
                return "not the widget on screen"
        elif surface.startswith("zone:"):
            zid = surface[5:]
            if self.mode == "zones":
                r = self.zone_runners.get(zid)
                if r is None or r.token != token:
                    return "not the widget on screen"
            elif self.mode == "wallzones":
                zs = next((z for z in self.wz_zones if z.sid == surface), None)
                if zs is None or zs.token != token:
                    return "not the widget on screen"
                if not wz.zone_has_audio(zid, self.wz_config):
                    return "another screen of the wall plays this zone's sound"
            else:
                return "not the widget on screen"
        else:
            return "not the widget on screen"   # the trigger overlay, or anything new
        if not QC.same_widget_page(url, mount["src"]):
            return "the page is not the widget's render page"
        # Live, not what the page was mounted with: the live mute toggle and a wall role change apply
        # to the next call straight away.
        if it.muted:
            return "the item is muted"
        if self.wall and not self.wall["leader"] and self.mode != "wallzones":
            return "a video-wall follower stays silent"
        if not self.app.may_be_heard():
            return "the screen must stay silent (screen off, alarm, talk or share)"
        return None

    def on_slot_position(self, surface, token, pos_ms, dur_ms):
        self.video_pos[surface] = (pos_ms, dur_ms, time.monotonic(), token)

    def _video_state(self):
        v = self.video_pos.get("main")
        if not v or v[3] != self.main_token or time.monotonic() - v[2] > 1.0:
            return None
        pos = v[0] + (time.monotonic() - v[2]) * 1000 * self.speed
        return pos, v[1]

    def _set_speed(self, s):
        if abs(s - self.speed) > 1e-3:
            self.speed = s
            self.stage.control.emit("main", {"rate": s})

    def _seek(self, ms):
        self.stage.control.emit("main", {"seek_ms": int(ms)})

    def set_muted_for(self, content_id, muted, widget_id=""):
        if self.mode == "wallzones":
            return                         # the zone audio rule owns sound on a wall layout
        it = self.main_item
        if not it or self.main_token is None:
            return
        # A widget item has no content_id; the server names it by widget_id (lib/mute-sync.js). Its
        # mute silences the "Now serving" chime (re-rendered below: the page stays, the token is new).
        if content_id:
            if it.content_id != content_id:
                return
        elif not (widget_id and it.is_widget and it.widget_id == widget_id):
            return
        it.muted = muted
        if it.mime_type == "video/youtube":
            self.stage.control.emit("main", {"js": "(function(){try{var f=document.querySelector('iframe');"
                                             "f.contentWindow.postMessage(JSON.stringify({event:'command',func:'%s',args:[]}),'*')}catch(e){}})()"
                                             % ("mute" if muted else "unMute")})
        else:
            # The re-render is the item on screen now: its token must be main_token, or every later
            # slot event (a video's "ended", the queue chime) is dropped as stale.
            tok = self.render(it, "main", loop=self.controller.wall_follower)
            if tok is not None:
                self.main_token = tok

    # ------------------------------------------------------------------ proof of play
    def _on_play_log(self, event, it, completed, at_ms=None):
        if self.suspension:
            return          # no proof-of-play while suspended
        if at_ms is None:
            self.app.play_event(event, it, completed)
        else:
            self.app.play_event(event, it, completed, at_ms=at_ms)

    def show_suspension(self):
        s = self.suspension or {}
        self.app.show_status(s.get("message") or "This display is suspended", s.get("detail") or "")

    # ------------------------------------------------------------------ wall + group sync
    def _apply_wall(self, wc, relay=True):
        def rect(k):
            r = wc.get(k) or {}
            return tuple(float(r.get(x) or 0) for x in ("x", "y", "w", "h"))
        s, p = rect("screen_rect"), rect("player_rect")
        leader = bool(wc.get("is_leader"))
        rot = int(wc.get("rotation") or 0)
        self.wall = {"id": str(wc.get("wall_id") or ""), "leader": leader, "group": False}
        self._hide_kiosk()                   # interactive pages render passively on a wall
        self.controller.drop_hold()          # a wall never holds; clear any interactive hold
        if s[2] > 0 and s[3] > 0:
            self.stage.set("wall", {"cw": p[2] / s[2], "ch": p[3] / s[3],
                                    "ox": (p[0] - s[0]) / s[2], "oy": (p[1] - s[1]) / s[3]})
        self.stage.set("rotation", rot if rot in (0, 90, 180, 270) else 0)
        self.controller.set_wall_follower(not leader)
        self.sync_timer.start()
        if not leader and relay:
            self.app.emit("wall:sync-request", {"wall_id": self.wall["id"]})

    def _exit_wall(self):
        if not self.wall:
            return
        if self.mode == "wallzones":
            self._stop_wall_zones()
            self.mode = "single"
            self.stage.set("layoutMode", "single")
        self.wall = None
        self.stage.set("wall", None)
        self.sync_timer.stop()
        self.controller.set_wall_follower(False)
        self._apply_orientation(self.orientation)

    def _enter_group(self, gid):
        first = self.group_id is None
        self.group_id = gid
        if first:
            self._hide_kiosk()               # ... and in a synced group (the hold was dropped in on_payload)
        self.controller.set_wall_follower(True)
        self.align_pending, self.last_aligned = True, -1
        self.sync_timer.start()
        self._sync_tick()
        self.app.log_remote("info", "sync", "group-sync %s group=%s" % ("entered" if first else "refresh", gid[:8]))

    def _exit_group(self):
        if self.group_id is None:
            return
        self.group_id = None
        if not self.wall:
            self.sync_timer.stop()
        self.controller.set_wall_follower(False)
        self._set_speed(1.0)
        self.app.log_remote("info", "sync", "group-sync exited")

    def group_resync(self):
        if self.group_id:
            self.align_pending = True
            self._sync_tick()

    def _sync_tick(self):
        if self.mode == "wallzones":
            return            # zones run on the shared clock; there is no one index to relay
        if self.wall and self.wall["leader"]:
            self._wall_emit()
            return
        if self.group_id:
            self._group_tick()

    def _wall_emit(self):
        it = self.controller.current_item
        if not it or not self.wall:
            return
        vs = self._video_state()
        pos = vs[0] / 1000.0 if vs else max(0.0, (time.time() * 1000 - self.controller.item_started_at) / 1000.0)
        self.app.emit("wall:sync", {"wall_id": self.wall["id"], "device_id": self.config.device_id,
                                    "current_index": self.controller.current_index,
                                    "content_id": it.content_id or None, "position_sec": pos,
                                    "sent_at": int(time.time() * 1000)})

    def on_wall_sync(self, d):
        if self.suspension:
            return          # the leader's index must not mount an item under the card
        if self.mode == "wallzones":
            return            # each zone keeps its own place on the shared clock
        if not self.wall or self.wall["leader"] or (d or {}).get("wall_id") != self.wall["id"]:
            return
        idx = d.get("current_index", -1)
        if isinstance(idx, int) and idx >= 0 and idx != self.controller.current_index:
            self.controller.goto_index(idx)
        vs = self._video_state()
        if not vs:
            return
        sent = d.get("sent_at") or 0
        latency = max(0.0, (time.time() * 1000 - sent) / 1000.0) if sent else 0.0
        target = float(d.get("position_sec") or 0) + latency
        cur, dur = vs[0] / 1000.0, (vs[1] / 1000.0 if vs[1] and vs[1] > 0 else None)
        drift = cur - target
        if abs(drift) > 0.3 and dur is not None and target < dur:
            self._seek(target * 1000)
            self._set_speed(1.0)
        elif abs(drift) > 0.05:
            self._set_speed(0.97 if drift > 0 else 1.03)
        else:
            self._set_speed(1.0)

    def on_wall_sync_request(self, d):
        if self.wall and self.wall["leader"] and self.mode != "wallzones":
            wid = (d or {}).get("wall_id")
            if wid is None or wid == self.wall["id"]:
                self._wall_emit()

    def _group_tick(self):
        t = self.controller.group_schedule_target(self.app.synced_now_ms())
        if not t:
            return
        if t["next_index"] != t["index"] and 0 <= t["sec_to_boundary"] <= PRELOAD_LEAD_SEC \
                and self.preloaded_for != t["next_index"]:
            self.preloaded_for = t["next_index"]   # QML preloads in the back slot on show; nothing to warm here
        if t["index"] != self.controller.current_index:
            self.controller.goto_index(t["index"])
            self.preloaded_for = -1
            self.align_pending = True
            return
        vs = self._video_state()
        if not vs or not vs[1] or vs[1] <= 0:
            return
        dur = vs[1] / 1000.0
        target = t["pos_sec"] % dur
        drift = vs[0] / 1000.0 - target
        now = time.time() * 1000
        if self.controller.current_index != self.last_aligned:
            self.align_pending = True
        if self.align_pending:
            if abs(drift) > 0.05:
                self._seek(target * 1000)
                self.last_seek = now
            self._set_speed(1.0)
            self.align_pending = False
            self.last_aligned = self.controller.current_index
        elif abs(drift) > 0.3 and now - self.last_seek > SEEK_COOLDOWN_MS:
            self._seek(target * 1000)
            self._set_speed(1.0)
            self.last_seek = now
        elif abs(drift) > 0.05:
            self._set_speed(0.97 if drift > 0 else 1.03)
        else:
            self._set_speed(1.0)

    # ------------------------------------------------------------------ wall zones
    # A video wall with a LAYOUT (server/lib/wall-layout.js; web reference: server/player/index.html
    # "Wall zones"). The zones are percent of the wall's player rect and live in the zone Repeater
    # INSIDE stageRoot, which the wall transform already sizes to the canvas — so the wall crop shows
    # this panel its slice of every zone, including one that straddles a seam.
    #
    # ⚠️ PACED BY THE SHARED CLOCK, NOT THE LEADER. The wall relay carries ONE index and ONE position;
    # a layout has a timeline per zone. Each zone lays its own items on synced_now_ms() with the
    # group-sync slot rule, so every panel that can see a zone computes the same item and position
    # for it on its own. Zones whose items add up to the same period stay locked to each other —
    # which, with HOLD items, is how a timeline across screens is written.
    def _enter_wall_zones(self, wall, zones, assignments):
        items = [Item.parse(a) for a in assignments]
        key = wz.config_key(wall, zones)
        if self.mode == "wallzones" and self.wz_key == key:
            # Same wall and zones: only the items may differ. The tick re-places every zone (an edit
            # remounts through the sig in its key, a duration edit moves the slots on the clock).
            self.wz_buckets = self._wz_bucket(zones, items)
            self.wz_config = wall
            self._wz_clock(wall)
            self._wz_tick()
            return
        if self.mode == "single":
            self._hide_kiosk()
            self.controller.stop()
            self.playing = False
            self.stage.clearSurface.emit("main")
        elif self.mode == "zones":
            for r in self.zone_runners.values():
                r.stop()
            self.zone_runners.clear()
            self._zone_spec_sig = None
        elif self.mode == "wallzones":
            self._stop_wall_zones(keep_clock=wz.one_canvas(wall))
        self.wz_key, self.wz_config = key, wall
        self._wz_clock(wall)
        self.wz_buckets = self._wz_bucket(zones, items)
        # Only the zones this panel can see get a surface: never decode what is cropped away.
        self.wz_zones = [WallZone(z, wz.zone_has_audio(z.get("id"), wall)) for z in zones
                         if wz.zone_visible(z, wall)]
        spec = [{"id": zs.zid, "name": zs.zone.get("name") or "",
                 "x": float(zs.zone.get("x_percent") or 0), "y": float(zs.zone.get("y_percent") or 0),
                 "w": float(zs.zone.get("width_percent") or 100), "h": float(zs.zone.get("height_percent") or 100),
                 "z": int(zs.zone.get("z_index") or 0), "fit_mode": zs.zone.get("fit_mode") or "cover",
                 "bg": zs.zone.get("background_color") or ""} for zs in self.wz_zones]
        self.mode = "wallzones"
        self.stage.set("zones", spec)
        self.stage.set("layoutMode", "zones")
        self.app.hide_status()
        self.app.log_remote("info", "Zone", "wall zones: %d/%d visible on this panel, audio for %d" % (
            len(self.wz_zones), len(zones), sum(1 for zs in self.wz_zones if zs.audio)))
        # The Repeater creates the zone surfaces on the next frame; the first tick follows it.
        QTimer.singleShot(0, self._wz_tick)
        self.wz_timer.start()

    def _wz_bucket(self, zones, items):
        def orphan(it, largest):
            self.app.log_remote("warn", "Zone", "orphan zone_id=%s item=%s -> fallback zone '%s'" % (
                it.zone_id, it.filename, largest.get("name") or largest.get("id")))
        return wz.buckets(zones, items, on_orphan=orphan)

    def _wz_clock(self, wall):
        if wz.one_canvas(wall):
            self.app.link.set_wall_clock(True, wall.get("lan_clock"), bool(wall.get("is_leader")))

    def _stop_wall_zones(self, keep_clock=False):
        self.wz_timer.stop()
        self.wz_cut.stop()
        if wz.one_canvas(self.wz_config) and not keep_clock:
            self.app.link.set_wall_clock(False)
        if self._wz_sound_on:
            self._wz_sound_on = False
            self.app.slide_audio_player.stop()
        for zs in self.wz_zones:
            self.stage.clearSurface.emit(zs.sid)
            self.video_pos.pop(zs.sid, None)
        self.wz_zones, self.wz_buckets, self.wz_key, self.wz_config = [], {}, None, None
        self.stage.set("zones", [])

    def _wz_release(self, zs):
        self.stage.clearSurface.emit(zs.sid)
        self.video_pos.pop(zs.sid, None)
        zs.token = None
        zs.video = False

    def _wz_tick(self):
        if self.mode != "wallzones":
            return
        one = wz.one_canvas(self.wz_config)
        now = self._wz_now()
        soonest = None
        for zs in self.wz_zones:
            items = self.wz_buckets.get(zs.zid) or []
            t = wz.target(items, now, self.allows)
            if not t:
                if zs.token is not None or zs.key is not None:
                    self._wz_release(zs)
                    zs.key, zs.index = None, -1
                continue
            it = items[t["index"]]
            # The cycle is in the key so a zone with ONE slot restarts at each period, instead of a
            # clip that ended on the first pass sitting on its last frame for good.
            key = "%d|%s|%d" % (t["index"], it.sig(), t["cycle"])
            if one:
                soonest = t["end_at"] if soonest is None else min(soonest, t["end_at"])
            if key != zs.key:
                self._wz_mount(zs, it, t, items[t["prev_index"]], key)
                zs.next_key = None
                if one and zs.audio and zs.key is not None and self.wz_config.get("is_leader"):
                    self._wz_sound(it, t)
                continue
            self._wz_correct(zs, t)
            if one:
                self._wz_prepare(zs, items, t)
        if not one:
            return
        left = soonest - self._wz_now() if soonest is not None else 0
        if 0 < left < 600:
            self.wz_cut.start(int(left) + 1)
        if sys.platform == "win32":
            for zs in self.wz_zones:
                if zs.token is not None:
                    self.stage.control.emit(zs.sid, {"js_both": self._wz_tick_js()})
        if time.monotonic() - self._wz_told > 0.9:
            # The clock improves while a slide is up; the page eases onto it (WALL_START, slide-wall.js).
            self._wz_told = time.monotonic()
            js = "window.__stWallClock&&window.__stWallClock(%.2f)" % self._wz_offset()
            for zs in self.wz_zones:
                if zs.token is not None:
                    self.stage.control.emit(zs.sid, {"js": js})

    def _wz_now(self):
        if not wz.one_canvas(self.wz_config):
            return self.app.synced_now_ms()
        try:
            trim = float(self.wz_config.get("sync_trim_ms") or 0)
        except (TypeError, ValueError):
            trim = 0.0
        return self.app.wall_now_ms() + trim

    def _wz_offset(self):
        # The two clocks are read one after the other: a wait in between only makes the answer smaller.
        return max(self._wz_now() - unix_ms() for _ in range(3))

    def _wz_tick_js(self):
        """Windows: the page reads this same timer, and its Date.now() is not good enough (slide-wall.js)."""
        off = max(self._wz_now() - mono_ms() for _ in range(3))
        return "window.__stWallTick&&window.__stWallTick(%.3f,%.3f)" % (mono_ms(), off)

    def _wz_slide(self, zs, it):
        return it.widget_type == "slide" and wz.one_canvas(self.wz_config) and wz.zone_slice(zs.zone, self.wz_config) is not None

    def _wz_dict(self, zs, it, t):
        """What a Slot draws for this item; a slide on one canvas as this screen's part of it, placed on the wall's clock."""
        d = self.item_dict(it, fit=it.fit_mode or zs.zone.get("fit_mode") or "cover", loop=False,
                           muted=wz.zone_muted(zs.zid, self.wz_config, it.muted))
        if d is None or t is None or not self._wz_slide(zs, it):
            return d
        part = wz.zone_slice(zs.zone, self.wz_config)
        q = ("?device=" + urllib.parse.quote(self.config.device_id)) if self.config.device_id else "?d="
        key = SC.PageKey(it.widget_id, it.widget_rev, bool(it.transparent_bg), wall=True)
        pages = getattr(self.app, "slide_pages", None)
        # Held on disk, like any slide's page (item_dict): it plays on with the server gone.
        page = SC.local_url(key) if pages is not None and pages.is_ready(key) else "%s/api/widgets/%s/render%s&rev=%d%s&wall=1" % (
            self.config.server_url, it.widget_id, q, it.widget_rev, TB.param(it.transparent_bg))
        d["source"] = "%s#st-t0=%d&st-end=%d&st-co=%.2f&st-sl=%s" % (
            page, round(t["start_at"]), round(t["end_at"]), self._wz_offset(), ",".join("%.6f" % p for p in part))
        d["slice"] = {"x": part[0], "y": part[1], "w": part[2], "h": part[3]}
        d["timed"] = "%d" % round(t["start_at"])
        return d

    def _wz_prepare(self, zs, items, t):
        """One canvas: the next slide or picture goes into the back slot a few seconds early, its clock already
        set to the moment it begins, so show() only has to bring it forward."""
        if zs.next_key is not None or t["end_at"] - self._wz_now() > 4000:
            return
        n = wz.target(items, t["end_at"] + 1, self.allows)
        it = items[n["index"]] if n else None
        if it is None or wz.is_hold(it) or not (self._wz_slide(zs, it) or (it.mime_type.startswith("image/") and not it.is_widget)):
            return
        key = "%d|%s|%d" % (n["index"], it.sig(), n["cycle"])
        if key == zs.key or self.page_waiting(it):
            return
        if not it.is_widget and not it.is_remote and not self.cache.cached_file(it.content_id):
            return
        d = self._wz_dict(zs, it, n)
        if d is None:
            return
        zs.next_key = key
        d["token"] = "next:" + key
        self.stage.prepareItem.emit(zs.sid, d)

    def _wz_sound(self, it, t):
        """The deck's voiceover and music, on the one screen that is heard, in time with the wall."""
        self._wz_sound_on = True
        a = it.audio
        if isinstance(a, dict) and isinstance(a.get("music_at"), (int, float)):
            a = dict(a, music_at=a["music_at"] + t["pos_sec"])
        self.app.slide_audio_player.apply(a, bool(it.muted))

    def _wz_render(self, zs, it, extra=None, t=None):
        d = self._wz_dict(zs, it, t)
        if d is None:
            return None
        d["card"] = False                  # audio in a wall zone plays with no picture
        if extra:
            d.update(extra)
        tok = self._new_token(zs.sid, it)
        d["token"] = tok
        zs.token = tok
        self._attach_chime(tok, it, d)
        self.surface_token[zs.sid] = tok
        self._attach_fisheye(zs.sid, it, d)
        if it.is_live and rtsp_tls.is_rtsps(it.remote_url):
            self._relay_camera_then_show(zs.sid, tok, d, it)   # same rule as render()
            return tok
        # Surface.show loads into the back slot and reveals once it has a frame: a buffered swap.
        self.stage.showItem.emit(zs.sid, d)
        return tok

    def _wz_mount(self, zs, it, t, prev, key):
        zs.key, zs.index = key, t["index"]
        zs.align_pending, zs.loop, zs.speed, zs.video = True, None, 1.0, False
        if wz.is_hold(it):
            if wz.hold_mode(it) == "freeze":
                if zs.token is not None:
                    # Keep the outgoing picture up, paused; nothing will seek it (video False).
                    self.stage.control.emit(zs.sid, {"pause": True})
                    return
                # Nothing on this zone (the panel joined mid-hold): build what the others are
                # showing — the previous slot's item at its last frame.
                if prev is not None and not wz.is_hold(prev):
                    self._wz_render(zs, prev, {"frozenEnd": True, "loop": False, "holdEnd": True, "muted": True})
                return
            self._wz_release(zs)
            return
        if not it.is_remote and not it.is_widget and not it.is_bundle and it.content_id \
                and it.mime_type != "video/youtube" and not self.cache.cached_file(it.content_id):
            # Not downloaded yet: keep whatever the zone shows and try again next tick.
            if not zs.want_dl:
                zs.want_dl = True
                self.app.ensure_downloads([(it.content_id, it.filename, it.mime_type, it.content_rev)], prune=False)
            zs.key = None
            return
        zs.want_dl = False
        if self.page_waiting(it):
            zs.key = None                  # Signing (trust/): the same for a page that is not checked yet
            return
        if self._wz_render(zs, it, t=t) is None:
            self._wz_release(zs)           # nothing this player can draw: the zone's background
            return
        zs.video = it.is_clip and not it.is_live      # audio keeps to the wall clock like a clip

    def _wz_correct(self, zs, t):
        if not zs.video:
            return
        v = self.video_pos.get(zs.sid)
        if not v or v[3] != zs.token or time.monotonic() - v[2] > 1.0 or not v[1] or v[1] <= 0:
            return
        clip = v[1] / 1000.0
        cur = (v[0] + (time.monotonic() - v[2]) * 1000 * zs.speed) / 1000.0
        cmd = {}
        if zs.loop is None:
            zs.loop = wz.should_loop(clip, t["slot_sec"])
            if zs.loop:
                cmd["loop"] = True
        tgt = wz.video_target_sec(t["pos_sec"], clip, zs.loop)
        if tgt is None:
            # Not looping and the clock is past its end: it stays on its last frame. On a mount that
            # landed there (a panel joining late) put it on that frame now.
            if zs.align_pending:
                cmd.update(seek_ms=int(max(0.0, clip - 0.05) * 1000), pause=True)
                zs.align_pending = False
                zs.video = False
            if cmd:
                self.stage.control.emit(zs.sid, cmd)
            return
        now = time.time() * 1000
        seek, rate = wz.drift_action(cur, tgt, zs.align_pending, now, zs.last_seek)
        zs.align_pending = False
        if seek is not None:
            cmd["seek_ms"] = int(seek * 1000)
            zs.last_seek = now
        if abs(rate - zs.speed) > 1e-3 or seek is not None:
            cmd["rate"] = rate
            zs.speed = rate
        if cmd:
            self.stage.control.emit(zs.sid, cmd)

    def _wz_event(self, surface, token, event, detail):
        zs = next((z for z in self.wz_zones if z.sid == surface), None)
        if zs is None or token != zs.token:
            return
        if event == "failed":
            self.app.log_remote("warn", "Zone", "%s: %s" % (surface, detail))
            if str(detail or "").startswith("no surface"):
                zs.key, zs.token = None, None     # the Repeater was not there yet: mount again
            else:
                zs.video = False                  # leave it; the next slot moves the zone on
        # "ended": a clip as long as its slot stops on its last frame until the clock moves on.

    # ------------------------------------------------------------------ campaigns (3.0)
    # The stage half of player/campaign.py: each step drawn through the zone engine, a full-screen
    # item as a one-zone layout (logic/campaign.full_screen_zone), as on Android (renderCampaignStep).
    def campaign_take_stage(self):
        """The single-item engine stands down: two engines on one stage is how a screen flickers."""
        self._hide_kiosk()                   # interactive pages and the attract loop leave
        self.controller.stop()               # ends any hold, closes the open play
        self.playing = False
        self.stage.clearSurface.emit("main")
        self.stage.prepareItem.emit("main", {})
        if self.mode == "wallzones":
            self._stop_wall_zones()
        self._zone_spec_sig = None

    def campaign_stage_intact(self):
        """#1094: is the layout the campaign drew still on screen (zones running)?"""
        return self.mode == "zones" and bool(self.zone_runners)

    def campaign_show_layout(self, step):
        """A layout step: its zones, each running its own items. A new step starts every zone at its
        first item (web, Android); a step that keeps the stage never comes here."""
        self._zone_spec_sig = None
        self._enter_zones(step.zones, step.assignments())
        self.zones_label = display_name.layout_name({"name": getattr(step, "layout_name", None)})
        for zid, r in self.zone_runners.items():
            r.on_show = (lambda it, z=zid, lid=step.layout_id: self.campaign_log_play(it, z, lid))

    def campaign_show_item(self, step, on_end):
        """A full-screen step: one item in a zone covering the screen. Returns True when it is a clip
        that plays once to its end and calls on_end(event), False when its duration times it."""
        it = Item.parse(step.item)
        self._zone_spec_sig = None
        self.zones_label = display_name.item_name(it)      # one item, full screen: its own name
        self._enter_zones([campaign_logic.full_screen_zone(it.fit_mode)],
                          [campaign_logic.full_screen_assignment(step.item)])
        r = self.zone_runners.get(campaign_logic.FULL_ZONE_ID)
        waits = bool(r is not None and it.is_clip and not it.is_live and (it.is_remote or self._ready(it)))
        if r is not None and waits:
            r.lone_clip_loops = False
            r.on_end = on_end
        return waits

    def campaign_show_nothing(self):
        """No step may play now: the standby image if there is one, else "Nothing scheduled right now"."""
        dc = self.controller._default_item()
        if dc is not None and (dc.is_remote or self._ready(dc) or self._usable(dc)):
            self._zone_spec_sig = None
            self._enter_zones([campaign_logic.full_screen_zone()], [dict(dc.raw, zone_id=campaign_logic.FULL_ZONE_ID)])
            return
        for r in self.zone_runners.values():
            r.stop()
            self.stage.clearSurface.emit(r.sid)
        self.zone_runners.clear()
        self._zone_spec_sig = None
        self.mode = "zones"
        self.stage.set("zones", [])
        self.stage.set("layoutMode", "zones")
        self.app.show_status("Nothing scheduled right now", "")

    def campaign_log_play(self, it, zone_id, layout_id):
        """Proof of play for an item a campaign shows (web campaignLogPlay): a play_start carrying the
        zone and the layout it played in. Best effort."""
        if self.suspension or not it.log_play:
            return
        fn = getattr(self.app, "campaign_play_start", None)
        if fn is not None:
            fn(it, zone_id, layout_id)

    def campaign_log_item(self, step):
        """A full-screen step is recorded like any item (no zone, no layout)."""
        self.campaign_log_play(Item.parse(step.item), None, None)

    def campaign_log_layout(self, step):
        """A `layout_start` play event for the layout itself (web campaignLogLayout), every time a
        layout step starts, kept stage or not."""
        lp = step.gate.get("log_play")
        if self.suspension or (lp is not None and lp == 0):
            return
        fn = getattr(self.app, "layout_start", None)
        if fn is not None:
            fn(step.layout_id, step.layout_name, step.duration_ms // 1000)

    # ------------------------------------------------------------------ lifecycle
    def stop_all(self):
        self.campaign_player.stop()
        self._hide_kiosk()
        self.controller.stop()
        self.playing = False
        if self.mode == "wallzones":
            self._stop_wall_zones()
            self.mode = "single"
            self.stage.set("layoutMode", "single")
        for r in self.zone_runners.values():
            r.stop()
        # The runners above are stopped, not gone: forget the layout so the next payload rebuilds
        # every zone. Left set, a resume with the same layout took these stopped runners for
        # "unchanged" zones and never restarted them (suspend/unpair, then the same playlist back).
        self._zone_spec_sig = None
        self.sync_timer.stop()
        self.stage.clearSurface.emit("main")

    def remove_content(self, cid):
        self.cache.delete(cid)
        self.controller.remove_content(cid)

    def restore_cached(self):
        if self.suspension:
            log.info("suspended at shutdown: showing the card, not the cached playlist")
            self.show_suspension()
            return False
        p = self.config.get("cached_payload")
        if isinstance(p, dict) and (p.get("assignments") or p.get("campaign")):
            log.info("restoring cached playlist (%d items%s)", len(p.get("assignments") or []),
                     ", campaign" if p.get("campaign") else "")
            self.on_payload(p, from_cache=True)
            return True
        return False
