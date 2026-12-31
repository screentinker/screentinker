"""#1281: the opt-in WebView2 view for full-screen web items on Windows, tested on any OS.

WebView2 itself only exists on Windows, so nothing here starts it. What runs:
  * logic/web_engine.py: the switch (env > admin config > dashboard), which items may go there,
    the overlays that hide it, the console bridge, and the capability rule;
  * platform/windows/webview2_abi.py: the generated vtable table is self-consistent and has the
    methods (in the slots) the backend calls; the generator parses a header excerpt;
  * platform/windows/webview2.py build_interfaces(): with a stand-in for comtypes, every interface
    gets exactly its slot count and the calls the backend makes get concrete C types;
  * ui/webview2_host.py: the state machine with a fake backend, fake timers and a fake window:
    off = QtWebEngine; on + runtime = WebView2; runtime missing / COM failure / timeout / dead
    browser / no H.264 = fallback; covering overlays; the page's events; failures of one page;
  * the engine's routing (player/engine.py webview2_spec, render) and the app's capability.
"""
import ctypes
import json
import os
import types

import pytest

from screentinker_native.logic import web_engine as WE
from screentinker_native.platform.windows import webview2_abi as ABI
from screentinker_native.ui import webview2_host as H

ROOT = os.path.join(os.path.dirname(__file__), "..")


# ------------------------------------------------------------------------------------- the switch
def test_off_unless_switched_on():
    assert WE.wanted({}) is False
    assert WE.wanted(None) is False
    assert WE.wanted({"web_engine": "webview2"}) is True
    assert WE.wanted({"web_engine": " WebView2 "}) is True
    assert WE.wanted({"web_engine": "chromium"}) is False


def test_environment_then_admin_config_override_the_dashboard():
    p_on, p_off = {"web_engine": "webview2"}, {}
    assert WE.wanted(p_off, system_value="webview2") is True
    assert WE.wanted(p_on, system_value="qtwebengine") is False
    assert WE.wanted(p_on, system_value="qtwebengine", env_value="webview2") is True
    assert WE.wanted(p_off, system_value="webview2", env_value="qtwebengine") is False
    # Anything else is no statement: the next source decides.
    assert WE.wanted(p_on, system_value="", env_value="yes") is True
    assert WE.wanted(p_off, system_value=1, env_value=None) is False


# ------------------------------------------------------------------------------------- the route
def test_which_items_may_go_to_webview2():
    assert WE.routable("youtube", youtube=True)
    assert WE.routable("html", bundle=True) and WE.routable("web", bundle=True)
    assert WE.routable("web", widget_type="webpage")
    assert not WE.routable("web", widget_type="clock")                 # other widgets: bridges in Slot.qml
    assert not WE.routable("web", widget_type="webpage", slide=True)
    assert not WE.routable("web", youtube=True)                         # a YouTube URL it could not parse
    assert not WE.routable("video") and not WE.routable("image") and not WE.routable("external")


@pytest.mark.parametrize("kw", [dict(surface="zone:z1"), dict(surface="trigger"), dict(mode="zones"),
                                dict(mode="wallzones"), dict(wall=True), dict(group=True),
                                dict(follower=True), dict(rotation=90), dict(rotation=180)])
def test_only_full_screen_single_mode_upright(kw):
    assert not WE.routable("youtube", youtube=True, **kw)


def test_overlays_that_hide_the_native_window():
    assert not WE.covered({})
    assert not WE.covered({"statusVisible": False, "identifyName": "", "dim": 0.5})
    for k, v in (("statusVisible", True), ("menuOpen", True), ("shareActive", True), ("rtcActive", True),
                 ("identifyName", "Lobby"), ("kioskShown", True), ("attractVisible", True),
                 ("triggerVisible", True), ("blank", True)):
        assert WE.covered({k: v}), k
    # PERSISTENT things are never a cover: they would leave the screen black for as long as they stay.
    # PiP is a reason not to route instead; the share code badge stays under the page.
    assert "pips" not in WE.COVER_PROPS and "shareCode" not in WE.COVER_PROPS
    assert not WE.covered({"pips": [{"id": "p"}], "shareCode": "123456"})
    assert WE.why_not("youtube", youtube=True, pip=True) == "picture-in-picture is up"


def test_why_not_names_the_reason():
    assert WE.why_not("youtube", youtube=True) is None
    assert WE.why_not("youtube", youtube=True, rotation=90) == "screen rotated 90"
    assert WE.why_not("youtube", youtube=True, mode="zones") == "layout mode zones"
    assert WE.why_not("web", widget_type="clock") == "a clock widget"


def test_console_bridge_events():
    assert WE.console_event("ST_YT ended") == ("ended", "")
    assert WE.console_event("ST_YT duration 93.5") == ("yt_length", "93.5")
    assert WE.console_event("ST_YT duration 0") is None
    assert WE.console_event("ST_YT duration -1") == ("yt_length", "-1.0"), "a live stream"
    assert WE.console_event("ST_YT duration x") is None
    assert WE.console_event("ST_BUNDLE_SKIP tok reason") == ("bundle_skip", "tok reason")
    assert WE.console_event("hello") is None and WE.console_event(None) is None
    # The bridge posts only ST_ lines, only from the top window.
    assert "window!==window.top" in WE.BRIDGE_JS and "indexOf('ST_')===0" in WE.BRIDGE_JS
    assert "chrome.webview" in WE.BRIDGE_JS


def test_html_items_are_served_next_to_their_base_url():
    assert WE.doc_url("https://screentinker.com", 3) == "https://screentinker.com/st-wv2-doc-3.html"
    assert WE.doc_url("http://srv:3001/", 1) == "http://srv:3001/st-wv2-doc-1.html"
    assert WE.doc_url("https://h/sub/", 2) == "https://h/sub/st-wv2-doc-2.html"
    assert WE.doc_url("about:blank", 1) is None and WE.doc_url(None, 1) is None


