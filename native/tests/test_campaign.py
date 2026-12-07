"""3.0 campaigns (logic/campaign.py, player/campaign.py, docs/layouts-and-campaigns.md part 3).

The pure half mirrors Android's CampaignTest.kt case by case (parse order and durations, clamping,
nothing playable -> None, the next allowed step wrapping, keep-stage rules, every item listed for
downloads). The engine half drives the real PlaybackEngine with the recording fakes of
test_wall_zones.py: no display, no QML, no media is ever opened (silent).
"""
import copy
import os

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest

from screentinker_native.logic import campaign as C

from test_wall_zones import FakeApp  # noqa: E402  (shared recording fakes)


def zone(zid, x, w):
    return {"id": zid, "name": zid, "x_percent": x, "y_percent": 0, "width_percent": w, "height_percent": 100}


def item(cid, dur=10, file_url=None, mime="image/jpeg"):
    o = {"content_id": cid, "filename": cid + ".jpg", "mime_type": mime, "duration_sec": dur}
    if file_url is not None:
        o["file_url"] = file_url
    return o


def payload(file_url=None):
    layout_a = {"id": "LA", "name": "Layout A", "zones": [zone("main", 0, 70), zone("side", 70, 30)]}
    layout_b = {"id": "LB", "name": "Layout B", "zones": [zone("top", 0, 100)]}
    steps = [
        {"type": "layout", "layout_id": "LA", "duration_sec": 30, "layout": layout_a,
         "zones": {"main": [item("m1", 8, file_url), item("m2", 8)], "side": [item("s1")]}},
        {"type": "item", "item": item("video", 15)},
        {"type": "layout", "layout_id": "LB", "duration_sec": 20, "layout": layout_b,
         "schedules": [{"days": [1], "start": "09:00", "end": "17:00"}],
         "zones": {"top": [item("t1")]}},
    ]
    return {"assignments": [], "campaign": {"v": 1, "steps": steps}}


# ---------------------------------------------------------------------------------- pure (CampaignTest)
def test_parses_layouts_and_full_screen_items_in_order_with_durations():
    c = C.parse(payload())
    assert len(c.steps) == 3
    a = c.steps[0]
    assert isinstance(a, C.LayoutStep)
    assert a.layout_id == "LA" and a.layout_name == "Layout A"
    assert a.duration_ms == 30_000
    assert len(a.zone_items["main"]) == 2
    v = c.steps[1]
    assert isinstance(v, C.ItemStep)
    assert v.item["content_id"] == "video" and v.duration_ms == 15_000
    b = c.steps[2]
    assert "schedules" in b.gate, "a layout step keeps its own gates"


def test_no_campaign_a_null_one_or_nothing_playable_is_none_so_the_fallback_plays():
    assert C.parse({"assignments": []}) is None
    assert C.parse({"campaign": None}) is None
    assert C.parse(None) is None
    assert C.parse({"campaign": {"steps": "nope"}}) is None
    junk = {"campaign": {"steps": [
        {"type": "layout"},                                                  # no layout
        {"type": "layout", "layout": {"zones": []}},                         # no zones
        {"type": "layout", "empty": True, "layout": {"zones": [zone("z", 0, 100)]}},
        {"type": "item"},                                                    # no item
        {"type": "teleport", "item": item("x")},                             # unknown type
        "not an object",
    ]}}
    assert C.parse(junk) is None


def test_durations_are_clamped_so_a_zero_or_absurd_value_never_spins_or_stalls_the_loop():
    c = C.parse({"campaign": {"steps": [
        {"type": "item", "item": item("a", 0)},
        {"type": "item", "item": item("b", 999_999)},
        {"type": "item", "item": dict(item("c"), duration_sec=None)},
        {"type": "layout", "duration_sec": "junk", "layout": {"id": "L", "zones": [zone("z", 0, 100)]},
         "zones": {"z": [item("z1")]}},
    ]}})
    assert [s.duration_ms for s in c.steps] == [1000, 43_200_000, 10_000, 10_000]


def test_a_layout_step_hands_the_zone_engine_every_zone_item_with_its_zone_id():
    a = C.parse(payload()).steps[0]
    arr = a.assignments()
    assert len(arr) == 3
    assert arr[0]["zone_id"] == "main"
    assert arr[1]["content_id"] == "m2"
    assert arr[2]["zone_id"] == "side"
    assert "zone_id" not in a.zone_items["main"][0], "a copy: rendering never mutates the parsed step"


