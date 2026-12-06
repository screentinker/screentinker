"""logic/kiosk_attract.py against shared/kiosk-attract-vectors.json, the SAME file the JS rules
(server/test/kiosk-attract.test.js) and Android's KioskAttractVectorsTest are held to, plus the
controller's attract freeze (#1006)."""
import json
import os

import pytest

from screentinker_native.logic import kiosk_attract as A

SHARED_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "shared")

with open(os.path.join(SHARED_DIR, "kiosk-attract-vectors.json"), encoding="utf-8") as f:
    V = json.load(f)


def test_every_vector_section_is_covered():
    covered = {"_comment", "parse", "quiet", "clock"}
    assert set(V) <= covered, set(V) - covered
    for k in covered - {"_comment"}:
        assert V[k], k


@pytest.mark.parametrize("v", V["parse"], ids=[v["name"] for v in V["parse"]])
def test_parse(v):
    got = A.parse_attract(v["type"], v["config"])
    assert (got.as_dict() if got else None) == v["expect"], v["name"]


@pytest.mark.parametrize("v", V["quiet"], ids=[v["name"] for v in V["quiet"]])
def test_quiet(v):
    cfg = A.AttractConfig(1, "p", v["start"], v["end"])
    assert A.in_quiet_hours(cfg, v["minute"]) is v["expect"]


@pytest.mark.parametrize("v", V["clock"], ids=[v["name"] for v in V["clock"]])
def test_clock(v):
    cfg = A.parse_attract("webpage", v["config"])
    assert cfg is not None
    c = A.AttractClock(cfg, 0)
    for i, s in enumerate(v["steps"]):
        op = s["op"]
        if op == "reset":
            got = c.reset(s["t"])
        elif op == "touch":
            got = c.touch(s["t"])
        elif op == "tick":
            got = c.tick(s["t"], s["min"], bool(s.get("blocked")))
        else:
            raise AssertionError("unknown op " + op)
        if "expect" in s:
            assert got == s["expect"], "%s step %d" % (v["name"], i)
        assert c.active is s["active"], "%s step %d" % (v["name"], i)


def test_shield_matches_js():
    import re
    js = open(os.path.join(SHARED_DIR, "..", "server", "lib", "kiosk-logic.js"), encoding="utf-8").read()
    m = re.search(r"ATTRACT_WAKE_SHIELD_MS = (\d+)", js)
    assert m and int(m.group(1)) == A.WAKE_SHIELD_MS
    m = re.search(r"ATTRACT_MAX_MIN = (\d+)", js)
    assert m and int(m.group(1)) == A.ATTRACT_MAX_MIN


# ---------------------------------------------------------------- the player side (Qt, no view)
QtCore = pytest.importorskip("PySide6.QtCore")


@pytest.fixture(scope="module")
def qapp():
    app = QtCore.QCoreApplication.instance() or QtCore.QCoreApplication([])
    yield app


def _assign(i, **kw):
    a = {"id": i, "widget_id": "w%d" % i, "mime_type": "text/html", "filename": "W%d" % i, "duration_sec": 5}
    a.update(kw)
    return a


KIOSK_CFG = {"url": "https://k.example", "interactive": True, "attract_idle_min": 1, "attract_playlist_id": "pl"}


def _kiosk_item(**cfg):
    c = dict(KIOSK_CFG, **cfg)
    return _assign(1, widget_type="webpage", widget_config=json.dumps(c))


def test_freeze_stops_the_advance_and_unfreeze_replays_without_a_second_play(qapp):
    from screentinker_native.player.controller import PlaylistController
    shown, logs = [], []
    c = PlaylistController(on_item_changed=lambda it: shown.append(it.widget_id), on_playlist_empty=lambda: None,
                           on_play_log=lambda kind, it, ok: logs.append(kind))
    c.update_playlist([_assign(1), _assign(2)])
    c.start()
    assert shown == ["w1"] and c._advance.isActive()
    c.freeze()
    assert c.frozen and not c._advance.isActive()
    c.next()                                       # an advance while the loop shows: ignored
    assert shown == ["w1"]
    c.unfreeze(replay=True)
    assert not c.frozen and shown == ["w1", "w1"] and c._advance.isActive()
    assert logs.count("play_start") == 1           # the kiosk item never left the playlist
    c.freeze()
    c.unfreeze(replay=False)
    assert shown == ["w1", "w1"]
    assert not c.held                              # the hold is untouched by any of this