def test_the_capability_rule():
    assert WE.declare_no_h264(False, False, None) is True
    assert WE.declare_no_h264(False, True, True) is False           # WebView2 in use, plays H.264
    assert WE.declare_no_h264(False, True, False) is True
    assert WE.declare_no_h264(False, False, True) is True           # not in use (failed, switched off)
    assert WE.declare_no_h264(True, False, None) is False
    assert WE.declare_no_h264(None, False, None) is False


# ------------------------------------------------------------------------------------- the ABI table
def test_the_table_is_generated_from_a_pinned_sdk_header():
    assert ABI.SDK_VERSION == "1.0.4402.50"
    assert len(ABI.HEADER_SHA256) == 64
    src = open(os.path.join(ROOT, "screentinker_native", "platform", "windows", "webview2_abi.py")).read()
    assert "GENERATED, do not edit" in src
    ps1 = open(os.path.join(ROOT, "packaging", "windows", "build.ps1")).read()
    assert '$wv2Version = "%s"' % ABI.SDK_VERSION in ps1, "build.ps1 downloads the SDK the table came from"
    assert "webview2_abi_gen.py" in ps1 and "--check" in ps1


def test_every_vtable_is_its_base_plus_its_own_methods():
    for name, d in ABI.INTERFACES.items():
        base = 3 if d["base"] == "IUnknown" else ABI.INTERFACES[d["base"]]["slots"]
        assert base + len(d["methods"]) == d["slots"], name


def _slot(iface, method):
    """The vtable slot of a method: IUnknown's three, then each base's own, then the interface's."""
    chain = []
    n = iface
    while n != "IUnknown":
        chain.append(n)
        n = ABI.INTERFACES[n]["base"]
    slot = 3
    for n in reversed(chain):
        names = [m[0] for m in ABI.INTERFACES[n]["methods"]]
        if n == iface or method in names:
            if method in names:
                return slot + names.index(method)
        slot += len(names)
    raise KeyError(method)


def test_known_iids_and_slots():
    # IIDs and slot numbers as WebView2.h (SDK 1.0.4402.50) defines them.
    assert ABI.INTERFACES["ICoreWebView2"]["iid"] == "76eceacb-0462-4d94-ac83-423a6793775e"
    assert ABI.INTERFACES["ICoreWebView2Controller"]["iid"] == "4d00c0d1-9434-4eb6-8078-8697a560334f"
    assert ABI.INTERFACES["ICoreWebView2_8"]["base"] == "ICoreWebView2_7"
    assert _slot("ICoreWebView2Controller", "get_IsVisible") == 3
    assert _slot("ICoreWebView2Controller", "put_Bounds") == 6
    assert _slot("ICoreWebView2Controller", "get_CoreWebView2") == 25
    assert _slot("ICoreWebView2Environment", "CreateCoreWebView2Controller") == 3
    assert _slot("ICoreWebView2Environment", "CreateWebResourceResponse") == 4
    assert _slot("ICoreWebView2", "get_Settings") == 3
    assert _slot("ICoreWebView2", "Navigate") == 5
    assert _slot("ICoreWebView2_8", "put_IsMuted") == ABI.INTERFACES["ICoreWebView2_7"]["slots"] + 3
    for h in [n for n in ABI.INTERFACES if n.endswith("Handler")]:
        assert [m[0] for m in ABI.INTERFACES[h]["methods"]] == ["Invoke"], h


def test_the_backend_calls_only_methods_the_table_has():
    src = open(os.path.join(ROOT, "screentinker_native", "platform", "windows", "webview2.py")).read()
    import re
    called = set(re.findall(r"\.((?:get|put|add)_\w+|Navigate|ExecuteScript|AddScriptToExecuteOnDocumentCreated|"
                            r"AddWebResourceRequestedFilter|CreateCoreWebView2Controller|CreateWebResourceResponse|"
                            r"NotifyParentWindowPositionChanged|TryGetWebMessageAsString|Close)\(", src))
    called |= set(re.findall(r'"((?:add|put)_\w+)"', src))
    have = {m[0] for d in ABI.INTERFACES.values() for m in d["methods"]}
    assert called and called <= have, called - have


def test_the_generator_reads_the_c_vtable_structs():
    import importlib.util
    spec = importlib.util.spec_from_file_location("gen", os.path.join(ROOT, "packaging", "windows", "webview2_abi_gen.py"))
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)
    excerpt = '''
    MIDL_INTERFACE("4d00c0d1-9434-4eb6-8078-8697a560334f")
    ICoreWebView2Controller : public IUnknown
    typedef struct ICoreWebView2ControllerVtbl
    {
        BEGIN_INTERFACE
        DECLSPEC_XFGVIRT(IUnknown, QueryInterface)
        HRESULT ( STDMETHODCALLTYPE *QueryInterface )(
            ICoreWebView2Controller * This,
            /* [in] */ REFIID riid,
            /* [annotation][iid_is][out] */
            _COM_Outptr_  void **ppvObject);
        DECLSPEC_XFGVIRT(IUnknown, AddRef)
        ULONG ( STDMETHODCALLTYPE *AddRef )(
            ICoreWebView2Controller * This);
        DECLSPEC_XFGVIRT(IUnknown, Release)
        ULONG ( STDMETHODCALLTYPE *Release )(
            ICoreWebView2Controller * This);
        DECLSPEC_XFGVIRT(ICoreWebView2Controller, get_IsVisible)
        /* [propget] */ HRESULT ( STDMETHODCALLTYPE *get_IsVisible )(
            ICoreWebView2Controller * This,
            /* [retval][out] */ BOOL *isVisible);
        DECLSPEC_XFGVIRT(ICoreWebView2Controller, put_Bounds)
        /* [propput] */ HRESULT ( STDMETHODCALLTYPE *put_Bounds )(
            ICoreWebView2Controller * This,
            /* [in] */ RECT bounds);
        END_INTERFACE
    } ICoreWebView2ControllerVtbl;
    '''
    gen.NEEDED = ["ICoreWebView2Controller"]
    t = gen.parse(excerpt)["ICoreWebView2Controller"]
    assert t["iid"] == "4d00c0d1-9434-4eb6-8078-8697a560334f" and t["slots"] == 5
    assert t["methods"] == [("get_IsVisible", "HRESULT", (("out retval", "BOOL*", "isVisible"),)),
                            ("put_Bounds", "HRESULT", (("in", "RECT", "bounds"),))]


