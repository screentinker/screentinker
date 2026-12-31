"""Screen on/off on Windows — layered like Linux (platform/linux/display.py), most-real first:

  1. DDC/CI VCP 0xD6 power mode on every monitor that answers — the monitor itself sleeps.
  2. SC_MONITORPOWER broadcast — the OS asks the display pipeline to power down (DPMS). It is undone by
     ANY input, and some GPUs ignore it on HDMI TVs, which is why it is not the only layer.
     On a Modern Standby (S0 Low Power Idle, "AoAc") PC, display-off through the OS IS the trigger
     for connected standby, which suspends the network: the player drops offline and no screen_on
     can reach it (#1322). There, when DDC already put a monitor to sleep, the broadcast is skipped.
  3. ALWAYS the player's black overlay (done by the app), so a panel that ignored both still shows black.

keep_awake() is SetThreadExecutionState: without it Windows' own display timeout would blank a
signage screen after 10 minutes of "no user activity", which on signage is always.
"""

import asyncio
import ctypes

from . import ddc

HWND_BROADCAST = 0xFFFF
WM_SYSCOMMAND = 0x0112
SC_MONITORPOWER = 0xF170
SMTO_ABORTIFHUNG = 0x0002
ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002
MOUSEEVENTF_MOVE = 0x0001

_user32 = ctypes.windll.user32
_kernel32 = ctypes.windll.kernel32


def session_type():
    return "windows"


def _monitor_power(state):
    # -1 on, 2 off. SendMessageTimeout, not SendMessage: one hung top-level window would otherwise
    # hang the broadcast (and this thread) forever.
    res = ctypes.c_ulong()
    _user32.SendMessageTimeoutW(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, state,
                                SMTO_ABORTIFHUNG, 2000, ctypes.byref(res))


def _nudge_mouse():
    # SC_MONITORPOWER -1 alone does not wake every GPU/monitor combination; a zero-distance input
    # event is what Windows itself treats as "user present".
    _user32.mouse_event(MOUSEEVENTF_MOVE, 0, 0, 0, 0)


# SYSTEM_POWER_CAPABILITIES (winnt.h, XP and later) opens with one-byte BOOLEAN/BYTE fields, so AoAc is
# byte 20: ... ProcessorMinThrottle (15), ProcessorMaxThrottle (16), FastSystemS4 (17), Hiberboot (18),
# WakeAlarmPresent (19), AoAc (20), DiskSpinDown (21). The pre-XP spare2[] bytes sat where these are now.
_AOAC_OFFSET = 20
_modern_standby_cache = None


def modern_standby():
    """Is this an S0 Low Power Idle (Modern Standby) platform? Asked once: it only changes with a
    reboot (PlatformAoAcOverride). Any failure means "no", which keeps the old behaviour."""
    global _modern_standby_cache
    if _modern_standby_cache is None:
        try:
            caps = (ctypes.c_ubyte * 256)()           # the struct is ~76 bytes; zeroed if the call fails
            get_caps = ctypes.windll.powrprof.GetPwrCapabilities
            get_caps.restype = ctypes.c_ubyte           # BOOLEAN, not the int ctypes assumes
            ok = get_caps(ctypes.byref(caps))
            _modern_standby_cache = bool(ok) and bool(caps[_AOAC_OFFSET])
        except Exception:
            _modern_standby_cache = False
    return _modern_standby_cache


def _set_power_sync(on):
    notes = []
    n = ddc.set_all(ddc.VCP_POWER_MODE, lambda cur: 1 if on else 4)
    notes.append("ddc:%d" % n)
    if on:
        _monitor_power(-1)
        _nudge_mouse()
        notes.append("scmonitorpower")
    elif n and modern_standby():
        # DDC already put the monitor to sleep; the broadcast would put the whole PC into
        # connected standby and take it off the network (#1322). The overlay still paints black.
        notes.append("scmonitorpower:skipped-modern-standby")
    else:
        _monitor_power(2)
        notes.append("scmonitorpower")
    notes.append("overlay")
    return ",".join(notes)


async def set_power(on):
    return await asyncio.get_running_loop().run_in_executor(None, _set_power_sync, on)


_awake_set = False


async def keep_awake():
    """Call from a thread that lives as long as the process (the execution state is per-thread and
    ES_CONTINUOUS keeps it until that thread changes it or exits) — the network thread qualifies."""
    global _awake_set
    _kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
    _awake_set = True


def _taskbar_over(hwnd):
    """Is a taskbar above this window? Walks up the window order from it."""
    get = _user32.GetWindow
    get.argtypes = [ctypes.c_void_p, ctypes.c_uint]
    get.restype = ctypes.c_void_p
    name = _user32.GetClassNameW
    name.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_int]
    visible = _user32.IsWindowVisible
    visible.argtypes = [ctypes.c_void_p]
    h, buf = hwnd, ctypes.create_unicode_buffer(64)
    for _ in range(500):                           # the order can change while it is read: never loop
        h = get(h, 3)                              # GW_HWNDPREV: the next window above
        if not h:
            return False
        if name(h, buf, 64) and buf.value in ("Shell_TrayWnd", "Shell_SecondaryTrayWnd") and visible(h):
            return True
    return False


class _FlashInfo(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.c_uint), ("hwnd", ctypes.c_void_p), ("dwFlags", ctypes.c_uint),
                ("uCount", ctypes.c_uint), ("dwTimeout", ctypes.c_uint)]


def back_on_top(hwnd):
    """Above the taskbar again, without the focus; True when the taskbar was over the window.
    Windows flashes the taskbar button of a window it refused the focus, and shows the taskbar for it:
    the flashing is stopped too. HWND_TOPMOST alone does nothing for a window that is topmost already,
    so it leaves the topmost windows for a moment first.
    The windows it owns must move with it, so never SWP_NOOWNERZORDER (0x0200): with that flag the
    player's window ends up over its own WebView2 window and web items are black (#1281)."""
    if not _taskbar_over(hwnd):
        return False
    info = _FlashInfo(ctypes.sizeof(_FlashInfo), hwnd, 0, 0, 0)      # FLASHW_STOP
    flash = _user32.FlashWindowEx
    flash.argtypes = [ctypes.c_void_p]
    flash(ctypes.addressof(info))
    flags = 0x0001 | 0x0002 | 0x0010               # NOSIZE | NOMOVE | NOACTIVATE
    fn = _user32.SetWindowPos
    fn.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_uint]
    fn.restype = ctypes.c_int
    for after in (-2, -1):                         # HWND_NOTOPMOST, HWND_TOPMOST
        fn(hwnd, ctypes.c_void_p(after), 0, 0, 0, 0, flags)
    return True
