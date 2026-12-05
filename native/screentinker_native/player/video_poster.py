"""A slide video's first-frame still (server: lib/video-poster.js), the pure half.

The port of Android's VideoPoster. The server keeps the still at the video's own size, for every kind
of screen; this player fetches it once (`/api/content/<id>/poster?rev=<rev>`), scales it to its own
screen (app.py, Qt's QImageReader decodes it already scaled) and keeps only that copy. The slide page
names it as `/uploads/content/<poster filepath>`, and slide_cache.resolve() answers that from here.

Files live in the content cache next to the video, named "<id>.video-poster-…": ContentCache.prune()
and delete() go by the "<id>." prefix, so a still is removed together with its video and never on its
own, and cached_file() (one dot only) never mistakes it for the video. A replaced video brings a new
revision, a changed screen a new screen key; installing the new copy deletes the others of that id.

No Qt here: names, sizes and the payload parsing are unit tested (tests/test_video_poster.py).
"""

import re
from dataclasses import dataclass

SUFFIX = ".video-poster-"
_SIZE_RE = re.compile(r"^\d{1,5}x\d{1,5}$")


@dataclass(frozen=True)
class Poster:
    content_id: str
    filepath: str
    rev: int


def _str(o, k):
    v = o.get(k) if isinstance(o, dict) else None
    return str(v) if v not in (None, "", "null") else None


def poster_entries(items):
    """poster filepath -> Poster for every slide video among `items` (assignment dicts) whose still
    the server lists (widget_media[].poster). A bad entry (no file, a path separator, no revision) is
    skipped: the page then loads the still from the server, as a player without this would."""
    out = {}
    for it in items or []:
        media = it.get("widget_media") if isinstance(it, dict) else None
        if not isinstance(media, list):
            continue
        for m in media:
            if not isinstance(m, dict) or _str(m, "remote_url"):
                continue
            cid, p = _str(m, "content_id"), m.get("poster")
            if not cid or not isinstance(p, dict):
                continue
            fp = _str(p, "filepath")
            try:
                rev = int(p.get("rev") or 0)
            except (TypeError, ValueError):
                rev = 0
            if not fp or "/" in fp or "\\" in fp or rev <= 0:
                continue
            out.setdefault(fp, Poster(cid, fp, rev))
    return out


def source_name(safe_id, rev):
    """The downloaded original, before scaling. Not a .jpg: never taken for a scaled copy."""
    return "%s%s%d.src" % (safe_id, SUFFIX, int(rev))


def scaled_name(safe_id, rev, screen_long, screen_short):
    """The copy for a screen of these sides. Named by the SCREEN (known before any download), so a
    screen that changed misses its copy and makes a new one."""
    return "%s%s%d-%dx%d.jpg" % (safe_id, SUFFIX, int(rev), int(screen_long), int(screen_short))


def screen_key(width, height):
    return max(int(width), int(height)), min(int(width), int(height))


def is_scaled_of(name, safe_id, rev):
    prefix = "%s%s%d-" % (safe_id, SUFFIX, int(rev))
    return name.startswith(prefix) and name.endswith(".jpg") and bool(_SIZE_RE.match(name[len(prefix):-4]))


def is_poster_file_of(name, safe_id):
    return name.startswith(safe_id + SUFFIX)


def is_leftover(name):
    """What an interrupted download or scaling leaves: a source never scaled, a half-written copy."""
    return SUFFIX in name and (".part" in name or ".src" in name or name.endswith(".tmp"))


def target_size(src_w, src_h, screen_w, screen_h):
    """The size to keep a src_w x src_h still at on this screen: it covers the screen (a slide's
    video box of any size never needs more), never enlarged, and orientation-agnostic (the screen's
    long side goes with the still's long side). None when a size is unknown."""
    if src_w <= 0 or src_h <= 0 or screen_w <= 0 or screen_h <= 0:
        return None
    long_, short = max(screen_w, screen_h), min(screen_w, screen_h)
    box_w, box_h = (long_, short) if src_w >= src_h else (short, long_)
    scale = min(1.0, max(box_w / src_w, box_h / src_h))
    return max(1, int(round(src_w * scale))), max(1, int(round(src_h * scale)))
