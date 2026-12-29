"""Offline content cache — a port of Android's ContentCache + DownloadCoordinator.

Layout under <state>/content/ (names match Android so the rules port one-to-one):
  <id>.<ext>            the complete asset
  <id>.<ext>.rev        its content_rev (absent = pre-revision copy: usable, never "confirmed")
  <id>.<ext>.part       an interrupted download, KEPT so the next attempt resumes with Range
  <id>.<ext>.part.tag   the ETag / Last-Modified the .part was fetched against (If-Range)

The rules that matter, each learned the hard way on Android:
  * Resume, never restart: a link that cannot carry a whole asset in one attempt must still finish.
    If-Range makes the server answer 200 (full body) when the asset changed under the .part, and a
    416 means the .part is longer than the asset — both discard it.
  * Complete means bytes-on-disk == the total the server declared (Content-Range total, or
    Content-Length on a 200). Never "the request ended without an exception".
  * Atomic promotion: .part -> fsync -> rename. A reader never sees half a file under the final name.
  * READY (revision confirmed) vs USABLE (bytes present, revision unknown): the controller plays
    READY first and falls back to USABLE only when nothing is READY — see PlaylistController.
  * Coordinator: 3 concurrent, single-flight per id, failure backoff 15s doubling to 5 min, and a
    resume chain of up to 12 back-to-back continuation attempts before handing back to the backoff.
  * No auth header on content downloads (same as Android; /api/content/:id/file is capability-URL).
"""

import asyncio
import logging
import os
import re
import time

import aiohttp

from . import video_poster as VP
from ..net.safe_http import no_downgrade

log = logging.getLogger("cache")

MAX_CONCURRENT = 3
BACKOFF_BASE_S = 15
BACKOFF_MAX_S = 300
MAX_RESUME_CHAIN = 12


def _ext(filename, mime=""):
    base = os.path.basename(filename or "")
    if "." in base:
        e = base.rsplit(".", 1)[1].lower()
        if re.fullmatch(r"[a-z0-9]{1,8}", e):
            return e
    if mime and "/" in mime:
        return re.sub(r"[^a-z0-9]", "", mime.split("/", 1)[1].lower())[:8] or "bin"
    return "bin"


# Server-made copies a slide may name (player/slide_cache.py media_entries caches one as
# `<content_id>_<kind>`): fetched from the copy's own route, with the original's access gate.
VARIANT_KINDS = ("webm",)


def download_url(server, cid, rev):
    """The URL an asset is fetched from: the original's /file, or a copy's /variant/<kind>."""
    q = ("?rev=%d" % int(rev)) if rev else ""
    for kind in VARIANT_KINDS:
        sfx = "_" + kind
        if cid.endswith(sfx) and len(cid) > len(sfx):
            return "%s/api/content/%s/variant/%s%s" % (server, cid[:-len(sfx)], kind, q)
    return "%s/api/content/%s/file%s" % (server, cid, q)


def parse_content_range(h):
    m = re.match(r"bytes (\d+)-(\d+)/(\d+|\*)", h or "")
    if not m or m.group(3) == "*":
        return None
    return int(m.group(1)), int(m.group(3))


