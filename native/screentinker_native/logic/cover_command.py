"""The local API's cover commands, parsed (Qt-free, so a test needs no PySide6).

Another app on the same PC covers the player's screen with a window of its own (a price checker's
"price check" card, a kiosk app lifted to the front) and tells the player so, on the local control API:

    POST /api/command  {"type": "cover_start", "name": "Price card", "ref": "5012345678900"}
    POST /api/command  {"type": "cover_end"}

The player then logs the item underneath as cut short, logs the covered period as a play row of its own
(trigger_type 'cover'), and carries on when the screen is uncovered (player/cover.py).

Every field is optional and bounded here, so nothing a LAN caller sends reaches a play row unchecked:

  name     what covers the screen, the row's content name ("Cover" when absent). At most 120 chars.
  ref      a reference the reports can show (a barcode, an order number). At most 120 chars.
  at       when it really happened, epoch milliseconds. A command can arrive a moment after the window
           went up; `at` keeps the true moment. Ignored when more than MAX_AGO_MS in the past or more
           than MAX_AHEAD_MS in the future (a caller with a wrong clock), and never later than now.
  max_sec  cover_start: end the cover by itself after this long if no cover_end comes (an app that
           crashed must not leave the loop stopped). 1..MAX_COVER_SEC, default DEFAULT_MAX_SEC.
  after    what the loop does when the screen is uncovered: "next" (move on, the default) or
           "replay" (show the covered item again as a new play). Either command may set it.
"""

import re

COVER_COMMANDS = ("cover_start", "cover_end")
DEFAULT_MAX_SEC = 30
MAX_COVER_SEC = 600
MAX_AGO_MS = 120_000
MAX_AHEAD_MS = 5_000
MAX_TEXT = 120
AFTER_MODES = ("next", "replay")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def _text(v):
    if v is None or isinstance(v, (dict, list, bool)):
        return None
    t = _CONTROL.sub(" ", str(v)).strip()
    return t[:MAX_TEXT] or None


def _int(v):
    if isinstance(v, bool):
        return None
    try:
        return int(float(v))
    except (TypeError, ValueError, OverflowError):
        return None


def moment(at, now_ms):
    """The moment a command names, as epoch ms: `at` when it is plausible, else now."""
    a = _int(at)
    if a is None or a < now_ms - MAX_AGO_MS or a > now_ms + MAX_AHEAD_MS:
        return now_ms
    return min(a, now_ms)


def parse(typ, payload, now_ms):
    """A cover command's payload -> a clean dict. Never raises."""
    p = payload if isinstance(payload, dict) else {}
    out = {"type": typ, "at": moment(p.get("at"), now_ms)}
    after = _text(p.get("after"))
    out["after"] = after.lower() if after and after.lower() in AFTER_MODES else None
    if typ == "cover_start":
        out["name"] = _text(p.get("name")) or "Cover"
        out["ref"] = _text(p.get("ref"))
        m = _int(p.get("max_sec"))
        out["max_sec"] = DEFAULT_MAX_SEC if m is None or m <= 0 else min(m, MAX_COVER_SEC)
    return out