# ------------------------------------------------------------------------------------- comtypes build
class _FakeCT:
    """Enough of comtypes for build_interfaces: classes record their _methods_ when assigned."""

    class IUnknown:
        _methods_ = []

    @staticmethod
    def GUID(s):
        return s

    HRESULT = ctypes.c_long

    @staticmethod
    def COMMETHOD(idl, restype, name, *args):
        return (name, restype, args)

    @staticmethod
    def POINTER(cls):
        return type("P_" + cls.__name__, (ctypes.c_void_p,), {"_iface": cls})


def test_build_interfaces_slot_counts_and_types():
    from screentinker_native.platform.windows import webview2 as W
    I = W.build_interfaces(_FakeCT)
    assert set(I) == set(ABI.INTERFACES)
    for name, cls in I.items():
        own = cls.__dict__["_methods_"]
        assert [m[0] for m in own] == [m[0] for m in ABI.INTERFACES[name]["methods"]], name
        assert cls._iid_ == "{%s}" % ABI.INTERFACES[name]["iid"]
    # Derived interfaces really derive (comtypes counts the base's slots first).
    assert issubclass(I["ICoreWebView2_8"], I["ICoreWebView2"])

    def args(iface, meth):
        return {m[0]: m[2] for m in I[iface].__dict__["_methods_"]}[meth]

    # The calls the backend makes get concrete types, never the c_void_p of an unused slot.
    assert args("ICoreWebView2Controller", "put_Bounds")[0][1] is ctypes.wintypes.RECT
    assert args("ICoreWebView2Controller", "put_IsVisible")[0][1] is ctypes.wintypes.BOOL
    assert args("ICoreWebView2Controller", "get_CoreWebView2")[0][0] == ["out", "retval"]
    assert args("ICoreWebView2", "Navigate")[0][1] is ctypes.c_wchar_p
    assert args("ICoreWebView2", "add_NavigationCompleted")[1][1]._type_ is W.EventRegistrationToken
    assert args("ICoreWebView2", "AddWebResourceRequestedFilter")[1][1] is ctypes.c_int
    assert args("ICoreWebView2WebMessageReceivedEventArgs", "TryGetWebMessageAsString")[0][1]._type_ is ctypes.c_void_p
    assert args("ICoreWebView2Environment", "CreateWebResourceResponse")[0][1] is ctypes.c_void_p   # IStream*
    # Handlers we implement get raw addresses for interface arguments (we AddRef them ourselves).
    assert [a[1] for a in args("ICoreWebView2CreateCoreWebView2ControllerCompletedHandler", "Invoke")] == \
        [ctypes.c_long, ctypes.c_void_p]
    assert args("ICoreWebView2ExecuteScriptCompletedHandler", "Invoke")[1][1] is ctypes.c_wchar_p


def test_no_comtypes_means_no_backend():
    # On this OS there is no comtypes: the default factory refuses, the host falls back.
    with pytest.raises(Exception):
        H._default_factory()


# ------------------------------------------------------------------------------------- the host
class FakeTimer:
    def __init__(self, ms, fn):
        self.ms, self.fn, self.active = ms, fn, False

    def start(self):
        self.active = True

    def stop(self):
        self.active = False

    def fire(self):
        assert self.active, "timer not running"
        self.active = False
        self.fn()


class FakeWindow:
    def __init__(self):
        self.visible = False
        self.destroyed = False

    def native_handle(self):
        return 4242

    def follow_stage(self):
        return 1920, 1080

    def show(self):
        self.visible = True

    def hide(self):
        self.visible = False

    def destroy(self):
        self.destroyed = True

    def grab_screen(self):
        return "SCREEN"


class FakeBackend:
    def __init__(self):
        self.calls = []
        self.on_done = self.exec_cb = None
        self.muted = None
        self.served = (None, None)
        self.closed = False

    def start(self, hwnd, udf, on_done):
        self.calls.append(("start", hwnd, udf))
        self.on_done = on_done

    def navigate(self, url):
        self.calls.append(("navigate", url))

    def serve(self, url, html):
        self.served = (url, html)

    def execute(self, js, cb):
        self.calls.append(("execute", js))
        self.exec_cb = cb

    def set_bounds(self, w, h):
        self.calls.append(("bounds", w, h))

    def set_visible(self, v):
        self.calls.append(("visible", v))

    def set_muted(self, m):
        self.muted = m

    def notify_moved(self):
        pass

    def close(self):
        self.closed = True

    def navigated(self):
        return [c[1] for c in self.calls if c[0] == "navigate"]


PROBE_YES = json.dumps(json.dumps({"h264": "probably", "vp9": "probably", "mse": True}))
PROBE_NO = json.dumps(json.dumps({"h264": "", "vp9": "probably", "mse": False}))


def make_host(tmp_path, backend=None, factory=None):
    be = backend or FakeBackend()
    win = FakeWindow()
    timers = []
    states = []

    def timer(ms, fn):
        t = FakeTimer(ms, fn)
        timers.append(t)
        return t

    stage = types.SimpleNamespace(muted=False, window=None)
    host = H.WebView2Host(stage, str(tmp_path), backend_factory=factory or (lambda: be),
                          on_state=lambda *a: states.append(a), timer_factory=timer,
                          window_factory=lambda st: win)
    start_t, ready_t, settle_t = timers
    return types.SimpleNamespace(host=host, be=be, win=win, states=states, start_t=start_t, ready_t=ready_t,
                                 settle_t=settle_t, stage=stage, timers=timers)


def ready(t, probe=PROBE_YES):
    t.host.set_wanted(True)
    assert t.be.calls[0] == ("start", 4242, os.path.join(str(t.host.state_dir), "webview2"))
    t.be.on_done(True, "")
    assert t.be.navigated()[-1] == "about:blank"
    t.be.on_navigation(True, 0)
    t.be.exec_cb(probe)
    return t


