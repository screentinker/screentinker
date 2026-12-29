"""The player keeps glibc from handing every decoder thread its own memory pool (logic/malloc_pools.py)."""

import os
import platform
import subprocess
import sys

import pytest

from screentinker_native.logic import malloc_pools

ROOT = os.path.join(os.path.dirname(malloc_pools.__file__), "..", "..")
glibc = pytest.mark.skipif(platform.libc_ver()[0] != "glibc", reason="glibc only")

# Many threads alive at once, each allocating: without the limit every one gets a pool (up to 8 per core).
COUNT = """
import ctypes, re, sys, threading
from screentinker_native.logic import malloc_pools
if sys.argv[1] == "limit":
    assert malloc_pools.limit() is True
c = ctypes.CDLL(None); c.malloc.restype = ctypes.c_void_p; c.malloc.argtypes = [ctypes.c_size_t]
b = threading.Barrier(12)
def work():
    b.wait(); [c.malloc(3000) for _ in range(50)]; b.wait()
t = [threading.Thread(target=work) for _ in range(12)]
[x.start() for x in t]; [x.join() for x in t]
c.fdopen.restype = ctypes.c_void_p; c.malloc_info.argtypes = [ctypes.c_int, ctypes.c_void_p]; c.fflush.argtypes = [ctypes.c_void_p]
f = c.fdopen(1, b"w"); c.malloc_info(0, f); c.fflush(f)
"""


def pools(how, **env):
    e = {k: v for k, v in os.environ.items() if k not in ("MALLOC_ARENA_MAX", "GLIBC_TUNABLES")}
    r = subprocess.run([sys.executable, "-c", COUNT, how], cwd=ROOT, env={**e, **env}, capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    return r.stdout.count("<heap nr")


@glibc
def test_two_pools_however_many_threads():
    assert pools("limit") <= 2 < pools("no limit")


@pytest.mark.parametrize("name, value", [("MALLOC_ARENA_MAX", "6"), ("GLIBC_TUNABLES", "glibc.malloc.arena_max=6")])
def test_a_choice_in_the_environment_stays(monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    assert malloc_pools.limit() is None


@pytest.mark.parametrize("system", ["win32", "darwin"])
def test_nothing_to_do_elsewhere(monkeypatch, system):
    monkeypatch.setattr(malloc_pools.sys, "platform", system)
    assert malloc_pools.limit() is None


def test_set_before_threads_and_chromium():
    src = open(os.path.join(os.path.dirname(malloc_pools.__file__), "..", "app.py"), encoding="utf-8").read()
    at = src.index("malloc_pools.limit()")
    assert at < src.index("QtWebEngineQuick.initialize()") and at < src.index("fd_limit.raise_limit()")
