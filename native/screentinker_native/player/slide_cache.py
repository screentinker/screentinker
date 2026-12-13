"""A slide's page, fonts and media, held on disk and served to the WebEngine from there (#969).

A slide widget is the server's render page (`/api/widgets/<id>/render?rev=…`). It names its
photos and clips by URL (`/uploads/content/<filepath>`) and its fonts by `url(/fonts/…)`; scripts
and styles are inline, so those three are everything a slide loads. Loaded straight from the
server, every play fetched them again (a background video far larger than the off-the-record
profile's memory cache streamed on every loop) and with the server gone the slide stayed dark.

The port of Android's SlideMedia (#948) and SlidePageCache (#939):

  * Media: the server lists a slide's media on its assignment as `widget_media`
    (server/lib/slide-media.js). Those entries are downloaded by DownloadCoordinator like any
    playlist file, into the same ContentCache, and kept by the same prune.
  * Page and fonts: fetched from the playlist sweep with the very URL the player would load, stored
    per (widget, rev, transparent); fonts revalidated by ETag whenever a new page is stored.
  * Serving: Qt cannot take over http(s) (no shouldInterceptRequest), so a slide whose page and
    fonts are on disk is loaded from the `st-slide` scheme instead (ui/slide_scheme.py). Its
    relative /fonts/ and /uploads/content/ references resolve on that scheme too, and resolve()
    below answers each one: from disk when held, else by redirect to the server, so a slide whose
    media is still downloading streams it exactly as before.

No Qt here: the matching, the store and the rules are unit tested (tests/test_slide_cache.py).
"""

import asyncio
import hashlib
import html
import logging
import os
import re
import urllib.parse
from dataclasses import dataclass

log = logging.getLogger("slides")

SCHEME = "st-slide"
HOST = "slide"
LOCAL_ORIGIN = "%s://%s" % (SCHEME, HOST)
UPLOAD_PREFIX = "/uploads/content/"

_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_VARIANT_RE = re.compile(r"^[a-z0-9]{1,16}$")
_FONT_URL_RE = re.compile(r"""url\(\s*(['"]?)(/fonts/[^'")\s]+)\1\s*\)""")
_RENDER_PATH_RE = re.compile(r"^/api/widgets/([A-Za-z0-9_-]{1,64})/render$")

_MEDIA_MIME = {
    "mp4": "video/mp4", "m4v": "video/mp4", "webm": "video/webm", "mov": "video/quicktime",
    "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "gif": "image/gif",
    "webp": "image/webp", "svg": "image/svg+xml", "avif": "image/avif",
}
_FONT_MIME = {"woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf", "otf": "font/otf"}


def safe_id(wid):
    return bool(wid) and bool(_ID_RE.match(str(wid)))


def is_slide(raw):
    """A slide assignment: the server says so, or it carries the slide-only `widget_media` list."""
    raw = raw if isinstance(raw, dict) else {}
    return bool(raw.get("widget_id")) and (raw.get("widget_type") == "slide" or isinstance(raw.get("widget_media"), list))


def holds_page(raw):
    """May this assignment's render page be held and played from disk? A slide always may. Anything
    else only when the server marks it `widget_offline` (server/lib/widget-offline.js: a template
    whose page needs nothing but itself); one that fetches from the internet itself would load and
    then sit half empty. A server that predates the flag sends none: slides only, as before."""
    raw = raw if isinstance(raw, dict) else {}
    # An interactive slide arrives as an interactive webpage (server asInteractiveSlides) but is
    # still a slide's render page, held like one so it plays offline.
    return is_slide(raw) or (bool(raw.get("widget_id")) and (raw.get("widget_offline") is True
                                                              or raw.get("interactive_slide") is True))


# A CODE template's page (server/lib/templates/render.js buildHtmlDocument) runs its author's script,
# in an opaque origin online (the render's CSP header: `sandbox allow-scripts`). Served from st-slide
# that header would be IGNORED: measured on QtWebEngine 6.8.2 and 6.8.3, a custom scheme's reply
# headers apply no CSP at all (not sandbox, not even script-src 'none'). So a held page whose stored
# header sandboxes it (SlidePageCache.csp_for: the header the server sent, kept with the page) is
# never the top document: the slot gets FRAME_HTML, an iframe with that header's sandbox tokens (the
# web player's own arrangement), and only the frame's request, marked FRAME_PARAM, gets the page.
# A page held by an older build has no stored header; then the `st-values` block the server writes at
# the top of every code template decides. A slide is served online with no CSP and is served as before.
CODE_MARKER = b'<script id="st-values" type="application/json">'
CODE_MARKER_SCAN = 8192
CSP_SUFFIX = ".csp"
MAX_CSP = 8192
SANDBOX_CSP = "sandbox allow-scripts"
_SANDBOX_TOKEN_RE = re.compile(r"^allow-[a-z-]{1,40}$")