def test_switch_off_means_qtwebengine(tmp_path):
    t = make_host(tmp_path)
    assert t.host.state == H.OFF and not t.host.usable
    assert t.host.load("t1", {"kind": "youtube", "html": "<p>", "baseUrl": "https://screentinker.com"},
                       None, None, None) is False
    assert t.be.calls == []


def test_on_with_a_runtime_uses_webview2(tmp_path):
    t = ready(make_host(tmp_path))
    assert t.host.state == H.READY and t.host.usable and t.host.h264 is True
    assert t.states[-1] == (H.READY, True, "")
    assert ("bounds", 1920, 1080) in t.be.calls


def test_runtime_missing_falls_back(tmp_path):
    def missing():
        raise RuntimeError("the WebView2 Runtime is not installed")
    t = make_host(tmp_path, factory=missing)
    t.host.set_wanted(True)
    assert t.host.state == H.FAILED and not t.host.usable
    assert "not installed" in t.host.why
    assert t.states[-1][0] == H.FAILED


def test_com_failure_falls_back(tmp_path):
    t = make_host(tmp_path)
    t.host.set_wanted(True)
    t.be.on_done(False, "CreateCoreWebView2Controller failed (0x80004005)")
    assert t.host.state == H.FAILED and not t.host.usable and t.be.closed and t.win.destroyed


def test_a_backend_that_raises_on_start_falls_back(tmp_path):
    be = FakeBackend()
    be.start = lambda *a: (_ for _ in ()).throw(OSError("COM error"))
    t = make_host(tmp_path, backend=be)
    t.host.set_wanted(True)
    assert t.host.state == H.FAILED and "COM error" in t.host.why


def test_no_answer_falls_back(tmp_path):
    t = make_host(tmp_path)
    t.host.set_wanted(True)
    t.start_t.fire()
    assert t.host.state == H.FAILED and "no answer" in t.host.why


def test_a_runtime_without_h264_is_not_used(tmp_path):
    t = ready(make_host(tmp_path), probe=PROBE_NO)
    assert t.host.state == H.FAILED and t.host.h264 is False and not t.host.usable


def _load(t, token="t1", spec=None):
    got = {"ready": [], "events": [], "failed": []}
    spec = spec or {"kind": "youtube", "html": "<html>yt</html>", "baseUrl": "https://screentinker.com", "muted": False}
    ok = t.host.load(token, spec, got["ready"].append, lambda tok, e, d: got["events"].append((tok, e, d)),
                     lambda tok, why, refuse=True: got["failed"].append((tok, why)) or got.setdefault("refuse", []).append(refuse))
    return ok, got


def test_an_html_item_loads_hidden_and_muted_then_shows_when_revealed(tmp_path):
    t = ready(make_host(tmp_path))
    ok, got = _load(t)
    assert ok and t.be.served == ("https://screentinker.com/st-wv2-doc-1.html", "<html>yt</html>")
    assert t.be.navigated()[-1] == "https://screentinker.com/st-wv2-doc-1.html"
    assert t.be.muted is True and t.win.visible is False
    t.be.on_navigation(True, 0)
    t.settle_t.fire()
    assert got["ready"] == ["t1"]
    t.host.on_main_shown("t1")
    assert t.win.visible is True and t.be.muted is False
    # The player's mute and the item's own mute both silence it.
    t.stage.muted = True
    t.host.on_mute_changed()
    assert t.be.muted is True


def test_a_page_that_never_finishes_is_shown_anyway(tmp_path):
    t = ready(make_host(tmp_path))
    _, got = _load(t, spec={"kind": "web", "source": "https://srv/api/widgets/w/render", "muted": True})
    assert t.be.navigated()[-1] == "https://srv/api/widgets/w/render"
    t.ready_t.fire()
    assert got["ready"] == ["t1"]


def test_another_item_on_the_main_surface_hides_it(tmp_path):
    t = ready(make_host(tmp_path))
    _load(t)
    t.be.on_navigation(True, 0)
    t.settle_t.fire()
    t.host.on_main_shown("t1")
    t.host.on_main_shown("t2")
    assert t.win.visible is False and t.be.muted is True
    assert t.be.navigated()[-1] == "about:blank" and t.host.current is None


def test_overlays_hide_it_and_it_comes_back(tmp_path):
    t = ready(make_host(tmp_path))
    _load(t)
    t.be.on_navigation(True, 0)
    t.settle_t.fire()
    t.host.on_main_shown("t1")
    t.host.set_covered(True)
    assert t.win.visible is False and t.host.grab() is None
    t.host.set_covered(False)
    assert t.win.visible is True and t.host.grab() == "SCREEN"


def test_the_page_events_reach_the_engine(tmp_path):
    t = ready(make_host(tmp_path))
    _, got = _load(t)
    t.be.on_message("ST_YT duration 61")
    t.be.on_message("ST_YT ended")
    t.be.on_message("ST_BUNDLE_SKIP k done")
    t.be.on_message("something else")
    assert got["events"] == [("t1", "yt_length", "61.0"), ("t1", "ended", ""), ("t1", "bundle_skip", "k done")]


def test_a_page_that_fails_goes_back_but_webview2_stays(tmp_path):
    t = ready(make_host(tmp_path))
    _, got = _load(t)
    t.be.on_navigation(False, 7)
    assert got["failed"] and got["failed"][0][0] == "t1"
    assert t.host.usable


