"""#1006 idle attract loop on the native player. The rules are logic/kiosk_attract.py.

While an interactive kiosk item is on screen (ui/kiosk.py) and its widget has the loop switched on,
a 2 s tick runs the AttractClock. On "start" the kiosk page closes (nobody is using it: there is no
session to end and nothing to wipe), the playlist freezes on the item, and the attract playlist's
items loop on the "attract" surface with a touch catcher above them (a MouseArea in Main.qml). The
first touch lands on the catcher, never on the page: it ends the loop and re-shows the kiosk home
fresh, and the catcher stays up until the finger lifts plus WAKE_SHIELD_MS, so that same touch
cannot press a button on the home page. Quiet hours beginning end the loop the same way.

Input: the kiosk's own activity path (KioskSession.on_user_touch, fed by Stage's existing window
filter and the overlay/Home buttons) counts touches while the page is up; the catcher is a QML
MouseArea. No application-wide event filter, ever.

Offline: the payload's attract_playlists is part of the cached payload, and the engine queues its
media with the rest, so nothing is pruned (player/engine.py _queue_downloads).
"""
import logging
import time

from PySide6.QtCore import QObject, QTimer

from ..logic import kiosk_attract as A
from ..logic import schedule_eval

log = logging.getLogger("Attract")

TICK_MS = 2000


def _now_ms():
    return int(time.time() * 1000)


