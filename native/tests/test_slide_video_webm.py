"""Slide video as WebM on a slide engine without H.264 (server/lib/video-variants.js, kind 'webm').

The Windows build's QtWebEngine (PySide6 wheels) has no proprietary codecs, so a slide's H.264 clip
never plays there. The player asks its engine (ui/codec_probe.py), declares
playback.slide_video_webm when the answer is "no H.264 but VP9", and caches the server's copy under
its own id so it never replaces the original a playlist item may play through QtMultimedia."""
import os

from screentinker_native.player import cache as C
from screentinker_native.player import slide_cache as SC
from screentinker_native.ui import codec_probe as P


# ---------------------------------------------------------------------------------------------- probe
def test_verdict_reads_the_engine_answer():
    assert P.verdict({"h264": "probably", "vp9": "probably"}) is True        # Debian's QtWebEngine
    assert P.verdict({"h264": "maybe", "vp9": ""}) is True
    assert P.verdict({"h264": "", "vp9": "probably"}) is False               # the PySide6 wheels
    # No usable answer: keep what was declared before, never guess.
    assert P.verdict({"h264": "", "vp9": ""}) is None                        # VP9 copies would not help
    assert P.verdict(None) is None
    assert P.verdict("probably") is None
    assert P.verdict({"h264": None, "vp9": "probably"}) is None
    # What runJavaScript really hands back: the JSON text.
    assert P.verdict('{"h264":"","vp9":"probably"}') is False
    assert P.verdict('{"h264":"probably","vp9":"probably"}') is True
    assert P.verdict("not json") is None


def test_probe_script_asks_both_codecs():
    assert 'avc1.42E01E' in P.PROBE_JS and 'vp9' in P.PROBE_JS
    assert P.CAPABILITY == "playback.slide_video_webm"


def test_probe_reports_none_without_qtwebengine(monkeypatch):
    import builtins
    real = builtins.__import__

    def no_webengine(name, *a, **k):
        if name.startswith("PySide6.QtWebEngineCore"):
            raise ImportError("no QtWebEngineCore here")
        return real(name, *a, **k)

    monkeypatch.setattr(builtins, "__import__", no_webengine)
    got = []
    P.CodecProbe(lambda *a: got.append(a)).start()
    assert got == [(None, None)]


def test_the_app_declares_the_capability_only_on_a_no_h264_verdict():
    src = open(os.path.join(os.path.dirname(P.__file__), "..", "app.py"), encoding="utf-8").read()
    assert "if self.slide_h264 is False:\n            caps.append(codec_probe.CAPABILITY)" in src
    # The last answer is kept, so the first register of the next start already carries it, and a new
    # answer is declared at once (past the 55 s refresh floor).
    assert 'self.config.set("slide_h264", plays_h264)' in src
    assert "self.link.request_refresh(force=True)" in src


# ---------------------------------------------------------------------------------------------- cache
def slide(media):
    return {"widget_id": "w1", "widget_rev": 3, "widget_type": "slide", "widget_media": media}


def test_a_webm_copy_is_cached_under_its_own_id():
    got = SC.media_entries([slide([
        {"content_id": "c1", "filepath": "stv_c1_webm_0a1b2c3d.webm", "content_rev": 5000,
         "mime_type": "video/webm", "variant": "webm"},
        {"content_id": "c2", "filepath": "clip2.mp4", "content_rev": 9, "mime_type": "video/mp4"},
        {"content_id": "c3", "filepath": "odd.webm", "content_rev": 1, "variant": "../x"},   # not a variant name
    ])])
    assert got["stv_c1_webm_0a1b2c3d.webm"].content_id == "c1_webm"
    assert got["stv_c1_webm_0a1b2c3d.webm"].mime == "video/webm"
    assert got["clip2.mp4"].content_id == "c2"
    assert got["odd.webm"].content_id == "c3"


def test_a_copy_is_fetched_from_its_variant_route():
    s = "http://srv"
    assert C.download_url(s, "c1_webm", 5000) == "http://srv/api/content/c1/variant/webm?rev=5000"
    assert C.download_url(s, "c1", 7) == "http://srv/api/content/c1/file?rev=7"
    assert C.download_url(s, "c1", 0) == "http://srv/api/content/c1/file"
    assert C.download_url(s, "_webm", 1) == "http://srv/api/content/_webm/file?rev=1"


def test_original_and_copy_live_side_by_side(tmp_path):
    cc = C.ContentCache(str(tmp_path))
    for name in ("c1.mp4", "c1_webm.webm"):
        (tmp_path / name).write_bytes(b"x")
    assert os.path.basename(cc.cached_file("c1")) == "c1.mp4"
    assert os.path.basename(cc.cached_file("c1_webm")) == "c1_webm.webm"
    cc.prune({"c1_webm"})
    assert sorted(os.listdir(tmp_path)) == ["c1_webm.webm"], "pruned by its own id"
