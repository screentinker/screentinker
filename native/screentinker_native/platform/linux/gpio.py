"""One input pin on the Raspberry Pi's 40-pin header, read through the kernel (/dev/gpiochipN, Linux 5.10+).

No library: python3-gpiod is not installed by default and its two versions differ. The structures below are linux/gpio.h's; the numbers
are held to that header by tests/test_presence.py. The user must be in the `gpio` group, as the Pi's first user and ours are.
"""

import fcntl
import glob
import os
import struct

# The header's own controller: Pi 1-3 bcm2835/6/7, Pi 4 bcm2711, Pi 5 rp1. Any other chip is a port expander or a power chip.
HEADER_LABELS = ("pinctrl-bcm2", "pinctrl-rp1")
PINS = range(2, 28)                     # GPIO0 and 1 belong to HAT EEPROMs

CHIPINFO = 0x8044B401                   # GPIO_GET_CHIPINFO_IOCTL, struct gpiochip_info
GET_LINE = 0xC250B407                   # GPIO_V2_GET_LINE_IOCTL, struct gpio_v2_line_request
GET_VALUES = 0xC010B40E                 # GPIO_V2_LINE_GET_VALUES_IOCTL, struct gpio_v2_line_values
ACTIVE_LOW, INPUT, PULL_UP, PULL_DOWN = 1 << 1, 1 << 2, 1 << 8, 1 << 9
REQUEST = "=64I32sQI20x240xII20xi"      # offsets, consumer, config (flags, num_attrs, padding, attrs), num_lines, buffer, padding, fd


def header_chip():
    for path in sorted(glob.glob("/dev/gpiochip*")):
        try:
            fd = os.open(path, os.O_RDONLY | os.O_CLOEXEC)
        except OSError:
            continue
        try:
            _name, label, lines = struct.unpack("=32s32sI", fcntl.ioctl(fd, CHIPINFO, bytes(68)))
            if label.split(b"\0")[0].decode(errors="replace").startswith(HEADER_LABELS) and lines > max(PINS):
                return path
        except OSError:
            continue
        finally:
            os.close(fd)
    return None


class InputPin:
    """read() -> True when the sensor says "somebody is here". Raises OSError: EBUSY when another program has the pin."""

    def __init__(self, pin, active_low=False, chip=None):
        if pin not in PINS:
            raise ValueError("GPIO %s is not on the header" % pin)
        path = chip or header_chip()
        if not path:
            raise FileNotFoundError("no GPIO header")
        # Pulled to "nobody": a wire that came off then reads as empty, not as whatever is in the air.
        flags = INPUT | (ACTIVE_LOW | PULL_UP if active_low else PULL_DOWN)
        chip_fd = os.open(path, os.O_RDWR | os.O_CLOEXEC)
        try:
            out = fcntl.ioctl(chip_fd, GET_LINE, struct.pack(REQUEST, pin, *([0] * 63), b"screentinker", flags, 0, 1, 0, 0))
        finally:
            os.close(chip_fd)
        self.fd = struct.unpack(REQUEST, out)[-1]

    def read(self):
        bits, _mask = struct.unpack("=QQ", fcntl.ioctl(self.fd, GET_VALUES, struct.pack("=QQ", 0, 1)))
        return bool(bits & 1)

    def close(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None
