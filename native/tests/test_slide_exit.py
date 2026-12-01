"""A slide's exits need to know when the item on screen ends; the player says so as `st-end` in the
render URL's FRAGMENT (server lib/slide-render.js EXIT_SCRIPT).

What has to hold here: the end is the controller's own timer as a moment, it is given only when the
controller is what ends the item (not a held solo item, not a follower, not a synced group), and it
rides in the FRAGMENT of the render URL (after a room panel's token), never the query.
"""
import types

import pytest

from screentinker_native.player.items import Item, slot_ms

QtCore = pytest.importorskip("PySide6.QtCore")


@pytest.fixture(scope="module")
def qapp():
    app = QtCore.QCoreApplication.instance() or QtCore.QCoreApplication([])
    yield app


def _w(i, dur=12):
    return {"id": i, "widget_id": "w%d" % i, "mime_type": "text/html", "filename": "W%d" % i, "duration_sec": dur}


def _controller():
    from screentinker_native.player.controller import PlaylistController
    return PlaylistController(on_item_changed=lambda it: None, on_playlist_empty=lambda: None)


def test_the_end_is_the_items_own_timer_when_the_playlist_rotates(qapp):
    c = _controller()
    c.update_playlist([_w(1, 12), _w(2, 7)])
    c.start()
    assert c.current_ends_at == c.item_started_at + 12_000
    c.next()
    assert c.current_ends_at == c.item_started_at + 7_000


def test_a_held_solo_widget_has_no_end(qapp):
    # The same page stays up (Surface.show reuses it): an element that had left would stay gone.
    c = _controller()
    c.update_playlist([_w(1)])
    c.start()
    assert c.current_ends_at == 0


def test_a_follower_or_a_synced_group_has_no_end(qapp):
    c = _controller()
    c.sync_driven = lambda: True
    c.update_playlist([_w(1), _w(2)])
    c.start()
    assert c.current_ends_at == 0


def test_a_clip_has_no_end(qapp):
    c = _controller()
    c.update_playlist([{"id": 1, "content_id": "c1", "mime_type": "image/png", "filename": "a.png", "duration_sec": 5},
                       _w(2)])
    c.start()
    assert c.current_ends_at == 0       # an image is not a page that could play exits


# --- engine: where the end goes ---------------------------------------------------------------

def _fake_engine():
    return types.SimpleNamespace(
        config=types.SimpleNamespace(server_url="http://srv", device_id="d"),
        wall=None, mode="single")


def _engine():
    from screentinker_native.player import engine
    return engine.PlaybackEngine


def test_the_end_rides_in_the_fragment_of_the_server_url(qapp):
    E = _engine()
    it = Item.parse({"widget_id": "w1", "widget_rev": 3, "widget_type": "slide"})
    assert E.item_dict(_fake_engine(), it)["source"] == "http://srv/api/widgets/w1/render?device=d&rev=3"
    assert E.item_dict(_fake_engine(), it, ends_at=1764600000000)["source"] == \
        "http://srv/api/widgets/w1/render?device=d&rev=3#st-end=1764600000000"
    room = Item.parse({"widget_id": "w1", "widget_rev": 3, "widget_panel": "tok"})
    assert E.item_dict(_fake_engine(), room, ends_at=5)["source"].endswith("#panel=tok&st-end=5")


def test_a_zone_slot_is_the_widgets_timer(qapp):
    it = Item.parse({"widget_id": "w1", "duration_sec": 9})
    assert slot_ms(it) == 9000
