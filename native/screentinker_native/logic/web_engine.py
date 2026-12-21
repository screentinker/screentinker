"""Which web engine shows a web item: the pure rules of the opt-in WebView2 path (#1281).

The Windows build's QtWebEngine (PySide6 wheels) has no H.264, so a YouTube live stream stays black
in it. Microsoft Edge WebView2 uses Windows' own decoders. This player can show SOME web items in
WebView2 instead (ui/webview2_host.py, platform/windows/webview2.py); everything here decides
whether it may, with no Qt and no COM, so it is tested on any OS.

  * wanted(): the operator's choice. Off unless switched on: the environment (ST_WEB_ENGINE), then
    the admin config (`web_engine` in config.json), then the dashboard's per-screen setting (the
    payload's `web_engine`). The first two override the dashboard either way.
  * routable(): which items, where. Full screen, single mode, no wall or sync group, no rotation:
    a native window sits above the Qt scene and cannot be turned, faded or clipped to a zone.
  * covered(): an overlay the Qt scene must show (menu, status card, Identify, screen share...) is
    up, so the native window hides while it is.
  * console_event(): the page's console channel (YouTube play to end, bundle skip), the same lines
    Slot.qml reads from QtWebEngine, reaching WebView2 through BRIDGE_JS and postMessage.
  * declare_no_h264(): playback.web_no_h264 is declared only when no engine in use plays H.264.
"""

import urllib.parse

WEBVIEW2 = "webview2"
QTWEBENGINE = "qtwebengine"
ENV_VAR = "ST_WEB_ENGINE"
CONFIG_KEY = "web_engine"
PAYLOAD_KEY = "web_engine"

# Kinds of Slot item a WebView2 view may take (player/engine.py item_dict).
_KINDS = ("youtube", "html", "web")


def parse(value):
    """'webview2' / 'qtwebengine' (any case, surrounding space ignored), else None (no statement)."""
    if not isinstance(value, str):
        return None
    v = value.strip().lower()
    return v if v in (WEBVIEW2, QTWEBENGINE) else None


def wanted(payload, system_value=None, env_value=None):
    """True when WebView2 should be used. An explicit environment or admin-config value wins (either
    way); otherwise the dashboard's setting; otherwise off."""
    for v in (env_value, system_value):
        p = parse(v)
        if p is not None:
            return p == WEBVIEW2
    return parse((payload or {}).get(PAYLOAD_KEY)) == WEBVIEW2


def routable(kind, *, youtube=False, bundle=False, widget_type="", slide=False, surface="main",
             mode="single", wall=False, group=False, follower=False, rotation=0):
    """May this item, rendered as `kind`, be shown in WebView2?

    Only on the main surface in single mode (not zones, campaigns, wall zones, PiP or the trigger
    overlay), not on a wall or in a sync group (their clock drives a Qt video), and only at rotation 0.
    Items: a YouTube item, an HTML bundle (cached `html` or its server URL), and a plain web page
    widget. Never a slide (its offline scheme is QtWebEngine's) or any other widget (chime, room
    panel and other bridges live in Slot.qml)."""
    if kind not in _KINDS or surface != "main" or mode != "single" or wall or group or follower:
        return False
    if rotation not in (0, None):
        return False
    if slide:
        return False
    if youtube:
        return kind == "youtube"
    if bundle:
        return kind in ("html", "web")
    return kind == "web" and widget_type == "webpage"


# The stage properties that mean "something the Qt scene draws must be seen now". A native window
# above the scene would hide it, so the WebView2 window hides instead.
COVER_PROPS = ("statusVisible", "menuOpen", "shareActive", "rtcActive", "identifyName", "kioskShown",
               "attractVisible", "triggerVisible", "blank", "pips", "shareCode")


def covered(props):
    """props: name -> value of COVER_PROPS (missing = not covering)."""
    for k in COVER_PROPS:
        v = props.get(k)
        if isinstance(v, str):
            if v.strip():
                return True
        elif v:
            return True
    return False


# Runs in every document's TOP window before its own scripts (AddScriptToExecuteOnDocumentCreated):
# the console lines the player listens for go to the host as web messages. Frames are left alone.
BRIDGE_JS = ("(function(){try{if(window!==window.top||!window.chrome||!window.chrome.webview)return;"
             "var w=window.chrome.webview,l=console.log;console.log=function(m){try{"
             "if(typeof m==='string'&&m.indexOf('ST_')===0)w.postMessage(m)}catch(e){}"
             "return l.apply(console,arguments)}}catch(e){}})();")


def console_event(message):
    """A bridged console line -> (event, detail) for engine.on_slot_event, else None. The same lines
    Slot.qml turns into slot events (YouTube play to end #624, bundle skip #649)."""
    if not isinstance(message, str):
        return None
    if message == "ST_YT ended":
        return ("ended", "")
    if message.startswith("ST_YT duration "):
        try:
            d = float(message[len("ST_YT duration "):])
        except ValueError:
            return None
        return ("yt_length", str(d)) if d > 0 else None
    if message.startswith("ST_BUNDLE_SKIP "):
        return ("bundle_skip", message[len("ST_BUNDLE_SKIP "):])
    return None


DOC_PREFIX = "st-wv2-doc-"


def doc_url(base_url, seq):
    """Where an HTML item (a YouTube page, a cached bundle) is served from in WebView2: a fixed name
    next to the base URL QtWebEngine would have given it, so relative URLs and the page's origin are
    the same. Answered by the host itself (WebResourceRequested); it never reaches the network."""
    base = base_url if isinstance(base_url, str) and base_url.startswith(("http://", "https://")) else None
    if base is None:
        return None
    return urllib.parse.urljoin(base, "%s%d.html" % (DOC_PREFIX, int(seq)))


def declare_no_h264(qt_h264, webview2_usable, webview2_h264):
    """playback.web_no_h264 is declared when QtWebEngine has no H.264 and WebView2 is not in use with
    H.264 (not wanted, runtime missing, failed, or its own probe said no)."""
    if qt_h264 is not False:
        return False
    return not (webview2_usable and webview2_h264 is True)
