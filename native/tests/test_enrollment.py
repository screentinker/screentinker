"""#1194 zero-touch enrollment on the native player (docs/zero-touch-enrollment.md).

  * Config.enrollment_key reads the installer's key (enroll.key beside config.json, or
    "enrollment_key" in config.json), ignores anything not shaped like a key, and hides a key this
    panel has already presented, so a screen deleted on the dashboard does not add itself back.
  * DeviceLink._enroll exchanges the key at POST /api/enroll against a real HTTP server: a 201 stores
    a paired identity, a refusal spends the key, anything else is "retry" and keeps it.
  * `screentinker-pi setup --enroll KEY` writes the key root:screentinker 0640, never to config.json,
    and refuses a value that is not a key; `unpair` forgets which key was used.
"""
import asyncio
import importlib.machinery
import importlib.util
import json
import os
import stat
import types

import pytest
from aiohttp import web

from screentinker_native import config as cfgmod
from screentinker_native.net.link import DeviceLink

KEY = "ste_" + "A" * 43
OTHER = "ste_" + "b" * 43
LAUNCHER = os.path.join(os.path.dirname(__file__), "..", "packaging", "linux", "screentinker-pi")


def run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


@pytest.fixture
def sysdir(tmp_path, monkeypatch):
    d = tmp_path / "etc"
    d.mkdir()
    monkeypatch.setattr(cfgmod, "SYSTEM_CONFIG", str(d / "config.json"))
    return d


def make_config(tmp_path, sysdir, system=None, key_file=None):
    if system is not None:
        (sysdir / "config.json").write_text(json.dumps(system))
    if key_file is not None:
        (sysdir / "enroll.key").write_text(key_file)
    return cfgmod.Config(state_dir=str(tmp_path / "state"))


def test_key_from_the_installer_file_wins_and_is_trimmed(tmp_path, sysdir):
    c = make_config(tmp_path, sysdir, system={"server_url": "http://x", "enrollment_key": OTHER}, key_file=KEY + "\n")
    assert c.enrollment_key == KEY


def test_key_from_config_json_for_windows_and_mdm(tmp_path, sysdir):
    c = make_config(tmp_path, sysdir, system={"server_url": "http://x", "enrollment_key": OTHER})
    assert c.enrollment_key == OTHER


@pytest.mark.parametrize("bad", ["", "ste_short", "st_" + "A" * 44, KEY + "x", "ste_" + "A" * 42 + "!", "  "])
def test_anything_not_shaped_like_a_key_is_ignored(tmp_path, sysdir, bad):
    c = make_config(tmp_path, sysdir, system={"enrollment_key": bad})
    assert c.enrollment_key == ""


def test_a_used_key_is_never_presented_again_but_a_new_one_is(tmp_path, sysdir):
    c = make_config(tmp_path, sysdir, key_file=KEY)
    c.mark_enrollment_key_used(KEY)
    assert c.enrollment_key == ""
    assert KEY not in json.dumps(c._data), "only the digest is kept in state"
    (sysdir / "enroll.key").write_text(OTHER)
    assert c.enrollment_key == OTHER


# ------------------------------------------------------------------------------------------ the exchange

class _Handlers:
    def __init__(self):
        self.statuses = []

    def on_status(self, what, detail):
        self.statuses.append(what)


async def _serve(handler):
    app = web.Application()
    app.router.add_post("/api/enroll", handler)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    return runner, "http://127.0.0.1:%d" % port


def _exchange(tmp_path, sysdir, status, body, name=None):
    system = {"server_url": "http://placeholder"}
    if name:
        system["device_name"] = name
    c = make_config(tmp_path, sysdir, system=system, key_file=KEY)
    seen = {}

    async def handler(request):
        seen["body"] = await request.json()
        return web.json_response(body, status=status)

    async def go():
        runner, url = await _serve(handler)
        try:
            link = DeviceLink(c, _Handlers())
            return await link._enroll(url), link
        finally:
            await runner.cleanup()
    outcome, link = run(go())
    return outcome, c, seen, link


def test_success_stores_a_paired_identity_and_spends_the_key(tmp_path, sysdir):
    outcome, c, seen, link = _exchange(tmp_path, sysdir, 201,
                                       {"device_id": "dev-1", "device_token": "t" * 64, "name": "Lobby 1", "settings_pin": "123456"},
                                       name="Front desk")
    assert outcome == "ok"
    assert seen["body"] == {"enrollment_key": KEY, "name": "Front desk"}
    assert c.is_paired and c.device_id == "dev-1" and c.device_token == "t" * 64
    assert c.get("device_name") == "Lobby 1" and c.settings_pin == "123456"
    assert c.get("pairing_code") is None
    assert c.enrollment_key == "", "a used key is not presented again"
    assert "enrolling" in link.h.statuses


def test_a_refusal_spends_the_key_and_leaves_the_panel_unpaired(tmp_path, sysdir):
    outcome, c, _, _ = _exchange(tmp_path, sysdir, 403, {"error": "This enrollment key is not valid.", "code": "ENROLL_REFUSED"})
    assert outcome == "refused"
    assert not c.is_paired
    assert c.enrollment_key == ""