def test_a_dead_browser_process_falls_back_and_is_started_again(tmp_path):
    made = []

    def factory():
        made.append(FakeBackend())
        return made[-1]
    t = make_host(tmp_path, factory=factory)
    t.host.set_wanted(True)

    def come_up():
        made[-1].on_done(True, "")
        made[-1].on_navigation(True, 0)
        made[-1].exec_cb(PROBE_YES)
    come_up()
    _, got = _load(t)
    made[-1].on_process_failed(0)
    assert got["failed"] and got["failed"][0][0] == "t1"
    assert t.host.state == H.FAILED and not t.host.usable
    assert t.timers[-1].active and t.timers[-1].ms == H.RETRY_MS[0]
    t.timers[-1].fire()
    assert len(made) == 2 and t.host.state == H.STARTING
    made[-1].on_done(False, "no runtime now")              # a start that fails after a crash: again, later
    assert t.timers[-1].active and t.timers[-1].ms == H.RETRY_MS[1]
    t.timers[-1].fire()
    come_up()
    assert t.host.usable
    for ms in H.RETRY_MS[2:] + (H.RETRY_MS[-1],) * 2:      # it keeps dying: less often, never given up
        made[-1].on_process_failed(1)
        assert t.timers[-1].ms == ms
        t.timers[-1].fire()
        come_up()
    t.host._ready_at -= H.STEADY_S + 1                     # it worked for an hour: soon again
    made[-1].on_process_failed(0)
    assert t.timers[-1].ms == H.RETRY_MS[0]
    t.host.set_wanted(False)
    assert not t.timers[-1].active and t.host.state == H.OFF, "switched off: not started again"


def test_a_helper_process_webview2_repairs_itself_changes_nothing(tmp_path):
    t = ready(make_host(tmp_path))
    _, got = _load(t)
    for kind in H.SELF_REPAIRED:
        t.be.on_process_failed(kind)
    assert t.host.usable and not got["failed"]


def test_a_start_that_never_worked_is_not_tried_again(tmp_path):
    t = make_host(tmp_path)
    t.host.set_wanted(True)
    t.be.on_done(False, "no runtime")
    assert t.host.state == H.FAILED and len(t.timers) == 3


def test_switching_off_hands_the_item_back(tmp_path):
    t = ready(make_host(tmp_path))
    _, got = _load(t)
    t.host.set_wanted(False)
    assert got["failed"] and t.host.state == H.OFF and t.be.closed and not t.host.usable


def test_the_same_page_again_is_not_reloaded(tmp_path):
    t = ready(make_host(tmp_path))
    spec = {"kind": "web", "source": "https://srv/api/widgets/w/render?rev=1", "muted": False}
    _load(t, "t1", spec)
    t.be.on_navigation(True, 0)
    t.settle_t.fire()
    n = len(t.be.navigated())
    _, got = _load(t, "t2", spec)
    assert got["ready"] == ["t2"] and len(t.be.navigated()) == n


def test_drop_hands_back_the_current_item(tmp_path):
    t = ready(make_host(tmp_path))
    _, got = _load(t)
    t.host.drop("the screen was rotated")
    assert got["failed"] == [("t1", "the screen was rotated")] and t.host.usable
    assert got["refuse"] == [False], "not this page's fault: no refusal until the next playlist"


def test_only_a_failed_page_is_refused(tmp_path):
    t = ready(make_host(tmp_path))
    _, got = _load(t)
    t.be.on_navigation(False, 7)
    assert got["refuse"] == [True]


# ------------------------------------------------------------------------------------- the engine
def _engine():
    pytest.importorskip("PySide6.QtCore")
    from screentinker_native.player import engine
    return engine


class FakeHost:
    def __init__(self, usable=True, takes=True):
        self.usable = usable
        self.takes = takes
        self.loaded = []

    def load(self, tok, spec, on_ready, on_event, on_failed):
        self.loaded.append((tok, spec))
        return self.takes


def _fake_engine(host, mode="single", rotation=0):
    shown = []
    from screentinker_native.player.items import Item  # noqa: F401
    fe = types.SimpleNamespace(
        config=types.SimpleNamespace(server_url="http://srv", device_id="d"),
        app=types.SimpleNamespace(webview2=host, slide_pages=None),
        wall=None, group_id=None, mode=mode, skip_tokens={}, surface_token={}, tokens={}, token_seq=0,
        fisheye_views={}, _wv2_refused=set(),
        controller=types.SimpleNamespace(wall_follower=False),
        bundles=types.SimpleNamespace(get=lambda cid, rev: "<html>bundle</html>"),
        stage=types.SimpleNamespace(rotation=rotation,
                                    showItem=types.SimpleNamespace(emit=lambda sid, d: shown.append((sid, d)))),
        shown=shown)
    e = _engine()
    fe._new_token = types.MethodType(e.PlaybackEngine._new_token, fe)
    fe._attach_fisheye = lambda *a: None
    fe._attach_chime = lambda *a: None
    fe.shaders = types.SimpleNamespace(resolve=lambda t: None)
    fe.item_dict = types.MethodType(e.PlaybackEngine.item_dict, fe)
    fe._external_ready = fe._external_event = fe._external_failed = lambda *a: None
    return e, fe