class _Sig:
    def __init__(self):
        self.calls = []

    def emit(self, *a):
        self.calls.append(a)


class _Stage:
    def __init__(self):
        self.triggerVisible = False
        self.statusVisible = False
        self.attractVisible = False
        self.attractShield = False
        self.muted = False
        self.showItem = _Sig()
        self.clearSurface = _Sig()
        self.prepareItem = _Sig()   # preload the next item (engine._preload_next)

    def set(self, name, value):
        setattr(self, name, value)


class _Kiosk:
    def __init__(self):
        self.session_active = False
        self.hidden = 0

    def hide(self):
        self.hidden += 1


class _Cache:
    def is_usable(self, cid):
        return cid != "missing"


class _Engine:
    def __init__(self, controller):
        self.controller = controller
        self.timezone = None
        self.payload = {"attract_playlists": {"pl": [
            {"content_id": "c1", "filename": "a.jpg", "mime_type": "image/jpeg", "filepath": "a.jpg", "duration_sec": 5},
            {"content_id": "missing", "filename": "b.jpg", "mime_type": "image/jpeg", "filepath": "b.jpg"},
            {"content_id": "yt", "mime_type": "video/youtube", "remote_url": "https://youtu.be/x"},
        ]}}
        self.seq = 0

    def item_dict(self, it, fit=None, loop=False):
        return {"kind": "image", "id": it.content_id}

    def _new_token(self, surface, it):
        self.seq += 1
        return "t%d" % self.seq


class _App:
    def __init__(self, controller):
        self.stage = _Stage()
        self.kiosk = _Kiosk()
        self.cache = _Cache()
        self.engine = _Engine(controller)
        self.blanked = False
        self.remote = []

    def log_remote(self, level, tag, msg):
        self.remote.append(msg)


def _rig(qapp, monkeypatch, start_ms=1_000_000):
    from screentinker_native.player.controller import PlaylistController
    from screentinker_native.player.items import Item
    from screentinker_native.ui import attract as AT
    now = [start_ms]
    monkeypatch.setattr(AT, "_now_ms", lambda: now[0])
    minute = [600]
    shown = []
    c = PlaylistController(on_item_changed=lambda it: shown.append(it.widget_id), on_playlist_empty=lambda: None)
    app = _App(c)
    loop = AT.AttractLoop(app)
    monkeypatch.setattr(loop, "_minute", lambda: minute[0])
    c.update_playlist([_kiosk_item()])
    c.start()
    it = Item.parse(_kiosk_item())
    loop.on_kiosk_shown("k1", it)
    return loop, app, c, now, minute, shown, it


def test_idle_starts_the_loop_with_only_playable_items(qapp, monkeypatch):
    loop, app, c, now, minute, shown, it = _rig(qapp, monkeypatch)
    now[0] += 59_000
    loop.tick()
    assert not loop.showing
    now[0] += 1_000
    loop.tick()
    assert loop.showing and app.stage.attractVisible and c.frozen
    assert app.kiosk.hidden == 1                    # the page closed (nothing to wipe: no session)
    assert [i.content_id for i in loop.items] == ["c1"]   # not downloaded and YouTube are left out
    assert app.stage.showItem.calls[-1][0] == "attract"


def test_the_waking_touch_is_swallowed_and_brings_the_kiosk_home_back(qapp, monkeypatch):
    loop, app, c, now, minute, shown, it = _rig(qapp, monkeypatch)
    now[0] += 60_000
    loop.tick()
    before = list(shown)
    loop.catcher_pressed()
    assert not loop.showing and not app.stage.attractVisible
    assert app.stage.attractShield                  # the catcher stays up: the page never sees this touch
    assert not c.frozen and shown == before + ["w1"]   # the kiosk item shown again (a fresh page)
    loop.catcher_released()
    assert loop._shield.isActive() and loop._shield.interval() == 800
    loop._shield.timeout.emit()
    assert not app.stage.attractShield
    # The clock counts from the wake: another full idle period before the loop comes back.
    now[0] += 59_000
    loop.tick()
    assert not loop.showing


def test_kiosk_touches_and_a_held_session_keep_it_off(qapp, monkeypatch):
    loop, app, c, now, minute, shown, it = _rig(qapp, monkeypatch)
    now[0] += 50_000
    loop.touched()
    now[0] += 50_000
    loop.tick()
    assert not loop.showing
    app.kiosk.session_active = True
    now[0] += 600_000
    loop.tick()
    assert not loop.showing
    app.kiosk.session_active = False
    c.hold()
    loop.tick()
    assert not loop.showing
    c.drop_hold()
    app.stage.triggerVisible = True
    loop.tick()
    assert not loop.showing
    app.stage.triggerVisible = False
    loop.tick()
    assert loop.showing


