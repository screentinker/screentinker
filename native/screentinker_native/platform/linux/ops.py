"""Linux (Raspberry Pi) OS actions and identity — the per-OS half the neutral app calls by name.

Every function here has a twin in platform/windows/ops.py with the same signature; app.py never
branches on the OS itself.
"""

import os
import shutil

from . import display, gpio, privileged

# Identity on the wire. ⚠️ client_type 'pi' is what the server's platformFamily() keys the linux family
# on, and what /download/pi and /api/pi/update/check are named after; it stays 'pi' on any Linux box.
CLIENT_TYPE = "pi"
UPDATE_CHECK_PATH = "/api/pi/update/check"
DOWNLOAD_PATH = "/download/pi"
PACKAGE_NAME = "screentinker-pi_{version}_all.deb"
PACKAGE_EXT = ".deb"
INSTALL_ROOT = "/usr/lib/screentinker-pi"

# Desktop mode (labwc/Wayland) left the arrow over the sign: QT_QPA_EGLFS_HIDECURSOR covers Lite
# only and labwc has no idle-hide setting. The player hides it while the mouse is idle (ui/idle_cursor.py).
HIDE_CURSOR = True


def default_state_dir():
    env = os.environ.get("ST_STATE_DIR")
    if env:
        return env
    if os.geteuid() == 0 or os.access("/var/lib/screentinker-pi", os.W_OK):
        return "/var/lib/screentinker-pi"
    base = os.environ.get("XDG_STATE_HOME") or os.path.join(os.path.expanduser("~"), ".local", "state")
    return os.path.join(base, "screentinker-pi")


def system_config_path():
    return os.environ.get("ST_SYSTEM_CONFIG", "/etc/screentinker-pi/config.json")


def no_server_hint():
    return "Run:  sudo screentinker-pi setup https://your-server"


def packaged():
    return os.path.isdir(INSTALL_ROOT)


LAUNCHER = "/usr/bin/screentinker-pi"


def reexec_argv(argv):
    """How a player restarts ITSELF into an upgraded package (logic/upgrade_restart.py): the
    launcher's `run`, so the new package's launcher sets the environment, with this process's own
    arguments. stdout/stderr (the desktop player.log) are inherited. None when not packaged."""
    if not packaged() or not os.access(LAUNCHER, os.X_OK):
        return None
    return [LAUNCHER, "run"] + list(argv)


def extra_capabilities(brightness_supported):
    caps = []
    if privileged.available():
        # reboot/shutdown, the clock and timezone, and installing a package all go through the root
        # helper; without it (a dev checkout) they would be promises the panel cannot keep.
        caps += ["system.reboot", "system.time", "system.install_apk"]
        # OS updates (system/os_health.py): the helper installs them, and only a packaged player on
        # an apt system has a helper that knows the verb.
        if os_updates_supported():
            caps.append("system.os_update")
    if brightness_supported:
        caps.append("system.brightness")
    if screen_timeout_supported():
        caps.append("system.screen_timeout")
    if any(os.path.exists(p) for p in _capture_devices()):
        caps.append("remote.mic")
    if gpio.header_chip():
        caps.append("display.presence_sensor")      # #1311: a Raspberry Pi whose pins this user may read
    return caps


def input_pin(pin, active_low):
    return gpio.InputPin(pin, active_low)


def _capture_devices():
    import glob
    return glob.glob("/dev/snd/pcmC*D*c")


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


def os_updates_supported():
    return packaged() and shutil.which("apt-get") is not None and privileged.available()


async def os_upgrade(mode, reboot=True):
    return await privileged.run("os-upgrade", mode, "reboot" if reboot else "noreboot", timeout=60)


async def apt_refresh():
    return await privileged.run("apt-refresh", timeout=660)


async def install_package(path):
    return await privileged.run("install-deb", path, timeout=60)


def screen_timeout_supported():
    # The only session where a blanking timeout is a real, settable thing (xset s). Under Wayland/KMS
    # the player itself is what keeps the screen awake.
    return display.session_type() == "x11" and shutil.which("xset") is not None


async def set_screen_timeout(ms):
    if not screen_timeout_supported():
        return False, "screen timeout is only settable on an X11 session"
    s = str(max(0, ms // 1000))
    await privileged.run_cmd(["xset", "s", s if ms > 0 else "off"])
    rc, out = await privileged.run_cmd(["xset", "dpms", s, s, s] if ms > 0 else ["xset", "-dpms"])
    return rc == 0, out
