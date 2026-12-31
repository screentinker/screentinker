"""Desktop mode on a Pi: the autostart minds its player(s), one per TV, and the Lite service stays out.

#1304: nothing restarted a desktop-mode player that died, and starting the service by hand then brought
up a second player with its own pairing code. And a customer's Pi 4B with a TV on each HDMI port.
"""
import asyncio
import json
import os
import re
import socket
import tempfile
import types

import pytest

from test_launcher import launcher  # noqa: F401  (fixture)
from screentinker_native.platform.linux import display

HERE = os.path.dirname(__file__)
TWO = {"HDMI-A-1": True, "HDMI-A-2": True}


class Proc:
    def __init__(self):
        self.code, self.stopped = None, False

    def poll(self):
        return self.code

    def terminate(self):
        self.stopped, self.code = True, 0

    def wait(self, *_):
        return self.code


class Rig:
    def __init__(self, mod, want):
        self.want, self.t, self.up, self.started, self.log = want, 1000.0, True, [], []
        self.minder = mod.Minder(self.spawn, lambda: self.want, alive=lambda: self.up, now=lambda: self.t, log=self.log.append)

    def spawn(self, name, output):
        p = Proc()
        self.started.append((self.t, name, output, p))
        return p


def save(mod, cfg):
    with open(mod.SYSTEM_CONFIG, "w") as f:
        json.dump(cfg, f)


def read(mod):
    with open(mod.SYSTEM_CONFIG) as f:
        return json.load(f)


def screens(mod, action=None, name=None, main=None, found=TWO):
    return mod.cmd_screens(types.SimpleNamespace(action=action, name=name, main=main), found=found)


def test_a_player_that_dies_is_started_again_with_backoff(launcher):
    r = Rig(launcher, [("", None)])
    assert r.minder.step() and len(r.started) == 1
    waits = []
    for _ in range(7):
        r.started[-1][3].code = -11
        died = r.t
        n = len(r.started)
        while len(r.started) == n:
            assert r.minder.step()
            r.t += 1
        waits.append(r.started[-1][0] - died)
    assert waits == [3, 6, 12, 24, 48, 60, 60]
    r.t += 3600                                  # it ran for an hour: a later death is a fresh one
    r.started[-1][3].code = 1
    r.minder.step()
    r.t += 3
    r.minder.step()
    assert r.started[-1][0] == r.t


def test_an_operator_who_closes_the_player_is_left_alone(launcher):
    r = Rig(launcher, [("", None), ("2", "HDMI-A-2")])
    r.minder.step()
    r.started[0][3].code = launcher.EXIT_BY_OPERATOR
    assert r.minder.step(), "the other TV's player is still minded"
    r.t += 600
    r.minder.step()
    assert len(r.started) == 2
    r.started[1][3].code = launcher.EXIT_BY_OPERATOR
    assert r.minder.step() is False, "nothing left to mind"


def test_exit_code_is_the_players_own(launcher):
    src = open(os.path.join(HERE, "..", "screentinker_native", "app.py")).read()
    assert int(re.search(r"^EXIT_BY_OPERATOR = (\d+)", src, re.M).group(1)) == launcher.EXIT_BY_OPERATOR


def test_after_a_log_out_nothing_is_started(launcher):
    r = Rig(launcher, [("", None)])
    r.minder.step()
    r.started[0][3].code, r.up = 1, False
    r.minder.step()
    r.t += 10
    assert r.minder.step() is False and len(r.started) == 1


def test_a_screen_added_removed_or_moved_while_running(launcher):
    r = Rig(launcher, [("", None)])
    r.minder.step()
    r.want = [("", "HDMI-A-1"), ("2", "HDMI-A-2")]
    r.minder.step()
    assert r.started[0][3].stopped, "the first player restarts on its own output"
    assert [s[1:3] for s in r.started[1:]] == r.want
    r.want = [("", "HDMI-A-1")]
    r.minder.step()
    assert r.started[2][3].stopped and not r.started[1][3].stopped and len(r.started) == 3


@pytest.fixture
def short_dir():
    """A socket's path may have about 100 characters, and pytest's own folder on macOS is longer than that."""
    with tempfile.TemporaryDirectory(dir="/tmp") as d:
        yield d


def test_desktop_alive_asks_the_compositor(launcher, short_dir):
    env = {"XDG_RUNTIME_DIR": short_dir, "WAYLAND_DISPLAY": "wayland-0"}
    assert not launcher.desktop_alive(env)
    s = socket.socket(socket.AF_UNIX)
    s.bind(os.path.join(short_dir, "wayland-0"))
    s.listen()
    assert launcher.desktop_alive(env)
    s.close()                                    # the socket file stays behind after a crash
    assert not launcher.desktop_alive(env)
    assert not launcher.desktop_alive({}) and launcher.desktop_alive({"DISPLAY": "otherpc:0"})


def test_adding_a_second_tv(launcher):
    save(launcher, {"mode": "desktop", "server_url": "x"})
    assert launcher.players(read(launcher)) == [("", None)]
    screens(launcher, "add")
    assert launcher.players(read(launcher)) == [("", "HDMI-A-1"), ("2", "HDMI-A-2")]
    assert read(launcher)["server_url"] == "x"
    screens(launcher, "remove", "2")
    screens(launcher, "add", "HDMI-A-1", main="HDMI-A-2")
    assert launcher.players(read(launcher)) == [("", "HDMI-A-2"), ("2", "HDMI-A-1")]


