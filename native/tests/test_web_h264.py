"""#1281: the web engine has no H.264, said out loud.

The Windows build's QtWebEngine (PySide6 wheels) is built without proprietary codecs, so web pages,
HTML bundles and YouTube items play no H.264 there. A YouTube live stream is offered only as H.264
and stays black. The codec probe (ui/codec_probe.py) now also asks MediaSource.isTypeSupported, and
on a plain "no" the player declares playback.web_no_h264 (a limit, not an ability) so the dashboard
can tell the operator."""
import types

from screentinker_native.ui import codec_probe as P


def test_probe_script_asks_mediasource_too():
    assert "MediaSource.isTypeSupported" in P.PROBE_JS and "avc1.42E01E" in P.PROBE_JS
    assert "mse:" in P.PROBE_JS
    assert P.NO_H264_CAPABILITY == "playback.web_no_h264"


def test_web_h264_reads_both_answers():
    # The PySide6 wheels: canPlayType "" and MSE false.
    assert P.web_h264('{"h264":"","vp9":"probably","mse":false}') is False
    # No MediaSource at all (null): canPlayType "" is then the whole answer.
    assert P.web_h264({"h264": "", "vp9": "", "mse": None}) is False
    # An older cached answer without `mse` behaves the same way.
    assert P.web_h264({"h264": "", "vp9": "probably"}) is False
    # Either one saying yes is an H.264 path (Debian's QtWebEngine says both).
    assert P.web_h264({"h264": "probably", "vp9": "probably", "mse": True}) is True
    assert P.web_h264({"h264": "", "vp9": "", "mse": True}) is True
    assert P.web_h264({"h264": "maybe", "mse": False}) is True
    # No usable answer: no statement, so the last declaration stands.
    assert P.web_h264(None) is None
    assert P.web_h264("not json") is None
    assert P.web_h264({"h264": None, "mse": False}) is None
    assert P.web_h264({"h264": "", "mse": "no"}) is None


def test_probe_hands_both_verdicts_to_the_app():
    got = []
    probe = P.CodecProbe(lambda *a: got.append(a))
    probe._finish('{"h264":"","vp9":"probably","mse":false}', None)
    assert got == [(False, False)]
    probe._finish('{"h264":"probably","vp9":"probably","mse":true}', None)   # only once
    assert got == [(False, False)]


class _Cfg:
    def __init__(self):
        self.d = {}

    def set(self, k, v):
        self.d[k] = v


def _app(slide=None, web=None):
    from screentinker_native.app import App
    refreshes = []
    app = types.SimpleNamespace(
        _brightness_supported=False, audience=types.SimpleNamespace(available=False),
        slide_h264=slide, web_h264=web, _codec_probe=object(), config=_Cfg(),
        link=types.SimpleNamespace(request_refresh=lambda force=False: refreshes.append(force)))
    return App, app, refreshes


def test_the_app_declares_the_limit_only_on_a_no_h264_answer():
    App, app, _ = _app(web=False)
    assert P.NO_H264_CAPABILITY in App.capabilities(app)
    for web in (True, None):
        App, app, _ = _app(web=web)
        assert P.NO_H264_CAPABILITY not in App.capabilities(app)


def test_a_new_answer_is_kept_and_declared_at_once():
    App, app, refreshes = _app()
    App._on_codec_probe(app, False, False)
    assert app.web_h264 is False and app.slide_h264 is False
    assert app.config.d == {"slide_h264": False, "web_h264": False}
    assert refreshes == [True]
    assert app._codec_probe is None
    # The same answer again: nothing to send.
    App._on_codec_probe(app, False, False)
    assert refreshes == [True]
    # No answer keeps the last one.
    App._on_codec_probe(app, None, None)
    assert app.web_h264 is False and refreshes == [True]
    # Only the web answer changes (an engine update): still declared at once.
    App._on_codec_probe(app, False, True)
    assert app.web_h264 is True and app.config.d["web_h264"] is True
    assert refreshes == [True, True]
    assert P.NO_H264_CAPABILITY not in App.capabilities(app)