class AttractLoop(QObject):
    def __init__(self, app):
        super().__init__()
        self.app = app
        self.key = None              # the kiosk item key the clock belongs to
        self.cfg = None
        self.clock = None
        self.items = []
        self.index = 0
        self.token = None
        self.showing = False
        self._empty_logged = None
        self._tick = QTimer()
        self._tick.setInterval(TICK_MS)
        self._tick.timeout.connect(self.tick)
        self._advance = QTimer()
        self._advance.setSingleShot(True)
        self._advance.timeout.connect(self._next)
        self._shield = QTimer()
        self._shield.setSingleShot(True)
        self._shield.timeout.connect(lambda: self.app.stage.set("attractShield", False))

    # ------------------------------------------------------------------ from the engine
    def on_kiosk_shown(self, key, it):
        """The kiosk page for `it` is (or stays) on screen. A one-item playlist re-issues the same
        item every duration: that keeps the clock, or the loop could never start."""
        cfg = A.parse_attract(it.widget_type, it.raw.get("widget_config"))
        if cfg is None:
            self.disarm("not configured")
            return
        if key == self.key and self.clock is not None:
            self.cfg = self.clock.cfg = cfg   # an edited idle time or quiet window applies in place
            return
        self.disarm("another item")
        self.key, self.cfg = key, cfg
        self.clock = A.AttractClock(cfg, _now_ms())
        self._tick.start()
        log.info("armed: %d min idle, playlist %s%s", cfg.idle_min, cfg.playlist_id,
                 ", quiet hours set" if cfg.quiet_start is not None else "")

    def disarm(self, why):
        """The kiosk item left the screen (or the loop is off): stop everything, resume nothing."""
        was = self.showing
        self._tick.stop()
        self.key = self.cfg = self.clock = None
        if was:
            self._end_overlay()
            self.app.engine.controller.unfreeze(replay=False)
            log.info("loop ended (%s)", why)

    def end(self, why):
        """Something else takes over while the loop shows (a trigger fired, a new playlist arrived):
        end it and put the kiosk item back first, so the base is right underneath and the new
        playlist is applied from a normal state."""
        self._wake(why)

    def touched(self):
        """A touch on the kiosk page (KioskSession.on_user_touch). While the loop shows, the page is
        closed, so a wake only ever comes from the catcher (catcher_pressed)."""
        if self.clock is not None and not self.showing:
            self.clock.touch(_now_ms())

    # ------------------------------------------------------------------ the clock
    def _minute(self):
        tz = getattr(self.app.engine, "timezone", None)
        try:
            return schedule_eval.local_parts(_now_ms(), tz)["min"]
        except Exception:
            return schedule_eval.local_parts(_now_ms(), None)["min"]

    def _blocked(self):
        app = self.app
        k = app.kiosk
        st = app.stage
        return bool((k is not None and k.session_active) or app.engine.controller.held
                    or st.triggerVisible or getattr(app, "blanked", False) or st.statusVisible)

    def tick(self):
        c = self.clock
        if c is None:
            self._tick.stop()
            return
        a = c.tick(_now_ms(), self._minute(), self._blocked())
        if a == "start":
            self._start()
        elif a == "stop":
            self._wake("quiet hours")

    # ------------------------------------------------------------------ start / wake
    def _playable(self):
        from ..player.items import Item
        raw = (self.app.engine.payload or {}).get("attract_playlists")
        lst = raw.get(self.cfg.playlist_id) if isinstance(raw, dict) else None
        out = []
        for a in lst or []:
            if not isinstance(a, dict):
                continue
            it = Item.parse(a)
            if it.mime_type == "video/youtube":
                continue                    # needs the network, which a loop must not
            if it.content_id and not it.is_remote and not self.app.cache.is_usable(it.content_id):
                continue                    # not downloaded yet
            out.append(it)
        return out

    def _start(self):
        items = self._playable()
        if not items:
            if self._empty_logged != self.cfg.playlist_id:
                self._empty_logged = self.cfg.playlist_id
                self.app.log_remote("warn", "attract", "attract playlist has nothing playable on this screen")
            self.clock.reset(_now_ms())
            return
        self._empty_logged = None
        log.info("idle %d min: attract loop on (%d item(s))", self.cfg.idle_min, len(items))
        k = self.app.kiosk
        if k is not None:
            k.hide()                        # no session (the clock is blocked during one): nothing to wipe
        self.app.engine.controller.freeze()
        self.items, self.showing = items, True
        st = self.app.stage
        st.set("attractShield", False)
        st.set("attractVisible", True)
        self._render(0)

    def catcher_pressed(self):
        """The first touch on the loop (the Main.qml catcher). Swallowed: the catcher keeps every
        event of this gesture, and stays up WAKE_SHIELD_MS after the finger lifts."""
        if not self.showing:
            return
        self.app.stage.set("attractShield", True)
        self._shield.stop()
        if self.clock is not None:
            self.clock.touch(_now_ms())
        self._wake("touched")

    def catcher_released(self):
        if self.app.stage.attractShield:
            self._shield.start(A.WAKE_SHIELD_MS)

    def _wake(self, why):
        if not self.showing:
            return
        log.info("attract loop ended (%s): back to the kiosk home", why)
        self._end_overlay()
        if self.clock is not None:
            self.clock.reset(_now_ms())
        # Re-shows the kiosk item: the page mounts fresh at its start URL (hide() dropped the view).
        self.app.engine.controller.unfreeze(replay=True)

    def _end_overlay(self):
        self.showing = False
        self._advance.stop()
        self.items, self.token = [], None
        self.app.stage.set("attractVisible", False)
        self.app.stage.clearSurface.emit("attract")

    # ------------------------------------------------------------------ the rotation
    def _render(self, i):
        self._advance.stop()
        if not self.items:
            return
        self.index = i % len(self.items)
        it = self.items[self.index]
        multi = len(self.items) > 1
        eng = self.app.engine
        d = eng.item_dict(it, fit="contain", loop=not multi)
        if d is None:
            if multi:
                self._advance.start(1000)
            return
        tok = eng._new_token("attract", it)
        d["token"] = tok
        self.token = tok
        self.app.stage.showItem.emit("attract", d)
        if multi:
            dur = max(1, it.duration_sec or 10) * 1000
            self._advance.start(dur + 5000 if (it.mime_type.startswith("video/") or it.is_audio) else dur)

    def _next(self):
        if self.showing and self.items:
            self._render(self.index + 1)

    def on_slot_event(self, token, event, detail):
        if token != self.token:
            return
        if event == "ended" and len(self.items) > 1:
            self._next()
        elif event == "failed":
            log.warning("attract item failed (%s): skipping", detail)
            if len(self.items) > 1:
                self._next()
