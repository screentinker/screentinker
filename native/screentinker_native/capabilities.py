"""What this panel can actually do — declared on EVERY register (Android PlayerCapabilities.kt).

The server gates each command on these names (server/lib/player-capabilities.js COMMAND_CAPABILITY)
and the dashboard hides controls a panel cannot honour, so a declaration is a promise: never declare
something that silently no-ops. Anything hardware-dependent is PROBED, never assumed — a Pi with no
DSI panel and a TV that ignores DDC has no system brightness, and saying otherwise gives the operator
a slider that does nothing.

server/test/player-parity-baselines.test.js reads CAPABILITIES_ALWAYS from this file; keep it a
plain list literal of strings.
"""

from .platform import ops

CAPABILITIES_ALWAYS = [
    "playback.video", "playback.image", "playback.widget", "playback.youtube", "playback.hls",
    "playback.rtsp", "playback.rtsps", "playback.fisheye", "playback.zones", "playback.transitions", "playback.pip", "playback.bundle",
    "playback.slide_audio", "playback.web_interactive",
    # Hold items (blank / freeze for their duration) and a video wall's own layout, zones on the
    # shared clock (player/engine.py "wall zones", logic/wall_zones.py).
    "playback.hold", "playback.wall_zones",
    # A wall played as one TV: a slide drawn across the screens on the wall's own clock
    # (logic/wall_clock.py, server/lib/slide-wall.js).
    "playback.wall_slides",
    # 3.0 campaigns: a playlist whose items are whole layouts (player/campaign.py, logic/campaign.py).
    # The server then adds a top-level `campaign` to the payload; `assignments` stays the fallback.
    "layout.campaign",
    "audio.mute", "audio.volume",
    "display.rotation", "display.brightness", "display.power", "display.power_schedule",
    # #964: the Identify overlay (ui/qml/Identify.qml, app._cmd_identify).
    "display.identify",
    "remote.screenshot", "remote.stream", "remote.input", "remote.talk", "remote.set_server_url",
    # 3.0 screen share: the server's /player/screen-share.js in the QtWebEngine RTC page (Chromium's
    # WebRTC, the same page Talk uses), shown fullscreen over the content (app._share_start).
    "remote.screen_share",
    "system.restart_player", "system.self_update", "system.shell", "system.pty", "system.kiosk",
    "net.http_request", "sync.clock", "offline.cache",
    # The server's ONVIF bridge: WS-Discovery + SOAP + snapshot GET to private addresses on this
    # network only: net/onvif_relay.py, server/lib/onvif/relay.js.
    "onvif.bridge",
    # A meeting-room display's buttons work here: the engine passes #panel (player/engine.py) and the
    # screen is a touch panel. The server's no-show release waits for a screen that declares it.
    "room.panel",
    # A suspended payload is honoured in full (player/engine.py on_payload): playback stops, the card
    # holds across reconnects and reboots, its assignments are ignored and nothing is cached or pruned.
    "player.suspend_hold",
    # Checks the signature that follows a playlist, report only (trust/guard.py).
    "playlist.verify",
]


def declared_capabilities(brightness_supported=False):
    # The OS backend adds what depends on privilege and hardware (platform/*/ops.extra_capabilities):
    # reboot/time/install need the privileged helper, system brightness needs a controllable panel.
    # And it can withdraw an "always" row its OS cannot honour (platform/macos: no self-update) — a
    # declaration is a promise, so a row the backend cannot keep is not declared at all.
    withdrawn = set(getattr(ops, "UNSUPPORTED_CAPABILITIES", ()))
    return [c for c in CAPABILITIES_ALWAYS if c not in withdrawn] + ops.extra_capabilities(brightness_supported)
