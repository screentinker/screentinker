"""Plays that happened while the socket was down (#299).

Python port of server/lib/offline-play-queue.js (Kotlin: data/OfflinePlayQueue.kt).

⚠️ THE BUG THIS EXISTS FOR: playback is offline-native, reporting was online-only. Every player
guarded its proof-of-play emit on a live socket and returned, so a play occurring with the link down
was discarded where it happened. A measured 5h49m server outage lost ~1,040 plays.

⚠️ IT STORES COMPLETE PLAYS, NOT start/end EVENTS. The server closes a play by finding "the most
recent open row for this device+content", so replaying a start/end pair alongside live playback
could close the row the player has open RIGHT NOW rather than the historical one. A finished play
carrying both its timestamps inserts in one shot and cannot race anything.

⚠️ AND IT IS BOUNDED. A panel can sit offline for weeks; an unbounded queue grows until the device
runs out of storage, turning a reporting gap into a dead screen. Past the cap the OLDEST play goes,
and `dropped` counts it, so the loss is reportable rather than silent.

Wire shape (must match the server's lib/play-backfill and the Android queue): client_event_id,
content_id, widget_id, content_name, started_at (epoch SECONDS), ended_at, completed.

The logic is storage-free (serialize()/restore()); load()/save() add JSON-file persistence at a
caller-supplied path, written atomically because losing power mid-write is the ORDINARY case for
signage.
"""
from __future__ import annotations

import json
import os
import tempfile
import threading
import time
import uuid
from collections import deque

# About a WEEK of plays (#1252): 7 days of 12-second items, ~9 days of 16-second ads (2,000 was ~9 h).
# The compact v2 file format (see serialize) keeps a full queue around 1.3 MB.
MAX_ENTRIES = 50000
BATCH = 500  # the server's MAX_BACKFILL_BATCH: a week's backlog drains in ~7 minutes
# Write throttle: every add is written while the queue is small (a short outage loses nothing to a
# power cut); past PERSIST_EAGER_MAX, at most once per PERSIST_MIN_SEC, so a week's backlog is not
# rewritten and fsynced on every ad. The app forces a final save on shutdown.
PERSIST_EAGER_MAX = 2000
PERSIST_MIN_SEC = 60.0

WIRE_KEYS = ("client_event_id", "content_id", "widget_id", "content_name", "started_at",
             "ended_at", "completed")
# A play of what covered the screen rather than the playlist carries three more keys; an ordinary play
# keeps the exact shape above, so an older server (and the shared wire vectors) see nothing new.
OVERLAY_TYPES = ("trigger", "cover")
OVERLAY_KEYS = ("trigger_type", "overlay_id", "overlay_name")


