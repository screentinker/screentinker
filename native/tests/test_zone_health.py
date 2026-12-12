"""A zone's video kept alive on the native player (logic/zone_health.py, player/engine.py ZoneRunner).

The same rules as Android's StreamHealth (PR #673): a failed or frozen clip recovers after 2, 4, 8,
15, 30 s, starting over after a quiet minute; a frozen picture is a position that stops moving for
10 s; one recovery at a time. And the zone timing matches the web player: max(1, duration || 10) s.
"""
import pathlib

from screentinker_native.logic import zone_health as ZH

ENGINE = pathlib.Path(__file__).resolve().parents[1] / "screentinker_native" / "player" / "engine.py"


def test_backoff_doubles_then_holds_and_starts_over_after_a_quiet_minute():
    b = ZH.Backoff()
    waits = [b.next(t) for t in (0, 100, 200, 300, 400, 500)]
    assert waits == [2000, 4000, 8000, 15000, 30000, 30000]
    assert b.next(500 + 30000 + 60001) == 2000


def test_an_error_recovers_once_until_the_reconnect_ran():
    h = ZH.ZoneHealth()
    assert h.error(0) == 2000
    assert h.error(10) is None, "one recovery at a time"
    h.reconnected()
    assert h.error(20) == 4000


def test_a_position_that_stops_moving_for_ten_seconds_is_a_stall():
    h = ZH.ZoneHealth()
    assert h.observe(0, None) is None, "no report yet: no verdict"
    assert h.observe(0, 100) is None
    assert h.observe(2000, 900) is None, "moving"
    assert h.observe(4000, 900) is None, "stuck since now"
    assert h.observe(13000, 900) is None, "9 s is not yet a stall"
    assert h.observe(14000, 900) == 2000, "10 s stuck"
    assert h.observe(16000, 900) is None, "already recovering"


def test_moving_again_clears_the_watch():
    h = ZH.ZoneHealth()
    h.observe(0, 500)
    h.observe(2000, 500)
    h.observe(11000, 700)
    assert h.observe(13000, 700) is None
    assert h.observe(21000, 700) is None
    assert h.observe(23000, 700) == 2000


def test_reset_forgets_a_pending_recovery():
    h = ZH.ZoneHealth()
    h.error(0)
    h.reset()
    assert h.pending is False
    assert h.error(1) is not None


def test_the_engine_uses_it_and_the_web_players_timing():
    src = ENGINE.read_text()
    assert "ZONE_MIN_SEC" not in src, "no 3 s floor: max(1, duration || 10) like the web player"
    assert "self.timer.start(int(slot_ms(it)))" in src
    runner = src[src.index("class ZoneRunner"):src.index("class WallZone")]
    assert "self.health = ZH.ZoneHealth()" in runner
    assert 'elif event == "failed":' in runner, "a lone item that failed is reconnected"
    assert "self.health_timer.stop()       # a clip that ended on purpose" in runner
    assert "self.health.reset()" in runner[runner.index("def show("):runner.index("def advance(")]
