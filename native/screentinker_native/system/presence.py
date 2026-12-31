"""Reads the presence sensor and runs logic/presence.py, on the Qt thread. The setting is kept on the player, so it works offline."""

import errno
import logging
import time

from PySide6.QtCore import QTimer

from ..logic import presence

log = logging.getLogger("presence")
TICK_MS = 500
RETRY_S = 30


class PresenceSensor:
    def __init__(self, config, open_pin, set_dark, busy, scheduled_off, on_state=None):
        self.config, self.open_pin, self.set_dark, self.busy, self.scheduled_off, self.on_state = config, open_pin, set_dark, busy, scheduled_off, on_state
        self.cfg = presence.clean(config.get("presence_sensor"))
        self.pin = self.run = None
        self.state = "off"              # off, ok, busy (another program has the pin), no_access, error
        self.retry_at = 0
        self.timer = QTimer()
        self.timer.setInterval(TICK_MS)
        self.timer.timeout.connect(self.tick)

    def start(self):
        if self.cfg:
            self.run = presence.Presence(self.cfg["minutes"], time.monotonic(), self.config.get("presence_dark") is True)
            if self.run.dark and not self.scheduled_off():
                self.set_dark(True)     # a new process: the TV is in standby, the player does not know it yet
            self.tick()
            self.timer.start()

    def stop(self):
        self.timer.stop()
        self._close()

    def info(self):
        """What the dashboard is told: the setting and whether the sensor can be read."""
        return dict(self.cfg, state=self.state) if self.cfg else None

    def update(self, raw):
        cfg = presence.clean(raw)
        if cfg == self.cfg:
            return
        was_dark = bool(self.run and self.run.dark)
        self.stop()
        self.cfg, self.run, self.retry_at, self.state = cfg, None, 0, "off"
        self.config.set("presence_sensor", cfg)
        if was_dark and not self.scheduled_off():
            self.set_dark(False)
        self._remember(False)
        self.start()

    def switched(self, on, by_hand):
        if self.run:
            self.run.switched(on, time.monotonic(), by_hand)
            self._remember(False)

    def _remember(self, dark):
        if bool(self.config.get("presence_dark")) != dark:
            self.config.set("presence_dark", dark)

    def _close(self):
        if self.pin:
            try:
                self.pin.close()
            except OSError:
                pass
            self.pin = None

    def _say(self, state, detail=""):
        if state == self.state:
            return
        self.state = state
        (log.info if state == "ok" else log.warning)("sensor on GPIO %s: %s %s", self.cfg["pin"], state, detail)
        if self.on_state:
            self.on_state()

    def _level(self, now):
        if not self.pin:
            if now < self.retry_at:
                return None
            self.retry_at = now + RETRY_S
        try:
            if not self.pin:
                self.pin = self.open_pin(self.cfg["pin"], self.cfg["active_low"])
            level = self.pin.read()
            self._say("ok")
            return level
        except (OSError, ValueError) as e:
            self._close()
            code = getattr(e, "errno", None)
            self._say("busy" if code == errno.EBUSY else "no_access" if code in (errno.EACCES, errno.EPERM) else "error", str(e))
            return None

    def tick(self):
        if not self.run:
            return
        now = time.monotonic()
        dark = self.run.tick(self._level(now), self.busy(), self.scheduled_off(), now)
        if dark is not None:
            log.info("%s", "room empty: standby" if dark else "somebody is there: screen on")
            self._remember(dark)
            self.set_dark(dark)
