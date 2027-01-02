"""The local tick of a wall played as one TV (server/lib/slide-wall.js lanClock; player/WallLan.kt is the same on Android).

The leader answers on UDP; the others ask a few times a second and give the answers to logic/wall_clock.py. One request
is one answer, shorter than the request, and only with the wall's key, so the port is of no use to anyone else.

  request  b"STW1" key(16) nonce(8) zeros(8)      answer  b"STW2" nonce(8) the wall's time in ms (double, big endian)
"""
import asyncio
import logging
import os
import struct
import sys
import time

log = logging.getLogger("wall_lan")
ASK_EVERY = 0.4
QUIET = 10              # questions without an answer before the socket is opened again
REOPEN_S = 1.0


def mono():
    return time.monotonic() * 1000.0


def parse(cfg):
    """(host, port, key bytes) or None."""
    try:
        key, port = bytes.fromhex(str(cfg["key"])), int(cfg["port"])
        return (str(cfg["host"]), port, key) if len(key) == 16 and 1024 <= port <= 65535 and cfg["host"] else None
    except (TypeError, KeyError, ValueError):
        return None


class _Leader(asyncio.DatagramProtocol):
    def __init__(self, key, clock):
        self.key, self.clock, self.tr = key, clock, None

    def connection_made(self, tr):
        self.tr = tr

    def datagram_received(self, data, addr):
        t = self.clock.at(mono())
        if t is not None and len(data) == 36 and data[:4] == b"STW1" and data[4:20] == self.key:
            self.tr.sendto(b"STW2" + data[20:28] + struct.pack(">d", t), addr)

    def error_received(self, exc):
        pass


class _Follower(asyncio.DatagramProtocol):
    def __init__(self, key, clock):
        self.key, self.clock, self.tr, self.sent, self.heard = key, clock, None, {}, 0
        self.quiet = 0

    def connection_made(self, tr):
        self.tr = tr

    def ask(self):
        nonce = os.urandom(8)
        self.sent = {k: v for k, v in self.sent.items() if mono() - v < 1000}
        self.sent[nonce] = mono()
        self.quiet += 1
        self.tr.sendto(b"STW1" + self.key + nonce + bytes(8))

    def datagram_received(self, data, addr):
        now = mono()
        if len(data) == 20 and data[:4] == b"STW2":
            sent = self.sent.pop(data[4:12], None)
            if sent is not None and self.clock.ingest(sent, now, struct.unpack(">d", data[12:])[0], near=True):
                self.heard += 1
                self.quiet = 0
                if self.heard == 5:
                    log.info("following the wall's leader on the local network")

    def error_received(self, exc):
        pass            # nobody listening there: the server's clock goes on


async def run(cfg, leader, clock):
    """Until cancelled. Opened again when it fails or the leader goes quiet: a connected socket can stay deaf after the
    leader restarted or this player moved to another network."""
    host, port, key = cfg
    loop = asyncio.get_running_loop()
    if leader and sys.platform == "win32":
        return          # a listening port there puts a firewall question on the screen: this wall stays on the server's clock
    while True:
        tr = None
        try:
            if leader:
                tr, _ = await loop.create_datagram_endpoint(lambda: _Leader(key, clock), local_addr=("0.0.0.0", port))
                while not tr.is_closing():
                    await asyncio.sleep(5)
            else:
                tr, p = await loop.create_datagram_endpoint(lambda: _Follower(key, clock), remote_addr=(host, port))
                while p.quiet < QUIET and not tr.is_closing():
                    p.ask()
                    await asyncio.sleep(ASK_EVERY)
                if p.heard >= 5:
                    log.info("the wall's leader went quiet")
        except OSError as e:
            log.info("no local tick: %s", e)
        finally:
            if tr is not None:
                tr.close()
        await asyncio.sleep(REOPEN_S)
