"""Microsoft Edge WebView2 through comtypes: the Windows backend of the opt-in web engine (#1281).

The interfaces are built at run time from webview2_abi.py, which is GENERATED from the SDK's
WebView2.h (packaging/windows/webview2_abi_gen.py; build.ps1 checks it against the header of the
SDK it bundles the loader from). Nothing here is hand-ordered: a COM call goes through a vtable slot,
and one method out of place would call the wrong function.

Ownership rules, because comtypes and raw COM meet here:
  * Interface pointers WE implement callbacks for (completion and event handlers) receive their
    arguments as raw addresses (c_void_p). `_adopt` AddRefs one into a comtypes pointer, which
    Releases it when collected. comtypes' own handling of [in] interface arguments of Python-side
    COM objects has differed between releases; this does not depend on it.
  * `[out]` interface pointers returned by calls are owned by the comtypes pointer (the callee
    AddRef'd them).
  * `LPWSTR*` outputs are CoTaskMemAlloc'd strings: read, then CoTaskMemFree'd (`_take_wstr`).

Every call happens on the Qt GUI thread, which on Windows is an STA with a message loop: WebView2
completes its callbacks on it. Nothing here is ever called from the asyncio network thread.

Untested on Windows at the time of writing: the Linux tests build these interfaces with a stand-in
for comtypes and drive the host (ui/webview2_host.py) with a fake backend.
"""

import ctypes
import logging
import os
import sys
from ctypes import wintypes

from . import webview2_abi as ABI

log = logging.getLogger("webview2")

LOADER_DLL = "WebView2Loader.dll"
RESOURCE_CONTEXT_ALL = 0               # COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL: every request with the prefix
# Arguments for the browser process; WebView2 reads this variable when the environment options do not
# set any (CreateCoreWebView2EnvironmentWithOptions). Signage autoplays with sound, nobody clicks.
ARGS_ENV = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"
BROWSER_ARGS = "--autoplay-policy=no-user-gesture-required"


class EventRegistrationToken(ctypes.Structure):
    _fields_ = [("value", ctypes.c_int64)]


# C types of WebView2.h -> ctypes. Unknown types (only in methods this player never calls) become
# c_void_p: the slot still exists, which is all an unused method needs.
SCALARS = {
    "BOOL": wintypes.BOOL, "int": ctypes.c_int, "UINT32": ctypes.c_uint32, "UINT64": ctypes.c_uint64,
    "INT64": ctypes.c_int64, "UINT": ctypes.c_uint, "double": ctypes.c_double, "HWND": wintypes.HWND,
    "RECT": wintypes.RECT, "POINT": wintypes.POINT, "LPCWSTR": ctypes.c_wchar_p, "HRESULT": ctypes.c_long,
    "EventRegistrationToken": EventRegistrationToken,
}
ENUMS = ("COREWEBVIEW2_WEB_RESOURCE_CONTEXT", "COREWEBVIEW2_WEB_ERROR_STATUS",
         "COREWEBVIEW2_PROCESS_FAILED_KIND")


def ctype_for(c_type, ct, classes, raw_interfaces=False):
    """The ctypes type for one parameter's C type. `classes`: interface name -> built class.
    `raw_interfaces`: interface pointers as plain addresses (the handlers we implement)."""
    t = c_type.replace("const ", "").strip()
    stars = t.count("*")
    base = t.replace("*", "").strip()
    if base in classes and not raw_interfaces:
        typ = ct.POINTER(classes[base])
        for _ in range(stars - 1):
            typ = ctypes.POINTER(typ)
        return typ
    if base in classes or base.startswith("ICoreWebView2") or base in ("IStream", "IUnknown"):
        return ctypes.c_void_p if stars <= 1 else ctypes.POINTER(ctypes.c_void_p)
    if base == "LPWSTR":
        return ctypes.POINTER(ctypes.c_void_p) if stars else ctypes.c_void_p
    typ = SCALARS.get(base) or (ctypes.c_int if base in ENUMS else None)
    if typ is None:
        return ctypes.c_void_p
    for _ in range(stars):
        typ = ctypes.POINTER(typ)
    return typ


def _flags(direction):
    return [f for f in direction.split() if f in ("in", "out", "retval")] or ["in"]


