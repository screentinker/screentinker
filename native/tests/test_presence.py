"""#1311: standby while nobody is there. The rules without a Pi, the reader against a pretend pin, and the kernel's own numbers."""
import errno
import os
import re
import struct
import sys

import pytest

from screentinker_native.logic.presence import Presence, clean

M = 60


def test_only_a_sensible_setting_is_taken():
    assert clean({"pin": 17, "minutes": 10}) == {"pin": 17, "minutes": 10, "active_low": False}
    for bad in (None, 5, [], {}, {"pin": 1, "minutes": 5}, {"pin": 28, "minutes": 5}, {"pin": "17", "minutes": 5}, {"pin": True, "minutes": 5}, {"pin": 17, "minutes": 0}, {"pin": 17, "minutes": 241}, {"pin": 17, "minutes": 5.5}):
        assert clean(bad) is None


def test_the_minutes_start_when_the_room_empties():
    p = Presence(10, 0)
    assert p.tick(True, False, False, 0) is None
    assert p.tick(True, False, False, 55 * M) is None            # an hour's lunch, sitting still
    assert p.tick(False, False, False, 55 * M + 1) is None
    assert p.tick(False, False, False, 64 * M) is None
    assert p.tick(False, False, False, 65 * M) is True
    assert p.tick(False, False, False, 90 * M) is None           # said once
    assert p.tick(True, False, False, 90 * M + 1) is False
    assert p.tick(True, False, False, 90 * M + 2) is None


def test_the_schedule_wins_and_the_minutes_start_over_after_it():
    p = Presence(5, 0)
    assert p.tick(False, False, False, 5 * M) is True
    for t in range(5, 60):
        assert p.tick(t % 2 == 0, False, True, t * M) is None    # people in the building at night
    p.switched(True, 60 * M, by_hand=False)
    assert p.tick(False, False, False, 60 * M + 1) is None
    assert p.tick(False, False, False, 65 * M + 1) is True


def test_a_person_wins():
    p = Presence(5, 0)
    p.switched(False, 0, by_hand=True)
    assert [p.tick(x, False, False, t * M) for t, x in ((1, True), (2, False), (30, True))] == [None] * 3
    p.switched(True, 31 * M, by_hand=True)
    assert p.tick(False, False, False, 36 * M) is True
    p.switched(False, 37 * M, by_hand=True)
    p.switched(True, 60 * M, by_hand=False)                      # the schedule's morning ends it
    assert p.tick(False, False, False, 65 * M) is True


def test_a_sensor_that_cannot_be_read_never_darkens_and_an_alert_lights():
    p = Presence(1, 0)
    assert all(p.tick(None, False, False, t * M) is None for t in range(100))
    p = Presence(1, 0)
    assert p.tick(False, False, False, M) is True
    assert p.tick(False, True, False, M + 1) is False            # an alert on screen
    p = Presence(1, 0, dark=True)
    assert p.tick(None, False, False, 1) is False                # went dark, then the wire broke: back on


class Pin:
    def __init__(self, level=False):
        self.level, self.closed = level, False

    def read(self):
        if isinstance(self.level, Exception):
            raise self.level
        return self.level

    def close(self):
        self.closed = True


class Config(dict):
    def set(self, k, v):
        self[k] = v


@pytest.fixture
def make(monkeypatch):
    from screentinker_native.system import presence as S

    class Timer:
        def __init__(self): self.timeout = self; self.on = False
        def setInterval(self, ms): pass
        def connect(self, f): pass
        def start(self): self.on = True
        def stop(self): self.on = False
    clock = [1000.0]
    monkeypatch.setattr(S, "QTimer", Timer)
    monkeypatch.setattr(S.time, "monotonic", lambda: clock[0])

    def go(cfg, pin, off=lambda: False):
        said, opened = [], []

        def open_pin(n, low):
            opened.append((n, low))
            if isinstance(pin, Exception):
                raise pin
            return pin
        s = S.PresenceSensor(cfg, open_pin, said.append, lambda: False, off)
        s.start()
        return s, said, opened, clock
    return go


