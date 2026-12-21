"""Release review M-2: a retryable auth-error never costs the screen its pairing.

The server answers an event that reaches a socket before its register finished with
`device:auth-error {error: "Not authenticated. Send device:register first.", retry: true}`, which
means "register again, keep your identity" (server requireDeviceAuth; Tizen app.js honours it). The
native player cleared its pairing on EVERY auth-error. Behind a replica whose primary was slow, a
reconnect turned the screen into a new, unclaimed device and its offline plays were discarded (mesh
soak S4). It also sent live play events before device:registered, which the server refuses: those
plays were lost.
"""
import asyncio
import ast
import os
import textwrap
import types

from screentinker_native.logic.offline_play_queue import OfflinePlayQueue, make_play
from screentinker_native.net.link import DeviceLink


class _Config:
    def __init__(self):
        self.d = {"device_id": "dev1", "device_token": "tok1", "paired": True}

    def get(self, key, default=None):
        return self.d.get(key, default)

    def set(self, key, value):
        self.d[key] = value

    def update(self, upd):
        self.d.update(upd)

    @property
    def is_paired(self):
        return bool(self.d.get("paired")) and bool(self.d.get("device_id"))

    @property
    def device_id(self):
        return self.d.get("device_id") or ""

    @property
    def device_token(self):
        return self.d.get("device_token") or ""

    def clear_identity(self):
        self.d.update({"device_id": None, "device_token": None, "paired": None})


class _Handlers:
    def __init__(self):
        self.unpaired = []

    def on_unpaired(self, reason):
        self.unpaired.append(reason)

    def on_status(self, *a):
        pass


def _run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


def _handler(link, event):
    """The handler the link registers for `event` on its socket (the real wiring, via _bind)."""
    got = {}

    class _Sio:
        def on(self, ev, fn, namespace=None):
            got[ev] = fn
    link._bind(_Sio())
    fn = got[event]

    def call(d):
        return fn(d)
    return call


def test_not_authenticated_retry_keeps_the_pairing_and_registers_again():
    async def go():
        cfg, h = _Config(), _Handlers()
        link = DeviceLink(cfg, h)
        link.connected = True
        sent = []

        async def register(from_repair_retry=False):
            sent.append(dict(cfg.d))
        link.register = register
        auth_error = _handler(link, "device:auth-error")
        await auth_error({"error": "Not authenticated. Send device:register first.", "reason": "not_registered", "retry": True})
        await auth_error({"error": "Not authenticated. Send device:register first.", "reason": "not_registered", "retry": True})
        assert cfg.d["device_id"] == "dev1" and cfg.d["device_token"] == "tok1", "THE BUG: the pairing was cleared"
        assert h.unpaired == []
        await asyncio.sleep(3.2)
        assert len(sent) == 1, "registered again once (debounced), with the same identity"
        assert sent[0]["device_id"] == "dev1"
        # Without the retry flag, the server's own wording still counts as retryable.
        await auth_error({"error": "Registration failed, please retry"})
        assert cfg.d["device_id"] == "dev1"
    _run(go())


def test_a_definite_rejection_still_clears_the_pairing():
    async def go():
        cfg, h = _Config(), _Handlers()
        link = DeviceLink(cfg, h)

        async def register(from_repair_retry=False):
            pass
        link.register = register
        await _handler(link, "device:auth-error")({"error": "Invalid device token"})
        assert cfg.d["device_id"] is None and cfg.d["paired"] is None
        assert len(h.unpaired) == 1
        assert getattr(link, "registered", False) is False
    _run(go())


def _lift(names):
    """App methods out of app.py (it imports PySide6), bound to a fake."""
    src_path = os.path.join(os.path.dirname(__file__), "..", "screentinker_native", "app.py")
    src = open(src_path, encoding="utf-8").read()
    cls = next(n for n in ast.parse(src).body if isinstance(n, ast.ClassDef) and n.name == "App")
    import time
    import logging
    ns = {"time": time, "asyncio": asyncio, "log": logging.getLogger("t"), "make_play": make_play,
          "display_name": types.SimpleNamespace(item_name=lambda item: item.name)}
    # app.py's own module-level helpers and plain constants (e.g. _ago_ms, MAX_AGO_MS), which the
    # methods call by bare name.
    for n in ast.parse(src).body:
        plain_const = isinstance(n, ast.Assign) and isinstance(n.value, ast.Constant)
        if isinstance(n, ast.FunctionDef) or plain_const:
            exec(compile(ast.get_source_segment(src, n), "app.py", "exec"), ns)
    out = {}
    for n in cls.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name in names:
            exec(compile(textwrap.dedent(ast.get_source_segment(src, n)), "app.py", "exec"), ns)
            out[n.name] = ns[n.name]
    return out


def test_no_live_play_event_before_registered_the_play_is_queued_whole_instead(tmp_path):
    m = _lift({"play_event"})
    emitted, flushed = [], []
    app = types.SimpleNamespace(
        link=types.SimpleNamespace(connected=True, registered=False),
        config=types.SimpleNamespace(device_id="dev1"),
        audience=types.SimpleNamespace(set_item=lambda *a: None),
        play_queue=OfflinePlayQueue(path=str(tmp_path / "q.json")),
        _offline_open=None,
        emit=lambda ev, p: emitted.append((ev, p)),
        on_net=lambda coro: (flushed.append(1), coro.close()),
        flush_offline_plays=lambda: _noop(),
    )
    for name, f in m.items():
        setattr(app, name, types.MethodType(f, app))
    item = types.SimpleNamespace(content_id="c1", widget_id=None, name="a.png", duration_sec=10)
    app.play_event("play_start", item, False)          # connected, not yet registered
    assert emitted == [], "THE BUG: a live event before device:registered is refused by the server and lost"
    app.link.registered = True                          # the register finished
    app.play_event("play_end", item, True)
    assert emitted == [], "no bare play_end for a start the server never saw"
    assert app.play_queue.size() == 1, "queued whole, with its real start"
    assert flushed == [1], "and flushed"
    # A play that starts and ends after registration is sent live as before.
    app.play_event("play_start", item, False)
    app.play_event("play_end", item, True)
    assert [p["event"] for _, p in emitted] == ["play_start", "play_end"]


async def _noop():
    return None
