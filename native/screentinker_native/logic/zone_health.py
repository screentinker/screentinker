"""Keeps one video in a layout zone alive on the native player (player/engine.py ZoneRunner).

The Android player has this since PR #673 (StreamHealth, PlaybackStall, FaultBackoff); the native
player did not:
  - a zone with ONE item ignored "failed": an RTSP camera that dropped (the NVR restarted, the Wi-Fi
    roamed) sat on its last frame, or on black, until the player restarted;
  - no zone video had a stall check: a stream that stops drawing raises no event at all.

Two triggers, one answer, the same numbers as Android:
  - error(now)          the slot reported "failed";
  - observe(now, pos)   called every couple of seconds with the last position the slot reported for
                        this item (None while it has reported none). A position that does not move
                        for STALL_MS means the picture froze.
Either returns how long to wait before recovering (2, 4, 8, 15, 30 s; a fault long after the last
one starts again from 2 s), or None when a recovery is already pending. The engine then moves a
rotating zone on, or reconnects a lone item in place.

Pure: no Qt, so the rules are tested without a display (tests/test_zone_health.py).
"""

BACKOFF_MS = (2000, 4000, 8000, 15000, 30000)
HEALTHY_MS = 60000
STALL_MS = 10000


class Backoff:
    """FaultBackoff: 2/4/8/15/30 s, back to 2 s after HEALTHY_MS without a fault."""

    def __init__(self, healthy_ms=HEALTHY_MS):
        self.healthy_ms = healthy_ms
        self.attempt = 0
        self.last_at = None
        self.last_wait = 0

    def next(self, now_ms):
        if self.last_at is None or now_ms - self.last_at > self.last_wait + self.healthy_ms:
            self.attempt = 0
        self.attempt += 1
        self.last_at = now_ms
        self.last_wait = BACKOFF_MS[min(self.attempt, len(BACKOFF_MS)) - 1]
        return self.last_wait


class ZoneHealth:
    def __init__(self, stall_ms=STALL_MS, healthy_ms=HEALTHY_MS):
        self.stall_ms = stall_ms
        self.backoff = Backoff(healthy_ms)
        self.pending = False
        self._last_pos = None
        self._stuck_since = None

    def reset(self):
        """A new item, or the zone was torn down: forget any pending recovery and the stall watch."""
        self.pending = False
        self._last_pos = None
        self._stuck_since = None

    def reconnected(self):
        """The recovery ran: watch the fresh connection from scratch (the backoff keeps counting)."""
        self.reset()

    def error(self, now_ms):
        return self._recover(now_ms)

    def observe(self, now_ms, pos_ms):
        """One look at the slot. pos_ms None = it has reported nothing for this item yet: no verdict."""
        if self.pending or pos_ms is None:
            return None
        if self._last_pos is None or pos_ms != self._last_pos:
            self._last_pos = pos_ms
            self._stuck_since = None
            return None
        if self._stuck_since is None:
            self._stuck_since = now_ms
            return None
        if now_ms - self._stuck_since < self.stall_ms:
            return None
        return self._recover(now_ms)

    def _recover(self, now_ms):
        if self.pending:
            return None
        self.pending = True
        self._last_pos = None
        self._stuck_since = None
        return self.backoff.next(now_ms)
