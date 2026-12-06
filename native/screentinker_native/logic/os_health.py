"""Device health: what a Linux panel's operating system needs (pure parsing, no I/O).

The collector (system/os_health.py) reads the machine and hands the raw text here; the result is
the report sent on `device:os-health` (the server keeps only the fields in
server/lib/device-health.js sanitizeHealth, so a key added here and not there is dropped).

Three things a signage operator cannot see from the dashboard otherwise:
  * pending OS updates, and how many are SECURITY fixes (`apt list --upgradable`);
  * whether the OS needs a reboot. ⚠️ Raspberry Pi OS does not create /run/reboot-required when
    it installs a kernel (seen on a Pi 5, 2026-12-04: 6.18.65 installed, 6.12.47 running, no
    flag), so a newer installed kernel of the running flavour counts as well;
  * the power supply. A weak supply makes a Pi throttle and glitch in ways that look like a
    player bug; the firmware's get_throttled flags say so directly.
"""

import json
import re

# vcgencmd get_throttled bits (Raspberry Pi firmware).
UNDERVOLT_NOW = 0x1
FREQ_CAPPED_NOW = 0x2
THROTTLED_NOW = 0x4
SOFT_TEMP_NOW = 0x8
UNDERVOLT_SEEN = 0x10000
FREQ_CAPPED_SEEN = 0x20000
THROTTLED_SEEN = 0x40000

_LINE = re.compile(r"^([a-z0-9][a-z0-9+.-]*)/(\S+)\s")
SECURITY_LIST_MAX = 50


def parse_upgradable(text):
    """`apt list --upgradable` output -> (total, [security package names]).

    A line is `name/suite[,suite] version arch [upgradable from: old]`; the first line is
    "Listing..." and apt may print a CLI warning. A package is a security update when any of
    its suites is a security suite (trixie-security, stable-security).
    """
    total = 0
    security = []
    for line in (text or "").splitlines():
        m = _LINE.match(line.strip())
        if not m or "upgradable" not in line:
            continue
        total += 1
        if any("security" in s for s in m.group(2).split(",")):
            security.append(m.group(1))
    return total, security


def upgradable_names(text):
    """Every package name in `apt list --upgradable` output, in apt's order."""
    out = []
    for line in (text or "").splitlines():
        m = _LINE.match(line.strip())
        if m and "upgradable" in line:
            out.append(m.group(1))
    return out


def parse_throttled(text):
    """'throttled=0x50000' (or a bare hex number) -> flags dict, or None when unreadable."""
    m = re.search(r"(0x[0-9a-fA-F]+)", text or "")
    if not m:
        return None
    v = int(m.group(1), 16)
    return {
        "undervoltage_now": bool(v & UNDERVOLT_NOW),
        "undervoltage_seen": bool(v & UNDERVOLT_SEEN),
        "throttled_now": bool(v & (THROTTLED_NOW | FREQ_CAPPED_NOW)),
        "throttled_seen": bool(v & (THROTTLED_SEEN | FREQ_CAPPED_SEEN)),
        "soft_temp_limit_now": bool(v & SOFT_TEMP_NOW),
    }


def _kver(release):
    """Kernel release -> (version tuple, flavour), or (None, None).

    '6.12.47+rpt-rpi-2712' -> ((6, 12, 47), 'rpi-2712')   Raspberry Pi OS
    '6.12.48+deb13-arm64'  -> ((6, 12, 48), 'arm64')      Debian 13
    '6.1.0-28-arm64'       -> ((6, 1, 0, 28), 'arm64')    Debian 12 (the ABI number counts)
    """
    m = re.match(r"^(\d+(?:\.\d+)*)(?:-(\d+))?(.*)$", release or "")
    if not m:
        return None, None
    nums = tuple(int(x) for x in m.group(1).split("."))
    if m.group(2):
        nums += (int(m.group(2)),)
    flavour = re.sub(r"^[+-]", "", m.group(3))
    flavour = re.sub(r"^(rpt|deb\d+)-", "", flavour)
    return nums, flavour


