"""A wall played as one TV: the finer clock, and which part of the canvas a screen shows."""
import random
import sys

import pytest

from screentinker_native.logic import wall_zones as wz
from screentinker_native.logic.wall_clock import WallClock, mono_ms, unix_ms


def test_the_clocks_are_fine_enough():
    import time
    for read in (mono_ms, unix_ms):                  # time.monotonic() on Windows: 16 ms
        steps, last = [], read()
        while len(steps) < 20:
            t = read()
            if t != last:
                steps.append(t - last); last = t
        assert sorted(steps)[10] < 0.5, (read.__name__, steps)
    assert abs(unix_ms() - time.time() * 1000) < 50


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
    for i in range(12):
        c.ingest(i, i + 2, 1_000_001 + i)
    was = c.off
    c.ingest(40_000, 40_002, 1_040_001 + 10)
    assert c.off == was + 1                          # 10 ms out: a step a second
    c.ingest(41_000, 41_002, 1_041_001 + 2)
    assert abs(c.off - was) <= 2
    c.ingest(90_000, 90_002, 1_090_001 + 5000)
    assert c.off == was + 5000


def test_a_bad_first_answer_is_gone_with_the_first_good_ones():
    c = WallClock()
    c.ingest(0, 81, 1_000_000 + 40.5 + 35)           # the player is still starting: 35 ms wrong
    for i in range(1, 7):
        c.ingest(i * 150, i * 150 + 1, 1_000_000 + i * 150 + 0.5)
    assert abs(c.off - 1_000_000) < 0.01


def test_follows_the_leader_while_it_answers_and_the_server_again_after():
    c = WallClock()
    assert not c.ingest(0, 1, 500, near=True)        # not before the server was heard
    c.ingest(0, 2, 1_000_001)                        # offset 1_000_000
    for i in range(30):
        assert c.ingest(1000 + i * 400, 1001 + i * 400, 1_000_000.5 + 1000 + i * 400 + 2, near=True)
        c.ingest(1000 + i * 400, 1050 + i * 400, 1_000_025 + 1000 + i * 400)
    assert abs(c.off - 1_000_002) < 0.01             # 2 ms from the server's, as the leader is
    assert not c.ingest(20_000, 20_001, 1_020_000 + 500, near=True)      # nonsense
    for i in range(40):
        c.ingest(30_000 + i * 1000, 30_002 + i * 1000, 1_030_001 + i * 1000)
    assert abs(c.off - 1_000_000) < 0.01


@pytest.mark.skipif(sys.platform == "win32", reason="a Windows leader opens no port")
def test_the_local_tick_answers_only_with_the_walls_key():
    import asyncio
    import socket
    from screentinker_native.net import wall_lan

    async def go():
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
        lead, good, bad = WallClock(), WallClock(), WallClock()
        t = wall_lan.mono()
        for c, off in ((lead, 5_000_003.0), (good, 5_000_000.0), (bad, 5_000_000.0)):
            c.ingest(t - 2, t, t - 1 + off)
        cfg = lambda k: wall_lan.parse({"host": "127.0.0.1", "port": port, "key": k * 16})
        wall_lan.ASK_EVERY, was = 0.02, wall_lan.ASK_EVERY
        tasks = [asyncio.ensure_future(wall_lan.run(cfg(k), led, c)) for k, led, c in (("ab", True, lead), ("ab", False, good), ("cd", False, bad))]
        await asyncio.sleep(1.2)
        for x in tasks:
            x.cancel()
        wall_lan.ASK_EVERY = was
        return lead.off, good.off, bad.off
    lead, good, bad = asyncio.run(go())
    assert abs(good - lead) < 0.5, (good, lead)
    assert abs(bad - 5_000_000.0) < 0.001          # never followed: 3 ms away from the leader
    assert wall_lan.parse(None) is None and wall_lan.parse({"host": "h", "port": 5, "key": "00" * 16}) is None and wall_lan.parse({"host": "h", "port": 5000, "key": "zz"}) is None


@pytest.mark.skipif(sys.platform == "win32", reason="a Windows leader opens no port")
def test_the_leader_may_restart(monkeypatch):
    import asyncio
    import socket
    from screentinker_native.net import wall_lan
    monkeypatch.setattr(wall_lan, "ASK_EVERY", 0.02); monkeypatch.setattr(wall_lan, "REOPEN_S", 0.05)

    async def go():
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
        lead, follow, t = WallClock(), WallClock(), wall_lan.mono()
        lead.ingest(t - 2, t, t - 1 + 5_000_003.0); follow.ingest(t - 2, t, t - 1 + 5_000_000.0)
        cfg = wall_lan.parse({"host": "127.0.0.1", "port": port, "key": "ab" * 16})
        first = asyncio.ensure_future(wall_lan.run(cfg, True, lead))         # the port is still taken: it keeps trying
        f = asyncio.ensure_future(wall_lan.run(cfg, False, follow))
        await asyncio.sleep(0.2); s.close(); await asyncio.sleep(0.6)
        a = follow.heard[True]
        first.cancel(); await asyncio.sleep(0.5)
        b = follow.heard[True]
        again = asyncio.ensure_future(wall_lan.run(cfg, True, lead)); await asyncio.sleep(0.6)
        c = follow.heard[True]
        again.cancel(); f.cancel()
        return a, b, c
    a, b, c = asyncio.run(go())
    assert a > 5 and b <= a + 1 and c > b + 5, (a, b, c)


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