def clean_csp(v):
    """A stored header value: one line, bounded."""
    return (v or "").replace("\r", " ").replace("\n", " ").strip()[:MAX_CSP]


def sandbox_tokens(csp):
    """The tokens of the policy's `sandbox` directive (["allow-scripts"]), or None when the policy does
    not sandbox. Only well-formed allow-* tokens are kept: they go into an HTML attribute."""
    for d in (csp or "").replace(",", ";").split(";"):
        parts = d.strip().split()
        if parts and parts[0].lower() == "sandbox":
            return [t for t in parts[1:] if _SANDBOX_TOKEN_RE.match(t.lower())]
    return None
FRAME_PARAM = "st_frame=1"
FRAME_HTML = ('<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">'
              '<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}'
              'iframe{display:block;border:0;width:100%;height:100%;background:transparent}</style></head>'
              '<body><iframe sandbox="{sandbox}" src="{src}"></iframe></body></html>')


def is_code_page(path):
    try:
        with open(path, "rb") as f:
            return CODE_MARKER in f.read(CODE_MARKER_SCAN)
    except OSError:
        return True          # unreadable: the safe answer


# ---------------------------------------------------------------------------------------------- media
@dataclass(frozen=True)
class MediaEntry:
    content_id: str
    filepath: str
    rev: int
    mime_type: str = ""

    @property
    def mime(self):
        if self.mime_type:
            return self.mime_type
        return _MEDIA_MIME.get(self.filepath.rsplit(".", 1)[-1].lower() if "." in self.filepath else "",
                               "application/octet-stream")


def _str(o, k):
    v = o.get(k) if isinstance(o, dict) else None
    return str(v) if v not in (None, "", "null") else None


def media_entries(items):
    """filepath -> MediaEntry for the cacheable media of every slide among `items` (assignment
    dicts). Remote media (`remote_url`) is fetched by the page itself and has no local copy; an
    entry without a filepath has no URL to match; a filepath with a separator is not a stored file
    and must never be matched against a request path.

    An entry with `variant` (the server's WebM copy of a slide clip for an engine without H.264,
    server/lib/video-variants.js) is cached under `<content_id>_<variant>`: the same clip may be a
    playlist item too, whose original QtMultimedia plays, and the cache holds one file per id."""
    out = {}
    for it in items or []:
        if not isinstance(it, dict):
            continue
        media = it.get("widget_media")
        if not isinstance(media, list):
            continue
        for m in media:
            if not isinstance(m, dict) or _str(m, "remote_url"):
                continue
            cid, fp = _str(m, "content_id"), _str(m, "filepath")
            if not cid or not fp or "/" in fp or "\\" in fp:
                continue
            if fp not in out:
                try:
                    rev = int(m.get("content_rev") or 0)
                except (TypeError, ValueError):
                    rev = 0
                variant = _str(m, "variant")
                if variant and _VARIANT_RE.match(variant):
                    cid = "%s_%s" % (cid, variant)
                out[fp] = MediaEntry(cid, fp, rev, _str(m, "mime_type") or "")
    return out


# ---------------------------------------------------------------------------------------------- pages
@dataclass(frozen=True)
class PageKey:
    widget_id: str
    rev: int
    transparent: bool = False

    @property
    def file_name(self):
        return "%s_%d_%d.html" % (self.widget_id, int(self.rev), 1 if self.transparent else 0)

    @property
    def query(self):
        return "rev=%d%s" % (int(self.rev), "&transparent=1" if self.transparent else "")


def local_url(key):
    """The URL a slot loads for a held slide. Same path and query as the server's, on st-slide."""
    return "%s/api/widgets/%s/render?%s" % (LOCAL_ORIGIN, key.widget_id, key.query)


def server_render_url(server, device_id, key):
    """The URL the player loads for a slide from the server (engine.item_dict builds the same)."""
    q = ("?device=" + urllib.parse.quote(device_id)) if device_id else "?d="
    return "%s/api/widgets/%s/render%s&%s" % (server.rstrip("/"), key.widget_id, q, key.query)


def font_paths(html):
    """The fonts a page names: raw (still percent-encoded) /fonts/ paths, in order, once each."""
    out = []
    for m in _FONT_URL_RE.finditer(html or ""):
        p = m.group(2)
        if ".." not in p and p not in out:
            out.append(p)
    return out


def _font_name(path):
    return hashlib.sha256(path.encode("utf-8")).hexdigest()[:40]


def _write_atomically(target, data):
    tmp = target + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, target)


