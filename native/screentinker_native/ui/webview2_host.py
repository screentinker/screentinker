"""The opt-in WebView2 view for web items on Windows (#1281): window, state and fallback.

One borderless, non-activating window owned by the player window, the same size, holding one
WebView2 controller (platform/windows/webview2.py). The engine routes a full-screen YouTube item,
HTML bundle or web page widget here when logic/web_engine.routable() allows and `usable` is true;
everything else, and everything after any failure, stays in QtWebEngine exactly as before.

How an item gets on screen. The engine gives the main Surface an item of kind "external" (an empty
slot) and calls load(): the page loads here, hidden and muted. When it has loaded (or after
READY_CAP_MS) on_ready(token) fires, the engine tells the Surface (Stage.externalReady), the Surface
reveals the slot as for any item, and its "shown" event comes back to reveal() here, which shows the
window and applies the item's sound. Another item shown on the main surface, a cleared surface or a
change to zones hides the window (hide()).

What the window cannot do, and what is done instead:
  * It is drawn ABOVE the Qt scene. Whenever the scene must be seen (logic/web_engine.covered: the
    settings menu, status card, Identify, screen share, Talk, a trigger, screen off...), the
    window hides and comes back after. Persistent overlays are not covers (PiP sends the item back
    to QtWebEngine instead; the share code badge stays under the page).
  * The dim layer (window brightness) is not applied to it; rotation, transitions and zones are
    never routed here at all.
  * grabWindow() cannot see it, so the screenshot and live stream take the screen's own pixels for
    its rectangle (grab()).

States: off -> starting -> ready, or failed. Failure at any point (no comtypes, no loader DLL, no
runtime, a COM error, no answer within START_TIMEOUT_MS, a browser process that died, a runtime
whose own probe says no H.264) leaves `usable` false, for the rest of the session or, after a browser
process that died, until a new one works (RETRY_MS), and calls
on_failed(token, why) for an item it was showing, so the engine puts that item back in QtWebEngine.
"""

import hashlib
import logging
import os
import time

from ..logic import web_engine as WE
from . import codec_probe

log = logging.getLogger("webview2")

OFF, STARTING, READY, FAILED = "off", "starting", "ready", "failed"
START_TIMEOUT_MS = 20000
READY_CAP_MS = 8000            # a page that never finishes loading is still shown (as Slot.qml does)
# After a browser process that died while WebView2 worked: start it again, less and less often, and
# from the shortest wait again once it has worked for an hour.
RETRY_MS = (10000, 60000, 300000, 1800000)
STEADY_S = 3600
# ProcessFailed kinds WebView2 repairs by itself (utility, sandbox helper, GPU): nothing to do.
SELF_REPAIRED = (4, 5, 6)
PAINT_SETTLE_MS = 250          # NavigationCompleted is not a painted frame: a short settle first


def _default_factory():
    from ..platform import IS_WINDOWS
    if not IS_WINDOWS:
        raise RuntimeError("WebView2 exists on Windows only")
    from ..platform.windows import webview2
    return webview2.make_backend()


# on_failed(token, why, refuse): `refuse` is True when THIS page failed here, so the engine must not
# hand the same item back to WebView2 until the next playlist; False when WebView2 went away or the
# page may not stay (switched off, rotated, PiP), which the engine's own rules already account for.


