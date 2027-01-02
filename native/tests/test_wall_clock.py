"""A wall played as one TV: the finer clock, and which part of the canvas a screen shows."""
import random

from screentinker_native.logic import wall_zones as wz
from screentinker_native.logic.wall_clock import WallClock


def test_finds_the_server_through_a_jittery_wifi():
    rnd, c, now, true = random.Random(4), WallClock(), 1000.0, 1_798_000_000_000.25
    for _ in range(60):
        up, down = 3 + rnd.expovariate(1 / 6), 3 + rnd.expovariate(1 / 6)
        sent = now
        c.ingest(sent, sent + up + down, int(true + sent + up))      # the server answers in whole ms
        now += 1000
    assert abs(c.at(0) - true) < 3


def test_junk_and_stalled_answers_change_nothing():
    c = WallClock()
    assert c.at(5) is None
    assert not c.ingest(None, 5, 9) and not c.ingest(10, 5, 9) and not c.ingest(0, 2500, 9) and not c.ingest(0, 5, "x")
    assert c.at(5) is None


def test_eases_onto_a_small_change_and_jumps_on_a_big_one():
    c = WallClock()
    c.ingest(0, 2, 1_000_001)
    was = c.off
    c.ingest(40_000, 40_002, 1_040_001 + 10)
    assert c.off == was + 1
    c.ingest(90_000, 90_002, 1_090_001 + 5000)
    assert c.off == was + 5000


def wall(**k):
    return dict({"slide_sync": 1, "canvas_layout": True, "player_rect": {"x": 0, "y": 0, "w": 3840, "h": 1080},
                 "screen_rect": {"x": 1920, "y": 0, "w": 1920, "h": 1080}}, **k)


Z = {"id": "wall-canvas", "x_percent": 0, "y_percent": 0, "width_percent": 100, "height_percent": 100}


def test_one_zone_is_a_wall_layout_only_when_it_plays_as_one_tv():
    assert wz.active(wall(), [Z]) and not wz.active(wall(slide_sync=0), [Z]) and not wz.active(wall(), [])
    assert not wz.one_canvas(None) and not wz.one_canvas({"slide_sync": 1})


def test_slice():
    assert wz.zone_slice(Z, wall()) == (0.5, 0, 0.5, 1)
    assert wz.zone_slice(Z, wall(screen_rect={"x": 9000, "y": 0, "w": 10, "h": 10})) is None
