"""Preload the next item: the per-display setting `preload_mode` (server/lib/preload-mode.js,
docs/player-preload.md). Pure, so tests/test_preload.py covers every rule.

Existing screens must not change. The server sends `preload_mode` only when an operator chose a
stage, and an absent field is STANDARD, which on this player is what it did before the setting
existed: the next item loads in the back slot when it is due, nothing earlier (group sync keeps its
own lead either way).
"""

STANDARD, OFF, IMAGES, ALL = "standard", "off", "images", "all"


def parse(value):
    """A payload value: one of the three stages, anything else (absent, null, unknown) STANDARD."""
    return value if value in (OFF, IMAGES, ALL) else STANDARD


def from_payload(payload):
    """The stage a payload sets. This player has no offline schedule replay (a subset payload
    without the field), so every payload it applies is a whole one and absent means STANDARD."""
    return parse((payload or {}).get("preload_mode"))


def effective(stage):
    """What the player does: STANDARD stays "nothing ahead"; a chosen stage holds as chosen, on any
    hardware (the operator picked it for this screen; the dashboard hint says what it costs)."""
    return OFF if stage == STANDARD else stage


def warms_images(eff):
    return eff in (IMAGES, ALL)


def warms_video(eff):
    return eff == ALL


def hold_fragment(source, media):
    """`source` with the hold flag added to its fragment (server lib/slide-render.js HOLD_SCRIPT):
    `st-hold` (clips do not load) or `st-hold=media` (clips load and wait). Any `st-end` is dropped:
    the end is named when the slide is shown (window.__stGo)."""
    base, _, frag = str(source).partition("#")
    parts = [p for p in frag.split("&") if p and not p.startswith("st-end=") and not p.startswith("st-hold")]
    parts.append("st-hold=media" if media else "st-hold")
    return base + "#" + "&".join(parts)