def test_the_signature_ignores_signed_file_urls_so_a_refresh_does_not_restart_the_campaign():
    one = C.parse(payload("https://bucket/x?sig=1")).sig
    two = C.parse(payload("https://bucket/x?sig=2")).sig
    assert one == two
    p = payload()
    p["campaign"]["steps"][0]["_ds"] = {"temp": 21}
    assert C.parse(p).sig == one, "a data-source bag is volatile too"
    changed = payload()
    changed["campaign"]["steps"][0]["duration_sec"] = 31
    assert C.parse(changed).sig != one


def test_the_next_step_skips_what_may_not_play_now_and_wraps_and_says_when_nothing_may():
    steps = C.parse(payload()).steps
    assert C.next_allowed(steps, 0, lambda s: True) == 0
    assert C.next_allowed(steps, 3, lambda s: True) == 0                      # wraps: loop
    assert C.next_allowed(steps, 2, lambda s: not isinstance(s, C.LayoutStep)) == 1
    assert C.next_allowed(steps, 1, lambda s: isinstance(s, C.LayoutStep) and s.layout_id == "LB") == 2
    assert C.next_allowed(steps, 0, lambda s: False) == -1
    assert C.next_allowed([], 0, lambda s: True) == -1


def test_step_gates_use_the_item_gate_and_an_empty_layout_never_plays():
    steps = C.parse(payload()).steps
    seen = []
    assert C.step_allowed(steps[2], lambda g: seen.append(g) or False) is False
    assert seen == [steps[2].gate], "a layout step is gated on the step itself"
    assert C.step_allowed(steps[1], lambda g: g is steps[1].item) is True, "an item step on its item"
    assert C.step_allowed(steps[0], lambda g: 1 / 0) is True, "a gate that cannot be evaluated fails open"
    bare = C.LayoutStep("L", "", [zone("z", 0, 100)], {}, 1000, {})
    assert C.step_allowed(bare, lambda g: True) is False


def test_the_download_sweep_sees_every_campaign_item():
    ids = {a["content_id"] for a in C.items(C.parse(payload()))}
    assert ids == {"m1", "m2", "s1", "video", "t1"}
    assert C.items(None) == []


def test_1094_a_repeated_layout_keeps_the_stage_anything_else_redraws_it():
    c = C.parse(payload())
    a, b = c.steps[0], c.steps[2]
    assert C.keeps_stage(a.stage_sig, a), "a single-step campaign: the zones keep running"
    again = C.parse(payload()).steps[0]
    assert C.keeps_stage(a.stage_sig, again), "an identical copy keeps it too"
    assert not C.keeps_stage(a.stage_sig, b)
    assert not C.keeps_stage(a.stage_sig, c.steps[1])
    assert not C.keeps_stage(None, a)
    p = payload()
    p["campaign"]["steps"][0]["zones"]["side"] = [item("s2")]
    assert not C.keeps_stage(a.stage_sig, C.parse(p).steps[0]), "same layout, other items: a fresh stage"


def test_a_full_screen_step_is_drawn_as_one_zone_covering_the_screen():
    z = C.full_screen_zone()
    assert z["id"] == C.FULL_ZONE_ID and z["width_percent"] == 100 and z["height_percent"] == 100
    assert z["fit_mode"] == "contain"
    src = item("v")
    a = C.full_screen_assignment(src)
    assert a["zone_id"] == C.FULL_ZONE_ID and "zone_id" not in src


def test_a_clip_safety_net_is_long():
    assert C.clip_safety_ms(10_000) == 300_000
    assert C.clip_safety_ms(200_000) == 600_000


# ---------------------------------------------------------------------------------- engine
class CampaignApp(FakeApp):
    def __init__(self, tmp):
        super().__init__(tmp)
        self.status = None
        self.plays = []          # (content_id, zone_id, layout_id)
        self.layouts = []        # layout ids
        self.single_plays = []

    def show_status(self, title, detail=""):
        self.status = title

    def hide_status(self):
        self.status = None

    def play_event(self, event, it, completed):
        self.single_plays.append((event, it.content_id))

    def campaign_play_start(self, it, zone_id, layout_id):
        self.plays.append((it.content_id, zone_id, layout_id))

    def layout_start(self, layout_id, name, duration_sec):
        self.layouts.append(layout_id)


