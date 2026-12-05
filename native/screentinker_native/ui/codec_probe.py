"""Can this player's slide engine play H.264? Asked of the engine itself, once per start.

A slide is a web page, and its clips play in QtWebEngine, not in QtMultimedia (which plays the
playlist's own videos and decodes H.264 everywhere). Qt builds the QtWebEngine of its prebuilt
binaries, the PySide6 wheels the Windows installer bundles included, WITHOUT proprietary codecs:
there `canPlayType('video/mp4; codecs="avc1.42E01E"')` is "" and a slide's H.264 clip never plays,
silently. Debian builds its QtWebEngine with them, so the Pi/Linux package plays the same clip.

Only the engine knows which build it is, so it is asked: an off-the-record page (no storage, no
network) runs canPlayType. When the answer is "" the player declares playback.slide_video_webm and
the server sends that screen VP9 copies of its slides' clips (server/lib/video-variants.js, kind
'webm'). The answer is kept in the config, so the first register of the next start already carries
it; a changed answer is sent at once (app._on_codec_probe).
"""

import json
import logging

log = logging.getLogger("codec")

CAPABILITY = "playback.slide_video_webm"
# A JSON string, not an object: runJavaScript hands a JS object back as None on these builds.
PROBE_JS = ("(function(){var v=document.createElement('video');"
            "return JSON.stringify({h264:v.canPlayType('video/mp4; codecs=\"avc1.42E01E\"'),"
            "vp9:v.canPlayType('video/webm; codecs=\"vp9\"')});})()")


def parse(raw):
    """PROBE_JS's JSON text as a dict, or None."""
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str):
        return None
    try:
        v = json.loads(raw)
    except ValueError:
        return None
    return v if isinstance(v, dict) else None


def verdict(answer):
    """True (plays H.264), False (needs WebM: no H.264 but VP9), or None (no usable answer).

    False only when the engine plainly refuses H.264 AND accepts VP9: asking a server for VP9 copies
    for an engine that cannot play those either would spend its CPU for nothing."""
    answer = parse(answer)
    if not isinstance(answer, dict):
        return None
    h264, vp9 = answer.get("h264"), answer.get("vp9")
    if not isinstance(h264, str) or not isinstance(vp9, str):
        return None
    if h264.strip():
        return True
    return False if vp9.strip() else None


class CodecProbe:
    """Runs PROBE_JS in a hidden off-the-record page and calls `on_result(verdict)` once (UI thread).

    Never raises: without QtWebEngineCore, or when the page does not answer within `timeout_ms`, the
    result is None and the player keeps what it declared before."""

    def __init__(self, on_result, timeout_ms=15000):
        self._on_result = on_result
        self._done = False
        self._profile = None
        self._page = None
        self._timer = None
        self._timeout_ms = timeout_ms

    def start(self):
        try:
            from PySide6.QtCore import QTimer
            from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile
            self._profile = QWebEngineProfile()          # no storage name: off the record
            self._page = QWebEnginePage(self._profile)
            self._page.loadFinished.connect(self._loaded)
            self._timer = QTimer()
            self._timer.setSingleShot(True)
            self._timer.timeout.connect(lambda: self._finish(None, "no answer"))
            self._timer.start(self._timeout_ms)
            self._page.setHtml("<!DOCTYPE html><title>codec probe</title>")
        except Exception as e:                            # no QtWebEngineCore on this build
            self._finish(None, "unavailable (%s)" % e)

    def _loaded(self, ok):
        if self._done:
            return
        if not ok:
            self._finish(None, "page did not load")
            return
        try:
            self._page.runJavaScript(PROBE_JS, 0, lambda r: self._finish(r, None))
        except Exception as e:
            self._finish(None, "runJavaScript failed (%s)" % e)

    def _finish(self, answer, why):
        if self._done:
            return
        self._done = True
        if self._timer is not None:
            self._timer.stop()
        answer = parse(answer)
        v = verdict(answer)
        if why:
            log.info("slide engine codec probe: %s", why)
        else:
            log.info("slide engine codecs: h264=%r vp9=%r -> %s", (answer or {}).get("h264"), (answer or {}).get("vp9"),
                     {True: "plays H.264", False: "WebM copies needed for slide videos", None: "no verdict"}[v])
        # The page goes before its profile (Qt warns about a profile released with live pages).
        page, profile = self._page, self._profile
        self._page = self._profile = None
        try:
            if page is not None:
                page.deleteLater()
            if profile is not None:
                profile.deleteLater()
        except Exception:
            pass
        try:
            self._on_result(v)
        except Exception as e:
            log.warning("codec probe result handler failed: %s", e)
