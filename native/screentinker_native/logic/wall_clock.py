"""The finer clock of a wall played as one TV (wall_config.slide_sync; server/lib/slide-wall.js), with the
rules of wallClock in server/player/index.html and player/WallClock.kt on Android.

The heartbeat's sample comes every 15 s and leaves screens tens of ms apart, which shows as soon as
something crosses from one to the next. Here the server is asked about once a second, and the offset is the middle
of the quickest answers of the last half minute: a quick answer had no time to be delayed on one leg only. Kept against
the monotonic clock, so a step of this box's own clock changes nothing. Milliseconds, as floats.

A wall's leader also answers on the local network (net/wall_lan.py), in one or two ms instead of tens: while it does,
the others follow it, as long as it is near what the server says.

Read with mono_ms() and unix_ms() only. On Windows time.monotonic() moves in steps of 16 ms (Python before 3.13) and
time.time() in steps of several: a screen there was up to 9 ms out.
"""
import sys
import time


def mono_ms():
    return time.perf_counter() * 1000.0


def unix_ms():
    return time.time() * 1000.0


if sys.platform == "win32":
    import ctypes

    def unix_ms():
        t = ctypes.c_uint64()           # a FILETIME: 100 ns since 1601
        ctypes.windll.kernel32.GetSystemTimePreciseAsFileTime(ctypes.byref(t))
        return t.value / 10000.0 - 11644473600000.0

WINDOW_MS = 30000.0
NEAR_WINDOW_MS = 10000.0
NEAR_MAX_OFF_MS = 60.0
BURST = 12


def ask_every_s(sent):
    return 0.15 if sent < BURST else 1.0


def middle(samples):
    """The middle offset of the quickest third (at most 7)."""
    if not samples:
        return None
    best = sorted(s[2] for s in sorted(samples)[:max(1, min(7, (len(samples) + 2) // 3))])
    m = len(best) // 2
    return best[m] if len(best) % 2 else (best[m - 1] + best[m]) / 2.0


class WallClock:
    def __init__(self):
        self.reset()

    def reset(self):
        self.samples = []
        self.near = []
        self.off = None
        self.heard = {False: 0, True: 0}            # answers so far, from the server and from the leader

    def ingest(self, sent, now, server_ms, near=False):
        try:
            sent, server_ms = float(sent), float(server_ms)
        except (TypeError, ValueError):
            return False
        rtt = now - sent
        if not server_ms > 0 or not 0 <= rtt <= 2000:
            return False
        sample = (rtt, now, server_ms - (sent + now) / 2.0)
        if near:
            if self.off is None or abs(sample[2] - self.off) > NEAR_MAX_OFF_MS:
                return False                        # no leader to trust before the server has been heard
            self.near.append(sample)
        else:
            self.samples.append(sample)
        self.heard[bool(near)] += 1
        self.samples = [s for s in self.samples if now - s[1] < WINDOW_MS]
        self.near = [s for s in self.near if now - s[1] < NEAR_WINDOW_MS]
        far = middle(self.samples)
        want = middle(self.near) if len(self.near) >= 5 else None
        by_leader = want is not None and (far is None or abs(want - far) <= NEAR_MAX_OFF_MS)
        if not by_leader:
            want = far
        if want is None:
            return True
        d = want - (self.off if self.off is not None else want)
        # The first dozen answers of whoever is followed set it outright: the very first comes while the player is still
        # starting and can be tens of ms wrong. After that jump only when far off (the server's clock was set);
        # otherwise ease, and slowly once close.
        if self.off is None or self.heard[by_leader] <= BURST or abs(d) > 40:
            self.off = want
        else:
            step = 1.0 if abs(d) > 3 else 0.25
            self.off += max(-step, min(step, d))
        return True

    def at(self, now):
        return None if self.off is None else now + self.off