YT = {"mime_type": "video/youtube", "remote_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "filename": "yt"}


def test_render_hands_a_youtube_item_to_webview2(tmp_path):
    from screentinker_native.player.items import Item
    host = FakeHost()
    e, fe = _fake_engine(host)
    tok = e.PlaybackEngine.render(fe, Item.parse(YT), "main")
    assert fe.shown[-1][1]["kind"] == "external" and fe.shown[-1][1]["token"] == tok
    assert host.loaded[0][1]["kind"] == "youtube" and host.loaded[0][1]["baseUrl"] == "https://screentinker.com"
    assert "youtube.com/embed/dQw4w9WgXcQ" in host.loaded[0][1]["html"]


def test_render_hands_a_cached_bundle_to_webview2(tmp_path):
    from screentinker_native.player.items import Item, BUNDLE_MIME
    host = FakeHost()
    e, fe = _fake_engine(host)
    e.PlaybackEngine.render(fe, Item.parse({"content_id": "b1", "content_rev": 2, "mime_type": BUNDLE_MIME,
                                            "filename": "live.zip"}), "main")
    assert fe.shown[-1][1]["kind"] == "external"
    assert host.loaded[0][1]["kind"] == "html" and host.loaded[0][1]["baseUrl"] == "http://srv/"


@pytest.mark.parametrize("host,mode,rotation,surface", [
    (None, "single", 0, "main"), (FakeHost(usable=False), "single", 0, "main"),
    (FakeHost(), "zones", 0, "main"), (FakeHost(), "single", 90, "main"), (FakeHost(), "single", 0, "zone:z")])
def test_render_keeps_qtwebengine_otherwise(host, mode, rotation, surface):
    from screentinker_native.player.items import Item
    e, fe = _fake_engine(host, mode=mode, rotation=rotation)
    e.PlaybackEngine.render(fe, Item.parse(YT), surface)
    assert fe.shown[-1][1]["kind"] == "youtube"
    if host is not None:
        assert host.loaded == []


def test_an_item_webview2_cannot_take_after_all_goes_to_qtwebengine_with_its_token():
    from screentinker_native.player.items import Item
    host = FakeHost(takes=False)
    e, fe = _fake_engine(host)
    tok = e.PlaybackEngine.render(fe, Item.parse(YT), "main")
    assert [d["kind"] for _, d in fe.shown] == ["external", "youtube"]
    assert fe.shown[-1][1]["token"] == tok


def test_the_empty_slot_is_on_the_surface_before_the_host_can_say_ready():
    from screentinker_native.player.items import Item
    e, fe = _fake_engine(None)
    order = []

    class Instant(FakeHost):
        def load(self, tok, spec, on_ready, on_event, on_failed):
            order.append(("load", [d["kind"] for _, d in fe.shown]))
            return True
    fe.app.webview2 = Instant()
    e.PlaybackEngine.render(fe, Item.parse(YT), "main")
    assert order == [("load", ["external"])]


def test_a_load_that_raises_returns_false_without_calling_back(tmp_path):
    t = ready(make_host(tmp_path))
    t.be.navigate = lambda url: (_ for _ in ()).throw(OSError("COM error"))
    ok, got = _load(t)
    assert ok is False and got["failed"] == [] and t.host.state == H.FAILED


def test_an_item_refused_this_payload_stays_in_qtwebengine():
    from screentinker_native.player.items import Item
    host = FakeHost()
    e, fe = _fake_engine(host)
    it = Item.parse(YT)
    fe._wv2_refused.add(it.key)
    e.PlaybackEngine.render(fe, it, "main")
    assert fe.shown[-1][1]["kind"] == "youtube" and host.loaded == []


def test_a_failed_page_is_shown_again_in_qtwebengine():
    from screentinker_native.player.items import Item
    host = FakeHost()
    e, fe = _fake_engine(host)
    it = Item.parse(YT)
    fe.main_item = it
    fe.main_token = e.PlaybackEngine.render(fe, it, "main")
    fe.app.log_remote = lambda *a: None
    fe.controller.plays_to_end = lambda it: False
    fe.controller.current_ends_at = 0
    fe.render = types.MethodType(e.PlaybackEngine.render, fe)
    e.PlaybackEngine._external_failed(fe, fe.main_token, "page did not load")
    assert fe.shown[-1][1]["kind"] == "youtube" and fe.main_token == fe.shown[-1][1]["token"]


def test_the_main_surface_shown_event_reaches_the_host():
    src = open(os.path.join(ROOT, "screentinker_native", "player", "engine.py")).read()
    assert 'if surface == "main" and event == "shown":' in src and "host.on_main_shown(token)" in src
    assert "spec = webview2_spec(self, it, d, surface)" in src


# ------------------------------------------------------------------------------------- app, stage, QML
def test_the_capability_follows_webview2():
    from screentinker_native.app import App
    from screentinker_native.ui import codec_probe as P

    def caps(webview2):
        app = types.SimpleNamespace(_brightness_supported=False, audience=types.SimpleNamespace(available=False),
                                    slide_h264=False, web_h264=False, webview2=webview2)
        return App.capabilities(app)

    assert P.NO_H264_CAPABILITY in caps(None)
    assert P.NO_H264_CAPABILITY not in caps(types.SimpleNamespace(usable=True, h264=True))
    assert P.NO_H264_CAPABILITY in caps(types.SimpleNamespace(usable=False, h264=True))
    assert P.NO_H264_CAPABILITY in caps(types.SimpleNamespace(usable=False, h264=False))


def test_the_app_reads_the_switch_from_each_payload(monkeypatch):
    from screentinker_native.app import App
    got = []
    app = types.SimpleNamespace(config=types.SimpleNamespace(system_value=lambda k, d=None: None),
                                webview2=types.SimpleNamespace(set_wanted=got.append), _web_engine_wanted=False)
    monkeypatch.delenv(WE.ENV_VAR, raising=False)
    App.set_web_engine_wanted(app, {"web_engine": "webview2"})
    App.set_web_engine_wanted(app, {})
    monkeypatch.setenv(WE.ENV_VAR, "webview2")
    App.set_web_engine_wanted(app, {})
    assert got == [True, False, True]


def test_stage_tells_the_host_about_overlays_and_grabs_its_pixels():
    pytest.importorskip("PySide6.QtCore")
    from screentinker_native.ui.stage import Stage

    class Ov:
        def __init__(self):
            self.covered = []
            self.img = None

        def set_covered(self, c):
            self.covered.append(c)

        def on_mute_changed(self):
            pass

        def grab(self):
            return self.img

    st = Stage(types.SimpleNamespace())
    ov = Ov()
    st.native_overlay = ov
    st.set("statusVisible", False)
    st.set("menuOpen", True)
    st.set("menuOpen", False)
    assert ov.covered[-2:] == [True, False]

    class Img:
        def isNull(self):
            return False
    ov.img = Img()
    st.window = types.SimpleNamespace(grabWindow=lambda: "SCENE")
    assert st._grab() is ov.img
    ov.img = None
    assert st._grab() == "SCENE"


def test_qml_has_the_external_slot():
    qml = os.path.join(ROOT, "screentinker_native", "ui", "qml")
    slot = open(os.path.join(qml, "Slot.qml")).read()
    surface = open(os.path.join(qml, "Surface.qml")).read()
    main = open(os.path.join(qml, "Main.qml")).read()
    assert 'else if (it.kind === "external") loader.sourceComponent = externalComp' in slot
    assert "id: externalComp" in slot
    assert "function externalReady(token)" in surface and 's.kind === "external"' in surface
    assert "function onExternalReady(sid, token)" in main


# ------------------------------------------------------------------------------------- real QML
QT_CHILD = os.environ.get("ST_WV2_QT_CHILD") == "1"


def test_qml_in_a_fresh_process():
    """The external slot through the real Surface.qml / Slot.qml, offscreen, in a child process."""
    if QT_CHILD:
        pytest.skip("this is the child")
    pytest.importorskip("PySide6.QtQml")
    pytest.importorskip("PySide6.QtWebEngineQuick")
    import subprocess
    import sys
    env = dict(os.environ, ST_WV2_QT_CHILD="1", QT_QPA_PLATFORM="offscreen",
               QTWEBENGINE_CHROMIUM_FLAGS="--no-sandbox --disable-gpu")
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "-k", "test_qt_", __file__],
                       env=env, capture_output=True, text=True, timeout=180, cwd=ROOT)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-1500:]
    assert " passed" in r.stdout, r.stdout[-500:]


