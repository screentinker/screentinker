"""The device socket — a port of Android's WebSocketService connection discipline.

Runs on the network thread's asyncio loop. Everything the rest of the player needs from the server
arrives through the `handlers` object (see app.py); everything it sends goes through emit(), which is
safe to call from any thread.

What is carried over from Android, and why each piece exists (the Kotlin has the full history):
  * ONE socket, reopened by us rather than by Socket.IO's own reconnection, so the server's
    device:throttled can actually pause us (#314) instead of being reconnected straight into.
  * A stable 6-digit pairing code, reused across reconnects until device:paired consumes it.
  * Rejection (device:unpaired / auth-error) clears credentials ONCE, shows the pairing screen, honours
    a reclaim-settle window ("offline for N seconds") and schedules exactly one re-register — never an
    inline re-register, which stormed the server's reclaim guard (#150).
  * Heartbeat every 15s; every 4th one re-registers to pull a fresh playlist, gated at >= 55s so an
    advance-triggered refresh cannot turn into six full registers a minute (#234).
  * NTP-style clock offset from device:heartbeat-ack, persisted so group sync survives a WAN outage.
  * The half-open watchdog: armed only after the first ack (an old server that never acks must not
    trip it), fires when the socket claims to be connected but the server has been silent > ~45s.
  * The connectivity report (why were we offline?) and the offline proof-of-play flush, both only
    after device:registered, because the server requires an authenticated socket for them.
"""

import asyncio
import logging
import random
import re
import socket as pysocket
import time

import aiohttp
import socketio

from ..logic import pair_link
from ..logic.wall_clock import WallClock, ask_every_s
from . import wall_lan
from .safe_http import no_downgrade
from ..platform import deviceinfo, ops
from ..version import VERSION

log = logging.getLogger("link")

NS = "/device"
HEARTBEAT_S = 15
REFRESH_MIN_S = 55
REOPEN_AFTER_EVICT_S = 3
BACKOFF_MIN_S, BACKOFF_MAX_S = 1.0, 60.0
REPAIR_BACKOFF_MIN_S, REPAIR_BACKOFF_MAX_S = 3.0, 60.0
HALF_OPEN_BASE_S, HALF_OPEN_JITTER_S = 45.0, 10.0
WATCHDOG_BACKOFF_MIN_S, WATCHDOG_BACKOFF_MAX_S = 1.0, 30.0
COLD_START_WINDOW_S = 120
ENROLL_BACKOFF_MIN_S, ENROLL_BACKOFF_MAX_S = 15.0, 300.0
ENROLL_TIMEOUT_S = 20


