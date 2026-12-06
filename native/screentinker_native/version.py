"""The player's own version.

Stamped by pi/packaging/build-deb.sh from the repo's VERSION file. Reported as device_info.app_version
and client_version, and compared by the OTA check. A source checkout run in place reports the
checkout's VERSION with a "-dev" suffix so it can never look like a released build to the OTA check.
"""

import os
import re

_STAMPED = "0.0.0-dev"


def _from_checkout():
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "..", "VERSION")
    try:
        with open(path, encoding="utf-8") as f:
            v = f.read().strip()
        return v + "-dev" if v else None
    except OSError:
        return None


VERSION = _STAMPED if not _STAMPED.endswith("-dev") else (_from_checkout() or _STAMPED)


def on_disk(path=__file__):
    """The version stamped in this file as it is NOW on disk. A package upgrade replaces the file
    under a running player, so this can differ from VERSION (logic/upgrade_restart.py). None when
    it cannot be read."""
    try:
        with open(path, encoding="utf-8") as f:
            src = f.read()
    except OSError:
        return None
    m = re.search(r'^_STAMPED = "([^"]+)"', src, re.M)
    return m.group(1) if m else None
