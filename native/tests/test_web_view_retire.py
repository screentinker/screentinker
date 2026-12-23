"""A web item's view is hidden first and destroyed later (Slot.qml dropMedia).

Destroying a WebEngineView the scene graph still draws leaks a GPU fence descriptor on a Pi; a playlist
of web pages ran the player into its open file limit in 41 hours. The leak itself needs a real GPU, so
what is held here is the order that prevents it, and that a retired view cannot touch the next item.

⚠️ SILENT: offscreen Qt, Chromium started with --mute-audio.
"""

import os
import time

import pytest

# Slot.qml imports QtWebEngine, which must be initialised before the one Qt application a process may
# have (see test_fisheye_wheel.py), so the test_qt_* case runs in a fresh interpreter.
CHILD = os.environ.get("ST_WEB_RETIRE_QT_CHILD") == "1"
SLOT = os.path.join(os.path.dirname(__file__), "..", "screentinker_native", "ui", "qml", "Slot.qml")


def test_the_view_is_hidden_before_its_delayed_destroy():
    src = open(SLOT, encoding="utf-8").read()
    drop = src[src.index("function dropMedia()"):src.index("function markReady()")]
    assert drop.index("old.retire()") < drop.index("old.destroy(retireMs)")
    retire = src[src.index("function retire()"):src.index("function runJs(js) { runJavaScript")]
    assert "visible = false" in retire and "audioMuted = true" in retire
    assert "loader.sourceComponent = webComp" not in src, "a Loader destroys its item at once"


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
def test_qt_the_old_view_goes_quietly_while_the_next_page_loads():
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

    def pump(secs, until=lambda: False):
        end = time.monotonic() + secs
        while time.monotonic() < end and not until():
            app.processEvents()
            time.sleep(0.005)

    def load(token, html):
        QMetaObject.invokeMethod(root, "load", Q_ARG("QVariant", {"kind": "html", "html": html, "token": token}))

    skips, gone = [], []
    root.bundleSkip.connect(skips.append)
    noisy = "<script>setInterval(function(){console.log('ST_BUNDLE_SKIP one')},20)</script>one"
    load("t1", noisy)
    pump(30, lambda: root.property("isReady") and skips)
    first = root.property("webView")
    assert first is not None and skips, "the first page is up and talking"
    assert first.property("width") == 320, "the view fills the slot"
    first.destroyed.connect(lambda *a: gone.append(time.monotonic()))

    t0 = time.monotonic()
    load("t2", "two")
    second = root.property("webView")
    assert second is not None and second != first
    assert not gone, "the old view outlives the swap"
    assert first.property("visible") is False and first.property("audioMuted") is True
    skips.clear()
    pump(10, lambda: bool(gone))
    assert gone and gone[0] - t0 >= 0.3, "destroyed after the delay"
    assert skips == [], "a retired page cannot skip the next item"
    pump(30, lambda: root.property("isReady"))
    assert root.property("isReady") and root.property("webView") is not None

    QMetaObject.invokeMethod(root, "unload")
    assert root.property("webView") is None and root.property("isReady") is False
    pump(1)
    assert root.property("isReady") is False