class DeviceLink:
    def __init__(self, config, handlers):
        self.config = config
        self.h = handlers
        self.loop = None
        self.sio = None
        self.connected = False
        # device:registered seen on THIS socket. The server refuses every other event before it
        # ("Not authenticated"), so live proof-of-play waits for it (App.play_event queues instead).
        self.registered = False
        self._retry_register_pending = False
        self._stop = False
        self._wake = None                  # asyncio.Event: reopen now
        self._throttle_until = 0.0
        self._fail_count = 0
        self._http = None
        # liveness
        self._last_server_msg = time.monotonic()
        self._armed = False
        self._threshold = self._jitter_threshold()
        self._watchdog_attempt = 0
        self._last_watchdog_at = 0.0
        # pairing / repair
        self.awaiting_repair = False
        self.pairing_code_live = False
        self._repair_pending = False
        self._repair_backoff = 0.0
        self._repair_hold_until = 0.0
        self._last_refresh = 0.0
        # clock
        self._clock_offset = int(config.get("clock_offset_ms", 0) or 0)
        self._clock_rtt = -1
        # connectivity report
        self._disconnected_at = None
        self._internet_ok_during_gap = None
        self._ip_at_disconnect = None
        self._pending_report = None
        self._first_connect = True
        self._hb_task = None
        # A wall played as one TV: its own finer clock.
        self._wc_task = None
        self.wall_clock = WallClock()
        self.wall_clock_on = False
        self._wall_clock_sent = 0
        self._lan_want = None               # (leader's address, leading?) of the local tick, or None
        self._lan_task = None
        # #1194 zero-touch enrollment
        self._enroll_retry_pending = False
        self._enroll_backoff = 0.0

    # ------------------------------------------------------------------ public, any thread
    def emit(self, event, payload):
        """Fire-and-forget from any thread. Dropped (not queued) while disconnected, same as Android."""
        if not self.loop:
            return
        asyncio.run_coroutine_threadsafe(self.aemit(event, payload), self.loop)

    async def aemit(self, event, payload):
        if self.sio is None or not self.connected:
            return False
        try:
            await self.sio.emit(event, payload, namespace=NS)
            return True
        except Exception as e:  # socketio raises BadNamespaceError etc. mid-teardown
            log.debug("emit %s failed: %s", event, e)
            return False

    def synced_now_ms(self):
        return int(time.time() * 1000) + self._clock_offset

    # ---- a wall played as one TV (logic/wall_clock.py): asked for only while this screen is on one
    def set_wall_clock(self, on, lan=None, leader=False):
        on = bool(on)
        cfg = wall_lan.parse(lan) if on and lan else None
        want = (cfg, bool(leader)) if cfg else None
        if on != self.wall_clock_on:
            self.wall_clock.reset()
            self._wall_clock_sent = 0
            self.wall_clock_on = on
        if want != self._lan_want:
            self._lan_want = want
            if self.loop:
                self.loop.call_soon_threadsafe(self._lan_restart)

    def _lan_restart(self):
        if self._lan_task:
            self._lan_task.cancel()
        w = self._lan_want
        self._lan_task = asyncio.ensure_future(wall_lan.run(w[0], w[1], self.wall_clock)) if w else None

    def wall_now_ms(self):
        """An old server never answers; the heartbeat's clock then stands in."""
        t = self.wall_clock.at(time.monotonic() * 1000.0)
        return float(self.synced_now_ms()) if t is None else t

    async def _wall_clock_loop(self):
        while self.connected:
            if self.wall_clock_on:
                await self.aemit("device:clock", {"t": time.monotonic() * 1000.0})
                self._wall_clock_sent += 1
            await asyncio.sleep(ask_every_s(self._wall_clock_sent))

    def _on_clock_ack(self, d):
        now = time.monotonic() * 1000.0
        if self.wall_clock_on and isinstance(d, dict):
            self.wall_clock.ingest(d.get("t"), now, d.get("server_ms"))

    def reconnect_soon(self):
        """set_server_url / refresh: tear down and reopen against config.server_url."""
        if self.loop:
            self.loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self._force_reopen("requested")))

    def request_refresh(self, force=False):
        """A fresh register soon. `force` skips the 55 s floor: for a changed declaration (a capability
        learnt after the first register) that must not wait for the next heartbeat."""
        if self.loop:
            self.loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self.refresh_register(force=force)))

    # ------------------------------------------------------------------ main loop
    async def run(self):
        self.loop = asyncio.get_running_loop()
        self._wake = asyncio.Event()
        asyncio.ensure_future(self._backstop())
        while not self._stop:
            url = self.config.server_url
            if not url:
                self.h.on_status("no_server", None)
                await self._sleep_or_wake(10)
                continue
            wait = self._throttle_until - time.monotonic()
            if wait > 0:
                log.warning("throttled: holding off %.1fs", wait)
                await self._sleep_or_wake(wait)
                self._throttle_until = 0.0
            # #1194: an unpaired panel holding an enrollment key adds itself BEFORE its first register,
            # so it comes up paired instead of showing a code. A server that cannot be reached, or a
            # refusal that may pass (device limit, rate limit), falls through to the pairing code
            # and is retried in the background; a refused key is never presented again.
            if not self.config.is_paired and self.config.enrollment_key:
                if await self._enroll(url) == "retry":
                    self._schedule_enroll_retry()
            await self._open(url)
            # Wait until this socket dies (disconnect handler sets _wake) or a reopen is requested.
            await self._wake.wait()
            self._wake.clear()
            await self._close()
            if self._stop:
                break
            if self._fail_count:
                delay = min(BACKOFF_MAX_S, BACKOFF_MIN_S * (2 ** min(self._fail_count - 1, 6)))
                delay *= 1 + random.uniform(-0.5, 0.5)
            else:
                delay = REOPEN_AFTER_EVICT_S
            await self._sleep_or_wake(max(0.5, delay))

    async def _sleep_or_wake(self, s):
        try:
            await asyncio.wait_for(self._wake.wait(), timeout=s)
            self._wake.clear()
        except asyncio.TimeoutError:
            pass

    async def _open(self, url):
        self._http = aiohttp.ClientSession(trace_configs=[no_downgrade()])
        sio = socketio.AsyncClient(reconnection=False, logger=False, engineio_logger=False, http_session=self._http,
                                   ssl_verify=self.config.get("ssl_verify", True))
        self.sio = sio
        self._bind(sio)
        self.h.on_status("connecting", url)
        try:
            # python-engineio's list is not a fallback: one that starts with "websocket" is websocket or nothing,
            # so a panel behind a firewall that blocks websockets never connected. Every second try starts with
            # ordinary requests to the SAME address, and still upgrades where a websocket gets through.
            ways = ["polling", "websocket"] if self._fail_count % 2 else ["websocket", "polling"]
            await sio.connect(url, namespaces=[NS], transports=ways,
                              socketio_path="socket.io", wait_timeout=20)
        except Exception as e:
            self._fail_count += 1
            log.warning("connect to %s failed (%d): %s", url, self._fail_count, e)
            self.h.on_status("connect_failed", str(e))
            self._wake.set()

    async def _close(self):
        sio, self.sio = self.sio, None
        self.connected = False
        self._stop_heartbeat()
        if sio is not None:
            try:
                await sio.disconnect()
            except Exception:
                pass
            # The library leaves its waiting request behind; end it before its session goes.
            loop_task = getattr(sio.eio, "read_loop_task", None)
            if loop_task is not None and loop_task is not asyncio.current_task():
                loop_task.cancel()
                await asyncio.gather(loop_task, return_exceptions=True)
        http, self._http = self._http, None
        if http is not None:
            await http.close()

    async def _force_reopen(self, why):
        log.info("reopening socket: %s", why)
        self._fail_count = 0
        self._wake.set()

    # ------------------------------------------------------------------ handlers
    def _on(self, sio, event, fn):
        async def wrapped(*args):
            self._last_server_msg = time.monotonic()   # ANY inbound message is proof of life
            try:
                d = args[0] if args else None
                gate = getattr(self.h, "trust", None)      # trust/guard.py, the lock
                if gate is not None:
                    through, d = gate.admit(event, d)
                    if not through:
                        return
                r = fn(d)
                if asyncio.iscoroutine(r):
                    await r
            except Exception:
                log.exception("handler %s failed", event)
        sio.on(event, wrapped, namespace=NS)

    def _bind(self, sio):
        on = lambda ev, fn: self._on(sio, ev, fn)
        sio.on("connect", self._on_connect, namespace=NS)
        sio.on("disconnect", self._on_disconnect, namespace=NS)
        on("device:registered", self._on_registered)
        on("device:heartbeat-ack", self._on_ack)
        on("device:clock-ack", self._on_clock_ack)
        on("device:unpaired", self._on_unpaired)
        on("device:auth-error", self._on_auth_error)
        on("device:throttled", self._on_throttled)
        on("device:paired", self._on_paired)
        on("device:settings-pin", self._on_settings_pin)
        on("device:play-offline-ack", lambda d: self.h.on_offline_ack(d))
        on("device:self-unpair-ok", lambda d: None)
        # Everything else is the application's business.
        for ev in ("device:playlist-update", "device:content-delete", "device:command",
                   "device:screenshot-request", "device:remote-start", "device:remote-stop",
                   "device:remote-touch", "device:remote-key", "device:live-publish",
                   "device:talk-start", "device:talk-stop", "device:pip-show", "device:pip-clear",
                   "device:screenshare-start", "device:screenshare-stop", "device:screenshare-code",
                   "device:mute-changed", "device:trigger-wire",
                   "wall:sync", "wall:sync-request", "group:sync", "group:sync-request", "group:resync",
                   "device:pty-open", "device:pty-input", "device:pty-resize", "device:pty-close",
                   "device:kiosk-sessions-ack", "device:audience-ack"):
            on(ev, (lambda e: (lambda d: self.h.on_event(e, d)))(ev))

    async def _on_connect(self):
        self.connected = True
        self.registered = False
        self._last_server_msg = time.monotonic()
        self._fail_count = 0
        log.info("connected to %s", self.config.server_url)
        self.h.on_status("connected", None)
        self._arm_connectivity_report()
        if self.awaiting_repair and not self.config.is_paired:
            log.info("register suppressed: awaiting re-pair")
            return
        await self.register()

    async def _on_disconnect(self, *args):
        was = self.connected
        self.connected = False
        self.registered = False
        self._stop_heartbeat()
        self._armed = False
        if was:
            log.warning("disconnected")
            self._disconnected_at = time.monotonic()
            self._ip_at_disconnect = deviceinfo.local_ips()[0]
            self._internet_ok_during_gap = None
            asyncio.ensure_future(self._probe_internet())
            self.h.on_status("disconnected", None)
            self.h.on_disconnected()
        if self._wake:
            self._wake.set()

    # ------------------------------------------------------------------ #1194 zero-touch enrollment
    async def _enroll(self, url):
        """Exchange the installer's enrollment key for this panel's identity (POST /api/enroll), once.

        Returns "ok" (the config now holds a paired identity), "refused" (the key is spent: wrong,
        expired, revoked or used up; never presented again), "retry" (could not tell: no network, a
        rate limit, the plan's device limit, a server error) or "none" (no key to present). The key is
        never logged, only its first 12 characters, which the server's own log and activity rows use."""
        key = self.config.enrollment_key
        if not key or self.config.is_paired:
            return "none"
        import aiohttp
        self.h.on_status("enrolling", None)
        body = {"enrollment_key": key}
        name = self.config.device_name_hint
        if name:
            body["name"] = name
        verify = self.config.get("ssl_verify", True)
        try:
            timeout = aiohttp.ClientTimeout(total=ENROLL_TIMEOUT_S)
            async with aiohttp.ClientSession(timeout=timeout, headers={"User-Agent": "ScreenTinker-Native"}) as s:
                async with s.post(url.rstrip("/") + "/api/enroll", json=body, allow_redirects=False,
                                  ssl=None if verify else False) as r:
                    status = r.status
                    try:
                        d = await r.json(content_type=None)
                    except Exception:
                        d = {}
        except Exception as e:
            log.warning("enrollment with key %s... could not reach the server: %s", key[:12], e)
            return "retry"
        d = d if isinstance(d, dict) else {}
        if status == 201 and d.get("device_id") and d.get("device_token"):
            self.config.update({
                "device_id": str(d["device_id"]), "device_token": str(d["device_token"]), "paired": True,
                "pairing_code": None, "device_name": str(d.get("name") or "Display"),
                "settings_pin": str(d["settings_pin"]) if d.get("settings_pin") else None,
            })
            self.config.mark_enrollment_key_used(key)
            self._reset_repair()
            log.info("enrolled as %s with enrollment key %s...", d.get("name") or d["device_id"], key[:12])
            return "ok"
        if status == 403 and d.get("code") == "ENROLL_REFUSED":
            self.config.mark_enrollment_key_used(key)
            log.warning("enrollment key %s... was refused by the server; showing a pairing code instead", key[:12])
            return "refused"
        log.warning("enrollment with key %s... not done yet: HTTP %s %s", key[:12], status, d.get("code") or "")
        return "retry"

    def _schedule_enroll_retry(self):
        if self._enroll_retry_pending or not self.loop:
            return
        self._enroll_retry_pending = True
        self._enroll_backoff = ENROLL_BACKOFF_MIN_S if self._enroll_backoff <= 0 else min(
            self._enroll_backoff * 2, ENROLL_BACKOFF_MAX_S)
        delay = self._enroll_backoff * (1 + random.uniform(0, 0.25))

        async def later():
            await asyncio.sleep(delay)
            self._enroll_retry_pending = False
            if self._stop or self.config.is_paired or not self.config.enrollment_key or not self.config.server_url:
                return
            outcome = await self._enroll(self.config.server_url)
            if outcome == "ok":
                # The socket registered with a pairing code meanwhile: reopen it as the enrolled panel.
                await self._force_reopen("enrolled")
            elif outcome == "retry":
                self._schedule_enroll_retry()
        asyncio.ensure_future(later())

    # ------------------------------------------------------------------ register / pairing
    def _identity(self, d):
        d.update({
            "client_type": ops.CLIENT_TYPE,
            "client_version": VERSION,
            "platform": deviceinfo.platform_string(),
            "contract_version": "v4",
            # Recomputed every register, never cached: a CEC adapter, a backlight or DDC can appear
            # between boots on the same SD card.
            "capabilities": self.h.capabilities(),
        })
        gate = getattr(self.h, "trust", None)
        if gate is not None and gate.verified_id and gate.verified_id != self.config.device_id:
            d["verified_id"] = gate.verified_id             # given a new id: the signer has to agree (trust/guard.py)
        return d

    async def register(self, from_repair_retry=False):
        if self.awaiting_repair and not self.config.is_paired and not from_repair_retry:
            return
        d = {}
        if self.config.is_paired:
            d["device_id"] = self.config.device_id
            if self.config.device_token:
                d["device_token"] = self.config.device_token
        else:
            code = self.config.get("pairing_code")
            if not code:
                code = str(random.randint(100000, 999999))
                self.config.set("pairing_code", code)
            d["pairing_code"] = code
            self.config.set("device_id", None)
            self.h.on_status("pairing", code)
        d["device_info"] = self.h.device_info()
        d["fingerprint"] = deviceinfo.fingerprint()
        self._identity(d)
        self._last_refresh = time.monotonic()
        await self.aemit("device:register", d)

    async def refresh_register(self, force=False):
        """Every 60s (4th heartbeat) and on network change: pull a fresh playlist."""
        if not self.connected or not self.config.device_id:
            return
        now = time.monotonic()
        if not force and now - self._last_refresh < REFRESH_MIN_S:
            return
        self._last_refresh = now
        d = {"device_id": self.config.device_id, "device_info": self.h.device_info()}
        if self.config.device_token:
            d["device_token"] = self.config.device_token
        self._identity(d)
        await self.aemit("device:register", d)

    async def _on_registered(self, d):
        d = d or {}
        dev_id = d.get("device_id") or ""
        if not dev_id:
            return
        upd = {"device_id": dev_id}
        if "device_token" in d:
            upd["device_token"] = d.get("device_token") or None
        self.config.update(upd)
        self.pairing_code_live = True
        if self.config.is_paired:
            self._reset_repair()
        elif self.awaiting_repair:
            self._repair_pending = False
            self._repair_backoff = 0.0
            self._repair_hold_until = 0.0
        self.registered = True
        log.info("registered as %s (%s)", dev_id, d.get("status") or "active")
        # #962: the QR deep link beside the pairing code (None = show the code alone).
        on_pair_link = getattr(self.h, "on_pair_link", None)
        if on_pair_link:
            on_pair_link(None if self.config.is_paired else pair_link.parse(d.get("pair_link")))
        self.h.on_registered(dev_id, self.config.is_paired)
        self._start_heartbeat()
        await self._flush_connectivity_report()
        await self.h.flush_offline_plays()

    async def _on_paired(self, d):
        d = d or {}
        was_paired = self.config.is_paired
        upd = {"paired": True, "pairing_code": None, "device_name": d.get("name") or "Display"}
        if d.get("device_id"):
            upd["device_id"] = d["device_id"]
        if d.get("settings_pin"):
            upd["settings_pin"] = str(d["settings_pin"])
        self.config.update(upd)
        self.pairing_code_live = False
        self._reset_repair()
        log.info("paired as %s", upd["device_name"])
        self.h.on_paired(self.config.device_id, upd["device_name"])
        # The pre-pairing register created a PROVISIONING row, which does not store identity or
        # capabilities; without this the dashboard shows baseline controls until the 60 s refresh.
        # ⚠️ ONLY on the unpaired -> paired transition. The server also sends device:paired on every
        # ordinary reconnect of a paired device, in reply to a register — re-registering on THAT is a
        # register/paired/register loop (it stormed the server in the first e2e run).
        if not was_paired:
            self._last_refresh = 0.0
            await self.refresh_register()

    def _on_settings_pin(self, d):
        pin = str((d or {}).get("settings_pin") or "")
        if pin:
            self.config.set("settings_pin", pin)
            log.info("settings PIN updated from dashboard")   # never log the PIN itself

    def _on_unpaired(self, d):
        # Deleted on the dashboard: everything downloaded belongs to nobody now. ONLY on 'deleted' —
        # the register path's 'not_found' is also what a restored backup or an unreplicated edge
        # says, and wiping on that would empty every panel at once.
        if isinstance(d, dict) and d.get("reason") == "deleted":
            wipe = getattr(self.h, "on_deleted", None)
            if wipe:
                try:
                    wipe()
                except Exception:
                    log.exception("wiping downloads after delete failed")
        self._rejected("device:unpaired (removed on server)")

    def _on_auth_error(self, d):
        """Only a definite refusal of our credentials clears the pairing. An auth-error with retry:true,
        or "Not authenticated" / "Registration failed" (an event that reached this socket before its
        register finished, or a register the server could not complete), means "register again, keep
        your identity", as Tizen (app.js) and the server (requireDeviceAuth) say. Clearing on those
        turned a slow register (a replica waiting on its primary) into an unpaired screen whose
        offline plays were then discarded (release review mesh soak S4)."""
        d = d or {}
        err = str(d.get("error") or "")
        if d.get("retry") is True or re.match(r"^(Not authenticated|Registration failed)", err):
            log.warning("auth-error is retryable (%s): registering again, pairing kept", err or d.get("reason") or "")
            self._schedule_retry_register(3.0)
            return
        self._rejected("auth-error: %s" % (err or "Authentication failed"))

    def _schedule_retry_register(self, delay):
        if self._retry_register_pending:
            return
        self._retry_register_pending = True

        async def later():
            await asyncio.sleep(delay)
            self._retry_register_pending = False
            if self.connected and not self.registered:
                await self.register()
        asyncio.ensure_future(later())

    def _rejected(self, reason):
        m = re.search(r"offline for (\d+) seconds", reason or "")
        settle = int(m.group(1)) if m else 0
        log.warning("server rejected device (%s), settle=%ss", reason, settle)
        self.pairing_code_live = False
        self.registered = False
        self.config.clear_identity()
        if settle > 0:
            self._repair_hold_until = time.monotonic() + settle
        if not self.awaiting_repair:
            self.awaiting_repair = True
            self.h.on_unpaired(reason)
        self._schedule_repair_register()

    def _schedule_repair_register(self):
        if self._repair_pending:
            return
        self._repair_pending = True
        hold = self._repair_hold_until - time.monotonic()
        if hold > 0:
            delay = hold
        else:
            self._repair_backoff = REPAIR_BACKOFF_MIN_S if self._repair_backoff <= 0 else min(
                self._repair_backoff * 2, REPAIR_BACKOFF_MAX_S)
            delay = self._repair_backoff

        async def later():
            await asyncio.sleep(delay)
            self._repair_pending = False
            if self.connected and not self.config.is_paired:
                await self.register(from_repair_retry=True)
        asyncio.ensure_future(later())

    def _reset_repair(self):
        self._repair_pending = False
        self._repair_backoff = 0.0
        self.awaiting_repair = False
        self._repair_hold_until = 0.0

    def _on_throttled(self, d):
        d = d or {}
        try:
            asked = int(d.get("retry_after_ms") or 0)
        except (TypeError, ValueError):
            asked = 0
        wait_ms = max(1000, min(asked, 5 * 60 * 1000))
        log.warning("throttled by server: %dms (%s)", wait_ms, d.get("reason") or "")
        self._throttle_until = time.monotonic() + wait_ms / 1000.0
        self._wake.set()

    # ------------------------------------------------------------------ heartbeat / clock / watchdog
    def _start_heartbeat(self):
        self._stop_heartbeat()
        self._hb_task = asyncio.ensure_future(self._heartbeat_loop())
        if self._wc_task:
            self._wc_task.cancel()
        self._wc_task = asyncio.ensure_future(self._wall_clock_loop())

    def _stop_heartbeat(self):
        if self._hb_task:
            self._hb_task.cancel()
            self._hb_task = None

    async def _heartbeat_loop(self):
        n = 0
        while self.connected:
            await self.aemit("device:heartbeat", {
                "device_id": self.config.device_id,
                "client_ms": int(time.time() * 1000),
                "display_power": self.h.display_power_state(),
                "telemetry": await asyncio.get_running_loop().run_in_executor(
                    None, deviceinfo.telemetry, self.config.state_dir),
            })
            n += 1
            if n % 4 == 0:
                await self.refresh_register()
            if self._check_half_open():
                return
            await asyncio.sleep(HEARTBEAT_S)

    def _jitter_threshold(self):
        return HALF_OPEN_BASE_S + random.uniform(-HALF_OPEN_JITTER_S, HALF_OPEN_JITTER_S)

    def _check_half_open(self):
        silence = time.monotonic() - self._last_server_msg
        if not (self._armed and self.connected and silence > self._threshold):
            return False
        backoff = min(WATCHDOG_BACKOFF_MAX_S, WATCHDOG_BACKOFF_MIN_S * (2 ** self._watchdog_attempt))
        backoff *= 1 + random.uniform(-0.2, 0.2)
        if time.monotonic() - self._last_watchdog_at < backoff:
            return False
        self._watchdog_attempt += 1
        self._last_watchdog_at = time.monotonic()
        self._threshold = self._jitter_threshold()
        log.warning("watchdog: HALF-OPEN (silent %.0fs), reconnecting (attempt %d)", silence, self._watchdog_attempt)
        self._wake.set()
        return True

    async def _backstop(self):
        """Disconnected AND silent past the threshold: force a fresh socket. Covers a reconnect that
        wedged somewhere our own loop cannot see (DNS hang inside the client, a stuck handshake)."""
        while not self._stop:
            await asyncio.sleep(20)
            if self.sio is not None and not self.connected and \
                    time.monotonic() - self._last_server_msg > HALF_OPEN_BASE_S:
                self._last_server_msg = time.monotonic()
                log.warning("backstop: disconnected and silent; forcing a fresh socket")
                self._wake.set()

    def _on_ack(self, d):
        if not self._armed:
            log.info("watchdog armed (first heartbeat-ack)")
        self._armed = True
        self._watchdog_attempt = 0
        d = d or {}
        try:
            server_ms, client_ms = int(d.get("server_ms") or 0), int(d.get("client_ms") or 0)
        except (TypeError, ValueError):
            return
        if server_ms <= 0 or client_ms <= 0:
            return
        t4 = int(time.time() * 1000)
        rtt = max(0, t4 - client_ms)
        if rtt > 5000:
            return  # a stalled sample would poison the offset
        sample = server_ms - (client_ms + t4) // 2
        if self._clock_rtt < 0 or abs(sample - self._clock_offset) > 1000:
            self._clock_offset = sample
        else:
            self._clock_offset = round(self._clock_offset * 0.8 + sample * 0.2)
        self._clock_rtt = rtt
        self.config.set("clock_offset_ms", self._clock_offset)

    # ------------------------------------------------------------------ connectivity report
    async def _probe_internet(self):
        for host in ("1.1.1.1", "8.8.8.8"):
            try:
                fut = asyncio.open_connection(host, 443)
                r, w = await asyncio.wait_for(fut, timeout=5)
                w.close()
                self._internet_ok_during_gap = True
                return
            except (OSError, asyncio.TimeoutError):
                continue
        if self._internet_ok_during_gap is None:
            self._internet_ok_during_gap = False

    def _arm_connectivity_report(self):
        now = time.monotonic()
        cold = False
        if self._first_connect:
            self._first_connect = False
            boot = deviceinfo.boot_time_s()
            cold = boot is not None and (time.time() - boot) < COLD_START_WINDOW_S
            if not cold:
                return
        elif self._disconnected_at is None:
            return
        ssid, rssi = deviceinfo.wifi()
        ip_now = deviceinfo.local_ips()[0]
        rep = {
            "offline_ms": int((now - self._disconnected_at) * 1000) if self._disconnected_at else 0,
            "link_lost": ip_now is None,
            "ip_changed": bool(self._ip_at_disconnect and ip_now and ip_now != self._ip_at_disconnect),
            "cold_start": cold,
        }
        if ssid:
            rep["ssid"] = ssid
        if rssi is not None:
            rep["rssi"] = rssi
        if self._internet_ok_during_gap is not None:
            rep["internet_ok"] = self._internet_ok_during_gap
        self._pending_report = rep
        self._disconnected_at = None

    async def _flush_connectivity_report(self):
        rep, self._pending_report = self._pending_report, None
        if rep:
            rep["device_id"] = self.config.device_id
            await self.aemit("device:connectivity-report", rep)