def _settle():
    from PySide6.QtCore import QCoreApplication
    QCoreApplication.processEvents()


@pytest.fixture
def eng(tmp_path):
    pytest.importorskip("PySide6.QtCore")
    from PySide6.QtCore import QCoreApplication
    QCoreApplication.instance() or QCoreApplication([])
    from screentinker_native.player.engine import PlaybackEngine
    app = CampaignApp(tmp_path)
    for cid in ("m1", "m2", "s1", "video", "t1", "F1", "F2", "fallback", "std"):
        app.cache.files[cid] = str(tmp_path / (cid + ".bin"))
    e = PlaybackEngine(app)
    e.kiosk_config = lambda it: None
    yield e, app
    e.stop_all()


def _shows(app):
    return [(a[1], a[2].get("source", "").rsplit("/", 1)[-1]) for a in app.stage.take() if a[0] == "show"]


def _mp4(cid, dur=10):
    return item(cid, dur, mime="video/mp4")


def test_engine_plays_the_steps_in_order_logs_them_and_loops(eng):
    e, app = eng
    p = payload()
    p["campaign"]["steps"][2].pop("schedules")              # every step may play
    p["assignments"] = [dict(item("fallback"), id=1)]
    e.on_payload(p)
    _settle()
    cp = e.campaign_player
    assert cp.active and cp.index == 0 and e.mode == "zones"
    assert sorted(_shows(app)) == [("zone:main", "m1.bin"), ("zone:side", "s1.bin")]
    assert app.layouts == ["LA"]
    assert sorted(app.plays) == [("m1", "main", "LA"), ("s1", "side", "LA")]
    assert not e.controller.is_running, "the single-item engine stands down"
    assert ("fallback", "") not in [(a[0], "") for a in app.single_plays]
    # every campaign item is downloaded and kept (the prune list), not only the fallback
    want = {w[0] for w in app.downloads[-1]}
    assert {"m1", "m2", "s1", "video", "t1", "fallback"} <= want
    assert app.config.get("cached_payload") is p, "cached for an offline cold start"

    app.plays.clear()
    cp._on_timer()                                          # the layout's 30 s ran out
    _settle()
    assert cp.index == 1
    assert _shows(app) == [("zone:" + C.FULL_ZONE_ID, "video.bin")]
    assert app.plays == [("video", None, None)], "a full-screen step is logged like any item"
    assert cp.timer.interval() == 15_000

    cp._on_timer()
    _settle()
    assert cp.index == 2 and app.layouts == ["LA", "LB"]
    assert _shows(app) == [("zone:top", "t1.bin")]
    cp._on_timer()
    _settle()
    assert cp.index == 0, "the steps loop"


def test_engine_skips_a_step_that_may_not_play_and_idles_when_none_may(eng):
    e, app = eng
    p = payload()
    p["campaign"]["steps"][0]["enabled"] = 0                # the operator switched layout A off
    p["campaign"]["steps"][2]["enabled"] = 0
    e.on_payload(p)
    _settle()
    assert e.campaign_player.index == 1, "skipped to the full-screen item"
    p2 = copy.deepcopy(p)
    p2["campaign"]["steps"][1]["item"]["enabled"] = 0
    e.on_payload(p2)
    _settle()
    cp = e.campaign_player
    assert cp.active and cp.index == -1
    assert app.status == "Nothing scheduled right now"
    assert e.zone_runners == {}
    assert cp.timer.interval() == C.NOTHING_RECHECK_MS, "and it looks again in 30 s"


def test_engine_idles_on_the_standby_image_when_it_has_one(eng):
    e, app = eng
    p = payload()
    for s in p["campaign"]["steps"]:
        (s.get("item") or s)["enabled"] = 0
    p["default_content"] = {"content_id": "std", "mime_type": "image/png", "filename": "std.png"}
    e.on_payload(p)
    _settle()
    assert e.campaign_player.index == -1
    assert _shows(app) == [("zone:" + C.FULL_ZONE_ID, "std.bin")]
    assert app.plays == [] and app.layouts == []


