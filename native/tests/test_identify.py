"""#964: the Identify overlay on the native player: the payload parse (logic/identify.py), the
capability, the command handler, and Identify.qml loading against the real stage properties."""

import os

import pytest

from screentinker_native import capabilities
from screentinker_native.logic import identify

QML = os.path.join(os.path.dirname(__file__), "..", "screentinker_native", "ui", "qml", "Identify.qml")


def test_duration_is_clamped_with_a_default():
    assert identify.clamp_duration(None) == 10
    assert identify.clamp_duration("x") == 10
    assert identify.clamp_duration(float("nan")) == 10
    assert identify.clamp_duration(0) == 3
    assert identify.clamp_duration(999) == 60
    assert identify.clamp_duration(14.6) == 15


def test_rows_must_be_square_and_binary():
    assert identify.parse_rows({"rows": ["101", "010", "111"]}) == ["101", "010", "111"]
    assert identify.parse_rows({"rows": ["10", "010"]}) is None
    assert identify.parse_rows({"rows": ["1x", "01"]}) is None
    assert identify.parse_rows({"rows": []}) is None
    assert identify.parse_rows({"rows": ["1" * 201] * 201}) is None
    assert identify.parse_rows(None) is None


def test_no_url_means_no_qr_but_the_name_still_shows():
    name, rows, secs = identify.parse({"name": "Lobby 2", "qr": {"rows": ["1"]}, "duration_sec": 5})
    assert (name, rows, secs) == ("Lobby 2", None, 5)
    name, rows, _ = identify.parse({"name": "Lobby 2", "url": "https://x/app#/device/1", "qr": {"rows": ["1"]}})
    assert rows == ["1"]


def test_declared_unconditionally():
    assert "display.identify" in capabilities.CAPABILITIES_ALWAYS


def test_the_command_has_a_handler():
    from screentinker_native import app
    assert callable(getattr(app.App, "_cmd_identify", None))


# A process may have only one Qt application, and earlier tests create a non-GUI one, so the QML
# check runs in a fresh interpreter (the same pattern as test_queue_chime_qml.py).
CHILD = os.environ.get("ST_IDENTIFY_QT_CHILD") == "1"


def test_qml_in_a_fresh_process():
    if CHILD:
        pytest.skip("this is the child")
    pytest.importorskip("PySide6.QtQml")
    import subprocess
    import sys
    env = dict(os.environ, ST_IDENTIFY_QT_CHILD="1", QT_QPA_PLATFORM="offscreen")
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "-k", "test_qt_", __file__],
                       env=env, capture_output=True, text=True, timeout=120,
                       cwd=os.path.join(os.path.dirname(__file__), ".."))
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-1500:]
    assert " passed" in r.stdout, r.stdout[-500:]


def test_qt_qml_loads_against_the_stage_properties():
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
    assert obj.property("shown") is False
    stage.set("identifyQr", "101\n010\n111")
    stage.set("identifyName", "Lobby 2")
    app.processEvents()
    assert obj.property("shown") is True
    stage.set("identifyName", "")
    app.processEvents()
    assert obj.property("shown") is False