def reboot_needed(running, module_dirs, flag_file_exists):
    """(needed, reason). `module_dirs` = the names under /lib/modules."""
    if flag_file_exists:
        return True, "flag"
    if not running:
        return False, None
    dirs = list(module_dirs or [])
    if dirs and running not in dirs:
        return True, "kernel_removed"
    run_v, run_f = _kver(running)
    if run_v is None:
        return False, None
    for d in dirs:
        v, f = _kver(d)
        if v is not None and f == run_f and v > run_v:
            return True, "kernel:" + d
    return False, None


def report(os_name, kernel, upgradable_text, lists_age_s, throttled_text, module_dirs,
           reboot_flag, last_upgrade, auto_supported, checked_at_ms):
    """The device:os-health payload. `upgradable_text` None = apt could not be read."""
    if upgradable_text is None:
        updates, sec, other = None, [], []
        sec_count = None
    else:
        updates, sec = parse_upgradable(upgradable_text)
        sec_count = len(sec)
        other = sorted(set(upgradable_names(upgradable_text)) - set(sec))
    needed, reason = reboot_needed(kernel, module_dirs, reboot_flag)
    return {
        "os": os_name,
        "kernel": kernel,
        "updates": updates,
        "security_updates": sec_count,
        "security_packages": sorted(set(sec))[:SECURITY_LIST_MAX],
        # The other pending updates by name, so the dashboard can say WHAT is missing.
        "other_packages": other[:SECURITY_LIST_MAX],
        "lists_age_s": lists_age_s,
        "reboot_required": needed,
        "reboot_reason": reason,
        "power": parse_throttled(throttled_text) or {},
        "auto_update_supported": bool(auto_supported),
        "last_upgrade": last_upgrade if isinstance(last_upgrade, dict) else None,
        "checked_at": checked_at_ms,
    }


# --- Windows (report only: Windows Update / WSUS / Intune do the installing) -------------------

_KB = re.compile(r"^\d{6,8}$")


def parse_windows_updates(text):
    """The Windows probe's JSON -> (total, [security KBs], [other KBs], security count), or None.

    The probe (platform/windows/ops.py) prints {"ok": true, "updates": [{"kb": "5070000", "sec": true,
    "defs": false}, ...]}. Definition updates (Defender's, every few hours, installed by Windows on
    its own) are not counted: they would keep the screen permanently "behind". An update with no KB
    number still counts, it just has no name to show.
    """
    try:
        v = json.loads(text or "")
    except ValueError:
        return None
    if not isinstance(v, dict) or v.get("ok") is not True:
        return None
    ups = v.get("updates")
    if isinstance(ups, dict):            # ConvertTo-Json writes a one-item array as the item itself
        ups = [ups]
    if not isinstance(ups, list):
        return None
    total, sec_count, sec, other = 0, 0, [], []
    for u in ups:
        if not isinstance(u, dict) or u.get("defs"):
            continue
        total += 1
        kbs = [k for k in str(u.get("kb") or "").split(",") if _KB.match(k.strip())]
        name = ("KB" + kbs[0].strip()) if kbs else None
        if u.get("sec"):
            sec_count += 1
            if name:
                sec.append(name)
        elif name:
            other.append(name)
    return total, sorted(set(sec)), sorted(set(other)), sec_count


def windows_report(os_name, build, probe_text, reboot_pending, checked_at_ms):
    """The device:os-health payload for a Windows player. Same shape as report(); installs nothing."""
    parsed = parse_windows_updates(probe_text)
    if parsed is None:
        updates = sec_count = None
        sec, other = [], []
    else:
        updates, sec, other, sec_count = parsed
    return {
        "os": os_name,
        "kernel": build,
        "updates": updates,
        "security_updates": sec_count,
        "security_packages": sec[:SECURITY_LIST_MAX],
        "other_packages": [n for n in other if n not in sec][:SECURITY_LIST_MAX],
        "lists_age_s": None,
        "reboot_required": bool(reboot_pending),
        "reboot_reason": "windows" if reboot_pending else None,
        "power": {},
        "auto_update_supported": False,
        "last_upgrade": None,
        "checked_at": checked_at_ms,
    }
