"""The screen follows a presence sensor (#1311): on while somebody is there, standby some minutes after the room has emptied.

Pure, so it can be tested without a Pi. system/presence.py feeds it a level twice a second and does what it says.

  * The minutes start when the sensor says the room is empty, not at the last movement: a presence (mmWave) sensor keeps its output on
    for somebody who sits still. A PIR gives pulses; there the minutes start after each one.
  * The power schedule wins: inside an "off" window nothing here lights the screen.
  * So does a person: a screen switched off by hand stays off until it is switched on or the schedule does.
  * A sensor that cannot be read counts as somebody there. A sign that is on too long is better than a black one nobody can explain.
"""

MIN_MINUTES, MAX_MINUTES = 1, 240


def clean(raw):
    """A setting as sent: {pin, minutes, active_low}, or None for "no sensor" and anything that makes no sense."""
    if not isinstance(raw, dict):
        return None
    pin, minutes = raw.get("pin"), raw.get("minutes")
    if type(pin) is not int or type(minutes) is not int or not 2 <= pin <= 27 or not MIN_MINUTES <= minutes <= MAX_MINUTES:
        return None
    return {"pin": pin, "minutes": minutes, "active_low": raw.get("active_low") is True}


class Presence:
    def __init__(self, minutes, now, dark=False):
        self.minutes = minutes
        self.last = now                 # when somebody was last there
        self.dark = dark                # we put it in standby (also before a restart: the TV is then still off)
        self.off_by_hand = False

    def tick(self, level, busy, scheduled_off, now):
        """level: True, False or None (cannot be read). busy: an alert, a call or a shared screen is up. -> True: go dark, False: light, None."""
        here = busy or level is not False
        if here:
            self.last = now
        if scheduled_off or self.off_by_hand:
            self.dark = False
            self.last = now
            return None
        if self.dark:
            if here:
                self.dark = False
                return False
            return None
        if now - self.last >= self.minutes * 60:
            self.dark = True
            return True
        return None

    def switched(self, on, now, by_hand):
        """Somebody else switched the screen: a person, or the schedule."""
        self.dark = False
        self.last = now
        self.off_by_hand = by_hand and not on
