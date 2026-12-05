"""Preload the next item (logic/preload.py, docs/player-preload.md) on the native player.

The rule above all: a screen nobody touched behaves as before. Absent is Standard, Standard here is
"nothing ahead", and a weak device ignores a chosen stage. Then the pieces the engine and QML use:
the hold fragment for a slide built ahead, the controller's peek at the next item, and the QML that
prepares it in the back slot and reveals it on show."""
import pathlib

import pytest

from screentinker_native.logic import preload as P

QML = pathlib.Path(__file__).resolve().parents[1] / "screentinker_native" / "ui" / "qml"


def test_the_three_stages_parse_and_anything_else_is_standard():
    assert P.parse("off") == P.OFF and P.parse("images") == P.IMAGES and P.parse("all") == P.ALL
    for v in (None, "", "OFF", "video", True, 1, {}):
        assert P.parse(v) == P.STANDARD, v


def test_a_payload_without_the_field_is_standard_never_off():
    assert P.from_payload({"orientation": "landscape"}) == P.STANDARD
    assert P.from_payload({"preload_mode": None}) == P.STANDARD
    assert P.from_payload(None) == P.STANDARD
    assert P.from_payload({"preload_mode": "all"}) == P.ALL


def test_standard_is_what_this_player_did_before_nothing_ahead():
    assert P.effective(P.STANDARD, False) == P.OFF
    assert P.effective(P.STANDARD, True) == P.OFF


def test_a_chosen_stage_holds_except_on_a_weak_device():
    assert P.effective(P.IMAGES, False) == P.IMAGES
    assert P.effective(P.ALL, False) == P.ALL
    assert P.effective(P.OFF, False) == P.OFF
    assert P.effective(P.IMAGES, True) == P.OFF
    assert P.effective(P.ALL, True) == P.OFF


def test_weak_means_under_2_gb_and_unknown_is_not_weak():
    assert P.is_low_ram(1850)          # a 2 GB Pi 4 reports a little less
    assert P.is_low_ram(900)
    assert not P.is_low_ram(2048)
    assert not P.is_low_ram(3800)
    for unknown in (None, 0, "x"):
        assert not P.is_low_ram(unknown)


def test_images_warm_on_both_chosen_stages_video_only_on_all():
    assert not P.warms_images(P.OFF)
    assert P.warms_images(P.IMAGES) and P.warms_images(P.ALL)
    assert not P.warms_video(P.IMAGES) and P.warms_video(P.ALL)


def test_the_hold_fragment_keeps_the_panel_and_drops_any_end():
    base = "https://s/api/widgets/w1/render?d=&rev=3"
    assert P.hold_fragment(base, False) == base + "#st-hold"
    assert P.hold_fragment(base, True) == base + "#st-hold=media"
    assert P.hold_fragment(base + "#panel=p", False) == base + "#panel=p&st-hold"
    assert P.hold_fragment(base + "#panel=p&st-end=1764600000000", True) == base + "#panel=p&st-hold=media"
    assert P.hold_fragment(base + "#st-hold", True) == base + "#st-hold=media", "never two hold flags"


# ---------------------------------------------------------------- controller.peek_next

QtCore = pytest.importorskip("PySide6.QtCore")


@pytest.fixture(scope="module")
def qapp():
    app = QtCore.QCoreApplication.instance() or QtCore.QCoreApplication([])
    yield app


def _w(i):
    return {"id": i, "widget_id": "w%d" % i, "widget_type": "slide", "mime_type": "text/html", "filename": "W%d" % i, "duration_sec": 5}


def _controller():
    from screentinker_native.player.controller import PlaylistController
    return PlaylistController(on_item_changed=lambda it: None, on_playlist_empty=lambda: None)


def test_peek_next_names_the_next_item_in_sequential_order_and_consumes_nothing(qapp):
    c = _controller()
    c.update_playlist([_w(1), _w(2), _w(3)])
    c.start()
    assert c.current_item.widget_id == "w1"
    assert c.peek_next().widget_id == "w2"
    assert c.peek_next().widget_id == "w2", "asking twice changes nothing"
    assert c.current_item.widget_id == "w1"
    c.next()
    assert c.current_item.widget_id == "w2", "the peeked item is the one that plays"
    assert c.peek_next().widget_id == "w3"


def test_peek_next_says_nothing_for_shuffle_a_single_item_or_a_hold(qapp):
    c = _controller()
    c.update_playlist([_w(1)])
    c.start()
    assert c.peek_next() is None, "a one-item playlist has no next item"
    c = _controller()
    c.update_playlist([_w(1), _w(2)], order="shuffle")
    c.start()
    assert c.peek_next() is None, "a shuffle bag must not be drawn from"


# ---------------------------------------------------------------- QML


def test_surface_prepares_in_the_back_slot_unseen_and_adopts_on_show():
    src = (QML / "Surface.qml").read_text(encoding="utf-8")
    assert "function prepare(item)" in src
    assert "b.opacity = 0" in src, "laid out at full size, not drawn"
    assert 'b.prepKey === prepKeyOf(item)' in src
    assert 'b.runJs("window.__stGo&&window.__stGo(" + endOf(item.source) + ")")' in src, "a held slide starts on show"
    assert 'b.pauseMedia(false)' in src, "a clip held on its first frame resumes on show"
    # A prepared slot reports nothing until it is the item on screen: no ready, and a failure only drops it.
    assert src.count('onReady: { if (prepKey !== "") return;') == 2
    assert src.count('onFailed: function(msg) { if (prepKey !== "") { prepKey = ""; unload(); visible = false; return }') == 2


def test_slot_holds_a_prepared_clip_on_its_first_frame():
    src = (QML / "Slot.qml").read_text(encoding="utf-8")
    assert 'property string prepKey: ""' in src
    assert 'if (slot.prepKey !== "" && !player.heldAtFirst) { player.heldAtFirst = true; player.pause() }' in src


def test_main_qml_routes_prepare_item():
    src = (QML / "Main.qml").read_text(encoding="utf-8")
    assert "function onPrepareItem(sid, item)" in src


def test_the_reported_stage_is_off_wherever_the_engine_never_prepares():
    """device_info.preload_effective (engine.preload_reported): what the dashboard compares with the
    chosen stage. A wall, a synced group, zones and a follower prepare nothing, so they report off."""
    from types import SimpleNamespace
    from screentinker_native.player.engine import PlaybackEngine

    def eng(stage, **kw):
        e = SimpleNamespace(preload_stage=stage, _low_ram=False, mode="single", wall=None, group_id=None,
                            controller=SimpleNamespace(wall_follower=False))
        for k, v in kw.items():
            setattr(e, k, v)
        e._preload_effective = lambda: PlaybackEngine._preload_effective(e)
        return PlaybackEngine.preload_reported(e)

    assert eng(P.STANDARD) == P.OFF
    assert eng(P.IMAGES) == P.IMAGES and eng(P.ALL) == P.ALL
    assert eng(P.ALL, _low_ram=True) == P.OFF
    assert eng(P.ALL, mode="zones") == P.OFF
    assert eng(P.ALL, wall={"rows": 2}) == P.OFF
    assert eng(P.ALL, group_id="g1") == P.OFF
    assert eng(P.ALL, controller=SimpleNamespace(wall_follower=True)) == P.OFF
