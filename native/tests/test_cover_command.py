"""cover_start / cover_end on the local control API: another app on the PC covers the player's screen.

A price checker's own app shows a full-screen "price check" card over the player for a few seconds
whenever a shopper scans an item. The player could not know, so the ad underneath was logged as fully
played and the card not at all. Now the app says so; the player cuts the ad short at the moment the
card went up, logs the card as a 'cover' row, and carries on when it is gone."""
import json

import pytest

from screentinker_native.logic import cover_command as CC

NOW = 1_800_000_000_000


# ---------------------------------------------------------------------------- parsing (no Qt)
def test_parse_bounds_every_field():
    c = CC.parse("cover_start", {"name": " Price\ncard ", "ref": "5012345678900", "at": NOW - 300,
                                 "max_sec": "12", "after": "REPLAY"}, NOW)
    assert c == {"type": "cover_start", "at": NOW - 300, "after": "replay", "name": "Price card",
                 "ref": "5012345678900", "max_sec": 12}
    d = CC.parse("cover_start", None, NOW)
    assert d["name"] == "Cover" and d["ref"] is None and d["at"] == NOW
    assert d["max_sec"] == CC.DEFAULT_MAX_SEC and d["after"] is None
    assert len(CC.parse("cover_start", {"name": "x" * 999}, NOW)["name"]) == CC.MAX_TEXT
    assert CC.parse("cover_start", {"max_sec": 10 ** 9}, NOW)["max_sec"] == CC.MAX_COVER_SEC
    assert CC.parse("cover_start", {"max_sec": -1}, NOW)["max_sec"] == CC.DEFAULT_MAX_SEC
    assert CC.parse("cover_start", {"name": {"a": 1}, "after": "sideways"}, NOW)["name"] == "Cover"
    assert CC.parse("cover_end", {"after": "sideways"}, NOW)["after"] is None
    assert "name" not in CC.parse("cover_end", {}, NOW)


@pytest.mark.parametrize("at,want", [
    (NOW - 1000, NOW - 1000),                     # a moment ago: kept
    (NOW + 3000, NOW),                            # a little ahead (clock skew): now, never the future
    (NOW - CC.MAX_AGO_MS - 1, NOW),               # too far back: a wrong clock, ignored
    (NOW + CC.MAX_AHEAD_MS + 1, NOW),
    ("abc", NOW), (True, NOW), (None, NOW), (float("inf"), NOW),
])
def test_moment(at, want):
    assert CC.moment(at, NOW) == want


# ---------------------------------------------------------------------------- the door (no Qt)
class _DoorApp:
    def __init__(self):
        self.ui = []
        self.remote = []
        self.dispatched = []

    def trigger_show(self, t):
        pass

    def trigger_hide(self):
        pass

    def on_ui(self, fn):
        self.ui.append(fn)

    def log_remote(self, *a):
        self.remote.append(a)

    def dispatch_command(self, typ, p, source=None):
        self.dispatched.append(typ)


def _door():
    from screentinker_native.net.triggers import TriggerManager
    app = _DoorApp()
    m = TriggerManager(app)
    m.api_enabled, m.api_secret = True, "s" * 24
    return m, app


def _post(m, body, secret="s" * 24):
    return m._local_api("POST", "/api/command", {}, {"authorization": "Bearer " + secret}, json.dumps(body), "127.0.0.1")


def test_cover_commands_are_their_own_list_outside_the_kotlin_allowlist():
    from screentinker_native.net.triggers import LOCAL_API_COMMANDS, LOCAL_API_PLAY_COMMANDS
    assert LOCAL_API_PLAY_COMMANDS == ["cover_start", "cover_end"]
    assert not set(LOCAL_API_PLAY_COMMANDS) & set(LOCAL_API_COMMANDS)


def test_the_door_answers_at_once_and_queues_the_cover_with_its_moment():
    m, app = _door()
    status, body, after = _post(m, {"type": "cover_start", "name": "Price card", "ref": "501"})
    assert status == 200 and body == {"ok": True, "type": "cover_start"}
    assert app.ui == [] and app.remote == [], "nothing runs, and nothing is logged remotely, before the reply"
    after()
    assert len(app.ui) == 1 and app.dispatched == [], "a cover is not a device command"


def test_the_door_still_wants_the_secret_and_the_switch():
    m, app = _door()
    assert _post(m, {"type": "cover_start"}, secret="wrong" * 5)[0] == 401
    m.api_enabled = False
    assert _post(m, {"type": "cover_start"})[0] == 404
    m.api_enabled = True
    assert _post(m, {"type": "shell"})[0] == 403


def _raw(m, body, query=None, ip="127.0.0.1"):
    return m._local_api("POST", "/api/command", query or {}, {"authorization": "Bearer " + "s" * 24}, body, ip)


@pytest.mark.parametrize("body", ['["cover_start"]', '"cover_start"', "42", "null", "{not json"])
def test_a_body_that_is_not_an_object_is_a_clean_400_never_a_500(body):
    m, app = _door()
    status, out, after = _raw(m, body)
    assert status == 400 and out["error"] == "type required" and after is None
    assert app.ui == []


