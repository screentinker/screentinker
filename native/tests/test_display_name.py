"""QA hands4-1: the native player names what it plays, by the web player's previewItemName rules.

The Screens page card is labelled from the play_start's content_name; the native player sent
Item.filename, which is "unknown" for a widget, a slide or an emergency alert card.
"""
import types

from screentinker_native.logic import display_name as DN
from screentinker_native.player.items import Item


def test_item_name_rules():
    assert DN.item_name(Item.parse({"content_id": "c", "filename": "Welcome screen.jpg"})) == "Welcome screen.jpg"
    assert DN.item_name(Item.parse({"widget_id": "w", "widget_name": "Lobby weather", "widget_type": "weather"})) == "Lobby weather"
    assert DN.item_name(Item.parse({"widget_id": "w", "name": "Menu board"})) == "Menu board"
    assert DN.item_name(Item.parse({"widget_id": "w", "title": "Promo slide"})) == "Promo slide"
    assert DN.item_name(Item.parse({"widget_id": "w", "widget_type": "clock"})) == "clock"
    assert DN.item_name(Item.parse({})) == "content"        # never "unknown"
    assert DN.item_name(None) == ""


def test_emergency_alert_items_are_named_as_such():
    raised = {"widget_id": "a", "widget_type": "cap_alert", "interrupt": True,
              "widget_name": "Emergency alert: Emergency alert (dashboard)"}
    assert DN.item_name(Item.parse(raised)) == "Emergency alert: Emergency alert (dashboard)"
    assert DN.item_name(Item.parse(dict(raised, widget_name="Fire drill"))) == "Emergency alert: Fire drill"
    assert DN.item_name(Item.parse({"widget_id": "a", "widget_type": "cap_alert"})) == "Emergency alert"
    # QA pass 7: the alert's headline (alert_headline on the card) names it, else the widget_name.
    assert DN.item_name(Item.parse(dict(raised, alert_headline="Fire drill in progress"))) == "Emergency alert: Fire drill in progress"
    assert DN.item_name(Item.parse(dict(raised, alert_headline="  "))) == "Emergency alert: Emergency alert (dashboard)"
    assert DN.item_name(Item.parse(dict(raised, alert_headline=None))) == "Emergency alert: Emergency alert (dashboard)"
    assert DN.item_name({"widget_type": "clock", "widget_name": "Clock", "alert_headline": "x"}) == "Clock"


def test_never_a_stream_url():
    cam = {"content_id": "c", "filename": "rtsp://admin:pw@10.0.0.5/live", "mime_type": "application/x-rtsp",
           "remote_url": "rtsp://admin:pw@10.0.0.5/live"}
    name = DN.item_name(Item.parse(cam))
    assert "://" not in name and "pw" not in name
    assert DN.item_name(Item.parse(dict(cam, widget_name="Door camera"))) == "Door camera"


def test_layout_name():
    assert DN.layout_name({"name": "L-Bar"}) == "L-Bar"
    assert DN.layout_name({"name": ""}) == "Multi-zone layout"
    assert DN.layout_name(None) == "Multi-zone layout"


def _app():
    from screentinker_native.app import App
    sent = []
    app = types.SimpleNamespace(
        config=types.SimpleNamespace(device_id="d1"),
        link=types.SimpleNamespace(connected=True),
        audience=types.SimpleNamespace(set_item=lambda *a: None),
        emit=lambda ev, p: sent.append((ev, p)),
        _offline_open=None)
    return App, app, sent


def test_play_start_names_widgets_and_alerts():
    App, app, sent = _app()
    App.play_event(app, "play_start", Item.parse({"widget_id": "a", "widget_type": "cap_alert",
                                                   "widget_name": "Fire drill"}), False)
    App.play_event(app, "play_start", Item.parse({"widget_id": "w", "widget_name": "Lobby weather"}), False)
    names = [p["content_name"] for ev, p in sent if ev == "device:play-event"]
    assert names == ["Emergency alert: Fire drill", "Lobby weather"]


def test_offline_play_keeps_the_name():
    App, app, sent = _app()
    app.link.connected = False
    App.play_event(app, "play_start", Item.parse({"widget_id": "w", "widget_name": "Lobby weather"}), False)
    assert app._offline_open[1] == "Lobby weather"


def test_announce_zones_names_the_layout():
    from screentinker_native.player.engine import PlaybackEngine
    sent = []
    eng = types.SimpleNamespace(config=types.SimpleNamespace(device_id="d1"),
                                app=types.SimpleNamespace(emit=lambda ev, p: sent.append((ev, p))))
    PlaybackEngine.announce_zones(eng, {"name": "L-Bar", "zones": []})
    assert eng.zones_label == "L-Bar"
    assert sent == [("device:playback-state", {"device_id": "d1", "current_content_id": "",
                                                "content_name": "L-Bar", "position_sec": 0})]
    PlaybackEngine.announce_zones(eng, None)
    assert sent[-1][1]["content_name"] == "Multi-zone layout"


def test_status_screen_reads_the_layout_name_and_item_names():
    from screentinker_native.app import App
    item = Item.parse({"widget_id": "w", "widget_name": "Lobby weather"})

    def fake(mode="single", label=None):
        cfg = types.SimpleNamespace(server_url="http://s", is_paired=True, get=lambda k, d=None: d)
        ctl = types.SimpleNamespace(current_item=item, has_content_on_screen=True)
        return types.SimpleNamespace(config=cfg, link=types.SimpleNamespace(connected=True), _last_status=("registered", True),
                                     engine=types.SimpleNamespace(mode=mode, controller=ctl, zones_label=label), blanked=False,
                                     last_problem=types.SimpleNamespace(last=None))
    assert App.status_panel_snapshot(fake())["playing"] == "Lobby weather"
    assert App.status_panel_snapshot(fake(mode="zones", label="L-Bar"))["playing"] == "L-Bar"