@pytest.mark.parametrize("cfg,name,main,found,why", [
    ({"mode": "lite"}, None, None, TWO, "desktop mode only"),
    ({"mode": "desktop"}, None, None, {"HDMI-A-1": True, "HDMI-A-2": False}, "found no second TV"),
    ({"mode": "desktop"}, "HDMI-9", None, TWO, "no output called HDMI-9"),
    ({"mode": "desktop"}, "$(reboot)", None, TWO, "no output called"),
    ({"mode": "desktop", "display": "HDMI-A-1"}, "HDMI-A-1", None, TWO, "already has a player"),
    ({"mode": "desktop"}, "HDMI-A-1", None, {"HDMI-A-1": True}, "add --main"),
])
def test_a_screen_that_cannot_be_added_changes_nothing(launcher, cfg, name, main, found, why):
    save(launcher, cfg)
    with pytest.raises(SystemExit, match=re.escape(why)):
        screens(launcher, "add", name, main, found)
    assert read(launcher) == cfg


def test_a_tv_that_is_off_can_be_named(launcher):
    save(launcher, {"mode": "desktop"})
    screens(launcher, "add", "HDMI-A-2", found={"HDMI-A-1": True, "HDMI-A-2": False})
    assert launcher.players(read(launcher)) == [("", "HDMI-A-1"), ("2", "HDMI-A-2")]


def test_bad_entries_in_the_config_are_ignored(launcher):
    assert launcher.players({"display": "a b", "screens": [
        None, {"name": "../x", "display": "HDMI-A-2"}, {"name": "2", "display": "--x"}, {"name": "", "display": "HDMI-A-2"},
        {"name": "3", "display": "HDMI-A-2"}, {"name": "3", "display": "HDMI-A-1"}]}) == [("", None), ("3", "HDMI-A-2")]
    assert launcher.players({"screens": "2"}) == [("", None)]


def test_outputs_come_from_the_kernel(launcher, tmp_path):
    for n, s in (("card1-HDMI-A-1", "connected"), ("card1-HDMI-A-2", "disconnected"), ("card1-Writeback-1", "unknown")):
        (tmp_path / n).mkdir()
        (tmp_path / n / "status").write_text(s + "\n")
    assert launcher.outputs(str(tmp_path)) == {"HDMI-A-1": True, "HDMI-A-2": False}


def test_the_lite_service_does_not_start_beside_a_desktop_player(launcher):
    assert launcher.cmd_service_allowed(None) == 0, "not set up yet"
    save(launcher, {"mode": "lite"})
    assert launcher.cmd_service_allowed(None) == 0
    save(launcher, {"mode": "desktop"})
    assert launcher.cmd_service_allowed(None) == 1
    unit = open(os.path.join(HERE, "..", "packaging", "linux", "screentinker-pi.service")).read()
    assert "ExecCondition=/usr/bin/screentinker-pi service-allowed\nExecStart=" in unit


def test_going_from_desktop_to_lite_saves_the_mode_before_the_service_starts(launcher):
    from test_launcher import setup
    save(launcher, {"mode": "desktop"})
    seen = []
    launcher.sh = lambda *argv, check=False: seen.append((argv[1], launcher.cmd_service_allowed(None)))
    setup(launcher, mode="lite")
    assert ("restart", 0) in seen


def test_qt_never_sees_our_display_option():
    src = open(os.path.join(HERE, "..", "screentinker_native", "app.py")).read()
    assert "QGuiApplication(sys.argv[:1])" in src and "QGuiApplication(sys.argv)" not in src


@pytest.fixture
def power(monkeypatch):
    ran = []

    async def run_cmd(argv, timeout=None):
        ran.append(argv)
        return 0, ""

    async def run(*argv):
        ran.append(list(argv))
        return True, ""
    monkeypatch.setattr(display, "privileged", types.SimpleNamespace(run_cmd=run_cmd, run=run))
    monkeypatch.setattr(display.shutil, "which", lambda n: "/usr/bin/" + n)
    monkeypatch.setattr(display, "backlights", lambda: ["dsi"])
    monkeypatch.setattr(display.glob, "glob", lambda p: ["/dev/cec1", "/dev/cec0"])
    monkeypatch.setattr(display, "session_type", lambda: "wayland")

    def off(output):
        ran.clear()
        monkeypatch.setenv("ST_DISPLAY", output) if output else monkeypatch.delenv("ST_DISPLAY", raising=False)
        asyncio.run(display.set_power(False))
        return ran
    return off


def test_one_player_turns_off_everything_as_before(power):
    ran = power(None)
    assert ["set-bl-power", "dsi", 4] in ran and ["wlopm", "--off", "*"] in ran
    assert all("/dev/cec0" in c for c in ran if c[0] == "cec-ctl") and any(c[0] == "cec-ctl" for c in ran)


def test_with_a_player_per_tv_only_its_own_goes_dark(power, monkeypatch):
    ran = power("HDMI-A-2")
    assert [c for c in ran if c[0] == "wlopm"] == [["wlopm", "--off", "HDMI-A-2"]]
    assert all("/dev/cec1" in c for c in ran if c[0] == "cec-ctl") and not any(c[0] == "set-bl-power" for c in ran)
    monkeypatch.setattr(display, "session_type", lambda: "x11")
    assert not any(c[0] == "xset" for c in power("HDMI-A-2")), "X has one switch for every output"
    monkeypatch.setattr(display.glob, "glob", lambda p: ["/dev/cec0"])
    assert not any(c[0] == "cec-ctl" for c in power("HDMI-A-2")), "never the other TV's adapter"
