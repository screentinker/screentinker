"""#1321: a player that restarts while the screen is off must still wake it.

self.blanked is process-local and starts False, so a relaunched process believed the screen was on
and screen_on returned early, leaving a monitor the old process put to sleep dark until a reboot.
The first set_blank in a process now always reaches the hardware; after that, a repeat of the
current state is still a no-op, so the 60 s schedule tick or a sensor posting screen_on to the
local API never re-sends power commands (on a Pi that would be CEC active-source every time).
"""
import asyncio
import types

import pytest

from screentinker_native import app as A


class _Rec:
    def __init__(self):
        self.calls = []

    def set(self, k, v):
        self.calls.append(("stage", k, v))


@pytest.fixture
def fake(monkeypatch):
    """An App as a freshly started process has it: blanked False, nothing applied yet."""
    power_calls = []
    events = []

    async def set_power(on):
        power_calls.append(("set_power", on))
        return "ddc:1,scmonitorpower,overlay"

    async def keep_awake():
        power_calls.append(("keep_awake",))

    monkeypatch.setattr(A, "display", types.SimpleNamespace(set_power=set_power, keep_awake=keep_awake))

    async def aemit(ev, data):
        events.append((ev, data))

    f = types.SimpleNamespace(
        blanked=False,
        _power_applied=False,
        stage=_Rec(),
        audience=types.SimpleNamespace(set_visible=lambda v: None),
        restore_mute=lambda: None,
        config=types.SimpleNamespace(device_id="dev-1"),
        link=types.SimpleNamespace(aemit=aemit),
        on_net=lambda coro: asyncio.run(coro),
        presence=types.SimpleNamespace(switched=lambda on, by_hand: None),
        power=types.SimpleNamespace(note_manual_screen_on=lambda: False, note_manual_screen_off=lambda: None),
    )
    f.set_blank = lambda off, reason="manual": A.App.set_blank(f, off, reason)
    f.power_calls = power_calls
    f.events = events
    return f


def test_a_new_process_starts_with_nothing_applied():
    src = open(A.__file__, encoding="utf-8").read()
    assert "self.blanked = False" in src and "self._power_applied = False" in src


def test_screen_on_after_a_restart_while_blanked_wakes_the_monitor(fake):
    # The old process put the monitor to sleep and crashed; this one starts with blanked=False.
    A.App._cmd_screen_on(fake, {})
    assert fake.power_calls == [("set_power", True), ("keep_awake",)]
    assert [(e[1]["type"], e[1]["reason"]) for e in fake.events] == [("display_on", "manual")]
    assert fake.blanked is False


def test_a_repeated_screen_on_is_still_a_no_op(fake):
    A.App._cmd_screen_on(fake, {})
    A.App._cmd_screen_on(fake, {})
    A.App._cmd_screen_on(fake, {})
    assert fake.power_calls == [("set_power", True), ("keep_awake",)]
    assert len(fake.events) == 1


def test_the_schedule_wakes_a_restarted_player_once_then_dedupes(fake):
    # Relaunched after a scheduled-off window ended: the forced start-up apply must reach the screen.
    A.App._apply_power_schedule(fake, False)
    assert fake.power_calls == [("set_power", True), ("keep_awake",)]
    assert fake.events[0][1]["reason"] == "schedule"
    A.App._apply_power_schedule(fake, False)
    assert len(fake.power_calls) == 2 and len(fake.events) == 1


def test_launch_after_a_restart_wakes_the_monitor(fake):
    fake.stage.window = None
    A.App._cmd_launch(fake, {})
    assert fake.power_calls == [("set_power", True), ("keep_awake",)]


def test_off_then_on_toggles_normally(fake):
    A.App._cmd_screen_off(fake, {})
    A.App._cmd_screen_off(fake, {})
    A.App._cmd_screen_on(fake, {})
    assert fake.power_calls == [("set_power", False), ("set_power", True), ("keep_awake",)]
    assert [e[1]["type"] for e in fake.events] == ["display_off", "display_on"]
    assert ("stage", "blank", True) in fake.stage.calls and fake.stage.calls[-1] == ("stage", "blank", False)