def test_kept_on_the_player_and_followed_after_a_restart(make):
    cfg, pin = Config(), Pin(False)
    s, said, opened, clock = make(cfg, pin)
    assert opened == [] and s.info() is None                     # no sensor: nothing is touched
    s.update({"pin": 17, "minutes": 1, "active_low": True})
    assert opened == [(17, True)] and s.info() == {"pin": 17, "minutes": 1, "active_low": True, "state": "ok"}
    clock[0] += 60
    s.tick()
    assert said == [True] and cfg["presence_dark"] is True
    s2, said2, _, _ = make(cfg, pin)                             # a new process, the TV still in standby
    assert said2 == [True]
    pin.level = True
    s2.tick()
    assert said2 == [True, False] and cfg["presence_dark"] is False


def test_taking_the_sensor_away_lights_the_screen(make):
    pin = Pin(False)
    s, said, _, clock = make(Config(presence_sensor={"pin": 4, "minutes": 1, "active_low": False}), pin)
    clock[0] += 60
    s.tick()
    s.update(None)
    assert said == [True, False] and pin.closed and s.info() is None and not s.timer.on


@pytest.mark.parametrize("err,state", [(OSError(errno.EBUSY, "x"), "busy"), (PermissionError(errno.EACCES, "x"), "no_access"), (FileNotFoundError(errno.ENOENT, "x"), "error")])
def test_a_pin_that_cannot_be_had_is_reported_and_tried_again_later(make, err, state):
    s, said, opened, clock = make(Config(presence_sensor={"pin": 4, "minutes": 1, "active_low": False}), err)
    assert s.info()["state"] == state
    for _ in range(58):
        clock[0] += 0.5
        s.tick()
    assert len(opened) == 1
    clock[0] += 5
    s.tick()
    assert len(opened) == 2 and said == []


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="Linux only")
def test_the_kernel_numbers():
    from screentinker_native.platform.linux import gpio
    assert struct.calcsize(gpio.REQUEST) == 592
    assert (gpio.CHIPINFO, gpio.GET_LINE, gpio.GET_VALUES) == tuple((d << 30) | (size << 16) | (0xB4 << 8) | nr for d, size, nr in ((2, 68, 1), (3, 592, 7), (3, 16, 14)))
    if os.path.exists("/usr/include/linux/gpio.h"):
        h = open("/usr/include/linux/gpio.h", encoding="utf-8").read()
        for name, value in (("ACTIVE_LOW", gpio.ACTIVE_LOW), ("INPUT", gpio.INPUT), ("BIAS_PULL_UP", gpio.PULL_UP), ("BIAS_PULL_DOWN", gpio.PULL_DOWN)):
            assert 1 << int(re.search(r"GPIO_V2_LINE_FLAG_%s\s*=\s*_BITULL\((\d+)\)" % name, h).group(1)) == value
        for name, nr in (("GPIO_GET_CHIPINFO_IOCTL", 1), ("GPIO_V2_GET_LINE_IOCTL", 7), ("GPIO_V2_LINE_GET_VALUES_IOCTL", 14)):
            assert int(re.search(r"#define %s\s+_IOW?R\(0xB4, (0x[0-9A-F]+)" % name, h).group(1), 16) == nr


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="Linux only")
def test_the_request_asks_for_one_pulled_input(monkeypatch, tmp_path):
    from screentinker_native.platform.linux import gpio
    seen = []

    def ioctl(fd, nr, data):
        seen.append((nr, data))
        if nr == gpio.GET_LINE:
            return data[:-4] + struct.pack("=i", os.open(os.devnull, os.O_RDONLY))
        return struct.pack("=QQ", 1, 1)
    monkeypatch.setattr(gpio.fcntl, "ioctl", ioctl)
    chip = tmp_path / "chip"
    chip.write_text("")
    p = gpio.InputPin(17, active_low=True, chip=str(chip))
    assert p.read() is True
    d = seen[0][1]
    assert struct.unpack("=I", d[:4])[0] == 17 and d[256:268] == b"screentinker"
    assert struct.unpack("=Q", d[288:296])[0] == (1 << 1 | 1 << 2 | 1 << 8) and struct.unpack("=I", d[560:564])[0] == 1
    p.close()
    with pytest.raises(ValueError):
        gpio.InputPin(1, chip=str(chip))