class SlidePageCache:
    """Pages under <root>/<widget>_<rev>_<transparent>.html, fonts under <root>/fonts/<sha>
    (+ .meta: Content-Type and ETag). A new rev is a new page: an older rev is never served for a
    newer one, which is also how a replaced photo reaches the screen (the server salts widget_rev
    with the media's revision)."""

    def __init__(self, root):
        self.root = root
        self.font_dir = os.path.join(root, "fonts")
        os.makedirs(self.font_dir, exist_ok=True)

    # -- reading (any thread)
    def page_file(self, key):
        if not safe_id(key.widget_id):
            return None
        p = os.path.join(self.root, key.file_name)
        return p if os.path.isfile(p) and os.path.getsize(p) > 0 else None

    def _read(self, path):
        try:
            with open(path, encoding="utf-8") as f:
                return f.read()
        except (OSError, UnicodeDecodeError):
            return None

    def font_file(self, path):
        p = os.path.join(self.font_dir, _font_name(path))
        return p if os.path.isfile(p) and os.path.getsize(p) > 0 else None

    def _meta(self, path):
        t = self._read(os.path.join(self.font_dir, _font_name(path) + ".meta"))
        lines = (t or "").split("\n")
        return (lines[0].strip() if lines else ""), (lines[1].strip() if len(lines) > 1 else "")

    def font_mime(self, path):
        mime = self._meta(path)[0]
        if mime:
            return mime
        ext = path.rsplit(".", 1)[-1].lower() if "." in path else ""
        return _FONT_MIME.get(ext, "application/octet-stream")

    def is_ready(self, key):
        """The page and every font it names are on disk: it can be loaded from st-slide. Media is
        not required here (resolve() redirects a missing file to the server, as the page would)."""
        p = self.page_file(key)
        if not p:
            return False
        html = self._read(p)
        if html is None:
            return False
        return all(self.font_file(fp) for fp in font_paths(html))

    # -- fetching (net loop)
    async def fetch(self, session, server, device_id, key):
        """Store `key`'s page, then its fonts. True when the page is on disk afterwards."""
        import aiohttp
        if not safe_id(key.widget_id):
            return False
        held = self.page_file(key)
        if held:
            # Held already: only fill in a font an earlier attempt could not get.
            for fp in font_paths(self._read(held) or ""):
                if not self.font_file(fp):
                    await self.fetch_font(session, server, fp)
            return True
        try:
            async with session.get(server_render_url(server, device_id, key),
                                   timeout=aiohttp.ClientTimeout(total=60)) as r:
                if r.status != 200 or not r.headers.get("Content-Type", "").lower().startswith("text/html"):
                    log.info("slide page %s: HTTP %s", key.widget_id, r.status)
                    return False
                csp = clean_csp(", ".join(r.headers.getall("Content-Security-Policy", [])))
                body = await r.read()
        except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
            log.info("slide page %s fetch failed: %s", key.widget_id, e)
            return False
        if not body:
            return False
        html = body.decode("utf-8", "replace")
        # The header first: a page on disk is never without the header it was served with.
        _write_atomically(os.path.join(self.root, key.file_name + CSP_SUFFIX), csp.encode("utf-8"))
        _write_atomically(os.path.join(self.root, key.file_name), html.encode("utf-8"))
        for fp in font_paths(html):
            await self.fetch_font(session, server, fp)
        return True

    async def fetch_font(self, session, server, path):
        """Fetch `path` (/fonts/…), or revalidate the stored copy by its ETag."""
        import aiohttp
        have = self.font_file(path)
        etag = self._meta(path)[1]
        headers = {"If-None-Match": etag} if (have and etag) else {}
        try:
            async with session.get(server.rstrip("/") + path, headers=headers,
                                   timeout=aiohttp.ClientTimeout(total=60)) as r:
                if r.status == 304 and have:
                    return True
                if r.status != 200:
                    return bool(have)
                data = await r.read()
                if not data:
                    return bool(have)
                name = os.path.join(self.font_dir, _font_name(path))
                _write_atomically(name, data)
                meta = "%s\n%s" % (r.headers.get("Content-Type", ""), r.headers.get("ETag", ""))
                _write_atomically(name + ".meta", meta.encode("utf-8"))
                return True
        except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
            log.info("slide font %s fetch failed: %s", path, e)
            return bool(have)

    # -- housekeeping
    def csp_for(self, key):
        """The Content-Security-Policy the server sent with `key`'s held page ("" = none: a slide), or
        None when the page is not held. A page held by an older build has no stored header: then the
        code marker decides, and a code template gets SANDBOX_CSP."""
        page = self.page_file(key)
        if not page:
            return None
        stored = os.path.join(self.root, key.file_name + CSP_SUFFIX)
        if os.path.isfile(stored):
            raw = self._read(stored)
            return clean_csp(raw) if raw is not None else SANDBOX_CSP
        return SANDBOX_CSP if is_code_page(page) else ""

    def prune(self, keep):
        """Keep the pages of `keep` and the fonts they name; delete every other page and font. Run
        only from a payload with assignments: an empty push says nothing about the next outage."""
        keep_names = {k.file_name for k in keep}
        keep_fonts = set()
        removed = 0
        for n in os.listdir(self.root):
            p = os.path.join(self.root, n)
            if not os.path.isfile(p):
                continue
            if n in keep_names:
                keep_fonts.update(_font_name(fp) for fp in font_paths(self._read(p) or ""))
                continue
            # A kept page still being written keeps its temp files (the page's and its header's).
            tmp_base = n[:-4] if n.endswith(".tmp") else None
            if tmp_base is not None and tmp_base.endswith(CSP_SUFFIX):
                tmp_base = tmp_base[:-len(CSP_SUFFIX)]
            stale_header = n.endswith(CSP_SUFFIX) and n[:-len(CSP_SUFFIX)] not in keep_names
            stale_tmp = tmp_base is not None and tmp_base not in keep_names
            if n.endswith(".html") or stale_header or stale_tmp:
                try:
                    os.unlink(p)
                    removed += 1
                except OSError:
                    pass
        for n in os.listdir(self.font_dir):
            base = n[:-5] if n.endswith(".meta") else n[:-4] if n.endswith(".tmp") else n
            base = base[:-5] if base.endswith(".meta") else base
            if base not in keep_fonts:
                try:
                    os.unlink(os.path.join(self.font_dir, n))
                    removed += 1
                except OSError:
                    pass
        return removed

    def wipe(self):
        return self.prune(set())


