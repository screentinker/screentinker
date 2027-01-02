"""The finer clock of a wall played as one TV (wall_config.slide_sync; server/lib/slide-wall.js), with the
rules of wallClock in server/player/index.html and player/WallClock.kt on Android.

The heartbeat's sample comes every 15 s and leaves screens tens of ms apart, which shows as soon as
something crosses from one to the next. Here the server is asked about once a second, and the offset is the middle
of the quickest answers of the last half minute: a quick answer had no time to be delayed on one leg only. Kept against
the monotonic clock, so a step of this box's own clock changes nothing. Milliseconds, as floats.
"""

WINDOW_MS = 30000.0
BURST = 12


def ask_every_s(sent):
    return 0.15 if sent < BURST else 1.0


class WallClock:
    def __init__(self):
        self.reset()

    def reset(self):
        self.samples = []
        self.off = None

    def ingest(self, sent, now, server_ms):
        try:
            sent, server_ms = float(sent), float(server_ms)
        except (TypeError, ValueError):
            return False
        rtt = now - sent
        if not server_ms > 0 or not 0 <= rtt <= 2000:
            return False
        self.samples.append((rtt, now, server_ms - (sent + now) / 2.0))
        self.samples = [s for s in self.samples if now - s[1] < WINDOW_MS]
        n = max(1, min(7, (len(self.samples) + 2) // 3))
        best = sorted(s[2] for s in sorted(self.samples)[:n])
        m = len(best) // 2
        want = best[m] if len(best) % 2 else (best[m - 1] + best[m]) / 2.0
        # Jump when far off (first answers, or the server's clock was set); otherwise ease.
        if self.off is None or abs(want - self.off) > 40:
            self.off = want
        else:
            self.off += max(-1.0, min(1.0, want - self.off))
        return True

    def at(self, now):
        return None if self.off is None else now + self.off