def test_a_non_object_body_with_the_type_in_the_query_still_runs_safely():
    m, app = _door()
    status, out, after = _raw(m, '["junk"]', query={"type": "cover_start"})
    assert status == 200 and out["type"] == "cover_start"
    after()                                       # queued with an empty payload; parse() fills the defaults
    assert len(app.ui) == 1


def test_cover_commands_share_the_local_api_rate_limit():
    m, app = _door()
    codes = [_post(m, {"type": "cover_start", "name": "x"})[0] for _ in range(20)]
    assert codes[0] == 200 and 429 in codes, codes
    assert _post(m, {"type": "set_volume", "level": 1})[0] == 429, "and they spend the same budget as room control"


# ---------------------------------------------------------------------------- the session (Qt)
QtCore = pytest.importorskip("PySide6.QtCore")


@pytest.fixture(scope="module")
def qapp():
    app = QtCore.QCoreApplication.instance() or QtCore.QCoreApplication([])
    yield app


def _w(i, dur=10):
    return {"id": i, "widget_id": "w%d" % i, "mime_type": "text/html", "filename": "W%d" % i, "duration_sec": dur}


def _session(qapp, now=lambda: NOW):
    from screentinker_native.player.controller import PlaylistController
    from screentinker_native.player.cover import LocalCover
    log, rows = [], []

    def on_log(event, item, completed, at_ms=None):
        log.append((event, item.widget_id, completed, at_ms))
    c = PlaylistController(on_item_changed=lambda it: None, on_playlist_empty=lambda: None, on_play_log=on_log)
    c.update_playlist([_w(1), _w(2)])
    c.start()

    def overlay_play(event, trigger_type, name, **k):
        rows.append((event, trigger_type, name, k.get("overlay_id"), k.get("completed", True), k.get("at_ms")))
    return c, LocalCover(lambda: c, overlay_play, now_ms=now), log, rows


def test_cover_start_cuts_the_ad_short_at_at_and_opens_a_cover_row(qapp):
    c, cov, log, rows = _session(qapp)
    assert cov.command("cover_start", {"name": "Price card", "ref": "501", "at": NOW - 250}) == "started"
    assert log[-1] == ("play_end", "w1", False, NOW - 250)
    assert rows == [("play_start", "cover", "Price card", "501", True, NOW - 250)]
    assert c.covered and cov.timer.isActive()
    assert cov.status() == {"name": "Price card", "ref": "501", "since": NOW - 250}


def test_cover_end_closes_the_row_and_the_loop_moves_on(qapp):
    c, cov, log, rows = _session(qapp)
    cov.command("cover_start", {"name": "Price card", "at": NOW - 6000})
    assert cov.command("cover_end", {}) == "ended"
    assert rows[-1] == ("play_end", "cover", "Price card", None, True, NOW)
    assert log[-1][:3] == ("play_start", "w2", False)
    assert not c.covered and not cov.timer.isActive() and cov.status() is None
    assert cov.command("cover_end", {}) == "not_covered"


def test_after_replay_shows_the_covered_ad_again(qapp):
    c, cov, log, rows = _session(qapp)
    cov.command("cover_start", {"after": "replay"})
    cov.command("cover_end", {})
    assert log[-1][:3] == ("play_start", "w1", False)


def test_a_new_scan_while_covered_is_a_new_cover_row_the_same_one_only_extends(qapp):
    c, cov, log, rows = _session(qapp)
    cov.command("cover_start", {"name": "Price card", "ref": "501", "at": NOW - 4000})
    assert cov.command("cover_start", {"name": "Price card", "ref": "501", "max_sec": 9}) == "extended"
    assert len(rows) == 1
    assert cov.command("cover_start", {"name": "Price card", "ref": "777", "at": NOW - 1000}) == "replaced"
    assert rows[-2:] == [("play_end", "cover", "Price card", "501", True, NOW - 1000),
                         ("play_start", "cover", "Price card", "777", True, NOW - 1000)]
    assert [e for e in log if e[0] == "play_end"] == [("play_end", "w1", False, NOW - 4000)], "the ad is closed once"


def test_no_cover_end_ends_the_cover_by_itself_marked_not_completed(qapp):
    c, cov, log, rows = _session(qapp)
    cov.command("cover_start", {"name": "Price card", "max_sec": 1})
    cov._expired()
    assert rows[-1][0] == "play_end" and rows[-1][4] is False
    assert not c.covered and log[-1][:2] == ("play_start", "w2")


def test_a_trigger_over_a_cover_keeps_the_screen_covered_until_both_are_gone(qapp):
    c, cov, log, rows = _session(qapp)
    cov.command("cover_start", {})
    c.begin_cover("trigger")
    cov.command("cover_end", {})
    assert c.covered, "the trigger still covers it"
    c.end_cover("trigger")
    assert not c.covered and log[-1][:2] == ("play_start", "w2")