# ---------------------------------------------------------------------------------------------- serving
def resolve(url, server, device_id, pages, media_index, media_file, poster_index=None, poster_file=None):
    """What the st-slide handler answers for `url` (a full, still percent-encoded st-slide URL):

      ("file", path, mime)   serve that file (Qt applies the request's Range itself)
      ("data", bytes, mime)  answer these bytes (the sandboxed frame around a held code template)
      ("redirect", url)      the same path on the server: not held (yet), or not ours to hold
      ("fail", why)          nothing sensible to answer

    `media_index`: filepath -> MediaEntry of the current payload. `media_file(entry)`: the cached
    file of that entry at its listed revision, or None. `poster_index` / `poster_file`: the same for
    the slide videos' first-frame stills (player/video_poster.py), answered as image/jpeg.
    """
    try:
        u = urllib.parse.urlsplit(url)
    except ValueError:
        return ("fail", "bad url")
    if u.scheme != SCHEME or u.netloc != HOST:
        return ("fail", "not st-slide")
    path = u.path or "/"
    if ".." in path:
        return ("fail", "bad path")
    upstream = (server or "").rstrip("/") + path + (("?" + u.query) if u.query else "")
    m = _RENDER_PATH_RE.match(path)
    if m:
        q = urllib.parse.parse_qs(u.query)
        try:
            rev = int((q.get("rev") or ["0"])[0])
        except ValueError:
            return ("fail", "bad rev")
        key = PageKey(m.group(1), rev, (q.get("transparent") or [""])[0] == "1")
        f = pages.page_file(key)
        if f:
            tokens = sandbox_tokens(pages.csp_for(key))
            if tokens is not None and FRAME_PARAM not in (u.query or "").split("&"):
                src = "%s%s?%s&%s" % (LOCAL_ORIGIN, path, u.query, FRAME_PARAM)
                body = FRAME_HTML.replace("{sandbox}", " ".join(tokens)).replace("{src}", html.escape(src, quote=True))
                return ("data", body.encode("utf-8"), "text/html; charset=utf-8")
            return ("file", f, "text/html; charset=utf-8")
        # Not held (pruned between mount and load): the server's page, with this player's device.
        return ("redirect", server_render_url(server, device_id, key)) if server else ("fail", "page not held")
    if path.startswith("/fonts/"):
        f = pages.font_file(path)            # stored by the raw path the page wrote (font_paths)
        if f:
            return ("file", f, pages.font_mime(path))
        return ("redirect", upstream) if server else ("fail", "font not held")
    if path.startswith(UPLOAD_PREFIX):
        fp = urllib.parse.unquote(path[len(UPLOAD_PREFIX):])
        entry = media_index.get(fp)
        f = media_file(entry) if entry else None
        if f:
            return ("file", f, entry.mime)
        poster = (poster_index or {}).get(fp) if not entry else None
        f = poster_file(poster) if poster and poster_file else None
        if f:
            return ("file", f, "image/jpeg")
        return ("redirect", upstream) if server else ("fail", "media not held")
    return ("redirect", upstream) if server else ("fail", "unknown path")
