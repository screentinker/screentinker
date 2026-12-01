"""#964: the Identify overlay's payload, parsed (pure; ui/qml/Identify.qml draws it).

The server builds the payload (server/lib/identify.js): ``name``, ``url``, ``duration_sec`` and the
QR as ``qr.rows``, one '0'/'1' string per row. The player needs no QR library and never has to know
its own name or the server's public address.
"""

MIN_SEC = 3
MAX_SEC = 60
DEFAULT_SEC = 10
MAX_MODULES = 200


def clamp_duration(v):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return DEFAULT_SEC
    if n != n or n in (float("inf"), float("-inf")):
        return DEFAULT_SEC
    return int(min(MAX_SEC, max(MIN_SEC, round(n))))


def parse_rows(qr):
    """Square rows of '0'/'1' (at most MAX_MODULES), else None so the name shows alone."""
    rows = qr.get("rows") if isinstance(qr, dict) else None
    if not isinstance(rows, list) or not rows or len(rows) > MAX_MODULES:
        return None
    n = len(rows)
    for r in rows:
        if not isinstance(r, str) or len(r) != n or r.strip("01"):
            return None
    return list(rows)


def parse(p):
    """(name, rows or None, seconds). A QR is only drawn when there is a url to stand behind it."""
    p = p if isinstance(p, dict) else {}
    name = str(p.get("name") or "")
    rows = parse_rows(p.get("qr")) if p.get("url") else None
    return name, rows, clamp_duration(p.get("duration_sec"))
