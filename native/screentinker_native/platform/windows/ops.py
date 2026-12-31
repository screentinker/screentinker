"""Windows OS actions and identity — the twin of platform/linux/ops.py, same names and signatures.

Everything privileged goes to the ScreenTinkerHelper service (privileged.py → winhelper/service.py).
"""

import os
import sys

from . import privileged

CLIENT_TYPE = "win"
UPDATE_CHECK_PATH = "/api/win/update/check"
DOWNLOAD_PATH = "/download/win"
PACKAGE_NAME = "ScreenTinker-Setup-{version}.exe"
PACKAGE_EXT = ".exe"
PROGRAM_DATA = os.path.join(os.environ.get("ProgramData", r"C:\ProgramData"), "ScreenTinker")


def default_state_dir():
    env = os.environ.get("ST_STATE_DIR")
    if env:
        return env
    # The installer creates ProgramData\ScreenTinker\state writable by the player's users, so the
    # pairing survives the kiosk account being swapped; a dev run falls back to the user profile.
    d = os.path.join(PROGRAM_DATA, "state")
    if os.path.isdir(d) and os.access(d, os.W_OK):
        return d
    return os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "ScreenTinker")


def system_config_path():
    # Admin-writable only (the installer's ACL). The helper trusts THIS file's server_url, never the
    # player's own state, which the player user can rewrite.
    return os.environ.get("ST_SYSTEM_CONFIG", os.path.join(PROGRAM_DATA, "config.json"))


def no_server_hint():
    return ('Add "server_url" to %s (open Notepad as administrator), or run the ScreenTinker installer again'
            % system_config_path())


def packaged():
    return bool(getattr(sys, "frozen", False))


def _has_microphone():
    try:
        import comtypes
        comtypes.CoInitialize()
        from pycaw.pycaw import AudioUtilities
        return AudioUtilities.GetMicrophone() is not None
    except Exception:
        return False


def input_pin(pin, active_low):
    raise FileNotFoundError("no GPIO header")


def extra_capabilities(brightness_supported):
    caps = []
    if privileged.available():
        caps += ["system.reboot", "system.time", "system.install_apk", "system.screen_timeout"]
    if brightness_supported:
        caps.append("system.brightness")
    if _has_microphone():
        caps.append("remote.mic")
    if os_health_supported():
        caps.append("system.os_health")      # report + Check now; Windows Update installs
    return caps


async def reboot():
    return await privileged.run("reboot")


async def poweroff():
    return await privileged.run("poweroff")


async def set_time(epoch_ms):
    return await privileged.run("set-time", int(epoch_ms))


async def set_timezone(tz):
    return await privileged.run("set-timezone", tz)


async def block_uninstall(block):
    return await privileged.run("hold" if block else "unhold")


async def install_package(path):
    return await privileged.run("install", path, os.path.join(default_state_dir(), "state.json"), timeout=120)


def screen_timeout_supported():
    return privileged.available()


async def set_screen_timeout(ms):
    return await privileged.run("set-screen-timeout", max(0, int(ms)))


# --- Device health (report only) ------------------------------------------------------------------
# Windows Update, WSUS or Intune install the updates; the player only says what is pending and
# whether a reboot is waiting. Searching needs no admin rights. Search() asks Microsoft's (or the
# WSUS) server and can take a minute or more, so it runs off the asyncio loop with a long timeout.

_WU_PROBE = r"""
$ErrorActionPreference = 'Stop'
try {
  $s = New-Object -ComObject Microsoft.Update.Session
  $r = $s.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
  $u = @($r.Updates | ForEach-Object {
    $cats = @($_.Categories | ForEach-Object { $_.Name })
    [pscustomobject]@{
      kb   = (@($_.KBArticleIDs) -join ',')
      sec  = [bool](($cats -match 'Security').Count -gt 0 -or $_.MsrcSeverity)
      defs = [bool](($cats -match 'Definition').Count -gt 0)
    }
  })
  @{ ok = $true; updates = $u } | ConvertTo-Json -Compress -Depth 4
} catch { @{ ok = $false } | ConvertTo-Json -Compress }
"""

_REBOOT_KEYS = (
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired",
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending",
)


def os_health_supported():
    return sys.platform == "win32"


def _reboot_pending():
    try:
        import winreg
    except ImportError:
        return False
    for key in _REBOOT_KEYS:
        try:
            winreg.CloseKey(winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key))
            return True
        except OSError:
            continue
    return False


def _build():
    import platform as _p
    v = _p.version()                      # e.g. 10.0.26100
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") as k:
            ubr = winreg.QueryValueEx(k, "UBR")[0]
        return "%s.%s" % (v, ubr)          # the patch level: 10.0.26100.4349
    except (ImportError, OSError):
        return v


async def os_health_report(os_name):
    import asyncio
    import time
    from ...logic import os_health as OH
    text = await asyncio.to_thread(privileged.powershell, _WU_PROBE, 300)
    return OH.windows_report(os_name, _build(), text, _reboot_pending(), int(time.time() * 1000))
