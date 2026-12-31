#!/usr/bin/env python3
"""Opens ScreenTinker again on a Roku that closed it (#1303).

A Roku can close an app by itself (its inactivity and power-saving timers) and never starts one after a power cut, and an app cannot
do anything about either. Another computer on the same network can: this asks each Roku which app is open, over Roku's own local
control port (ECP, 8060), and opens ScreenTinker when the Roku is back on its home screen.

    python3 keep-open.py 192.168.1.40 192.168.1.41

A Roku counts an app as not in use when nobody presses a button and no video plays, and closes it after an hour or more (#1307).
--keep-awake presses a button the player ignores (Fwd) every 4 minutes while ScreenTinker is open, so that it stays in use:

    python3 keep-open.py --keep-awake 192.168.1.40

It needs nothing but Python 3.7 or later. On the Roku: Settings > System > Advanced system settings > Control by mobile apps, not
"Disabled" or "Limited".

It leaves a person alone: another app that is open stays open (--always changes that), and a TV that is switched off stays off
(--wake). Nothing but the questions, the start and (with --keep-awake) that button is sent, and never to anything but the addresses given.
"""

import argparse
import html
import re
import sys
import time
import urllib.error
import urllib.request

ASLEEP = {"displayoff", "ready", "suspend", "poweroff", "standby"}
HOME = {"", "roku", "home", "roku home", "roku dynamic menu"}
# No proxy: these are addresses on this network.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class Refused(Exception):
    pass


def ask(host, path, post=False, timeout=8):
    req = urllib.request.Request("http://%s:%d%s" % (host[0], host[1], path), data=b"" if post else None)
    try:
        with OPENER.open(req, timeout=timeout) as r:
            return r.read(1 << 20).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise Refused("it refuses control over the network. Set Settings > System > Advanced system settings > Control by mobile apps to Enabled")
        raise OSError("HTTP %d" % e.code)


def apps(xml):
    """[(id, name)] of <app id="..">Name</app>, in order. id is "" on the home screen."""
    out = []
    for attrs, name in re.findall(r"<app\b([^>]*)>([^<]*)</app>", xml):
        m = re.search(r'\bid="([^"]*)"', attrs)
        out.append((html.unescape(m.group(1)) if m else "", html.unescape(name).strip()))
    return out


class Roku:
    def __init__(self, address, opt, say):
        host, _, port = address.partition(":")
        self.host, self.name, self.opt, self.say = (host, int(port or 8060)), address, opt, say
        self.app = opt.app_id
        self.last, self.tries, self.pressed = None, 0, None

    def note(self, what, text):
        """Says a thing once, not at every look."""
        if what != self.last:
            self.last = what
            self.say("%s: %s" % (self.name, text))

    def find(self):
        have = apps(ask(self.host, "/query/apps"))
        for i, name in have:
            if i and name.lower() == self.opt.app.lower():
                return i
        return next((i for i, name in have if i == "dev" and self.opt.app.lower() in name.lower()), None)

    def asleep(self):
        m = re.search(r"<power-mode>([^<]*)</power-mode>", ask(self.host, "/query/device-info"))
        return bool(m) and m.group(1).strip().lower() in ASLEEP

    def stay(self):
        """The player is open: press the button when it is time. Never on a TV that is off, a button can switch it on."""
        every = self.opt.keep_awake
        if not every or (self.pressed is not None and time.monotonic() - self.pressed < every * 60):
            return
        if not self.asleep():
            ask(self.host, "/keypress/Fwd", post=True)
        self.pressed = time.monotonic()

    def look(self):
        """One look. Returns True when it started the app."""
        try:
            now = (apps(ask(self.host, "/query/active-app")) or [("", "")])[0]
            if not self.app:
                self.app = self.find()
                if not self.app:
                    self.note("missing", '"%s" is not installed on this Roku' % self.opt.app)
                    return False
            if now[0] == self.app:
                self.tries = 0
                self.note("open", "%s is open" % self.opt.app)
                self.stay()
                return False
            self.pressed = None
            if now[1].lower() not in HOME and not self.opt.always:
                self.note("other:" + now[1], "%s is open, left alone" % (now[1] or "another app"))
                return False
            if not self.opt.wake and self.asleep():
                self.note("asleep", "the TV is off, left alone")
                return False
            # A Roku that closes it at once is not hammered: 1, 2, 4 ... at most 32 looks between tries.
            self.tries += 1
            if self.tries > 3 and (self.tries - 3) & (self.tries - 4) and (self.tries - 3) % 32:
                return False
            ask(self.host, "/launch/%s" % urllib.request.quote(self.app, safe=""), post=True)
            self.last = None
            self.say("%s: %s was closed, opened it again" % (self.name, self.opt.app))
            return True
        except Refused as e:
            self.note("refused", str(e))
        except (OSError, ValueError) as e:
            self.note("gone", "cannot be reached (%s)" % (getattr(e, "reason", None) or e))
        return False


def main(argv=None):
    p = argparse.ArgumentParser(description="Opens ScreenTinker again on a Roku that closed it.")
    p.add_argument("roku", nargs="+", help="address of a Roku on this network, for example 192.168.1.40")
    p.add_argument("--every", type=int, default=30, metavar="SECONDS", help="how often to look (default 30, at least 5)")
    p.add_argument("--app", default="ScreenTinker", help="name of the app as the Roku shows it")
    p.add_argument("--app-id", help="its id, when the name is not found (a sideloaded app is: dev)")
    p.add_argument("--always", action="store_true", help="also when somebody has opened another app")
    p.add_argument("--wake", action="store_true", help="also when the TV is off (this can switch it on)")
    p.add_argument("--keep-awake", action="store_const", const=4, default=0, help="while it is open, press a button the player ignores every 4 minutes, so the Roku does not count it as not in use")
    p.add_argument("--once", action="store_true", help="look once and stop")
    opt = p.parse_args(argv)
    every = max(5, opt.every)

    def say(text):
        print(time.strftime("%Y-%m-%d %H:%M:%S ") + text, flush=True)
    rokus = [Roku(a, opt, say) for a in opt.roku]
    try:
        while True:
            for r in rokus:
                r.look()
            if opt.once:
                return 0
            time.sleep(every)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