def test_quiet_hours_across_midnight(qapp, monkeypatch):
    from screentinker_native.player.items import Item
    loop, app, c, now, minute, shown, it = _rig(qapp, monkeypatch)
    loop.on_kiosk_shown("k2", Item.parse(_kiosk_item(attract_quiet_start="22:00", attract_quiet_end="06:00")))
    minute[0] = 23 * 60
    now[0] += 3_600_000
    loop.tick()
    assert not loop.showing                         # inside quiet hours: never starts
    minute[0] = 6 * 60
    loop.tick()
    assert loop.showing                             # quiet hours over, still idle
    n = len(shown)
    minute[0] = 22 * 60
    loop.tick()
    assert not loop.showing and not c.frozen and len(shown) == n + 1   # quiet hours began: home again


def test_settings_off_and_leaving_the_item_disarm(qapp, monkeypatch):
    from screentinker_native.player.items import Item
    loop, app, c, now, minute, shown, it = _rig(qapp, monkeypatch)
    now[0] += 60_000
    loop.tick()
    assert loop.showing
    n = len(shown)
    loop.disarm("the kiosk item left the screen")
    assert not loop.showing and not c.frozen and len(shown) == n   # no resume
    assert loop.clock is None
    loop.on_kiosk_shown("k3", Item.parse(_kiosk_item(attract_idle_min=0)))
    assert loop.clock is None and not loop._tick.isActive()


def test_a_reissued_kiosk_item_keeps_the_clock(qapp, monkeypatch):
    loop, app, c, now, minute, shown, it = _rig(qapp, monkeypatch)
    now[0] += 40_000
    loop.on_kiosk_shown("k1", it)                   # a one-item playlist re-issues its item
    now[0] += 20_000
    loop.tick()
    assert loop.showing


def test_a_trigger_or_a_new_playlist_ends_the_loop_with_the_kiosk_back_underneath(qapp, monkeypatch):
    loop, app, c, now, minute, shown, it = _rig(qapp, monkeypatch)
    now[0] += 60_000
    loop.tick()
    n = len(shown)
    loop.end("trigger fired")
    assert not loop.showing and not c.frozen and not app.stage.attractShield and len(shown) == n + 1


def test_no_application_wide_event_filter():
    # Hard rule (a past incident): the attract catcher is a QML MouseArea, nothing global.
    root = os.path.join(os.path.dirname(__file__), "..", "screentinker_native")
    for rel in ("ui/attract.py", "logic/kiosk_attract.py"):
        src = open(os.path.join(root, rel), encoding="utf-8").read()
        assert "installEventFilter" not in src and "eventFilter" not in src, rel
    app_src = open(os.path.join(root, "app.py"), encoding="utf-8").read()
    assert app_src.count("installEventFilter(") == 1    # the existing window filter, nothing added
    assert "win.installEventFilter(self.stage)" in app_src


def test_a_remote_or_keyboard_key_wakes_the_loop_without_a_global_filter():
    # Emulator pass (3.3.0): a TV remote sends keys, not touches, and could not end the loop. The key
    # catcher is a focused QML Item beside the MouseArea, wired to the same stage slots; Escape is
    # left alone. Still no application-wide event filter (checked above).
    root = os.path.join(os.path.dirname(__file__), "..", "screentinker_native")
    qml = open(os.path.join(root, "ui", "qml", "Main.qml"), encoding="utf-8").read()
    block = qml[qml.index("id: attractKeys"):]
    block = block[:block.index("Keys.onReleased")]
    assert "forceActiveFocus()" in block
    assert "Keys.onPressed" in block and "stage.attractPressed()" in block
    assert "Qt.Key_Escape" in block
    assert "Keys.forwardTo: [settingsMenu]" in block      # Esc-Esc and PIN digits reach the settings menu first
    assert "onActiveFocusChanged" in block and "stage.attractReleased()" in block   # never a stuck shield
    assert "id: settingsMenu" in qml
    assert "if (settingsMenu.stageNo === 0 && stage.attractVisible) attractKeys.forceActiveFocus()" in qml   # keys wake it again after the menu closes
    menu = open(os.path.join(root, "ui", "qml", "SettingsMenu.qml"), encoding="utf-8").read()
    assert menu.count("function onOpenMenu(") == 1
