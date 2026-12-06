"""Device health reporter: pending OS updates, reboot needed, power, the last OS upgrade.

Reads the machine (unprivileged, except the daily package-list refresh through the root helper)
and sends `device:os-health`; the parsing is logic/os_health.py. Linux with apt (report and
install), or Windows (report only, platform/windows/ops.py os_health_report). Elsewhere, or a dev
checkout without the helper, it never starts.

Cadence: once ~90 s after start (so a screen that just rebooted from an OS upgrade reports how it
went within two minutes), then every CHECK_S, and on demand (the os_health_check command). The
package lists are refreshed at most every REFRESH_S, never on every check: `apt-get update` hits
the mirrors.
"""

import asyncio
import glob
import json
import logging
import os
import platform
import shutil
import time

from ..logic import os_health as OH

log = logging.getLogger("os_health")

FIRST_S = 90
CHECK_S = 6 * 3600
REFRESH_S = 24 * 3600
LAST_UPGRADE = "/var/lib/screentinker-pi-os/last-upgrade.json"


def supported(ops):
    """apt (the Pi, which can also install) or a platform that only reports (Windows)."""
    if getattr(ops, "os_updates_supported", None) and ops.os_updates_supported():
        return True
    return bool(getattr(ops, "os_health_supported", None)) and ops.os_health_supported()


async def _out(argv, timeout=60):
    if not shutil.which(argv[0]):
        return None
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            env={**os.environ, "LC_ALL": "C"})
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        return out.decode(errors="replace") if proc.returncode == 0 else None
    except (OSError, asyncio.TimeoutError):
        return None


def _lists_age_s():
    files = glob.glob("/var/lib/apt/lists/*Release")
    if not files:
        return None
    try:
        return max(0, int(time.time() - max(os.path.getmtime(f) for f in files)))
    except OSError:
        return None


def _last_upgrade():
    try:
        with open(LAST_UPGRADE, encoding="utf-8") as f:
            v = json.load(f)
        return v if isinstance(v, dict) else None
    except (OSError, ValueError):
        return None


class OsHealth:
    def __init__(self, ops, os_name, emit, device_id_fn, log_remote):
        self.ops = ops
        self.os_name = os_name
        self.emit = emit
        self.device_id = device_id_fn
        self.log_remote = log_remote
        self._task = None
        self._wake = None
        self._refresh_now = False
        self._last_report = None

    def start(self):
        if not supported(self.ops) or self._task:
            return
        self._wake = asyncio.Event()
        self._task = asyncio.ensure_future(self._loop())

    def check_now(self, refresh=True):
        """os_health_check: refresh the lists and report now. Call on the asyncio loop."""
        self._refresh_now = refresh
        if self._wake:
            self._wake.set()

    async def _loop(self):
        try:
            await asyncio.wait_for(self._wake.wait(), FIRST_S)
        except asyncio.TimeoutError:
            pass
        while True:
            self._wake.clear()
            try:
                await self.check()
            except Exception:  # a health report must never take the player down
                log.exception("os health check")
            try:
                await asyncio.wait_for(self._wake.wait(), CHECK_S)
            except asyncio.TimeoutError:
                pass

    async def check(self):
        own = getattr(self.ops, "os_health_report", None)
        if own is not None:                  # Windows: the platform builds the whole report
            rep = await own(self.os_name)
            did = self.device_id()
            if did:
                self.emit("device:os-health", {"device_id": did, "health": rep})
            return rep
        age = _lists_age_s()
        if self._refresh_now or age is None or age > REFRESH_S:
            self._refresh_now = False
            ok, out = await self.ops.apt_refresh()
            if not ok:
                log.warning("package list refresh failed: %s", out)
            age = _lists_age_s()
        upgradable = await _out(["apt", "list", "--upgradable"], timeout=120)
        throttled = await _out(["vcgencmd", "get_throttled"], timeout=5)
        try:
            modules = os.listdir("/lib/modules")
        except OSError:
            modules = []
        rep = OH.report(
            self.os_name, platform.release(), upgradable, age, throttled, modules,
            os.path.exists("/run/reboot-required"), _last_upgrade(), True, int(time.time() * 1000))
        self._note_upgrade_result(rep.get("last_upgrade"))
        did = self.device_id()
        if did:
            self.emit("device:os-health", {"device_id": did, "health": rep})
        return rep

    def _note_upgrade_result(self, lu):
        """One dashboard log line per finished upgrade, the first time this player sees it."""
        if not lu or lu.get("state") not in ("done", "failed"):
            return
        key = (lu.get("started_at"), lu.get("state"))
        if key == self._last_report:
            return
        first = self._last_report is None
        self._last_report = key
        # Right after start this is how a screen says it came back from its own upgrade reboot.
        if first and time.time() * 1000 - (lu.get("finished_at") or 0) > 6 * 3600 * 1000:
            return
        level = "info" if lu.get("state") == "done" else "warn"
        self.log_remote(level, "os_update", "OS upgrade (%s) %s: %s package(s) upgraded%s" % (
            lu.get("mode"), "finished" if level == "info" else "FAILED (exit %s)" % lu.get("exit_code"),
            lu.get("upgraded", 0), ", rebooted" if lu.get("rebooted") else ""))
