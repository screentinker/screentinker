"""A slide video's first-frame still on the Linux/Windows player (player/video_poster.py, server
lib/video-poster.js): the size this screen keeps, the names next to the video, what the slide is
answered with, and that every copy goes with its video. The fetch runs against a real local server;
the Qt scaling runs when PySide6 is installed."""
import asyncio
import os

import aiohttp
import pytest
from aiohttp import web

from screentinker_native.player import slide_cache as SC
from screentinker_native.player import video_poster as VP
from screentinker_native.player.cache import ContentCache, DownloadCoordinator


def slide(media):
    return {"widget_id": "w1", "widget_rev": 3, "widget_type": "slide", "widget_media": media}


def video(poster, cid="vid"):
    m = {"content_id": cid, "filepath": "clip.mp4", "content_rev": 3, "mime_type": "video/mp4"}
    if poster is not None:
        m["poster"] = poster
    return m


# ---------------------------------------------------------------------------------------------- size
def test_a_4k_still_is_scaled_to_cover_a_720p_screen():
    assert VP.target_size(3840, 2160, 1280, 720) == (1280, 720)


def test_never_enlarged():
    assert VP.target_size(640, 360, 3840, 2160) == (640, 360)


def test_it_covers_the_screen_and_keeps_its_own_aspect():
    assert VP.target_size(4000, 3000, 1280, 720) == (1280, 960)
    assert VP.target_size(4000, 1800, 1280, 720) == (1600, 720)


def test_orientation_agnostic():
    assert VP.target_size(2160, 3840, 1280, 720) == (720, 1280)
    assert VP.target_size(3840, 2160, 720, 1280) == VP.target_size(3840, 2160, 1280, 720)


def test_unknown_sizes_give_no_target():
    assert VP.target_size(0, 100, 1280, 720) is None
    assert VP.target_size(100, 100, 1280, 0) is None


def test_screen_key():
    assert VP.screen_key(720, 1280) == (1280, 720)


# ---------------------------------------------------------------------------------------------- payload
def test_poster_entries_take_valid_stills_once():
    items = [
        slide([video({"filepath": "stp_a.jpg", "rev": 9}),
               video({"filepath": "../x.jpg", "rev": 9}, "c2"),
               video({"filepath": "a\\b.jpg", "rev": 9}, "c3"),
               video({"filepath": "stp_z.jpg", "rev": 0}, "c4"),
               video({"rev": 9}, "c5"),
               video(None, "c6"),
               dict(video({"filepath": "stp_r.jpg", "rev": 9}, "c7"), remote_url="https://x/r.mp4"),
               "junk"]),
        slide([video({"filepath": "stp_a.jpg", "rev": 9})]),
    ]
    assert VP.poster_entries(items) == {"stp_a.jpg": VP.Poster("vid", "stp_a.jpg", 9)}


def test_resolve_answers_the_held_still_and_redirects_otherwise(tmp_path):
    held = tmp_path / "vid.video-poster-9-1280x720.jpg"
    held.write_bytes(b"jpeg")
    posters = {"stp_a.jpg": VP.Poster("vid", "stp_a.jpg", 9)}
    url = "%s/uploads/content/stp_a.jpg" % SC.LOCAL_ORIGIN
    got = SC.resolve(url, "https://srv", "dev", None, {}, lambda e: None,
                     poster_index=posters, poster_file=lambda p: str(held))
    assert got == ("file", str(held), "image/jpeg")
    # Not held yet: the server's original, exactly as a player without this would load it.
    got = SC.resolve(url, "https://srv", "dev", None, {}, lambda e: None,
                     poster_index=posters, poster_file=lambda p: None)
    assert got == ("redirect", "https://srv/uploads/content/stp_a.jpg")
    # The old signature still works (no posters at all).
    assert SC.resolve(url, "https://srv", "dev", None, {}, lambda e: None)[0] == "redirect"


# ---------------------------------------------------------------------------------------------- cache
def touch(d, name, data=b"x"):
    p = d / name
    p.write_bytes(data)
    return p


def test_the_still_is_never_taken_for_the_video(tmp_path):
    c = ContentCache(str(tmp_path))
    touch(tmp_path, "vid.video-poster-5-1280x720.jpg")
    assert c.cached_file("vid") is None
    touch(tmp_path, "vid.mp4")
    assert os.path.basename(c.cached_file("vid")) == "vid.mp4"


