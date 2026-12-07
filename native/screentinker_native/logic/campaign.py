"""3.0 campaigns: a playlist whose items can be WHOLE LAYOUTS (server/lib/campaign.js,
docs/layouts-and-campaigns.md part 3). Layout A with its zones for 30 s, then a full-screen video,
then layout B, loop.

The server sends a top-level `campaign` only to a player that declares `layout.campaign`
(capabilities.py); `assignments` stays the plain fallback, so the rest of this player (the offline
cache, the single-item engine, an older build) keeps working on ordinary items.

This module is the PURE part: parsing, step selection and the stage signature, a port of Android's
player/Campaign.kt held to the same cases (tests/test_campaign.py mirrors CampaignTest.kt). The
engine drives the screen with it (player/engine.py, CampaignPlayer).
"""

import copy
import json

FULL_ZONE_ID = "__campaign_full__"
MIN_MS = 1000
MAX_MS = 43_200_000                    # 12 h: a step never stalls the loop for longer
NOTHING_RECHECK_MS = 30_000            # no step may play now: look again (a daypart may open)
CLIP_SAFETY_MIN_MS = 300_000           # a full-screen clip plays to its end; this is only a net
VOLATILE_KEYS = ("file_url", "_ds")    # per-payload values: a refresh of the same campaign is not a change


def _ms(sec):
    """Seconds -> ms, clamped to 1 s .. 12 h (Campaign.kt ms()). Missing or junk is 10 s."""
    try:
        v = float(sec)
    except (TypeError, ValueError):
        v = 10.0
    if v != v:                         # NaN
        v = 10.0
    return int(min(MAX_MS, max(MIN_MS, int(v * 1000))))


def _dumps(v):
    return json.dumps(v, sort_keys=True, separators=(",", ":"), default=str)


class LayoutStep:
    """A whole layout: its zones (already this screen's orientation version) and each zone's items."""
    kind = "layout"

    def __init__(self, layout_id, layout_name, zones, zone_items, duration_ms, gate, variant=None):
        self.layout_id = layout_id
        self.layout_name = layout_name
        self.zones = zones                 # [layout_zones row dicts]
        self.zone_items = zone_items       # {zone id: [item dicts]}, only non-empty lists
        self.duration_ms = duration_ms
        self.gate = gate                   # the step itself: schedules / play window / play_when / log_play
        self.variant = variant
        self._sig = None

    @property
    def stage_sig(self):
        """#1094: what the stage shows for this step, as text. A next step with the same signature
        (the same layout with the same zones and items, e.g. a single-step campaign) keeps the stage,
        so every zone carries on through its own loop instead of starting again at its first item.
        Mirrors campaignLayoutSig (web) and CampaignStep.Layout.stageSig (Android)."""
        if self._sig is None:
            self._sig = _dumps([self.layout_id, self.variant, self.zones,
                                {k: self.zone_items[k] for k in sorted(self.zone_items)}])
        return self._sig

    def assignments(self):
        """Every zone item, in zone order, each a COPY carrying its zone_id: what the zone engine takes."""
        out = []
        for z in self.zones:
            zid = str(z.get("id"))
            for a in self.zone_items.get(zid) or []:
                c = dict(a)
                c["zone_id"] = zid
                out.append(c)
        return out


class ItemStep:
    """One item, full screen."""
    kind = "item"

    def __init__(self, item, duration_ms):
        self.item = item
        self.duration_ms = duration_ms

    @property
    def gate(self):
        return self.item

    stage_sig = None


class Campaign:
    def __init__(self, steps, sig):
        self.steps = steps
        self.sig = sig


def signature(steps):
    """What decides "this is the same campaign" across refreshes. Volatile per-payload fields (signed
    file URLs, data-source bags) are left out, or every refresh would restart it (campaignSig)."""
    def strip(v):
        if isinstance(v, dict):
            return {k: strip(x) for k, x in v.items() if k not in VOLATILE_KEYS}
        if isinstance(v, list):
            return [strip(x) for x in v]
        return v
    return _dumps(strip(steps))