class WebView2Host:
    def __init__(self, stage, state_dir, backend_factory=None, on_state=None, log_remote=None,
                 timer_factory=None, window_factory=None):
        self.stage = stage
        self.state_dir = state_dir
        self._factory = backend_factory or _default_factory
        self._on_state = on_state
        self._log_remote = log_remote
        self._timer_factory = timer_factory or _qt_timer
        self._window_factory = window_factory or _qt_window
        self.state = OFF
        self.why = ""
        self.h264 = None
        self.wanted = False
        self.backend = None
        self.window = None
        self.covered = False
        self.current = None         # {"token", "key", "spec", "on_ready", "on_event", "on_failed", "ready"}
        self.on_screen = False                # the window is up now; on_window_change() tells the player
        self.on_window_change = None
        self.shown = False          # the main Surface revealed the current item
        self._seq = 0
        self._probing = False
        self._retries = 0
        self._ready_at = None
        self._retry_timer = None
        self._start_timer = self._timer_factory(START_TIMEOUT_MS, lambda: self._fail("no answer within %d s" % (START_TIMEOUT_MS // 1000)))
        self._ready_timer = self._timer_factory(READY_CAP_MS, self._ready_cap)
        self._settle_timer = self._timer_factory(PAINT_SETTLE_MS, self._settled)

    # ---------------------------------------------------------------------------------- state
    @property
    def usable(self):
        return self.state == READY and self.h264 is True

    def set_wanted(self, wanted):
        wanted = bool(wanted)
        if wanted == self.wanted:
            return
        self.wanted = wanted
        if wanted:
            if self.state in (OFF, FAILED):
                self.state, self.why = OFF, ""
                self._retries = 0
                self._start()
        else:
            self._stop("switched off")

    def _notify(self):
        if self._on_state:
            try:
                self._on_state(self.state, self.h264, self.why)
            except Exception:
                log.exception("web engine state handler failed")

    def _start(self):
        self.state = STARTING
        try:
            self.backend = self._factory()
        except Exception as e:
            self._fail("unavailable: %s" % e)
            return
        self.backend.on_navigation = self._on_navigation
        self.backend.on_message = self._on_message
        self.backend.on_process_failed = self._on_process_failed
        try:
            self.window = self._window_factory(self.stage)
            hwnd = self.window.native_handle()
            self._start_timer.start()
            self.backend.start(hwnd, os.path.join(self.state_dir, "webview2"), self._on_started)
        except Exception as e:
            self._fail("start failed: %s" % e)

    def _on_started(self, ok, why):
        if self.state != STARTING:
            return
        if not ok:
            self._fail(why or "start failed")
            return
        try:
            self._resize()
            self.backend.set_visible(True)
            self.backend.set_muted(True)
            # Ask WebView2 itself whether it plays H.264 (a Windows N edition without the Media
            # Feature Pack does not): on about:blank, the same probe QtWebEngine gets.
            self._probing = True
            self.backend.navigate("about:blank")
        except Exception as e:
            self._fail("setup failed: %s" % e)

    def _on_probe(self, result):
        self._probing = False
        self._start_timer.stop()
        if self.state != STARTING:
            return
        self.h264 = codec_probe.web_h264(_unquote(result))
        if self.h264 is not True:
            self._fail("WebView2 reports no H.264 (h264=%r)" % self.h264, keep_h264=True)
            return
        self.state = READY
        self._ready_at = time.monotonic()
        log.info("WebView2 ready: H.264 plays; full-screen YouTube, bundle and web page items use it")
        if self._log_remote:
            self._log_remote("info", "WebEngine", "WebView2 in use for full-screen web items (H.264 available)")
        self._notify()

    def _fail(self, why, keep_h264=False):
        was = self.state
        self._start_timer.stop()
        self._ready_timer.stop()
        self._settle_timer.stop()
        self.state, self.why = FAILED, why
        if not keep_h264:
            self.h264 = None
        log.warning("WebView2 not used: %s; web items stay in QtWebEngine", why)
        if self._log_remote and was != FAILED:
            self._log_remote("warn", "WebEngine", "WebView2 not used: %s" % why)
        cur = self.current
        self.current = None
        self.shown = False
        self._teardown()
        if cur is not None:
            self._call(cur["on_failed"], cur["token"], why, False)
        # A start that fails after a crash is tried again too; one that never worked is not.
        if self.wanted and (was == READY or self._retries):
            if was == READY and time.monotonic() - (self._ready_at or 0) > STEADY_S:
                self._retries = 0
            wait = RETRY_MS[min(self._retries, len(RETRY_MS) - 1)]
            self._retries += 1
            log.info("WebView2: starting it again in %d s", wait // 1000)
            self._retry_timer = self._timer_factory(wait, self._retry)
            self._retry_timer.start()
        self._notify()

    def _retry(self):
        self._retry_timer = None
        if self.wanted and self.state == FAILED:
            self._start()

    def _stop(self, why):
        if self._retry_timer is not None:
            self._retry_timer.stop()
            self._retry_timer = None
        cur = self.current
        self.current = None
        self.shown = False
        self._start_timer.stop()
        self._ready_timer.stop()
        self._settle_timer.stop()
        self._teardown()
        self.state, self.why, self.h264 = OFF, why, None
        if cur is not None:
            self._call(cur["on_failed"], cur["token"], why, False)
        self._notify()

    def _teardown(self):
        if self.window is not None:
            try:
                self.window.hide()
            except Exception:
                pass
        if self.backend is not None:
            try:
                self.backend.close()
            except Exception:
                pass
        self.backend = None
        if self.window is not None:
            try:
                self.window.destroy()
            except Exception:
                pass
        self.window = None

    def shutdown(self):
        self._stop("player exiting")

    # ---------------------------------------------------------------------------------- items
    @staticmethod
    def item_key(spec):
        if spec.get("html"):
            return "html:" + hashlib.sha1(spec["html"].encode("utf-8")).hexdigest()
        return "url:" + str(spec.get("source") or "")

    def load(self, token, spec, on_ready, on_event, on_failed):
        """Show this item when the Surface reveals its slot. False when it cannot be taken (the
        caller shows it in QtWebEngine). The caller has already given the Surface the empty slot,
        so on_ready may come at once (the same page again)."""
        if not self.usable:
            return False
        url = None
        if spec.get("html"):
            url = WE.doc_url(spec.get("baseUrl"), self._seq + 1)
            if url is None:
                return False                  # no http(s) base to serve it next to: QtWebEngine
        key = self.item_key(spec)
        prev = self.current
        self.current = {"token": token, "key": key, "spec": dict(spec), "on_ready": on_ready,
                        "on_event": on_event, "on_failed": on_failed, "ready": False}
        if prev is not None and prev["key"] == key and prev["ready"]:
            # The same page again (a lone web page re-shown each duration): keep it, no reload.
            self.current["ready"] = True
            self._call(on_ready, token)
            return True
        self.shown = False
        self._apply_visibility()
        try:
            self.backend.set_muted(True)
            if url is not None:
                self._seq += 1
                self.backend.serve(url, spec["html"])
                self.backend.navigate(url)
            else:
                self.backend.navigate(spec.get("source") or "about:blank")
        except Exception as e:
            self.current = None               # this item goes to QtWebEngine by our return value
            self._fail("navigation failed: %s" % e)
            return False
        self._ready_timer.start()
        return True

    def _on_navigation(self, ok, status):
        if self._probing:
            if not ok:
                self._fail("about:blank did not load (%s)" % status)
                return
            try:
                self.backend.execute(codec_probe.PROBE_JS, self._on_probe)
            except Exception as e:
                self._fail("probe failed: %s" % e)
            return
        cur = self.current
        if cur is None or cur["ready"]:
            return
        if not ok:
            # This page failed here (offline, a refused certificate...): QtWebEngine retries it with
            # its own back-off, so the item goes back there; the engine stays usable for the next.
            self.current = None
            self._ready_timer.stop()
            self._call(cur["on_failed"], cur["token"], "page did not load (WebView2 status %s)" % status, True)
            return
        self._settle_timer.start()

    def _settled(self):
        self._mark_ready()

    def _ready_cap(self):
        self._mark_ready()

    def _mark_ready(self):
        cur = self.current
        if cur is None or cur["ready"]:
            return
        self._ready_timer.stop()
        self._settle_timer.stop()
        cur["ready"] = True
        self._call(cur["on_ready"], cur["token"])

    def _on_message(self, text):
        cur = self.current
        ev = WE.console_event(text)
        if cur is None or ev is None:
            return
        self._call(cur["on_event"], cur["token"], ev[0], ev[1])

    def _on_process_failed(self, kind):
        if kind in SELF_REPAIRED:
            log.info("WebView2: a helper process ended (kind %s); WebView2 starts it again itself", kind)
            return
        self._fail("the WebView2 browser process failed (kind %s)" % kind)

    def on_main_shown(self, token):
        """The main Surface revealed `token`: ours shows, anything else hides us."""
        cur = self.current
        if cur is not None and token == cur["token"]:
            self.shown = True
            self._apply_visibility()
        elif self.shown or cur is not None:
            self.hide()

    def hide(self):
        """Nothing of ours is on screen any more: hide, silence, and drop the page."""
        cur = self.current
        self.current = None
        self.shown = False
        self._ready_timer.stop()
        self._settle_timer.stop()
        self._apply_visibility()
        if cur is not None and self.backend is not None and self.state == READY:
            try:
                self.backend.serve(None, None)
                self.backend.navigate("about:blank")
            except Exception:
                log.debug("about:blank failed", exc_info=True)

    def drop(self, why):
        """The current page may not stay here (the layout changed, the screen turned): hide it and
        hand the item back to QtWebEngine. WebView2 stays usable for the next item."""
        cur = self.current
        self.hide()
        if cur is not None:
            self._call(cur["on_failed"], cur["token"], why, False)

    def is_current(self, token):
        return self.current is not None and self.current["token"] == token

    # ---------------------------------------------------------------------------------- window
    def set_covered(self, covered):
        covered = bool(covered)
        if covered != self.covered:
            self.covered = covered
            self._apply_visibility()

    def on_mute_changed(self):
        self._apply_visibility()

    def visible(self):
        return bool(self.window is not None and self.state == READY and self.shown and not self.covered
                    and self.current is not None)

    def _apply_visibility(self):
        if self.window is None or self.backend is None:
            return
        try:
            if self.visible():
                self._resize()
                self.window.show()
                spec = self.current["spec"]
                muted = bool(spec.get("muted")) or bool(getattr(self.stage, "muted", False))
                self.backend.set_muted(muted)
            else:
                self.backend.set_muted(True)
                self.window.hide()
            now = self.visible()
            if now != self.on_screen:
                self.on_screen = now
                if self.on_window_change is not None:
                    self.on_window_change()
        except Exception:
            log.debug("visibility change failed", exc_info=True)

    def _resize(self):
        if self.window is None or self.backend is None:
            return
        w, h = self.window.follow_stage()
        self.backend.set_bounds(w, h)
        try:
            self.backend.notify_moved()
        except Exception:
            pass

    def on_geometry_changed(self):
        if self.state == READY:
            self._resize()

    def grab(self):
        """The screen's pixels under our window (QImage), or None when it is not on screen."""
        if not self.visible():
            return None
        try:
            return self.window.grab_screen()
        except Exception:
            log.debug("screen grab failed", exc_info=True)
            return None

    @staticmethod
    def _call(fn, *args):
        if fn is None:
            return
        try:
            fn(*args)
        except Exception:
            log.exception("web engine callback failed")


def _unquote(result):
    """ExecuteScript answers with the script's result as JSON: PROBE_JS returns a JSON string, so the
    answer is that string, JSON-quoted. Unwrap once; codec_probe.parse handles the rest."""
    import json
    if isinstance(result, str):
        try:
            v = json.loads(result)
        except ValueError:
            return result
        return v
    return result


# --------------------------------------------------------------------------------------- Qt pieces
def _qt_timer(ms, fn):
    from PySide6.QtCore import QTimer
    t = QTimer()
    t.setSingleShot(True)
    t.setInterval(ms)
    t.timeout.connect(fn)
    return t


class _HostWindow:
    """The native window WebView2 draws into: frameless, never activated, owned by the player window
    (so Windows keeps it above its owner and with it), the player window's size and place."""

    def __init__(self, stage):
        from PySide6.QtCore import Qt
        from PySide6.QtGui import QWindow
        self.stage = stage
        self.w = QWindow()
        self.w.setFlags(Qt.WindowType.Tool | Qt.WindowType.FramelessWindowHint
                        | Qt.WindowType.WindowDoesNotAcceptFocus)
        self.w.setTitle("ScreenTinker web content")
        owner = getattr(stage, "window", None)
        if owner is not None:
            self.w.setTransientParent(owner)
        self.w.create()

    def native_handle(self):
        return int(self.w.winId())

    def follow_stage(self):
        owner = getattr(self.stage, "window", None)
        if owner is not None:
            if self.w.screen() is not owner.screen():
                self.w.setScreen(owner.screen())
            self.w.setGeometry(owner.geometry())
        dpr = self.w.devicePixelRatio() or 1.0
        return int(self.w.width() * dpr), int(self.w.height() * dpr)

    def show(self):
        self.w.show()

    def hide(self):
        self.w.hide()

    def destroy(self):
        self.w.destroy()

    def grab_screen(self):
        scr = self.w.screen()
        g = self.w.geometry()
        sg = scr.geometry()
        # QScreen.grabWindow(0, ...) reads the desktop (what the panel shows), in screen coordinates.
        pm = scr.grabWindow(0, g.x() - sg.x(), g.y() - sg.y(), g.width(), g.height())
        return pm.toImage()


def _qt_window(stage):
    return _HostWindow(stage)