class ContentCache:
    def __init__(self, root):
        self.root = root
        self.check = lambda cid, rev, part, final: True      # App._file_arrived, the signed fingerprint
        os.makedirs(root, exist_ok=True)

    def _safe_id(self, cid):
        return re.sub(r"[^A-Za-z0-9_-]", "_", str(cid))

    def final_path(self, cid, filename, mime=""):
        return os.path.join(self.root, "%s.%s" % (self._safe_id(cid), _ext(filename, mime)))

    def cached_file(self, cid):
        """Any complete file for this id (exact '<id>.' prefix; never a .part/.tag/.rev)."""
        pre = self._safe_id(cid) + "."
        try:
            for n in os.listdir(self.root):
                if n.startswith(pre) and not n.endswith((".part", ".tag", ".rev")) and n.count(".") == 1:
                    return os.path.join(self.root, n)
        except OSError:
            pass
        return None

    # ------------------------------------------------------------------ slide video stills
    # A slide video's first-frame still (player/video_poster.py), next to its video under the same
    # id: prune() and delete() take it with the video; cached_file() never returns it (two dots).

    def cached_poster(self, cid, rev, screen_long=0, screen_short=0):
        """The scaled still of `cid` at `rev`: the copy for this screen when its sides are given, else
        whichever copy of that revision is there. None when not held."""
        if not rev or int(rev) <= 0:
            return None
        sid = self._safe_id(cid)
        if screen_long and screen_short:
            p = os.path.join(self.root, VP.scaled_name(sid, rev, screen_long, screen_short))
            return p if os.path.isfile(p) and os.path.getsize(p) > 0 else None
        best = None
        try:
            for n in os.listdir(self.root):
                if VP.is_scaled_of(n, sid, rev):
                    p = os.path.join(self.root, n)
                    if os.path.getsize(p) > 0 and (best is None or os.path.getmtime(p) > os.path.getmtime(best)):
                        best = p
        except OSError:
            return None
        return best

    async def fetch_poster_source(self, session, url, cid, rev):
        """Download the original still (small: one attempt, no resume) to its source file.
        Returns the path, or None."""
        src = os.path.join(self.root, VP.source_name(self._safe_id(cid), rev))
        part = src + ".part"
        try:
            async with session.get(url, timeout=aiohttp.ClientTimeout(total=120, sock_connect=20, sock_read=60)) as r:
                if r.status != 200:
                    log.info("poster %s: HTTP %s", cid, r.status)
                    return None
                total = int(r.headers.get("Content-Length") or 0) or None
                with open(part, "wb") as f:
                    async for chunk in r.content.iter_chunked(256 * 1024):
                        f.write(chunk)
                    f.flush()
                    os.fsync(f.fileno())
            size = os.path.getsize(part)
            if size <= 0 or (total is not None and size != total):
                raise OSError("incomplete: %s of %s bytes" % (size, total))
            os.replace(part, src)
            return src
        except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
            log.info("poster %s not fetched: %s", cid, e)
            try:
                os.unlink(part)
            except OSError:
                pass
            return None

    def install_poster(self, cid, rev, screen_long, screen_short, scale):
        """Turn the downloaded source into this screen's copy. `scale(src, out)` writes the scaled
        JPEG to `out` and returns True. Written under a temporary name and renamed, so a crash never
        leaves a half-written still that would be served. On success the source and every other copy
        of this id (an older revision, another screen) go; on failure the source goes and the next
        payload fetches it again. Returns the path, or None."""
        sid = self._safe_id(cid)
        src = os.path.join(self.root, VP.source_name(sid, rev))
        name = VP.scaled_name(sid, rev, screen_long, screen_short)
        out = os.path.join(self.root, name)
        tmp = out + ".part"
        ok = False
        try:
            ok = bool(scale(src, tmp)) and os.path.isfile(tmp) and os.path.getsize(tmp) > 0
            if ok:
                os.replace(tmp, out)
        except Exception as e:      # a decoder failure must never reach the download loop
            log.warning("poster %s could not be scaled: %s", cid, e)
            ok = False
        for p in ([tmp, src] if not ok else []):
            try:
                os.unlink(p)
            except OSError:
                pass
        if not ok:
            return None
        try:
            for n in os.listdir(self.root):
                if VP.is_poster_file_of(n, sid) and n != name:
                    try:
                        os.unlink(os.path.join(self.root, n))
                    except OSError:
                        pass
        except OSError:
            pass
        log.info("poster %s@%s scaled for %dx%d", cid, rev, screen_long, screen_short)
        return out

    def remove_poster_leftovers(self):
        """At start, nothing in flight yet: drop sources never scaled and half-written copies."""
        n = 0
        try:
            for name in os.listdir(self.root):
                if VP.is_leftover(name):
                    try:
                        os.unlink(os.path.join(self.root, name))
                        n += 1
                    except OSError:
                        pass
        except OSError:
            pass
        return n

    def read_rev(self, path):
        try:
            with open(path + ".rev") as f:
                return int(f.read().strip() or 0)
        except (OSError, ValueError):
            return None

    def is_ready(self, cid, rev):
        """Complete AND revision confirmed. rev 0 = the server has no revision: a present file is it."""
        p = self.cached_file(cid)
        if not p:
            return False
        if not rev:
            return True
        return self.read_rev(p) == int(rev)

    def is_usable(self, cid):
        return self.cached_file(cid) is not None

    def delete(self, cid):
        pre = self._safe_id(cid) + "."
        for n in os.listdir(self.root):
            if n.startswith(pre):
                try:
                    os.unlink(os.path.join(self.root, n))
                except OSError:
                    pass

    def prune(self, keep_ids):
        """Drop assets no longer referenced by the playlist, triggers or default content."""
        keep = {self._safe_id(k) for k in keep_ids}
        removed = 0
        for n in os.listdir(self.root):
            cid = n.split(".", 1)[0]
            if cid and cid not in keep:
                try:
                    os.unlink(os.path.join(self.root, n))
                    removed += 1
                except OSError:
                    pass
        return removed

    async def fetch(self, session, server, cid, filename, mime, rev):
        """One attempt. Returns 'done', 'partial' (progress made, continue) or 'failed'."""
        final = self.final_path(cid, filename, mime)
        part, tag = final + ".part", final + ".part.tag"
        have = os.path.getsize(part) if os.path.exists(part) else 0
        validator = None
        if have:
            try:
                with open(tag) as f:
                    validator = f.read().strip() or None
            except OSError:
                validator = None
            if not validator:           # no validator = cannot prove the .part matches: restart
                have = 0
        if not have:
            for p in (part, tag):
                try:
                    os.unlink(p)
                except OSError:
                    pass
        url = download_url(server, cid, rev)
        headers = {}
        if have:
            headers["Range"] = "bytes=%d-" % have
            headers["If-Range"] = validator
        try:
            async with session.get(url, headers=headers, timeout=aiohttp.ClientTimeout(
                    total=None, sock_connect=20, sock_read=60)) as r:
                if r.status == 416:
                    os.unlink(part)
                    return "failed"
                if r.status == 206:
                    rng = parse_content_range(r.headers.get("Content-Range"))
                    if not rng or rng[0] != have:
                        os.unlink(part)
                        return "failed"
                    total = rng[1]
                    mode = "ab"
                elif r.status == 200:
                    total = int(r.headers.get("Content-Length") or 0) or None
                    have = 0
                    mode = "wb"
                else:
                    log.warning("download %s: HTTP %s", cid, r.status)
                    return "failed"
                v = r.headers.get("ETag") or r.headers.get("Last-Modified")
                with open(tag, "w") as f:
                    f.write(v or "")
                with open(part, mode) as f:
                    async for chunk in r.content.iter_chunked(256 * 1024):
                        f.write(chunk)
                    f.flush()
                    os.fsync(f.fileno())
        except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
            now = os.path.getsize(part) if os.path.exists(part) else 0
            log.info("download %s interrupted at %d bytes: %s", cid, now, e)
            return "partial" if now > have else "failed"
        size = os.path.getsize(part)
        if total is None or size != total:
            log.warning("download %s incomplete: %s of %s bytes", cid, size, total)
            return "partial" if size > have else "failed"
        if not await asyncio.to_thread(self.check, cid, rev, part, final):
            for p in (part, tag):
                try:
                    os.unlink(p)
                except OSError:
                    pass
            return "failed"
        # Replace any older copy of this id (the extension may have changed with the file).
        old = self.cached_file(cid)
        if old and old != final:
            for p in (old, old + ".rev"):
                try:
                    os.unlink(p)
                except OSError:
                    pass
        os.replace(part, final)
        try:
            os.unlink(tag)
        except OSError:
            pass
        if rev:
            with open(final + ".rev", "w") as f:
                f.write(str(int(rev)))
        else:
            try:
                os.unlink(final + ".rev")
            except OSError:
                pass
        log.info("cached %s (%d bytes)", os.path.basename(final), size)
        return "done"