@pytest.mark.parametrize("status,body", [
    (429, {"code": "ENROLL_RATE_LIMITED", "retry_after": 30}),
    (403, {"code": "DEVICE_LIMIT", "error": "Device limit reached"}),
    (500, {"error": "boom"}),
    (502, "not json"),
])
def test_anything_else_is_retried_and_keeps_the_key(tmp_path, sysdir, status, body):
    outcome, c, _, _ = _exchange(tmp_path, sysdir, status, body)
    assert outcome == "retry"
    assert not c.is_paired
    assert c.enrollment_key == KEY


def test_an_unreachable_server_is_retried(tmp_path, sysdir):
    c = make_config(tmp_path, sysdir, system={}, key_file=KEY)
    link = DeviceLink(c, _Handlers())
    assert run(link._enroll("http://127.0.0.1:9")) == "retry"
    assert c.enrollment_key == KEY


def test_a_paired_panel_never_presents_its_key(tmp_path, sysdir):
    c = make_config(tmp_path, sysdir, system={}, key_file=KEY)
    c.update({"device_id": "d", "device_token": "t", "paired": True})
    link = DeviceLink(c, _Handlers())
    assert run(link._enroll("http://127.0.0.1:9")) == "none"


def test_the_key_is_never_logged(tmp_path, sysdir, caplog):
    caplog.set_level("DEBUG")
    _exchange(tmp_path, sysdir, 201, {"device_id": "dev-1", "device_token": "t" * 64, "name": "x"})
    _exchange(tmp_path, sysdir, 500, {})
    assert KEY not in caplog.text
    assert KEY[:12] in caplog.text


# ------------------------------------------------------------------------------------------ the installer

@pytest.fixture
def launcher(monkeypatch, tmp_path):
    loader = importlib.machinery.SourceFileLoader("st_launcher_enroll", LAUNCHER)
    spec = importlib.util.spec_from_loader("st_launcher_enroll", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    mod.SYSTEM_CONFIG = str(tmp_path / "config.json")
    mod.ENROLL_KEY_FILE = str(tmp_path / "enroll.key")
    mod.calls = []
    monkeypatch.setattr(mod, "need_root", lambda: None)
    monkeypatch.setattr(mod, "sh", lambda *argv, check=False: mod.calls.append(argv))
    monkeypatch.setattr(mod.pwd, "getpwnam", lambda u: None)
    monkeypatch.setattr(mod.os, "chown", lambda *a: mod.calls.append(("chown",) + a))
    monkeypatch.setenv("SUDO_USER", "pi")
    mod.boots_to_desktop = lambda: False
    mod.desktop_login_user = lambda: "pi"
    mod.setup_clock = lambda server, wanted=None, **k: None
    mod.install_all_outputs = lambda user, **k: None
    return mod


def test_setup_enroll_writes_the_key_beside_config_json_not_into_it(launcher, capsys):
    launcher.cmd_setup(types.SimpleNamespace(url="http://localhost:3001/", name=None, mode="lite", user=None,
                                             allow_package_install=False, timezone=None, enroll=KEY))
    with open(launcher.ENROLL_KEY_FILE) as f:
        assert f.read().strip() == KEY
    assert stat.S_IMODE(os.stat(launcher.ENROLL_KEY_FILE).st_mode) == 0o640
    with open(launcher.SYSTEM_CONFIG) as f:
        assert KEY not in f.read()
    out = capsys.readouterr().out
    assert KEY not in out
    assert "adds itself" in out


def test_setup_enroll_refuses_a_value_that_is_not_a_key(launcher):
    with pytest.raises(SystemExit):
        launcher.cmd_setup(types.SimpleNamespace(url="http://localhost:3001/", name=None, mode="lite", user=None,
                                                 allow_package_install=False, timezone=None, enroll="hunter2"))
    assert not os.path.exists(launcher.ENROLL_KEY_FILE)


def test_status_hides_a_key_put_in_config_json(launcher, capsys):
    with open(launcher.SYSTEM_CONFIG, "w") as f:
        json.dump({"server_url": "http://x", "enrollment_key": KEY}, f)
    launcher.cmd_status(types.SimpleNamespace())
    out = capsys.readouterr().out
    assert KEY not in out and KEY[:12] in out


def test_unpair_forgets_which_key_was_used(launcher, tmp_path, monkeypatch):
    state = tmp_path / "var"
    state.mkdir()
    (state / "state.json").write_text(json.dumps({"device_id": "d", "paired": True, "enrollment_key_used": "abc", "volume": 5}))
    real_join = os.path.join
    monkeypatch.setattr(launcher.os.path, "join", lambda a, *b: real_join(str(state) if a == "/var/lib/screentinker-pi" else a, *b))
    monkeypatch.setattr(launcher.os.path, "exists", lambda p: p == real_join(str(state), "state.json") or os.access(p, os.F_OK))
    launcher.cmd_unpair(types.SimpleNamespace())
    st = json.loads((state / "state.json").read_text())
    assert "enrollment_key_used" not in st and "device_id" not in st and st["volume"] == 5
