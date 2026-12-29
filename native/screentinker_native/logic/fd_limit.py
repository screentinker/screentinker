"""Room for open files.

Chromium raises the soft limit to 8192 and is content with it. A player runs for months, and QtWebEngine can lose a
GPU fence descriptor when a web page comes or goes (ui/qml/Slot.qml, dropMedia). At 8192 such a loss
once ended a player after 41 hours. A higher limit costs nothing until it is used.
"""

import logging

log = logging.getLogger("fd_limit")
WANTED = 65536


def raise_limit(wanted=WANTED):
    """Raise the soft limit towards `wanted`, never above the hard one, never lower it. -> the limit, or None."""
    try:
        import resource
    except ImportError:                 # Windows has no such limit
        return None
    try:
        soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        if soft == resource.RLIM_INFINITY:
            return soft
        new = wanted if hard == resource.RLIM_INFINITY else min(wanted, hard)
        if new <= soft:
            return soft
        resource.setrlimit(resource.RLIMIT_NOFILE, (new, hard))
        return new
    except (ValueError, OSError) as e:
        log.warning("open file limit not raised: %s", e)
        return None
