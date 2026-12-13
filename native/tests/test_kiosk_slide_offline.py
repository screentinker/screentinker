"""QA pass 3 (players-4): an interactive slide (sent as an interactive webpage at the slide's own
address, server ws/deviceSocket.js asInteractiveSlides) was skipped every loop while the server was
unreachable: the kiosk always loads the live URL, the load failed in ~50 ms and the item was dropped,
although its page was held on disk like any slide's (#969). Now a failed live load plays the held
copy for the rest of the slide's turn, and while the kiosk backs off the slide plays from disk
straight away. Anything that is not a held interactive slide still skips, as before."""
import json
import types

import pytest

QtCore = pytest.importorskip("PySide6.QtCore")

from screentinker_native.player import slide_cache as SC  # noqa: E402


@pytest.fixture(scope="module")
def qapp():
    app = QtCore.QCoreApplication.instance() or QtCore.QCoreApplication([])
    yield app


class _Sig:
    def __init__(self):
        self.calls = []

    def emit(self, *a):
        self.calls.append(a)


class FakeStage:
    def __init__(self):
        self.kioskLoad, self.kioskJs = _Sig(), _Sig()
        self.showItem, self.clearSurface, self.control, self.prepareItem = _Sig(), _Sig(), _Sig(), _Sig()
        self.window = None
        self.kioskOverlay = ""
        self.kiosk = None

    def set(self, k, v):
        setattr(self, k, v)


class FakePages:
    def __init__(self, ready):
        self.ready = set(ready)

    def is_ready(self, key):
        return key.widget_id in self.ready


def _rig(tmp_path, ready=("slide1",)):
    from screentinker_native.player.engine import PlaybackEngine
    from screentinker_native.ui import kiosk as ui_kiosk

    class Cfg(dict):
        device_id = "dev1"
        server_url = "http://srv"
        state_dir = str(tmp_path)

        def set(self, k, v):
            self[k] = v

    st = FakeStage()
    app = types.SimpleNamespace(config=Cfg(), stage=st, cache=types.SimpleNamespace(), transitions_dir=str(tmp_path),
                                request_refresh=lambda: None, emit=lambda *a: None, ensure_downloads=lambda *a, **k: None,
                                hide_status=lambda: None, show_status=lambda *a: None, slide_audio=lambda it: None,
                                log_remote=lambda *a, **k: None, play_event=lambda *a: None, synced_now_ms=lambda: 0)
    app.slide_pages = FakePages(ready)
    e = PlaybackEngine(app)
    skips = []

    def skip():
        skips.append(1)
        e.kiosk_failed()
    k = ui_kiosk.KioskSession(st, str(tmp_path), hold=e.controller.hold, release=e.controller.release, skip=skip,
                              user_agent="Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36")
    k._new_profile = lambda: None                  # no web engine in unit tests
    app.kiosk = k
    return e, app, k, st


def _slide(i, wid, interactive=True):
    a = {"id": i, "widget_id": wid, "widget_rev": 7, "mime_type": "text/html", "filename": wid, "duration_sec": 20,
         "widget_media": []}
    if interactive:
        a.update(widget_type="webpage", interactive_slide=True, widget_offline=True, widget_config=json.dumps({
            "interactive": True, "url": "http://srv/api/widgets/%s/render?device=dev1&rev=7" % wid,
            "idle_timeout_sec": 30, "wipe_site_data": False}))
    else:
        a.update(widget_type="slide", widget_offline=True)
    return a


WEBPAGE = {"id": 9, "widget_id": "web9", "mime_type": "text/html", "filename": "Shop", "duration_sec": 20,
           "widget_type": "webpage", "widget_config": json.dumps({"url": "https://shop.example", "interactive": True})}


def _shown_sources(st):
    return [c[1].get("source") for c in st.showItem.calls if c and c[0] == "main"]


def test_holds_page_covers_an_interactive_slide():
    assert SC.holds_page({"widget_id": "s", "widget_type": "webpage", "interactive_slide": True})
    assert not SC.holds_page({"widget_id": "s", "widget_type": "webpage"})


def test_a_failed_live_load_plays_the_held_copy_instead_of_skipping(qapp, tmp_path):
    e, app, k, st = _rig(tmp_path)
    e.on_payload({"assignments": [_slide(1, "slide1"), _slide(2, "slide2", interactive=False)]})
    assert k.is_showing and k.config.url.startswith("http://srv/api/widgets/slide1/render")
    k.load_finished(k.config.url, False, -1, "-102 net::ERR_CONNECTION_REFUSED")
    qapp.processEvents()
    assert not k.is_showing
    # Still the interactive slide, now from disk, and the playlist did not move on.
    assert e.controller.current_item.widget_id == "slide1"
    assert SC.local_url(SC.PageKey("slide1", 7, False)) in _shown_sources(st)
    assert e.main_item.widget_id == "slide1" and e.main_token is not None

    # The next loop, inside the kiosk's back-off: played from disk straight away, no empty kiosk view.
    st.showItem.calls.clear()
    e.controller.next()          # -> slide2
    e.controller.next()          # -> slide1 again
    assert e.controller.current_item.widget_id == "slide1"
    assert not k.is_showing
    assert SC.local_url(SC.PageKey("slide1", 7, False)) in _shown_sources(st)


def test_a_live_page_that_loads_stays_interactive(qapp, tmp_path):
    e, app, k, st = _rig(tmp_path)
    e.on_payload({"assignments": [_slide(1, "slide1"), _slide(2, "slide2", interactive=False)]})
    k.load_finished(k.config.url, True, 0, "")
    assert k.is_showing and e.controller.current_item.widget_id == "slide1"
    assert not any(s and s.startswith(SC.LOCAL_ORIGIN + "/api/widgets/slide1/") for s in _shown_sources(st))


def test_not_held_or_not_a_slide_still_skips(qapp, tmp_path):
    # An interactive slide whose page is not on disk yet: skipped as before.
    e, app, k, st = _rig(tmp_path, ready=())
    e.on_payload({"assignments": [_slide(1, "slide1"), _slide(2, "slide2", interactive=False)]})
    k.load_finished(k.config.url, False, -1, "-102 net::ERR_CONNECTION_REFUSED")
    qapp.processEvents()
    assert e.controller.current_item.widget_id == "slide2"

    # An ordinary interactive webpage: skipped as before.
    e, app, k, st = _rig(tmp_path)
    e.on_payload({"assignments": [WEBPAGE, _slide(2, "slide2", interactive=False)]})
    assert k.is_showing
    k.load_finished(k.config.url, False, -1, "-105 net::ERR_NAME_NOT_RESOLVED")
    qapp.processEvents()
    assert e.controller.current_item.widget_id == "slide2"