def build_interfaces(ct):
    """comtypes interface classes for every interface in webview2_abi, base before derived.

    `ct` provides GUID, IUnknown, COMMETHOD, HRESULT and POINTER: the comtypes module on Windows, a
    stand-in in the tests."""
    classes = {}

    def make(name):
        if name in classes:
            return classes[name]
        d = ABI.INTERFACES[name]
        base = ct.IUnknown if d["base"] == "IUnknown" else make(d["base"])
        classes[name] = type(name, (base,), {"_iid_": ct.GUID("{%s}" % d["iid"])})
        return classes[name]

    for name in ABI.INTERFACES:
        make(name)

    done = set()

    def methods(name):
        if name in done:
            return
        d = ABI.INTERFACES[name]
        if d["base"] != "IUnknown":
            methods(d["base"])                     # comtypes counts the base's slots first
        raw = name.endswith("Handler")
        spec = []
        for meth, _ret, params in d["methods"]:
            args = [(_flags(direction), ctype_for(c_type, ct, classes, raw), pname)
                    for direction, c_type, pname in params]
            spec.append(ct.COMMETHOD([], ct.HRESULT, meth, *args))
        classes[name]._methods_ = spec
        done.add(name)

    for name in ABI.INTERFACES:
        methods(name)
    return classes


# --------------------------------------------------------------------------------------- the backend
class LoaderMissing(RuntimeError):
    pass


class RuntimeMissing(RuntimeError):
    pass


def loader_candidates():
    """Where WebView2Loader.dll may be: an explicit path (ST_WEBVIEW2_LOADER), the frozen bundle, the
    executable's folder, then the plain name (the system search)."""
    out = []
    env = os.environ.get("ST_WEBVIEW2_LOADER")
    if env:
        out.append(env)
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        out.append(os.path.join(meipass, LOADER_DLL))
    out.append(os.path.join(os.path.dirname(os.path.abspath(sys.executable)), LOADER_DLL))
    out.append(LOADER_DLL)
    return out


