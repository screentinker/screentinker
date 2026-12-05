"""A desktop-mode player restarts itself into an upgraded package (2026-12-04: a Pi 5 installed
3.3.0 and kept running 3.2.6, reinstalling every 30 minutes)."""

import os
import re

from screentinker_native.logic import upgrade_restart as U
from screentinker_native import version as V


def test_same_version_never_restarts():
    assert U.step("3.3.0", "3.3.0", None, 0) == (None, False)


def test_a_new_version_on_disk_waits_out_the_grace_then_restarts():
    first, now = U.step("3.2.6", "3.3.0", None, 1_000)
    assert (first, now) == (1_000, False)
    assert U.step("3.2.6", "3.3.0", first, 1_000 + U.GRACE_MS - 1) == (1_000, False)
    assert U.step("3.2.6", "3.3.0", first, 1_000 + U.GRACE_MS) == (1_000, True)


def test_a_supervised_restart_inside_the_grace_wins():
    # Lite mode: postinst restarts the service seconds after the upgrade, so the new process sees
    # its own version on disk and the old process's first sighting dies with it.
    first, _ = U.step("3.2.6", "3.3.0", None, 0)
    assert first == 0
    assert U.step("3.3.0", "3.3.0", None, 5_000) == (None, False)


def test_the_window_resets_if_the_disk_goes_back():
    first, _ = U.step("3.2.6", "3.3.0", None, 0)
    assert U.step("3.2.6", "3.2.6", first, 10_000) == (None, False)


def test_dev_and_unreadable_never_restart():
    assert U.step("3.2.6", "3.3.0-dev", 0, 10 ** 9) == (None, False)
    assert U.step("3.2.6", None, 0, 10 ** 9) == (None, False)
    assert U.step("3.2.6", "", 0, 10 ** 9) == (None, False)


def test_on_disk_reads_the_stamp_as_it_is_now(tmp_path):
    p = tmp_path / "version.py"
    p.write_text('x = 1\n_STAMPED = "3.3.0"\n', encoding="utf-8")
    assert V.on_disk(str(p)) == "3.3.0"
    p.write_text('_STAMPED = "3.3.1"\n', encoding="utf-8")
    assert V.on_disk(str(p)) == "3.3.1"
    assert V.on_disk(str(tmp_path / "missing.py")) is None


def test_on_disk_matches_what_the_deb_build_stamps():
    # build-deb.sh rewrites this exact line; if its shape changes, on_disk must follow.
    here = os.path.dirname(V.__file__)
    src = open(os.path.join(here, "version.py"), encoding="utf-8").read()
    assert re.search(r'^_STAMPED = "[^"]+"$', src, re.M)
    build = open(os.path.join(here, "..", "packaging", "linux", "build-deb.sh"), encoding="utf-8").read()
    assert "_STAMPED" in build