def parse(payload):
    """The campaign in a playlist payload, or None when there is none (or nothing playable in it).
    Tolerant by design: a malformed step is skipped, never fatal; the fallback in `assignments` is
    always there to play instead."""
    if not isinstance(payload, dict):
        return None
    c = payload.get("campaign")
    if not isinstance(c, dict):
        return None
    arr = c.get("steps")
    if not isinstance(arr, list):
        return None
    steps = []
    for s in arr:
        if not isinstance(s, dict):
            continue
        t = s.get("type")
        if t == "layout":
            layout = s.get("layout")
            if not isinstance(layout, dict):
                continue
            zones = [z for z in (layout.get("zones") or []) if isinstance(z, dict)] \
                if isinstance(layout.get("zones"), list) else []
            if not zones or s.get("empty") is True:
                continue
            zi = s.get("zones") if isinstance(s.get("zones"), dict) else {}
            zone_items = {}
            for k, lst in zi.items():
                if isinstance(lst, list):
                    lst = [a for a in lst if isinstance(a, dict)]
                    if lst:
                        zone_items[str(k)] = lst
            lid = layout.get("id") if layout.get("id") is not None else s.get("layout_id")
            steps.append(LayoutStep(
                layout_id=str(lid) if lid is not None else "",
                layout_name=str(layout.get("name") or ""),
                zones=zones, zone_items=zone_items,
                duration_ms=_ms(s.get("duration_sec", 10)),
                gate=s, variant=layout.get("variant")))
        elif t == "item":
            item = s.get("item")
            if not isinstance(item, dict):
                continue
            steps.append(ItemStep(item, _ms(item.get("duration_sec", 10))))
    if not steps:
        return None
    return Campaign(steps, signature(arr))


def step_allowed(step, allows):
    """May `step` play now? `allows(dict)` is the item gate (schedule_eval.item_should_play): dayparts,
    play window, enabled, play_when. A layout step whose zones hold nothing never plays. A gate that
    cannot be evaluated fails OPEN, like an item."""
    if isinstance(step, LayoutStep) and not step.zone_items:
        return False
    try:
        return bool(allows(step.gate))
    except Exception:
        return True


def next_allowed(steps, frm, allowed):
    """The first step from `frm` (wrapping) that `allowed` lets play, or -1 when none does."""
    n = len(steps or [])
    if n == 0:
        return -1
    start = frm % n
    for i in range(n):
        idx = (start + i) % n
        if allowed(steps[idx]):
            return idx
    return -1


def keeps_stage(shown_sig, nxt):
    """#1094: may `nxt` reuse the stage `shown_sig` is on? Only a layout step with the same signature."""
    return shown_sig is not None and isinstance(nxt, LayoutStep) and nxt.stage_sig == shown_sig


def items(c):
    """Every item a campaign can show (for the download sweep and the media cache's keep list)."""
    if c is None:
        return []
    out = []
    for s in c.steps:
        if isinstance(s, ItemStep):
            out.append(s.item)
        else:
            for lst in s.zone_items.values():
                out.extend(lst)
    return out


def full_screen_zone(fit_mode=None):
    """A full-screen step is drawn as a one-zone layout covering the screen (Campaign.fullScreenZones)."""
    return {"id": FULL_ZONE_ID, "name": "Full screen", "x_percent": 0, "y_percent": 0,
            "width_percent": 100, "height_percent": 100, "z_index": 0, "zone_type": "content",
            "fit_mode": fit_mode or "contain"}


def full_screen_assignment(item):
    """A copy of a full-screen step's item placed in the full-screen zone."""
    a = copy.deepcopy(item)
    a["zone_id"] = FULL_ZONE_ID
    return a


def clip_safety_ms(duration_ms):
    """A full-screen clip plays to its end; this timer only moves on if "ended" never comes (web:
    max(duration x 3, 5 min))."""
    return max(duration_ms * 3, CLIP_SAFETY_MIN_MS)
