"""#1322: screen_off on a Modern Standby (S0 Low Power Idle) Windows PC must not trigger connected
standby. platform/windows/display.py, tested on Linux with ctypes.windll and DDC replaced."""
import ctypes
import importlib
import sys
import types

import pytest


class _Fn:
    def __init__(self, impl=None):
        self.calls = []
        self.impl = impl

    def __call__(self, *a):
        self.calls.append(a)
        return self.impl(*a) if self.impl else 1


@pytest.fixture
def win(monkeypatch):
    aoac = {"on": False, "ok": True, "raise": False}

    def get_caps(ref):
        if aoac["raise"]:
            raise OSError("no powrprof")
        buf = ref._obj
        buf[20] = 1 if aoac["on"] else 0
        return 1 if aoac["ok"] else 0

    user32 = types.SimpleNamespace(SendMessageTimeoutW=_Fn(), mouse_event=_Fn())
    windll = types.SimpleNamespace(user32=user32, kernel32=types.SimpleNamespace(SetThreadExecutionState=_Fn()),
                                   powrprof=types.SimpleNamespace(GetPwrCapabilities=_Fn(get_caps)))
    monkeypatch.setattr(ctypes, "windll", windll, raising=False)
    ddc_accepts = {"n": 1}
    fake_ddc = types.ModuleType("screentinker_native.platform.windows.ddc")
    fake_ddc.VCP_POWER_MODE = 0xD6
    fake_ddc.set_all = lambda code, fn: ddc_accepts["n"]
    monkeypatch.setitem(sys.modules, "screentinker_native.platform.windows.ddc", fake_ddc)
    monkeypatch.delitem(sys.modules, "screentinker_native.platform.windows.display", raising=False)
    import screentinker_native.platform.windows as pkg
    monkeypatch.setattr(pkg, "ddc", fake_ddc, raising=False)
    # import_module binds pkg.display to the fake-backed module; undo that too, so no later test
    # doing `from ...platform.windows import display` gets a module wired to these fakes.
    monkeypatch.delattr(pkg, "display", raising=False)
    display = importlib.import_module("screentinker_native.platform.windows.display")
    yield types.SimpleNamespace(display=display, aoac=aoac, ddc=ddc_accepts, send=user32.SendMessageTimeoutW,
                                caps=windll.powrprof.GetPwrCapabilities)
    sys.modules.pop("screentinker_native.platform.windows.display", None)
    if hasattr(pkg, "display"):
        delattr(pkg, "display")


def _monitor_power_states(w):
    return [c[3] for c in w.send.calls]


def test_off_on_modern_standby_with_ddc_skips_the_broadcast(win):
    win.aoac["on"] = True
    detail = win.display._set_power_sync(False)
    assert _monitor_power_states(win) == []
    assert detail == "ddc:1,scmonitorpower:skipped-modern-standby,overlay"


def test_off_on_modern_standby_without_ddc_still_broadcasts(win):
    # No monitor answered DDC: the broadcast is the only real power-down left.
    win.aoac["on"] = True
    win.ddc["n"] = 0
    assert win.display._set_power_sync(False) == "ddc:0,scmonitorpower,overlay"
    assert _monitor_power_states(win) == [2]


def test_off_without_modern_standby_is_unchanged(win):
    assert win.display._set_power_sync(False) == "ddc:1,scmonitorpower,overlay"
    assert _monitor_power_states(win) == [2]


def test_on_always_broadcasts_and_nudges(win):
    win.aoac["on"] = True
    assert win.display._set_power_sync(True) == "ddc:1,scmonitorpower,overlay"
    assert _monitor_power_states(win) == [-1]


def test_modern_standby_is_asked_once(win):
    win.aoac["on"] = True
    assert win.display.modern_standby() is True
    win.aoac["on"] = False
    assert win.display.modern_standby() is True
    assert len(win.caps.calls) == 1


@pytest.mark.parametrize("failure", ["call_fails", "raises"])
def test_an_unknown_platform_counts_as_not_modern_standby(win, failure):
    win.aoac["on"] = True
    if failure == "call_fails":
        win.aoac["ok"] = False
    else:
        win.aoac["raise"] = True
    assert win.display.modern_standby() is False
    assert win.display._set_power_sync(False) == "ddc:1,scmonitorpower,overlay"