def test_1094_engine_keeps_the_running_zones_of_a_repeated_layout(eng):
    e, app = eng
    p = {"assignments": [], "campaign": {"v": 1, "steps": [payload()["campaign"]["steps"][0]]}}
    e.on_payload(p)
    _settle()
    runners = dict(e.zone_runners)
    main = runners["main"]
    main.advance()                                          # the main zone moved on to m2
    _settle()
    app.stage.take()
    e.campaign_player._on_timer()                           # the step's 30 s ran out: same step again
    _settle()
    assert e.zone_runners == runners and e.zone_runners["main"] is main
    assert main.index == 1, "the zone carries on through its own loop"
    assert _shows(app) == [], "nothing redrawn"
    assert app.layouts == ["LA", "LA"], "but the layout is logged again"
    assert e.campaign_player.timer.interval() == 30_000


def test_engine_same_campaign_again_is_a_no_op_and_a_changed_one_restarts(eng):
    e, app = eng
    e.on_payload(payload("https://b/x?sig=1"))
    _settle()
    e.campaign_player._on_timer()                           # on step 1
    _settle()
    app.stage.take()
    e.on_payload(payload("https://b/x?sig=2"))              # a refresh: only the signed URL changed
    _settle()
    assert e.campaign_player.index == 1 and _shows(app) == []
    changed = payload()
    changed["campaign"]["steps"][0]["duration_sec"] = 31
    e.on_payload(changed)
    _settle()
    assert e.campaign_player.index == 0, "a changed campaign starts again at its first step"
    assert e.campaign_player.timer.interval() == 31_000


def test_engine_a_payload_without_campaign_stops_it_and_plays_the_assignments(eng):
    e, app = eng
    e.on_payload(payload())
    _settle()
    app.stage.take()
    e.on_payload({"assignments": [dict(item("fallback"), id=1)]})
    _settle()
    assert not e.campaign_player.active
    assert e.mode == "single" and e.zone_runners == {}
    assert e.controller.is_running and e.playing
    assert ("main", "fallback.bin") in _shows(app)


def test_engine_a_wall_or_a_synced_group_plays_the_fallback(eng):
    e, app = eng
    p = payload()
    p["assignments"] = [dict(item("fallback"), id=1)]
    p["group_sync"] = {"group_id": "G1"}
    e.on_payload(p)
    _settle()
    assert not e.campaign_player.active


def test_engine_a_full_screen_clip_plays_to_its_end(eng):
    e, app = eng
    p = {"assignments": [], "campaign": {"v": 1, "steps": [
        {"type": "item", "item": _mp4("F1", 5)},
        {"type": "item", "item": item("F2", 7)},
    ]}}
    e.on_payload(p)
    _settle()
    shows = [a for a in app.stage.take() if a[0] == "show"]
    assert len(shows) == 1 and shows[0][2]["loop"] is False, "a lone clip in a campaign step does not loop"
    cp = e.campaign_player
    assert cp.timer.interval() == C.CLIP_SAFETY_MIN_MS, "the timer is only a safety net"
    tok = shows[0][2]["token"]
    e.on_slot_event("zone:" + C.FULL_ZONE_ID, "stale-token", "ended", "")
    _settle()
    assert cp.index == 0, "an ended from another mount is ignored"
    e.on_slot_event("zone:" + C.FULL_ZONE_ID, tok, "ended", "")
    assert cp.timer.isActive() and cp.timer.interval() == 0, "the end moves on at once"
    cp._on_timer()
    _settle()
    assert cp.index == 1
    assert cp.timer.interval() == 7_000, "an image step lasts its duration"


def test_engine_suspension_stops_the_campaign(eng):
    e, app = eng
    e.on_payload(payload())
    _settle()
    e.on_payload({"suspended": True, "message": "Suspended", "assignments": []})
    assert not e.campaign_player.active
    assert not e.campaign_player.timer.isActive()


def test_engine_cold_start_resumes_the_cached_campaign(eng, tmp_path):
    e, app = eng
    p = payload()
    e.on_payload(p)
    _settle()
    from screentinker_native.player.engine import PlaybackEngine
    e2 = PlaybackEngine(app)                                # a reboot, same state dir (config)
    e2.kiosk_config = lambda it: None
    try:
        assert e2.restore_cached() is True
        _settle()
        assert e2.campaign_player.active and e2.campaign_player.index == 0
    finally:
        e2.stop_all()