class DownloadCoordinator:
    blocked = staticmethod(lambda: False)

    def __init__(self, cache, server_fn, on_result):
        self.cache = cache
        self.server_fn = server_fn
        self.on_result = on_result         # (content_id, ok: bool) — called on the net loop
        self.in_flight = set()
        self.failures = {}
        self.next_attempt = {}
        self._sem = asyncio.Semaphore(MAX_CONCURRENT)
        self._session = None

    async def _sess(self):
        if self._session is None or self._session.closed:
            self._session = aiohttp.ClientSession(headers={"User-Agent": "ScreenTinker-Pi"}, trace_configs=[no_downgrade()])
        return self._session

    def ensure(self, cid, filename, mime, rev):
        if self.blocked():
            return                      # Locked, the server is not trusted
        if not cid or cid in self.in_flight:
            return
        if self.cache.is_ready(cid, rev):
            return
        if time.monotonic() < self.next_attempt.get(cid, 0):
            return
        self.in_flight.add(cid)
        asyncio.ensure_future(self._run(cid, filename, mime, rev))

    async def _run(self, cid, filename, mime, rev):
        try:
            async with self._sem:
                sess = await self._sess()
                result = "failed"
                for _ in range(MAX_RESUME_CHAIN):
                    result = await self.cache.fetch(sess, self.server_fn(), cid, filename, mime, rev)
                    if result != "partial":
                        break
            if result == "done":
                self.failures.pop(cid, None)
                self.next_attempt.pop(cid, None)
                self.on_result(cid, True)
            else:
                n = self.failures.get(cid, 0) + 1
                self.failures[cid] = n
                self.next_attempt[cid] = time.monotonic() + min(BACKOFF_BASE_S * (2 ** (n - 1)), BACKOFF_MAX_S)
                self.on_result(cid, False)
        except Exception:
            log.exception("download %s crashed", cid)
        finally:
            self.in_flight.discard(cid)

    def ensure_poster(self, cid, rev, url, screen_long, screen_short, scale):
        """Cache a slide video's first-frame still for this screen (player/video_poster.py). Its own
        single-flight and backoff, keyed per revision and screen: it never touches the video's
        download or its ack, and a failure only means the slide has no poster yet. `scale(src, out)`
        runs in a worker thread (decoding is not for the network loop)."""
        if not cid or not rev or screen_long <= 0 or screen_short <= 0:
            return
        if self.cache.cached_poster(cid, rev, screen_long, screen_short):
            return
        key = "poster:%s:%s:%dx%d" % (cid, rev, screen_long, screen_short)
        if key in self.in_flight or time.monotonic() < self.next_attempt.get(key, 0):
            return
        self.in_flight.add(key)
        asyncio.ensure_future(self._run_poster(key, cid, rev, url, screen_long, screen_short, scale))

    async def _run_poster(self, key, cid, rev, url, screen_long, screen_short, scale):
        try:
            async with self._sem:
                sess = await self._sess()
                src = await self.cache.fetch_poster_source(sess, url, cid, rev)
                done = False
                if src:
                    loop = asyncio.get_event_loop()
                    done = bool(await loop.run_in_executor(
                        None, self.cache.install_poster, cid, rev, screen_long, screen_short, scale))
            if done:
                self.failures.pop(key, None)
                self.next_attempt.pop(key, None)
            else:
                n = self.failures.get(key, 0) + 1
                self.failures[key] = n
                self.next_attempt[key] = time.monotonic() + min(BACKOFF_BASE_S * (2 ** (n - 1)), BACKOFF_MAX_S)
        except Exception:
            log.exception("poster %s crashed", cid)
        finally:
            self.in_flight.discard(key)

    def forget(self, cid):
        self.failures.pop(cid, None)
        self.next_attempt.pop(cid, None)

    def reset_all_backoff(self):
        self.next_attempt.clear()


def trigger_content_ids(payload):
    """Every content id the payload's `triggers` reference (what a delete wipe must keep)."""
    out = set()
    if not isinstance(payload, dict):
        return out
    for t in payload.get("triggers") or []:
        if not isinstance(t, dict):
            continue
        for a in t.get("items") or []:
            if isinstance(a, dict) and a.get("content_id"):
                out.add(str(a["content_id"]))
    return out
