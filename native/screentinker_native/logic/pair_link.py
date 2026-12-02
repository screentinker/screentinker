"""#962: the pairing screen's QR code (pure; ui/qml/StatusScreen.qml draws it).

While the screen is unpaired the server sends ``pair_link`` in device:registered:
``{"url": "<origin>/app#/pair?code=123456", "qr": {"rows": [...]}}``, a dashboard deep link that
opens the pair dialog with this code filled in (the person still confirms there). It is built
server-side (server/lib/pair-link.js) and drawn from module rows like Identify, so no QR library is
needed. Anything else (no link from an older server, no public address, a malformed one) gives None
and the code shows alone.
"""

import re

from . import identify

URL_RE = re.compile(r"https?://[^\s#]+/app#/pair\?code=[0-9]{6}")


def parse(link):
    """QR rows of a well-formed pair link, else None."""
    if not isinstance(link, dict):
        return None
    url = link.get("url")
    if not isinstance(url, str) or not URL_RE.fullmatch(url):   # fullmatch: no trailing newline
        return None
    return identify.parse_rows(link.get("qr"))
