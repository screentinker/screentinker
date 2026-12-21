"""A cover another app reported through the local API (cover_start / cover_end), on the Qt thread.

logic/cover_command.py parses and bounds the command; this keeps the state:

  * cover_start closes the playlist item underneath as cut short at the moment the cover went up
    (PlaylistController.begin_cover) and opens a play row for the cover (trigger_type 'cover', its name
    and reference). A second cover_start while covered, for something else (the next scan), closes the
    first cover's row and opens one for the new one; the same name and reference again only extends it.
  * cover_end closes the cover's row and lets the loop carry on (PlaylistController.end_cover):
    the next item, or the covered one again as a new play.
  * No cover_end within max_sec ends the cover by itself, its row marked completed=false, so an app
    that crashed with its window up never leaves the loop stopped for good.

The controller and the row writer are injected, so a test drives this with a bare PlaylistController.
"""

import logging
import time

from PySide6.QtCore import QTimer

from ..logic import cover_command as CC

log = logging.getLogger("cover")

OWNER = "local"


def _now_ms():
    return int(time.time() * 1000)


class LocalCover:
    def __init__(self, controller_fn, overlay_play, now_ms=_now_ms):
        self.controller_fn = controller_fn
        self.overlay_play = overlay_play
        self.now_ms = now_ms
        self.active = None            # {'name', 'ref', 'after', 'since'}
        self.timer = QTimer()
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self._expired)

    def status(self):
        a = self.active
        return {"name": a["name"], "ref": a["ref"], "since": a["since"]} if a else None

    def command(self, typ, payload):
        """cover_start / cover_end from the local API. Returns what it did (for the log and tests)."""
        c = CC.parse(typ, payload, self.now_ms())
        if typ == "cover_start":
            return self.start(c)
        if typ == "cover_end":
            return self.end(c)
        return "ignored"

    def start(self, c):
        at = c["at"]
        a = self.active
        if a and a["name"] == c["name"] and a["ref"] == c["ref"]:
            a["after"] = c["after"] or a["after"]
            self.timer.start(c["max_sec"] * 1000)
            return "extended"
        if a:
            self._close_row(True, at)          # the previous cover ended where this one began
            what = "replaced"
        else:
            self.controller_fn().begin_cover(OWNER, at)
            what = "started"
        self.active = {"name": c["name"], "ref": c["ref"], "after": c["after"], "since": at}
        self.overlay_play("play_start", "cover", c["name"], overlay_id=c["ref"], overlay_name=c["name"], at_ms=at)
        self.timer.start(c["max_sec"] * 1000)
        return what

    def end(self, c, completed=True):
        a = self.active
        if not a:
            return "not_covered"
        self.timer.stop()
        self._close_row(completed, c["at"])
        self.active = None
        self.controller_fn().end_cover(OWNER, c.get("after") or a["after"] or "next")
        return "ended"

    def _close_row(self, completed, at):
        a = self.active
        self.overlay_play("play_end", "cover", a["name"], overlay_id=a["ref"], overlay_name=a["name"],
                          completed=completed, at_ms=max(at, a["since"]))

    def _expired(self):
        if self.active:
            log.warning('cover "%s" got no cover_end in time: uncovering', self.active["name"])
            self.end({"at": self.now_ms(), "after": None}, completed=False)