def _number(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def _b36(n: int) -> str:
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = ""
    while True:
        n, r = divmod(n, 36)
        out = digits[r] + out
        if n == 0:
            return out


def _positive_number(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and x > 0


def make_play(client_event_id, started_at, content_id=None, widget_id=None, content_name=None,
              ended_at=None, completed=False, trigger_type=None, overlay_id=None, overlay_name=None) -> dict:
    """Build one completed play, ready to queue (the exact wire shape)."""
    play = {
        "client_event_id": client_event_id,
        "content_id": content_id or None,
        "widget_id": widget_id or None,
        "content_name": content_name or "Unknown",
        "started_at": started_at,
        "ended_at": ended_at or None,
        "completed": bool(completed),
    }
    if trigger_type in OVERLAY_TYPES:
        play["trigger_type"] = trigger_type
        play["overlay_id"] = overlay_id or None
        play["overlay_name"] = overlay_name or None
    return play


def new_id() -> str:
    """Unique per play: it is what makes a re-flush idempotent server-side."""
    return str(uuid.uuid4())


class OfflinePlayQueue:
    def __init__(self, max_entries: int = MAX_ENTRIES, path: str | None = None):
        self.max_entries = max_entries or MAX_ENTRIES
        self.path = path
        self._entries: deque = deque()
        self.dropped = 0
        self._lock = threading.RLock()
        # Session ids: one random prefix + a counter (see the JS queue). A fresh prefix per instance
        # means a stale restored counter can never re-issue an id the server already holds.
        self._id_prefix = uuid.uuid4().hex
        self._id_seq = 0
        self._saved_at = 0.0
        self._save_timer = None

    def new_id(self) -> str:
        with self._lock:
            n = self._id_seq
            self._id_seq += 1
        return f"{self._id_prefix}.{_b36(n)}"

    def size(self) -> int:
        return len(self._entries)

    __len__ = size

    def add(self, play) -> None:
        # No start time cannot be reported honestly; no id cannot be de-duplicated on replay.
        if not isinstance(play, dict) or not play.get("client_event_id") \
                or not _positive_number(play.get("started_at")):
            return
        with self._lock:
            self._entries.append(play)
            while len(self._entries) > self.max_entries:
                self._entries.popleft()
                self.dropped += 1

    def peek_batch(self, limit: int | None = None) -> list:
        """The next flush, oldest first. Left in place until the server acks."""
        with self._lock:
            n = limit or BATCH
            return [e for _, e in zip(range(n), self._entries)]

    def ack(self, ids) -> None:
        """⚠️ ACK BY ID, NOT BY COUNT. "Remove the first N" assumes the queue has not moved since the
        batch was taken — but live plays keep arriving during a flush, and a full-queue eviction can
        shift it underneath. The count version silently deletes entries the server never received."""
        if not ids:
            return
        s = set(ids)
        with self._lock:
            self._entries = deque(e for e in self._entries if e.get("client_event_id") not in s)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def serialize(self) -> str:
        """Storage format v2 (compact; the wire shape is unchanged), the same as the JS and Kotlin
        queues: {"v":2,"p":[id prefixes],"s":[strings],"r":[[pi,suffix,c,w,n,dt,d,k],...]}.
        id = p[pi] + "." + suffix (pi -1: suffix is the whole id); c/w/n index s (-1 = None);
        dt = started_at minus the previous row's; d = ended_at - started_at (-1 = none); k = 1/0."""
        with self._lock:
            try:
                prefixes, p_idx, strings, s_idx, rows, prev = [], {}, [], {}, [], 0

                def sx(v):
                    if v is None or v == "":
                        return -1
                    v = str(v)
                    if v not in s_idx:
                        s_idx[v] = len(strings)
                        strings.append(v)
                    return s_idx[v]

                for e in self._entries:
                    cid = str(e["client_event_id"])
                    dot = cid.rfind(".")
                    pi, suffix = -1, cid
                    if 0 < dot < len(cid) - 1:
                        pre = cid[:dot]
                        if pre not in p_idx:
                            p_idx[pre] = len(prefixes)
                            prefixes.append(pre)
                        pi, suffix = p_idx[pre], cid[dot + 1:]
                    ended = e.get("ended_at")
                    d = ended - e["started_at"] if _positive_number(ended) else -1
                    row = [pi, suffix, sx(e.get("content_id")), sx(e.get("widget_id")),
                           sx(e.get("content_name")), e["started_at"] - prev, d,
                           1 if e.get("completed") is True else 0]
                    # An overlay play (a trigger's item, a cover) appends its three keys; an ordinary row
                    # keeps its eight fields, so a file from an older player reads the same.
                    if e.get("trigger_type") in OVERLAY_TYPES:
                        row += [sx(e.get("trigger_type")), sx(e.get("overlay_id")), sx(e.get("overlay_name"))]
                    rows.append(row)
                    prev = e["started_at"]
                return json.dumps({"v": 2, "p": prefixes, "s": strings, "r": rows}, separators=(",", ":"))
            except (TypeError, ValueError, KeyError):
                return "[]"

    def _restore_v2(self, o) -> None:
        p = o.get("p") if isinstance(o.get("p"), list) else []
        s = o.get("s") if isinstance(o.get("s"), list) else []
        r = o.get("r") if isinstance(o.get("r"), list) else []

        def at(i):
            return s[i] if isinstance(i, int) and not isinstance(i, bool) and 0 <= i < len(s) else None

        started = 0
        for row in r:
            if not isinstance(row, list) or len(row) < 8:
                continue
            if not _number(row[5]):
                continue
            started += row[5]   # keep the chain even past a bad row
            if isinstance(row[0], int) and not isinstance(row[0], bool) and 0 <= row[0] < len(p):
                cid = f"{p[row[0]]}.{row[1]}"
            elif row[0] == -1:
                cid = str(row[1])
            else:
                continue
            if not cid or not _positive_number(started):
                continue
            ended = started + row[6] if _number(row[6]) and row[6] >= 0 else None
            ov = [at(row[i]) for i in (8, 9, 10)] if len(row) >= 11 else [None, None, None]
            self.add(make_play(cid, started, at(row[2]), at(row[3]), at(row[4]), ended, row[7] == 1, *ov))

    def restore(self, text) -> None:
        """⚠️ TOTAL, NEVER RAISES. This runs on the boot path; anything unreadable costs the backlog,
        never the boot. Entries are re-normalised to the wire shape (as Android does)."""
        with self._lock:
            self._entries = deque()
            if not text or not isinstance(text, str):
                return
            try:
                arr = json.loads(text)
                if isinstance(arr, dict) and arr.get("v") == 2:
                    self._restore_v2(arr)
                    return
                if not isinstance(arr, list):
                    return
                for e in arr:
                    if not isinstance(e, dict):
                        continue
                    if not e.get("client_event_id") or not _positive_number(e.get("started_at")):
                        continue
                    self.add(make_play(
                        e["client_event_id"], e["started_at"], e.get("content_id"),
                        e.get("widget_id"), e.get("content_name"),
                        e.get("ended_at") if _positive_number(e.get("ended_at")) else None,
                        e.get("completed") is True, e.get("trigger_type"), e.get("overlay_id"),
                        e.get("overlay_name")))
            except Exception:
                self._entries = deque()

    # ---- file persistence -------------------------------------------------------------------

    def load(self, path: str | None = None) -> None:
        """Restore from the JSON file. A missing/corrupt/unreadable file = an empty queue."""
        p = path or self.path
        text = None
        if p:
            try:
                with open(p, "r", encoding="utf-8") as f:
                    text = f.read()
            except (OSError, UnicodeDecodeError):
                text = None
        self.restore(text)

    def save(self, path: str | None = None, force: bool = False) -> bool:
        """Atomically write the queue (temp file + fsync + rename). Returns False on I/O failure —
        a full disk must not take playback down with it — or when the write was deferred by the
        throttle (a timer writes it later; force=True on shutdown writes now)."""
        now = time.monotonic()
        with self._lock:
            if not force and len(self._entries) > PERSIST_EAGER_MAX and now - self._saved_at < PERSIST_MIN_SEC:
                if self._save_timer is None:
                    t = threading.Timer(PERSIST_MIN_SEC - (now - self._saved_at), self._deferred_save, args=(path,))
                    t.daemon = True
                    self._save_timer = t
                    t.start()
                return False
            if self._save_timer is not None:
                self._save_timer.cancel()
                self._save_timer = None
            self._saved_at = now
        return self._write(path)

    def _deferred_save(self, path) -> None:
        with self._lock:
            self._save_timer = None
        self.save(path, force=True)

    def _write(self, path: str | None = None) -> bool:
        p = path or self.path
        if not p:
            return False
        data = self.serialize()
        d = os.path.dirname(os.path.abspath(p))
        tmp = None
        try:
            os.makedirs(d, exist_ok=True)
            fd, tmp = tempfile.mkstemp(prefix=".offline-plays.", dir=d)
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, p)
            tmp = None
            try:
                dfd = os.open(d, os.O_RDONLY)
                try:
                    os.fsync(dfd)
                finally:
                    os.close(dfd)
            except OSError:
                pass
            return True
        except OSError:
            return False
        finally:
            if tmp:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
