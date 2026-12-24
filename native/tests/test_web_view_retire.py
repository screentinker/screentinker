"""A slot keeps one web view and loads page after page in it (Slot.qml dropMedia, openWeb).

Creating and destroying a WebEngineView each lose a GPU fence descriptor on a Pi; a playlist of web pages ran the
player into its open file limit in 41 hours. The leak itself needs a real GPU, so what is held here is that the view
is reused, and that the page before can neither show again nor speak for the next item.

⚠️ SILENT: offscreen Qt, Chromium started with --mute-audio.
"""

import os
import time

import pytest

# Slot.qml imports QtWebEngine, which must be initialised before the one Qt application a process may
# have (see test_fisheye_wheel.py), so the test_qt_* case runs in a fresh interpreter.
CHILD = os.environ.get("ST_WEB_RETIRE_QT_CHILD") == "1"
SLOT = os.path.join(os.path.dirname(__file__), "..", "screentinker_native", "ui", "qml", "Slot.qml")


def test_no_web_view_is_ever_destroyed_by_a_page_change():
    src = open(SLOT, encoding="utf-8").read()
    assert "destroy(" not in src and "loader.sourceComponent = webComp" not in src
    assert src.count("webComp.createObject") == 1


def test_retire_in_a_gui_process():
    if CHILD:
        pytest.skip("this is the child")
    # Opt-in, like test_queue_chime_qml.py: it starts a real Chromium renderer.
    if os.environ.get("ST_TEST_WEBENGINE") != "1":
        pytest.skip("set ST_TEST_WEBENGINE=1 to load pages in a real QtWebEngine")
    pytest.importorskip("PySide6.QtWebEngineQuick")
    import subprocess
    import sys
    flags = (os.environ.get("QTWEBENGINE_CHROMIUM_FLAGS", "") + " --mute-audio").strip()
    env = dict(os.environ, ST_WEB_RETIRE_QT_CHILD="1", QT_QPA_PLATFORM="offscreen",
               QTWEBENGINE_CHROMIUM_FLAGS=flags)
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "-k", "test_qt_", __file__],
                       env=env, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout[-4000:] + r.stderr[-2000:]
    assert " passed" in r.stdout and "skipped" not in r.stdout.splitlines()[-1], r.stdout[-500:]


@pytest.mark.skipif(not CHILD, reason="runs in its own process (test_retire_in_a_gui_process)")
def test_qt_one_view_page_after_page():
    import http.server
    import threading

    from PySide6.QtCore import Q_ARG, QMetaObject, QUrl
    from PySide6.QtWebEngineQuick import QtWebEngineQuick
    QtWebEngineQuick.initialize()
    from PySide6.QtGui import QGuiApplication
    from PySide6.QtQuick import QQuickView
    app = QGuiApplication.instance() or QGuiApplication([])
    view = QQuickView()
    view.setResizeMode(QQuickView.SizeRootObjectToView)
    view.resize(320, 180)
    view.setSource(QUrl.fromLocalFile(os.path.abspath(SLOT)))
    assert view.status() == QQuickView.Ready, [e.toString() for e in view.errors()]
    view.show()
    root = view.rootObject()
    hits, hold = [], threading.Event()

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            hits.append(self.path)
            if self.path == "/slow":
                hold.wait(30)
            body = b"<title>%s</title><p>page" % self.path.encode()
            if self.path == "/poll":
                body += b"<script>setInterval(function(){fetch('/tick')},50)</script>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_address[1]

    def pump(secs, until=lambda: False):
        end = time.monotonic() + secs
        while time.monotonic() < end and not until():
            app.processEvents()
            time.sleep(0.005)

    def load(token, **item):
        QMetaObject.invokeMethod(root, "load", Q_ARG("QVariant", dict({"kind": "web", "token": token}, **item)))

    def ready():
        pump(20, lambda: root.property("isReady"))
        assert root.property("isReady")

    skips = []
    root.bundleSkip.connect(skips.append)
    noisy = "<script>setInterval(function(){console.log('ST_BUNDLE_SKIP one')},5)</script>one"
    load("t1", kind="html", html=noisy)
    first = root.property("webView")
    assert first is not None and first.property("visible") is False, "hidden while it loads"
    ready()
    pump(5, lambda: bool(skips))
    assert skips and first.property("visible") is True and first.property("width") == 320

    # The page before talks until its place is taken: none of it may count for the next item.
    skips.clear()
    load("t2", kind="html", html="two")
    assert root.property("webView") == first, "the same view"
    assert first.property("visible") is False
    ready()
    pump(0.5)
    assert skips == [], "the page before cannot skip the next item"
    assert first.property("visible") is True

    # The same address with another fragment is loaded again (a slide's st-end).
    load("t3", source=base + "/slide#st-end=1111111111")
    ready()
    load("t4", source=base + "/slide#st-end=2222222222")
    ready()
    assert hits.count("/slide") == 2, hits
    assert "2222222222" in first.property("url").toString()

    load("t4b", source=base + "/slide#st-end=2222222222")
    ready()
    assert hits.count("/slide") == 3, "the very same address is loaded again too"

    # Unloaded: silent, hidden, and after a moment it asks the server for nothing.
    load("t5", source=base + "/poll")
    ready()
    pump(5, lambda: "/tick" in hits)
    assert "/tick" in hits
    QMetaObject.invokeMethod(root, "unload")
    assert root.property("webView") is None and root.property("isReady") is False
    assert first.property("visible") is False and first.property("audioMuted") is True
    pump(2)
    n = hits.count("/tick")
    pump(1.5)
    assert hits.count("/tick") == n, "a page out of sight still runs"

    # A server slow to answer: the item goes on, the page before does not come back up.
    load("t6", source=base + "/slow")
    ready()
    assert root.property("webView") == first and first.property("visible") is False
    hold.set()
    pump(10, lambda: first.property("visible"))
    assert first.property("visible") is True and first.property("title") == "/slow"

    # A server that is not there: its error page is shown, as before.
    import socket
    closed = socket.create_server(("127.0.0.1", 0))
    dead = closed.getsockname()[1]
    closed.close()
    load("t7", source="http://127.0.0.1:%d/" % dead)
    ready()
    assert first.property("visible") is True
    load("t7b", source="http://127.0.0.1:%d/#st-end=3333333333" % dead)
    ready()
    assert "3333333333" in first.property("url").toString()
    # ... and the next page is not held up by it.
    load("t8", source=base + "/after")
    ready()
    assert first.property("title") == "/after" and first.property("visible") is True
    srv.shutdown()
