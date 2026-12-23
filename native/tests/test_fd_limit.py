"""The player asks for more open files than Chromium does (logic/fd_limit.py)."""

import os

import pytest

from screentinker_native.logic import fd_limit

resource = pytest.importorskip("resource")
INF = resource.RLIM_INFINITY


@pytest.mark.parametrize("have, want_set, result", [
    ((1024, 524288), (65536, 524288), 65536),
    ((1024, 4096), (4096, 4096), 4096),
    ((1024, INF), (65536, INF), 65536),
    ((100000, 524288), None, 100000),
    ((4096, 4096), None, 4096),
    ((INF, INF), None, INF),
])
def test_raised_within_the_hard_limit_and_never_lowered(monkeypatch, have, want_set, result):
    calls = []
    monkeypatch.setattr(resource, "getrlimit", lambda w: have)
    monkeypatch.setattr(resource, "setrlimit", lambda w, v: calls.append(v))
    assert fd_limit.raise_limit() == result
    assert calls == ([want_set] if want_set else [])


def test_a_refusal_does_not_stop_the_player(monkeypatch):
    def no(*a):
        raise ValueError("not allowed")
    monkeypatch.setattr(resource, "getrlimit", lambda w: (1024, 524288))
    monkeypatch.setattr(resource, "setrlimit", no)
    assert fd_limit.raise_limit() is None


def test_raised_before_chromium_starts():
    src = open(os.path.join(os.path.dirname(fd_limit.__file__), "..", "app.py"), encoding="utf-8").read()
    assert src.index("fd_limit.raise_limit()") < src.index("QtWebEngineQuick.initialize()")
