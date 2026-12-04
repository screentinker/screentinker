"""#1006 idle attract loop: the pure rules. The native twin of parseAttract / inQuietHours /
AttractClock in server/lib/kiosk-logic.js and Android's KioskLogic.kt, all held to
shared/kiosk-attract-vectors.json (tests/test_kiosk_attract.py).

After N minutes with nobody touching an interactive kiosk the screen loops an "attract" playlist;
the first touch brings back the kiosk home. Settings live in the webpage widget's config:
attract_idle_min (0/absent = off, 1..1440), attract_playlist_id, and optional quiet hours
attract_quiet_start / attract_quiet_end ("HH:MM", may cross midnight) during which the loop does not
start, and a running loop ends.

AttractClock actions are the JS values: "none" | "start" | "stop" from tick(), "wake" | "none" from
touch().
"""
import json
import re

from .kiosk import _clamp, _int_or

ATTRACT_MAX_MIN = 1440
# After the touch that woke the screen, further input is swallowed this long, so the same finger
# never presses whatever sits under it on the kiosk home.
WAKE_SHIELD_MS = 800

_HM_RE = re.compile(r"([01]?[0-9]|2[0-3]):([0-5][0-9])")


def minute_of(v):
    """"HH:MM" (or "H:MM") -> minute of the day, or None."""
    if not isinstance(v, str):
        return None
    m = _HM_RE.fullmatch(v.strip())
    return int(m.group(1)) * 60 + int(m.group(2)) if m else None


class AttractConfig:
    __slots__ = ("idle_min", "idle_ms", "playlist_id", "quiet_start", "quiet_end")

    def __init__(self, idle_min, playlist_id, quiet_start, quiet_end):
        self.idle_min = idle_min
        self.idle_ms = idle_min * 60000
        self.playlist_id = playlist_id
        self.quiet_start = quiet_start
        self.quiet_end = quiet_end

    def as_dict(self):
        """The JS object's shape (the vectors compare against it)."""
        return {"idleMin": self.idle_min, "idleMs": self.idle_ms, "playlistId": self.playlist_id,
                "quietStart": self.quiet_start, "quietEnd": self.quiet_end}


def parse_attract(widget_type, config):
    """None unless an interactive webpage widget with the loop switched on."""
    if widget_type != "webpage" or config is None:
        return None
    o = config
    if isinstance(o, str):
        if not o.strip():
            return None
        try:
            o = json.loads(o)
        except ValueError:
            return None
    if not isinstance(o, dict) or o.get("interactive") is not True:
        return None
    mins = _int_or(o.get("attract_idle_min"), 0)
    if mins <= 0:
        return None
    pid = o.get("attract_playlist_id")
    pid = pid.strip() if isinstance(pid, str) else ""
    if not pid:
        return None
    mins = _clamp(mins, 1, ATTRACT_MAX_MIN)
    qs, qe = minute_of(o.get("attract_quiet_start")), minute_of(o.get("attract_quiet_end"))
    if qs is None or qe is None or qs == qe:
        qs = qe = None
    return AttractConfig(mins, pid, qs, qe)


def in_quiet_hours(cfg, minute):
    if cfg is None or cfg.quiet_start is None or cfg.quiet_end is None:
        return False
    s, e = cfg.quiet_start, cfg.quiet_end
    return (s <= minute < e) if s < e else (minute >= s or minute < e)


class AttractClock:
    """Explicit timestamps, like kiosk.Idle. reset(now): the kiosk home was (re)shown or something
    else ended the loop. touch(now): "wake" when it ended a running loop (the caller swallows that
    touch). tick(now, minute, blocked): "start" | "stop" (quiet hours began) | "none"; blocked = a
    visitor session holds the page or something covers it."""

    def __init__(self, cfg, now=0):
        self.cfg = cfg
        self.active = False
        self.last = now or 0

    def reset(self, now):
        self.active = False
        self.last = now

    def touch(self, now):
        self.last = now
        if self.active:
            self.active = False
            return "wake"
        return "none"

    def tick(self, now, minute, blocked=False):
        if self.active:
            if in_quiet_hours(self.cfg, minute):
                self.active = False
                self.last = now
                return "stop"
            return "none"
        if blocked or in_quiet_hours(self.cfg, minute):
            return "none"
        if now - self.last >= self.cfg.idle_ms:
            self.active = True
            return "start"
        return "none"