def test_qt_external_slot_is_revealed_when_python_says_ready():
    if not QT_CHILD:
        pytest.skip("runs in the child process")
    from PySide6 import QtCore
    from PySide6.QtWebEngineQuick import QtWebEngineQuick
    QtWebEngineQuick.initialize()
    from PySide6.QtGui import QGuiApplication
    from PySide6.QtQml import QQmlComponent, QQmlEngine
    from screentinker_native.ui.stage import Stage

    events = []

    class CB:
        def on_slot_event(self, *a):
            events.append(a)

        def on_slot_position(self, *a):
            pass

    app = QGuiApplication.instance() or QGuiApplication([])
    stage = Stage(CB())
    engine = QQmlEngine()
    engine.rootContext().setContextProperty("stage", stage)
    qml_dir = os.path.join(ROOT, "screentinker_native", "ui", "qml")
    comp = QQmlComponent(engine)
    comp.setData(b"""import QtQuick
Item {
    width: 320; height: 240
    Surface { id: s; objectName: "s"; anchors.fill: parent; surfaceId: "main" }
    Connections {
        target: stage
        function onShowItem(sid, item) { s.show(item) }
        function onExternalReady(sid, token) { s.externalReady(token) }
    }
}""", QtCore.QUrl.fromLocalFile(os.path.join(qml_dir, "Wv2Probe.qml")))
    root = comp.create()
    assert root is not None, comp.errorString()
    stage.showItem.emit("main", {"kind": "external", "token": "t1", "source": "", "muted": False,
                                 "fit": "contain", "loop": False, "live": False})
    for _ in range(20):
        app.processEvents()
    assert not [e for e in events if e[2] in ("ready", "shown", "failed")], events
    stage.externalReady.emit("main", "t1")
    for _ in range(20):
        app.processEvents()
    assert ("main", "t1", "ready", "") in events, events
    assert ("main", "t1", "shown", "") in events, events
    # A token that is not an external slot is ignored.
    stage.externalReady.emit("main", "nope")
    app.processEvents()
    # The host window: a native window that follows the player window, never activated.
    from PySide6.QtGui import QWindow
    owner = QWindow()
    owner.setGeometry(10, 20, 640, 360)
    w = H._qt_window(types.SimpleNamespace(window=owner))
    assert isinstance(w.native_handle(), int)
    assert w.follow_stage() == (640, 360)
    assert w.w.transientParent() is owner
    assert w.w.flags() & QtCore.Qt.WindowType.WindowDoesNotAcceptFocus
    w.show(); w.hide(); w.destroy()
    del root


def test_an_html_item_without_a_web_base_stays_in_qtwebengine_alone(tmp_path):
    t = ready(make_host(tmp_path))
    ok, got = _load(t, spec={"kind": "html", "html": "<p>", "baseUrl": "about:blank"})
    assert ok is False and got["failed"] == [] and t.host.usable



# ------------------------------------------------------------------------------------- startup race
# The real engine, the real host (fake backend, timers and window) and the app's glue, as on a VM:
# a cached playlist plays before WebView2 is ready, then WebView2 becomes ready.
def _system(tmp_path, monkeypatch):
    pytest.importorskip("PySide6.QtCore")
    from PySide6.QtCore import QCoreApplication
    QCoreApplication.instance() or QCoreApplication([])
    from test_wall_zones import FakeApp, _Sig
    from screentinker_native.player.engine import PlaybackEngine
    from screentinker_native.app import App
    monkeypatch.delenv(WE.ENV_VAR, raising=False)
    t = make_host(tmp_path)
    app = FakeApp(tmp_path)
    app.stage.externalReady = _Sig(app.stage.log, "external_ready")
    app.config.system_value = lambda k, d=None: None
    app.webview2 = t.host
    app._web_engine_wanted = False
    refreshes = []
    app.link = types.SimpleNamespace(request_refresh=lambda force=False: refreshes.append(force))
    app.set_web_engine_wanted = lambda p: App.set_web_engine_wanted(app, p)
    t.host._on_state = lambda *a: App._on_web_engine_state(app, *a)
    e = PlaybackEngine(app)
    e.kiosk_config = lambda it: None
    app.engine = e
    t.app, t.e, t.refreshes = app, e, refreshes
    return t


def _payload(on):
    p = {"assignments": [{"content_id": "c-yt", "mime_type": "video/youtube", "filename": "Lofi live now",
                          "remote_url": "https://www.youtube.com/watch?v=jfKfPfyJRdk", "duration_sec": 10}]}
    if on:
        p["web_engine"] = "webview2"
    return p


def _kinds(t):
    return [(a[2].get("kind"), a[2].get("token")) for a in t.app.stage.take() if a[0] == "show" and a[1] == "main"]


def _become_ready(t):
    t.be.on_done(True, "")
    t.be.on_navigation(True, 0)
    t.be.exec_cb(PROBE_YES)
    assert t.host.state == H.READY


