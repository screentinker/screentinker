"""#962: the pairing-screen QR on the native player: the pair_link parse (logic/pair_link.py), the
app hook, and StatusScreen.qml loading against the real stage properties."""

import os

import pytest

from screentinker_native.logic import pair_link

QML = os.path.join(os.path.dirname(__file__), "..", "screentinker_native", "ui", "qml", "StatusScreen.qml")
GOOD = "https://signage.example.com/app#/pair?code=123456"


def test_a_pair_deep_link_with_square_rows_parses():
    assert pair_link.parse({"url": GOOD, "qr": {"rows": ["10", "01"]}}) == ["10", "01"]


def test_anything_else_shows_the_code_alone():
    assert pair_link.parse(None) is None
    assert pair_link.parse({"url": GOOD}) is None
    assert pair_link.parse({"url": GOOD, "qr": {"rows": ["10", "1"]}}) is None
    assert pair_link.parse({"url": "https://x/app#/pair?code=12345", "qr": {"rows": ["1"]}}) is None
    assert pair_link.parse({"url": "https://x/app#/device/1", "qr": {"rows": ["1"]}}) is None
    assert pair_link.parse({"url": "file:///app#/pair?code=123456", "qr": {"rows": ["1"]}}) is None
    assert pair_link.parse({"url": GOOD + "\n", "qr": {"rows": ["1"]}}) is None


def test_the_app_has_the_hook():
    from screentinker_native import app
    assert callable(getattr(app.App, "on_pair_link", None))


CHILD = os.environ.get("ST_PAIRQR_QT_CHILD") == "1"


def test_qml_in_a_fresh_process():
    if CHILD:
        pytest.skip("this is the child")
    pytest.importorskip("PySide6.QtQml")
    import subprocess
    import sys
    env = dict(os.environ, ST_PAIRQR_QT_CHILD="1", QT_QPA_PLATFORM="offscreen")
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "-k", "test_qt_", __file__],
                       env=env, capture_output=True, text=True, timeout=120,
                       cwd=os.path.join(os.path.dirname(__file__), ".."))
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-1500:]
    assert " passed" in r.stdout, r.stdout[-500:]


def test_qt_status_screen_shows_the_qr_only_with_a_code_and_rows():
    if not CHILD:
        pytest.skip("runs in the child process")
    QtCore = pytest.importorskip("PySide6.QtCore")
    pytest.importorskip("PySide6.QtQml")
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    from PySide6.QtGui import QGuiApplication
    from PySide6.QtQml import QQmlComponent, QQmlEngine

    from screentinker_native.ui.stage import Stage

    app = QGuiApplication.instance() or QGuiApplication([])
    stage = Stage(object())
    engine = QQmlEngine()
    engine.rootContext().setContextProperty("stage", stage)
    comp = QQmlComponent(engine, QtCore.QUrl.fromLocalFile(os.path.abspath(QML)))
    obj = comp.create()
    assert obj is not None, comp.errorString()
    obj.setProperty("width", 1280)
    obj.setProperty("height", 720)
    qr = obj.findChild(QtCore.QObject, "pairQr")
    assert qr is not None
    assert qr.property("visible") is False
    stage.set("pairingCode", "123456")
    app.processEvents()
    assert qr.property("visible") is False          # a code alone: no QR
    stage.set("pairingQr", "101\n010\n111")
    app.processEvents()
    assert qr.property("visible") is True
    stage.set("pairingCode", "")
    app.processEvents()
    assert qr.property("visible") is False          # paired: nothing
