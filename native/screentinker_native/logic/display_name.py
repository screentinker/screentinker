"""The readable name of what is playing, for the dashboard (QA hands4-1).

The Screens page card is labelled from the play_start's content_name, and the native player sent
Item.filename, which is "unknown" for every widget, slide and emergency alert card. The web player
and Tizen name items with previewItemName (QA tv2-7, tv3-2); this follows the same rules:

  * the filename, else the widget_name, name or title;
  * an emergency alert card (the hidden cap_alert widget) reads "Emergency alert: <name>", or just
    "Emergency alert" when it has none; the alert's headline (alert_headline, set by the server's
    lib/cap/feeds.js cardItem) takes the place of <name> when the card carries one;
  * else the widget type or the MIME type, else "content";
  * in a multi-zone layout, the layout's name, else "Multi-zone layout";
  * NEVER a stream address: a value with "://" in it is skipped (a camera URL can carry credentials).

Pure: a dict (or an Item, whose raw payload is read) goes in, a string comes out.
"""

ALERT = "Emergency alert"
ZONES = "Multi-zone layout"
_KEYS = ("filename", "widget_name", "name", "title")
_MAX = 200


def _usable(v):
    s = v.strip() if isinstance(v, str) else ""
    if not s or "://" in s:
        return ""
    return s[:_MAX]


def _raw(item):
    raw = getattr(item, "raw", None)
    if isinstance(raw, dict):
        return raw
    if isinstance(item, dict):
        return item
    # Anything else (a test double, a partial Item): read the same fields as attributes.
    return {k: getattr(item, k, None) for k in _KEYS + ("widget_type", "mime_type", "interrupt", "alert_headline")}


def item_name(item):
    if item is None:
        return ""
    raw = _raw(item)
    name = ""
    for k in _KEYS:
        name = _usable(raw.get(k))
        if name:
            break
    if raw.get("widget_type") == "cap_alert" and _usable(raw.get("alert_headline")):
        name = _usable(raw.get("alert_headline"))
    if raw.get("widget_type") == "cap_alert" or raw.get("interrupt") is True:
        if not name:
            return ALERT
        return name if name.lower().startswith(ALERT.lower()) else ("%s: %s" % (ALERT, name))[:_MAX]
    return name or _usable(raw.get("widget_type")) or _usable(raw.get("mime_type")) or "content"


def layout_name(layout):
    """A multi-zone layout's label: its own name, else "Multi-zone layout"."""
    return (_usable(layout.get("name")) if isinstance(layout, dict) else "") or ZONES
