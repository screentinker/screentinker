"""3.0 campaigns: switches WHOLE LAYOUTS (and full-screen items) on the screen, step by step.

logic/campaign.py has the model, docs/layouts-and-campaigns.md the feature; this is the driver, a port
of Android's CampaignPlayer.kt and the web player's runCampaignStep (server/player/index.html).

Each step is drawn through the engine's zone engine (player/engine.py `_enter_zones`, ZoneRunner):
a layout step as its own zones, a full-screen item as a one-zone layout. So a zone in a campaign
rotates its items, honours dayparts and plays every media type exactly as a zone of an ordinary
layout does, and every zone loops independently. Media is on disk before it is needed: the engine's
download sweep includes every campaign item.

Qt thread only. While a campaign runs, the engine keeps the single-item controller stopped.
"""

import logging
import time

from PySide6.QtCore import QTimer

from ..logic import campaign as C
from ..logic import schedule_eval

log = logging.getLogger("campaign")

FAILED_ADVANCE_MS = 1000   # a full-screen clip that fails moves on after this, never in a tight loop


class CampaignPlayer:
    def __init__(self, engine):
        self.e = engine
        self.campaign = None
        self.index = -1
        self.gen = 0                       # bumps per drawn step: a late "ended" of an old step is ignored
        # #1094: the signature of the layout step on the stage (None: an item step, or nothing drawn).
        self.shown_sig = None
        self.timer = QTimer()
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self._on_timer)
        self._next_from = 0

    @property
    def active(self):
        return self.campaign is not None

    def apply(self, c):
        """Adopt a campaign: restart only when it actually changed (a refresh of the same one is a no-op).
        Returns True when it (re)started."""
        if self.campaign is not None and self.campaign.sig == c.sig:
            return False
        self.stop()
        self.campaign = c
        log.info("playing a campaign of %d step(s)", len(c.steps))
        self.e.campaign_take_stage()
        self._run(0)
        return True

    def stop(self):
        self.timer.stop()
        self.campaign = None
        self.index = -1
        self.shown_sig = None
        self.gen += 1

    # ------------------------------------------------------------------ steps
    def allowed(self, step):
        tz = self.e.timezone
        now = int(time.time() * 1000)
        return C.step_allowed(step, lambda gate: schedule_eval.item_should_play(gate, now, tz))

    def _schedule(self, ms, frm):
        self._next_from = frm
        self.timer.start(max(0, int(ms)))

    def _on_timer(self):
        self._run(self._next_from)

    def _run(self, frm):
        c = self.campaign
        if c is None:
            return
        self.timer.stop()
        idx = C.next_allowed(c.steps, frm, self.allowed)
        if idx == -1:
            # Nothing may play now (dayparts): the standby image or "Nothing scheduled", and look again.
            self.index = -1
            self.shown_sig = None
            self.gen += 1
            try:
                self.e.campaign_show_nothing()
            except Exception:
                log.exception("campaign idle screen failed")
            self._schedule(C.NOTHING_RECHECK_MS, frm)
            return
        self.index = idx
        step = c.steps[idx]
        if C.keeps_stage(self.shown_sig, step) and self.e.campaign_stage_intact():
            # #1094: the same layout with the same zones is already on the stage. Keep it, so every
            # zone carries on through its own loop; only the step's timer and its log start again.
            self.e.campaign_log_layout(step)
            self._schedule(step.duration_ms, idx + 1)
            return
        self.shown_sig = None
        self.gen += 1
        gen = self.gen
        if isinstance(step, C.LayoutStep):
            try:
                self.e.campaign_show_layout(step)
                self.shown_sig = step.stage_sig
            except Exception:
                log.exception("campaign step %d (layout %s) failed to render", idx, step.layout_id)
            self.e.campaign_log_layout(step)
            self._schedule(step.duration_ms, idx + 1)
            return
        waits = False
        try:
            waits = self.e.campaign_show_item(step, lambda event: self._item_ended(gen, idx, event))
        except Exception:
            log.exception("campaign step %d (item) failed to render", idx)
        self.e.campaign_log_item(step)
        # A clip plays to its end, as on every other player; the timer is then only a safety net.
        self._schedule(C.clip_safety_ms(step.duration_ms) if waits else step.duration_ms, idx + 1)

    def _item_ended(self, gen, idx, event):
        """The full-screen clip of step `idx` ended (or failed): the next step."""
        if gen != self.gen or self.campaign is None or self.index != idx:
            return
        self._schedule(FAILED_ADVANCE_MS if event == "failed" else 0, idx + 1)