def test_install_keeps_one_copy_and_drops_other_revisions_and_screens(tmp_path):
    c = ContentCache(str(tmp_path))
    touch(tmp_path, "vid.mp4")
    touch(tmp_path, "vid.video-poster-4-1280x720.jpg")
    touch(tmp_path, "vid.video-poster-5-1920x1080.jpg")
    touch(tmp_path, VP.source_name("vid", 5), b"original")

    def scale(src, out):
        with open(src, "rb") as f, open(out, "wb") as o:
            o.write(b"scaled:" + f.read())
        return True

    out = c.install_poster("vid", 5, 1280, 720, scale)
    assert open(out, "rb").read() == b"scaled:original"
    assert sorted(os.listdir(tmp_path)) == ["vid.mp4", "vid.video-poster-5-1280x720.jpg"]
    assert c.cached_poster("vid", 5, 1280, 720) == out
    assert c.cached_poster("vid", 5) == out
    assert c.cached_poster("vid", 5, 1920, 1080) is None
    assert c.cached_poster("vid", 6) is None


def test_a_failed_scale_leaves_nothing_and_keeps_the_previous_copy(tmp_path):
    c = ContentCache(str(tmp_path))
    touch(tmp_path, "vid.video-poster-4-1280x720.jpg")
    touch(tmp_path, VP.source_name("vid", 5))

    def broken(src, out):
        open(out, "wb").write(b"half")
        raise RuntimeError("decoder broke")

    assert c.install_poster("vid", 5, 1280, 720, broken) is None
    assert sorted(os.listdir(tmp_path)) == ["vid.video-poster-4-1280x720.jpg"]


def test_leftovers_go_at_start(tmp_path):
    c = ContentCache(str(tmp_path))
    for n in ("vid.mp4", "vid.video-poster-5-1280x720.jpg", "vid.video-poster-6.src",
              "vid.video-poster-6.src.part", "vid.video-poster-6-1280x720.jpg.part"):
        touch(tmp_path, n)
    assert c.remove_poster_leftovers() == 3
    assert sorted(os.listdir(tmp_path)) == ["vid.mp4", "vid.video-poster-5-1280x720.jpg"]


def test_the_still_goes_with_its_video_on_delete_and_prune(tmp_path):
    c = ContentCache(str(tmp_path))
    for n in ("vid.mp4", "vid.video-poster-5-1280x720.jpg", "keep.mp4", "keep.video-poster-1-1280x720.jpg"):
        touch(tmp_path, n)
    c.delete("vid")
    assert sorted(os.listdir(tmp_path)) == ["keep.mp4", "keep.video-poster-1-1280x720.jpg"]
    touch(tmp_path, "gone.mp4")
    touch(tmp_path, "gone.video-poster-2-1280x720.jpg")
    c.prune({"keep"})
    assert sorted(os.listdir(tmp_path)) == ["keep.mp4", "keep.video-poster-1-1280x720.jpg"]


# ---------------------------------------------------------------------------------------------- fetch
def test_ensure_poster_downloads_scales_and_skips_when_held(tmp_path):
    hits = []

    async def handler(request):
        hits.append(request.path_qs)
        return web.Response(body=b"original-still", content_type="image/jpeg")

    async def run():
        app = web.Application()
        app.router.add_get("/api/content/vid/poster", handler)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]
        url = "http://127.0.0.1:%d/api/content/vid/poster?rev=5" % port
        c = ContentCache(str(tmp_path))
        d = DownloadCoordinator(c, lambda: "http://127.0.0.1:%d" % port, lambda cid, ok: None)

        def scale(src, out):
            with open(src, "rb") as f, open(out, "wb") as o:
                o.write(f.read().upper())
            return True

        d.ensure_poster("vid", 5, url, 1280, 720, scale)
        for _ in range(100):
            if c.cached_poster("vid", 5, 1280, 720):
                break
            await asyncio.sleep(0.02)
        d.ensure_poster("vid", 5, url, 1280, 720, scale)     # held: no second request
        await asyncio.sleep(0.05)
        if d._session:
            await d._session.close()
        await runner.cleanup()
        return c

    c = asyncio.new_event_loop().run_until_complete(run())
    assert open(c.cached_poster("vid", 5, 1280, 720), "rb").read() == b"ORIGINAL-STILL"
    assert hits == ["/api/content/vid/poster?rev=5"]
    assert sorted(os.listdir(tmp_path)) == ["vid.video-poster-5-1280x720.jpg"]


# ---------------------------------------------------------------------------------------------- Qt
def test_qt_scales_a_real_jpeg_to_the_screen(tmp_path):
    pytest.importorskip("PySide6")
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    from PySide6.QtGui import QColor, QGuiApplication, QImage, QImageReader
    from screentinker_native.ui.poster_scale import scale_poster
    _app = QGuiApplication.instance() or QGuiApplication([])
    src = str(tmp_path / "src.jpg")
    img = QImage(3840, 2160, QImage.Format.Format_RGB32)
    img.fill(QColor(200, 30, 30))
    assert img.save(src, "JPEG")
    out = str(tmp_path / "out.jpg.part")
    assert scale_poster(src, out, 1280, 720)
    r = QImageReader(out, b"jpeg")
    assert (r.size().width(), r.size().height()) == (1280, 720)
    assert not scale_poster(str(tmp_path / "missing.jpg"), str(tmp_path / "x.jpg"), 1280, 720)