class ComBackend:
    """One WebView2 environment and controller in one host window.

    The host (ui/webview2_host.py) sets the callbacks before start():
      on_navigation(ok: bool, status: int), on_message(text), on_process_failed(kind: int)."""

    def __init__(self):
        import comtypes  # noqa: F401  (Windows only; an ImportError means no WebView2 here)
        import comtypes.client  # noqa: F401
        self.ct = comtypes
        self.I = build_interfaces(_ComtypesShim(comtypes))
        self.loader = None
        last = None
        for path in loader_candidates():
            try:
                self.loader = ctypes.WinDLL(path)
                break
            except OSError as e:
                last = e
        if self.loader is None:
            raise LoaderMissing("%s not found (%s)" % (LOADER_DLL, last))
        f = self.loader.GetAvailableCoreWebView2BrowserVersionString
        f.argtypes = [ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_void_p)]
        f.restype = ctypes.c_long
        self._version_fn = f
        g = self.loader.CreateCoreWebView2EnvironmentWithOptions
        g.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_void_p]
        g.restype = ctypes.c_long
        self._create_fn = g
        self._ole32 = ctypes.windll.ole32
        self._ole32.CoTaskMemFree.argtypes = [ctypes.c_void_p]
        self._shlwapi = ctypes.windll.shlwapi
        self._shlwapi.SHCreateMemStream.argtypes = [ctypes.c_char_p, ctypes.c_uint]
        self._shlwapi.SHCreateMemStream.restype = ctypes.c_void_p
        self.env = self.controller = self.webview = self.webview8 = None
        self._keep = []                     # recent handler objects (one-shot completions)
        self._handler_classes = {}
        self._events = []                   # the event handlers, alive as long as we are
        self._served = (None, None)
        self.on_navigation = self.on_message = self.on_process_failed = None

    # -- helpers --------------------------------------------------------------------------------
    def _take_wstr(self, addr):
        if not addr:
            return None
        try:
            return ctypes.wstring_at(addr)
        finally:
            self._ole32.CoTaskMemFree(addr)

    def _adopt(self, name, raw):
        if not raw:
            return None
        p = ctypes.cast(ctypes.c_void_p(raw), self.ct.POINTER(self.I[name]))
        p.AddRef()
        return p

    def _handler(self, name, fn):
        """A COM object implementing handler interface `name` whose Invoke calls fn(*args).

        Named `Invoke` (not `<Interface>_Invoke`), so comtypes calls it without the `this` pointer."""
        iface = self.I[name]
        cls = self._handler_classes.get(name)
        if cls is None:
            def invoke(obj, *args):
                try:
                    obj._fn(*args)
                except Exception:
                    log.exception("%s failed", obj._iface_name)
                return 0
            cls = type("_" + name, (self.ct.COMObject,),
                       {"_com_interfaces_": [iface], "Invoke": invoke, "_iface_name": name})
            self._handler_classes[name] = cls
        obj = cls()
        obj._fn = fn
        self._keep.append(obj)
        del self._keep[:-64]                  # event handlers are registered first and stay referenced below
        return obj.QueryInterface(iface)

    # -- the contract -----------------------------------------------------------------------------
    def runtime_version(self):
        """The installed Evergreen runtime's version, or None when there is none."""
        out = ctypes.c_void_p()
        hr = self._version_fn(None, ctypes.byref(out))
        version = self._take_wstr(out.value)
        if hr != 0 or not version:
            return None
        return version

    def start(self, hwnd, user_data_dir, on_done):
        """Create the environment, then the controller in `hwnd`; on_done(ok, why) once."""
        os.makedirs(user_data_dir, exist_ok=True)
        os.environ[ARGS_ENV] = BROWSER_ARGS
        try:
            ctypes.windll.kernel32.SetEnvironmentVariableW(ARGS_ENV, BROWSER_ARGS)
        except Exception:
            pass

        def controller_done(hr, raw):
            if hr != 0 or not raw:
                on_done(False, "CreateCoreWebView2Controller failed (0x%08x)" % (hr & 0xFFFFFFFF))
                return
            try:
                self.controller = self._adopt("ICoreWebView2Controller", raw)
                self.webview = self.controller.get_CoreWebView2()
                self._configure()
            except Exception as e:
                on_done(False, "WebView2 setup failed (%s)" % e)
                return
            on_done(True, "")

        def env_done(hr, raw):
            if hr != 0 or not raw:
                on_done(False, "CreateCoreWebView2EnvironmentWithOptions failed (0x%08x)" % (hr & 0xFFFFFFFF))
                return
            try:
                self.env = self._adopt("ICoreWebView2Environment", raw)
                h = self._handler("ICoreWebView2CreateCoreWebView2ControllerCompletedHandler", controller_done)
                self.env.CreateCoreWebView2Controller(int(hwnd), h)
            except Exception as e:
                on_done(False, "CreateCoreWebView2Controller raised (%s)" % e)

        h = self._handler("ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler", env_done)
        hr = self._create_fn(None, user_data_dir, None, ctypes.cast(h, ctypes.c_void_p))
        if hr != 0:
            on_done(False, "CreateCoreWebView2EnvironmentWithOptions returned 0x%08x" % (hr & 0xFFFFFFFF))

    def _configure(self):
        from ...logic import web_engine as WE
        s = self.webview.get_Settings()
        for setter in ("put_IsStatusBarEnabled", "put_AreDevToolsEnabled",
                       "put_AreDefaultContextMenusEnabled", "put_IsZoomControlEnabled"):
            getattr(s, setter)(False)
        try:
            self.webview8 = self.webview.QueryInterface(self.I["ICoreWebView2_8"])
        except Exception as e:                  # a runtime older than ICoreWebView2_8: no mute
            log.warning("WebView2 runtime has no ICoreWebView2_8 (mute unavailable): %s", e)
            self.webview8 = None
        self.webview.AddScriptToExecuteOnDocumentCreated(
            WE.BRIDGE_JS, self._handler("ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler",
                                        lambda hr, _id: None))
        for add, iface, fn in (("add_NavigationCompleted", "ICoreWebView2NavigationCompletedEventHandler", self._nav),
                               ("add_WebMessageReceived", "ICoreWebView2WebMessageReceivedEventHandler", self._msg),
                               ("add_ProcessFailed", "ICoreWebView2ProcessFailedEventHandler", self._failed),
                               ("add_WebResourceRequested", "ICoreWebView2WebResourceRequestedEventHandler", self._resource)):
            h = self._handler(iface, fn)
            self._events.append(h)
            getattr(self.webview, add)(h)
        self.webview.AddWebResourceRequestedFilter("*" + WE.DOC_PREFIX + "*", RESOURCE_CONTEXT_ALL)

    def _nav(self, _sender, raw_args):
        a = self._adopt("ICoreWebView2NavigationCompletedEventArgs", raw_args)
        ok = bool(a.get_IsSuccess())
        status = int(a.get_WebErrorStatus()) if not ok else 0
        if self.on_navigation:
            self.on_navigation(ok, status)

    def _msg(self, _sender, raw_args):
        a = self._adopt("ICoreWebView2WebMessageReceivedEventArgs", raw_args)
        try:
            text = self._take_wstr(a.TryGetWebMessageAsString())
        except Exception:                       # not a string message: not ours
            return
        if text is not None and self.on_message:
            self.on_message(text)

    def _failed(self, _sender, raw_args):
        a = self._adopt("ICoreWebView2ProcessFailedEventArgs", raw_args)
        kind = int(a.get_ProcessFailedKind())
        if self.on_process_failed:
            self.on_process_failed(kind)

    def _resource(self, _sender, raw_args):
        """Answer the one document the host serves (logic/web_engine.doc_url). Every request the
        filter matches is answered here, with the page or a 404, so none of them ever reaches the
        network: the YouTube page's URL is on screentinker.com, which must not be contacted."""
        from ...logic import web_engine as WE
        a = self._adopt("ICoreWebView2WebResourceRequestedEventArgs", raw_args)
        uri = self._take_wstr(a.get_Request().get_Uri())
        if not uri or WE.DOC_PREFIX not in uri:
            return
        url, html = self._served
        resp = None
        if uri == url and html is not None:
            try:
                data = html.encode("utf-8")
                stream = self._shlwapi.SHCreateMemStream(data, len(data))
                if stream:
                    # Our reference to the stream goes with this pointer; the response holds its own.
                    holder = ctypes.cast(ctypes.c_void_p(stream), self.ct.POINTER(self.ct.IUnknown))
                    resp = self.env.CreateWebResourceResponse(
                        stream, 200, "OK", "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store")
                    del holder
            except Exception:
                log.exception("serving the page failed")
                resp = None
        if resp is None:
            resp = self.env.CreateWebResourceResponse(None, 404, "Not Found", "Cache-Control: no-store")
        a.put_Response(resp)

    def serve(self, url, html):
        self._served = (url, html)

    def navigate(self, url):
        self.webview.Navigate(url)

    def execute(self, js, cb):
        def done(hr, result):
            cb(result if hr == 0 else None)
        self.webview.ExecuteScript(js, self._handler("ICoreWebView2ExecuteScriptCompletedHandler", done))

    def set_bounds(self, width, height):
        self.controller.put_Bounds(wintypes.RECT(0, 0, int(width), int(height)))

    def set_visible(self, visible):
        self.controller.put_IsVisible(bool(visible))

    def set_muted(self, muted):
        if self.webview8 is not None:
            self.webview8.put_IsMuted(bool(muted))

    def notify_moved(self):
        self.controller.NotifyParentWindowPositionChanged()

    def close(self):
        try:
            if self.controller is not None:
                self.controller.Close()
        except Exception:
            pass
        self.env = self.controller = self.webview = self.webview8 = None


class _ComtypesShim:
    """The four names build_interfaces needs, from comtypes (POINTER is ctypes' own, which comtypes
    interfaces support)."""

    def __init__(self, comtypes):
        self.GUID = comtypes.GUID
        self.IUnknown = comtypes.IUnknown
        self.COMMETHOD = comtypes.COMMETHOD
        self.HRESULT = comtypes.HRESULT
        self.POINTER = ctypes.POINTER


def make_backend():
    """A ComBackend, or an exception saying why there is none (no comtypes, no loader, no runtime)."""
    b = ComBackend()
    if not b.runtime_version():
        raise RuntimeMissing("the WebView2 Runtime is not installed")
    return b