def test_an_item_shown_before_webview2_was_ready_is_handed_over_on_ready(tmp_path, monkeypatch):
    t = _system(tmp_path, monkeypatch)
    t.e.on_payload(_payload(True), from_cache=True)      # the cached playlist, at start
    assert [k for k, _ in _kinds(t)] == ["youtube"], "WebView2 is still starting: QtWebEngine"
    assert t.host.state == H.STARTING
    _become_ready(t)
    shows = _kinds(t)
    assert [k for k, _ in shows] == ["external"], shows
    assert t.host.is_current(t.e.main_token) and shows[-1][1] == t.e.main_token
    assert t.be.navigated()[-1].startswith("https://screentinker.com/st-wv2-doc-")
    assert True in t.refreshes, "the capability is declared again at once"
    # The lone item's next showing stays in WebView2 (and the same page is not reloaded).
    n = len(t.be.navigated())
    t.be.on_navigation(True, 0)
    t.settle_t.fire()
    t.e.controller.next()
    assert [k for k, _ in _kinds(t)] == ["external"] and len(t.be.navigated()) == n


def test_the_switch_turned_on_by_a_payload_hands_over_the_item_on_screen(tmp_path, monkeypatch):
    t = _system(tmp_path, monkeypatch)
    t.e.on_payload(_payload(False))
    assert [k for k, _ in _kinds(t)] == ["youtube"] and t.host.state == H.OFF
    t.e.on_payload(_payload(True))
    _kinds(t)
    _become_ready(t)
    assert [k for k, _ in _kinds(t)] == ["external"] and t.host.is_current(t.e.main_token)


def test_the_switch_turned_off_puts_the_item_back_in_qtwebengine(tmp_path, monkeypatch):
    t = _system(tmp_path, monkeypatch)
    t.e.on_payload(_payload(True), from_cache=True)
    _become_ready(t)
    _kinds(t)
    t.e.on_payload(_payload(False))
    assert t.host.state == H.OFF and t.be.closed and t.host.current is None
    shows = _kinds(t)
    assert shows and shows[-1][0] == "youtube" and shows[-1][1] == t.e.main_token
    assert not t.e._wv2_refused


def test_turned_back_upright_the_item_returns_to_webview2(tmp_path, monkeypatch):
    from screentinker_native.app import App
    t = _system(tmp_path, monkeypatch)
    t.e.on_payload(_payload(True), from_cache=True)
    _become_ready(t)
    _kinds(t)
    t.app.stage.rotation = 90
    t.host.drop("the screen was rotated")
    App._web_engine_handover(t.app)
    assert [k for k, _ in _kinds(t)] == ["youtube"], "not while it is turned"
    t.app.stage.rotation = 0
    App._web_engine_handover(t.app)
    assert [k for k, _ in _kinds(t)] == ["external"] and t.host.is_current(t.e.main_token)


def test_handover_leaves_items_webview2_may_not_take(tmp_path, monkeypatch):
    t = _system(tmp_path, monkeypatch)
    t.e.on_payload(_payload(True), from_cache=True)
    t.e.mode = "zones"
    _kinds(t)
    _become_ready(t)
    assert _kinds(t) == [] and t.host.current is None


def _back_on_top_with(above, monkeypatch=None):
    """display.back_on_top with a pretend user32: `above` lists the window classes over ours."""
    import ast
    import ctypes
    import pathlib
    import types
    src = (pathlib.Path(__file__).parent.parent / "screentinker_native/platform/windows/display.py").read_text(encoding="utf-8")
    parts = [n for n in ast.parse(src).body if getattr(n, "name", "") in ("_taskbar_over", "_FlashInfo", "back_on_top")]
    assert len(parts) == 3
    calls = []

    class F:
        def __init__(self, f):
            self.f = f

        def __call__(self, *a):
            return self.f(*a)

    def class_name(h, buf, n):
        buf.value = above[h - 101][0]
        return 1

    user32 = types.SimpleNamespace(
        GetWindow=F(lambda h, cmd: (101 if h == 5 else h + 1) if (0 if h == 5 else h - 100) < len(above) else None),
        GetClassNameW=F(class_name), IsWindowVisible=F(lambda h: above[h - 101][1]),
        FlashWindowEx=F(lambda p: calls.append("flash off") or 1),
        SetWindowPos=F(lambda h, after, x, y, w, c, flags: calls.append((h, ctypes.c_ssize_t(after.value).value, flags)) or 1))
    ns = {"ctypes": ctypes, "_user32": user32}
    exec(compile(ast.Module(parts, []), "display.py", "exec"), ns)
    return ns["back_on_top"](5), calls


def test_back_on_top_only_when_the_taskbar_is_over_the_player():
    assert _back_on_top_with([]) == (False, [])
    assert _back_on_top_with([("Qt683QWindowToolSaveBits", 1)]) == (False, []), "its own web window is no reason"
    assert _back_on_top_with([("Shell_TrayWnd", 0)]) == (False, []), "a hidden taskbar neither"
    for bar in ("Shell_TrayWnd", "Shell_SecondaryTrayWnd"):
        done, calls = _back_on_top_with([("Qt683QWindowToolSaveBits", 1), (bar, 1)])
        assert done and calls[0] == "flash off"
        assert [(h, after) for h, after, _ in calls[1:]] == [(5, -2), (5, -1)]
        # SWP_NOOWNERZORDER (0x0200) leaves the web window behind: every WebView2 item is black (seen on Windows 11).
        assert all(flags & 0x0010 and not flags & 0x0200 for _, _, flags in calls[1:]), "no focus taken, owned windows move too"


def test_the_player_hears_when_the_web_window_comes_and_goes():
    """Windows can put the taskbar over the player at that moment (app._start_web_engine_host)."""
    from screentinker_native.ui import webview2_host as H
    seen = []

    class W:
        def show(self):
            seen.append("show")

        def hide(self):
            seen.append("hide")

        def follow_stage(self):
            return 10, 10

    class B:
        def __getattr__(self, name):
            return lambda *a: None

    host = H.WebView2Host.__new__(H.WebView2Host)
    host.window, host.backend, host.state, host.stage = W(), B(), H.READY, None
    host.shown, host.covered, host.current, host.on_screen = True, False, {"spec": {}}, False
    host.on_window_change = lambda: seen.append("changed")
    host._apply_visibility()
    host._apply_visibility()
    host.shown = False
    host._apply_visibility()
    host._apply_visibility()
    assert seen == ["show", "changed", "show", "hide", "changed", "hide"]
