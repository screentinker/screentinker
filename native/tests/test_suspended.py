"""A suspended screen (trial expired / over the plan's screen limit) stops, shows the card and KEEPS it.

Android logged 48k plays in a week from suspended screens: the card was hidden by the next item and
the playlist kept cycling. The native engine pins the same rules as every other player: nothing
plays or logs a play under the card, a reboot comes back on the card (not the cached playlist),
the suspended payload's assignments (the server's paused page for players that ignore the flag)
are never downloaded, cached or pruned against, and only a live non-suspended payload lifts it.
Silent: offscreen Qt, recording fakes, no media is ever opened.
"""
import os

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest

from test_wall_zones import FakeApp, VID_A  # noqa: E402  (shared recording fakes)

PAUSED = {"widget_id": "st-paused-card", "widget_type": "paused", "duration_sec": 3600}
SUSP = {"suspended": True, "reason": "device_limit", "message": "Device Limit Reached",
        "detail": "Upgrade your plan.", "assignments": [PAUSED]}
IMG = {"id": 9, "content_id": "IMG", "mime_type": "image/png", "duration_sec": 10, "filename": "a.png"}


class StatusApp(FakeApp):
    def __init__(self, tmp):
        super().__init__(tmp)
        self.status = None
        self.plays = []

    def show_status(self, title, detail=""):
        self.status = (title, detail)

    def hide_status(self):
        self.status = None

    def play_event(self, *a):
        self.plays.append(a)


def engine(app):
    pytest.importorskip("PySide6.QtCore")
    from PySide6.QtCore import QCoreApplication
    QCoreApplication.instance() or QCoreApplication([])
    from screentinker_native.player.engine import PlaybackEngine
    e = PlaybackEngine(app)
    e.kiosk_config = lambda it: None
    return e


@pytest.fixture
def setup(tmp_path):
    app = StatusApp(tmp_path)
    app.cache.files["IMG"] = str(tmp_path / "a.png")
    return engine(app), app


def test_suspended_payload_stops_and_shows_the_card_ignoring_its_assignments(setup):
    e, app = setup
    e.on_payload({"assignments": [IMG]})
    cached = app.config.get("cached_payload")
    downloads = len(app.downloads)
    app.stage.take()
    e.on_payload(SUSP)
    assert app.status == ("Device Limit Reached", "Upgrade your plan.")
    assert not e.playing
    assert not [x for x in app.stage.take() if x[0] == "show"], "the paused item is never rendered"
    assert len(app.downloads) == downloads, "no download or prune on a suspended payload"
    assert app.config.get("cached_payload") == cached, "the offline playlist copy is kept, not overwritten"
    assert app.config.get("suspended")["reason"] == "device_limit", "persisted for a reboot"


def test_nothing_plays_or_logs_a_play_under_the_card(setup):
    e, app = setup
    e.on_payload({"assignments": [IMG]})
    e.on_payload(SUSP)
    app.stage.take()
    app.plays.clear()   # the plays of the item that was on screen before the card are real
    e.on_download_result("IMG", True)
    e.wall = {"id": "W", "leader": False}
    e.on_wall_sync({"wall_id": "W", "current_index": 0})
    e._on_play_log("play_start", None, False)
    assert not [x for x in app.stage.take() if x[0] == "show"]
    assert app.plays == []
    assert app.status[0] == "Device Limit Reached"


def test_a_reboot_while_suspended_comes_back_on_the_card_not_the_cached_playlist(setup, tmp_path):
    e, app = setup
    e.on_payload({"assignments": [IMG]})
    e.on_payload(SUSP)
    # Power cycle: a new engine over the same saved config.
    app2 = StatusApp(tmp_path)
    app2.config.d = dict(app.config.d)
    app2.cache.files = dict(app.cache.files)
    e2 = engine(app2)
    assert e2.restore_cached() is False
    assert app2.status[0] == "Device Limit Reached"
    assert not e2.playing
    assert not [x for x in app2.stage.take() if x[0] == "show"], "the cached playlist did not play"
    # A cached payload handed in any other way does not lift it either.
    e2.on_payload(app2.config.get("cached_payload"), from_cache=True)
    assert not e2.playing and app2.config.get("suspended")


def test_a_normal_payload_lifts_the_suspension_and_plays(setup):
    e, app = setup
    e.on_payload(SUSP)
    app.stage.take()
    e.on_payload({"assignments": [IMG]})
    assert e.suspension is None and app.config.get("suspended") is None
    assert e.playing
    assert [x for x in app.stage.take() if x[0] == "show"], "playback resumed"


def test_declares_player_suspend_hold():
    from screentinker_native import capabilities
    assert "player.suspend_hold" in capabilities.CAPABILITIES_ALWAYS
