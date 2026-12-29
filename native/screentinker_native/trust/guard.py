"""Does this screen still trust its server?

Pure logic (no Qt, no network), so it is tested directly:
  * Playlist signatures. Report only, until a good signature says `enforce`: then what is not signed is refused
    and the screen keeps its last good content. Only another good signature can turn that off again.
  * A signed note from the SPARE release key cancels a stolen main one.
  * The LOCK: a note signed by the owner's emergency key makes the screen ignore everything the server
    says until a signed all-clear. The connection stays up. Who delivers a note does not matter.
"""
import json
import re
import time
import urllib.parse

from . import p256
from .keys import EMERGENCY, RELEASE

CERT, NOTE, PLAYLIST, MOVE = "st-signer-cert/1\n", "st-statement/1\n", "st-playlist/1\n", "st-move/1\n"
COMMAND = "st-command/1\n"
PAGE = "st-page/1\n"
SIGNED = {"device:pip-show", "device:screenshare-start", "device:talk-start", "device:remote-start", "device:remote-touch",
          "device:remote-key", "device:live-publish", "device:command",
          "device:wifi-networks", "device:trigger-wire", "device:settings-pin", "device:content-delete",
          "device:screenshare-code"}
# Harmless, and what gets a screen out of trouble when the signer is down. An update and a redirect carry their own signature.
UNSIGNED_OK = {"refresh", "update", "identify", "reboot", "set_server_url"}
HOSTED = "screentinker.com"
# What works with no server: these show what they were given; any other page has to look like it needs nobody. Same list and
# rule in SignedPages.kt and tizen/js/trust.js.
STANDS_ALONE = ("slide", "calendar", "clock", "text", "menu-board")
NEEDS_NET = re.compile(r"""\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|<(?:iframe|frame|object|embed|link)\b|@import|/api/|"""
                       r"""\b(?:src|href|poster|data)\s*=\s*["']?\s*(?:https?:)?/|url\(\s*["']?\s*(?:https?:)?/(?!fonts/)""", re.I)


def stands_alone(a, html):
    return (a.get("widget_type") in STANDS_ALONE or a.get("widget_offline") is True
            or not NEEDS_NET.search(re.sub(r"<base\b[^>]*>", "", html, flags=re.I)))


SAFE_KEYS = ("layout", "orientation", "background_color", "timezone", "playback_order", "power_schedule", "preload_mode")


def live_keys(release, note):
    """The release keys still good after `note`. Only the SPARE (the last one) can cancel the main one, so a
    thief holding the main key cannot cancel the spare."""
    try:
        if len(release) > 1 and p256.verify(NOTE, note["m"], note["sig"], release[-1]):
            o = json.loads(note["m"])
            if o.get("type") == "retire-release" and o.get("key") == p256.key_id(release[0]):
                return release[1:]
    except (TypeError, KeyError, ValueError):
        pass
    return release


def with_revs(facts, payload):
    """The signed fingerprints, each with the revision of the file it is for: an older version still on disk
    (it plays until the new one has arrived) is not a wrong file."""
    revs = {}

    def walk(v, depth=0):
        if depth > 40:
            return
        if isinstance(v, dict):
            if v.get("content_id") and v.get("content_rev"):
                revs[str(v["content_id"])] = int(v["content_rev"])
            for x in v.values():
                walk(x, depth + 1)
        elif isinstance(v, list):
            for x in v:
                walk(x, depth + 1)
    walk(payload)
    return {cid: dict(f, rev=revs.get(cid, 0)) for cid, f in facts.items() if isinstance(f, dict)}


SETTLED_MS = 3600 * 1000
NO = re.compile(r"(REFUSED|would refuse) (?:this (playlist|file|download)|(widget|move)\b)?")
KINDS = {"playlist": "p", "file": "f", "download": "f", "widget": "w", "move": "m", None: "c"}


def keep_history(old, at, payload):
    """The playlists to fall back on in a lock: the current one, and up to three from before it that each stayed up
    for at least an hour (`at` = when it was signed, in ms). A run of quick changes never pushes out the good one."""
    def what(p):
        return json.dumps([p.get("assignments"), p.get("default_content")], sort_keys=True)
    h = [e for e in old or [] if isinstance(e, dict) and isinstance(e.get("p"), dict)]
    if h and what(h[-1]["p"]) == what(payload):
        return h
    # An empty one that did not last (a screen on its pairing card) is never the one to go back to.
    none = bool(h) and not h[-1]["p"].get("assignments") and not h[-1]["p"].get("default_content")
    if h and (len(h) > 1 or none) and at - h[-1]["at"] < SETTLED_MS:
        h.pop()
    return (h + [{"at": at, "p": payload}])[-4:]


def before_trouble(history, note):
    """What a locked screen shows: the last playlist from before the trouble began. The owner can say when that was
    (`since`): then nothing newer plays, even if that leaves the screen empty. Otherwise an hour before the lock,
    and the oldest known one when there is nothing that old. None = no history, keep what is up."""
    try:
        o = json.loads(note["m"])
        since, said = o.get("since"), type(o.get("since")) is int
        since = since if said else int(o["serial"]) - SETTLED_MS
    except (TypeError, KeyError, ValueError):
        return None
    h = [e for e in history or [] if isinstance(e, dict) and isinstance(e.get("p"), dict)]
    good = [e["p"] for e in h if e.get("at", 0) <= since]
    return good[-1] if good else {} if said else h[0]["p"] if h else None


class TrustGuard:
    def __init__(self, store, report=lambda level, msg: None, keys=(EMERGENCY, RELEASE)):
        self.store, self.report = store, report            # store: Config (get/set)
        self.emergency, self.release = keys
        self._s = dict(store.get("trust") or {})
        self._said = set()
        self._cmd_at = 0
        self._bad = {}                 # what was refused: code -> [how often, first time, last time]
        self.allow_shell = False       # from the root-owned config file, never from the server

    def _save(self, **kv):
        if "cmd_at" in kv and kv["cmd_at"] is None:
            self._cmd_at = 0
        self._s.update(kv)
        self._s = {k: v for k, v in self._s.items() if v is not None}
        self.store.set("trust", dict(self._s))

    def refused(self, msg):
        """Remembered for the lock service, which tells the owner: a hacked server would keep it quiet. Only what kind and how
        often, as three letters: playlist/widget/file/move/command, unsigned/signature wrong, refused/only reported."""
        no = NO.match(msg)
        if no:
            code, now = KINDS[no[2] or no[3]] + ("u" if "it is not signed" in msg else "s") + ("r" if no[1] == "REFUSED" else "o"), time.monotonic()
            n, first, last = self._bad.get(code) or (0, now, now)
            self._bad = {**self._bad, code: (n + 1, first, now) if now - last < 3600 else (1, now, now)}

    def bad(self, after):
        """For the question to the lock service: what was refused since `after`. Empty nearly always."""
        now = time.monotonic()
        return ",".join("%s:%d:%d" % (c, min(n, 999999), now - first) for c, (n, first, last) in sorted(self._bad.items()) if last > after)

    def _say(self, msg, level="warn"):
        self.refused(msg)
        if msg not in self._said and len(self._said) < 200:
            self._said.add(msg)
            self.report(level, msg)

    # ---- the lock
    @property
    def locked(self):
        return bool(self._s.get("locked") or self._s.get("org_locked"))

    @property
    def serial(self):
        return int(self._s.get("serial") or 0)

    @property
    def org(self):
        """Which customer this screen belongs to, from the last good SIGNED playlist. Never the server's word."""
        return str(self._s.get("org") or "")

    @property
    def org_serial(self):
        return int(self._s.get("org_serial") or 0) if self._s.get("org_serial_for") == self.org else 0

    @property
    def retired(self):
        """The signed cancellation itself, so the root update helper can check it for itself."""
        return self._s.get("retired")

    @property
    def mark(self):
        return self.serial, self.org, self.org_serial, bool(self.retired)

    def _release(self):
        return live_keys(self.release, self.retired)

    @property
    def enforce(self):
        return bool(self._s.get("enforce"))

    @property
    def hosted(self):
        return bool(self._s.get("hosted"))

    def note_server(self, url):
        """Remembered for good once seen: a hacked server must not be able to move a screen elsewhere
        first and so put it out of the lock's reach. A reset at the screen clears it."""
        url, was = (url or "").rstrip("/"), self._s.get("server")
        if was and url and was != url:
            # Changed at the screen or in its config file, not by a server: start over with the new one, or
            # the old server's key and lock would follow the screen there.
            # The serial goes too: a lock still in force must reach this screen again if it comes back.
            self._save(hosted=None, locked=None, serial=None, **self.FORGET)
        if url and was != url:
            self._save(server=url)
        if not self.hosted and self._ours(url):
            self._save(hosted=True)

    # ---- who may lock this screen
    @property
    def lockable(self):
        """Hosted: by our emergency key. Self-hosted: by nobody, unless its own signer named its owner's key."""
        return self.hosted or bool(self._s.get("own_key"))

    @property
    def heard(self):
        """A lock service has answered this screen before. Only then is one worth waiting for at a start."""
        return bool(self._s.get("heard"))

    def answered(self):
        if not self.heard:
            self._save(heard=True)

    def lock_urls(self, ours):
        """Where to ask for a lock. A self-hosted screen never contacts us, only an address its owner gave."""
        return list(ours) if self.hosted else list(self._s.get("own_urls") or []) if self._s.get("own_key") else []

    def _own_lock(self, o):
        """From a good signature of a self-hosted signer: its owner's lock key and addresses. The first key stays: a
        signer taken over later can move the address, never replace the key."""
        if self.hosted or not isinstance(o, dict):
            return
        key, urls = self._s.get("own_key") or o.get("key"), o.get("urls")
        try:
            p256.load(key)
        except (ValueError, TypeError, AttributeError):
            return
        urls = [u.rstrip("/") for u in urls if isinstance(u, str) and u.startswith(("https://", "http://"))][:2] if isinstance(urls, list) else []
        if key != self._s.get("own_key") or urls != self._s.get("own_urls"):
            self._save(own_key=key, own_urls=urls)

    FORGET = dict.fromkeys(("signer", "seq", "org", "org_locked", "org_serial", "org_serial_for", "enforce", "cmd_at", "dev", "own_key", "own_urls", "heard"))       # not move_at: an old redirect must stay used up

    def forget_if_asked(self, n):
        """`screentinker-pi forget-signer` raised the number in the root-owned config file."""
        if n and n != self._s.get("forgot"):
            self._save(forgot=n, locked=None, serial=None, move_at=None, **self.FORGET)

    @staticmethod
    def _ours(url):
        host = (urllib.parse.urlsplit(url or "").hostname or "").lower()
        return host == HOSTED or host.endswith("." + HOSTED)

    # ---- moving to another server
    @property
    def moves_must_be_signed(self):
        """Only once this server has shown that it signs: a server without a signer moves screens as before."""
        return bool(self._s.get("seq") or self._s.get("enforce") or self._s.get("signer"))

    # ---- who this screen is
    @property
    def verified_id(self):
        """The id this screen was last signed under. The server hands out ids, so its word alone does not change this:
        a hacked one could call every screen "A" and send them all what was signed for A."""
        return str(self._s.get("dev") or "")

    def _not_me(self, m, device_id):
        if m.get("device") != device_id:
            return "signed for another screen"
        if self.verified_id and self.verified_id != device_id:
            return "the server calls this screen by another name"
        return None

    def check_move(self, x, payload, device_id):
        """'ok' when `x` is the signature for exactly this move."""
        if not isinstance(x, dict):
            return "it is not signed"
        why = self._signer_problem(x)
        if why:
            return why
        if not p256.verify(MOVE, x.get("m"), x.get("sig"), x["pub"]):
            return "bad signature"
        m = json.loads(x["m"])
        why = self._not_me(m, device_id)
        if why:
            return why
        if m.get("payload") != payload:
            return "signed for another address"
        if type(m.get("at")) is not int or m["at"] <= (self._s.get("move_at") or 0):
            return "this move was already used"
        return "ok"

    def moved(self, url, x):
        """The address is saved: the new server is a first contact, unless it is ours (same release key)."""
        try:
            at = json.loads(x["m"])["at"]
        except (TypeError, KeyError, ValueError):
            at = None                                        # an unsigned move, from a server that never signed
        kv = {"server": url.rstrip("/")}
        if not (self.hosted and self._ours(url)):
            kv.update(self.FORGET)
        elif at:
            kv["dev"] = None                                 # a signed move: the new server gives it a new id
        if at:
            kv["move_at"] = at
        if at or not self.hosted:
            kv["hosted"] = True if self._ours(url) else None # an UNSIGNED move never puts a hosted screen out of the lock's reach
        self._save(**kv)

    def _lock_key(self):
        return self.emergency if self.hosted else self._s.get("own_key") or self.emergency

    def on_note(self, note):
        """'lock' / 'unlock' when the state changed, else the reason nothing happened."""
        if len(live_keys(self.release, note)) < len(self.release):        # any screen, self-hosted too: it is our key
            if self.retired:
                return "old note"
            self._save(retired={"m": note["m"], "sig": note["sig"]})
            return "retired"
        if not isinstance(note, dict) or not p256.verify(NOTE, note.get("m"), note.get("sig"), self._lock_key()):
            return "not signed by the emergency key" if self.lockable else "self-hosted: ignored"
        try:
            o = json.loads(note["m"])
            serial, typ = o["serial"], o["type"]
        except (ValueError, KeyError, TypeError):
            return "bad note"
        if type(serial) is not int or typ not in ("lock", "unlock") or not isinstance(o.get("scope"), str):
            return "bad note"
        if not self.lockable:
            return "self-hosted: ignored"
        if o["scope"].startswith("org:"):                                # freeze or release ONE customer
            if not self.org or o["scope"] != "org:" + self.org:
                return "for another customer"
            if serial <= self.org_serial:
                return "old note"
            self._save(org_serial=serial, org_serial_for=self.org, org_locked=str(o.get("id") or "yes") if typ == "lock" else None)
            return typ if typ == "lock" or not self.locked else "still locked"
        if o["scope"] != "hosted":
            return "bad note"
        if serial <= self.serial:
            return "old note"
        kv = {"serial": serial, "locked": str(o.get("id") or "yes") if typ == "lock" else None}
        # Every later note repeats the clean signer, so a screen that missed the all-clear still hears of it.
        if o.get("signer") and str(o["signer"]) != self._s.get("signer"):
            kv.update(signer=str(o["signer"]), seq=None, cmd_at=None, move_at=None)
        self._save(**kv)
        return typ if typ == "lock" or not self.locked else "still locked"

    def admit(self, event, d):
        """The one checkpoint for everything the server sends: (let it through?, what to pass on)."""
        if not self.locked:
            # A shell or an installed app could rewrite all of this, so it would undo every other check.
            if self.enforce and not self.allow_shell and (event == "device:pty-open" or (
                    event == "device:command" and isinstance(d, dict) and d.get("type") in ("shell", "install_apk"))):
                self._say("REFUSED remote shell: allow it in this device's own config file (allow_remote_shell)")
                return False, d
            if event == "device:unpaired" and self.enforce and isinstance(d, dict) and d.get("reason") == "deleted":
                self._say("REFUSED wiping this screen: it is not signed. It asks to be paired again and keeps its content")
                return True, dict(d, reason="not_found")
            if event == "device:paired" and self.enforce and isinstance(d, dict) and "settings_pin" in d:
                d = {k: v for k, v in d.items() if k != "settings_pin"}      # the signed device:settings-pin follows
            return self._command(event, d) if event in SIGNED else (True, d)
        if event == "device:registered":        # keeps the heartbeat going; takes nothing from the server
            own = self.store.get("device_id")
            return bool(own), {"device_id": own}
        if event == "device:heartbeat-ack":     # alive, but it may not set our clock
            return True, {}
        return event == "device:throttled", d

    def _command(self, event, d):
        """Overlays, remote control, screen share, talk, camera, commands: what was SIGNED is what the player gets."""
        body = d if isinstance(d, dict) else {}
        typ = body.get("type") if event == "device:command" else None
        if typ in UNSIGNED_OK or (event == "device:live-publish" and body.get("action") == "stop") or (event == "device:screenshare-code" and not body.get("code")):
            return True, d
        x, at = body.get("signed"), max(self._cmd_at, self._s.get("cmd_at") or 0)
        try:
            why = self._signer_problem(x) if isinstance(x, dict) else "it is not signed"
            if not why and not p256.verify(COMMAND, x.get("m"), x.get("sig"), x["pub"]):
                why = "bad signature"
            if not why:
                m = json.loads(x["m"])
                why = self._not_me(m, self.store.get("device_id"))
                if why:
                    pass
                elif m.get("event") != event:
                    why = "signed for something else"
                elif type(m.get("at")) is not int or m["at"] <= at:
                    why = "already used"
                elif not isinstance(m.get("payload"), dict):
                    why = "unreadable signature"
        except (TypeError, KeyError, ValueError):
            why = "unreadable signature"
        if not why:
            self._cmd_at = m["at"]
            # Not a disk write for every finger movement: a minute's worth of those can be lost.
            if "remote-" not in event or m["at"] - (self._s.get("cmd_at") or 0) > 60000:
                self._save(cmd_at=m["at"])
            return True, m["payload"]
        if self.moves_must_be_signed:
            self._say("%s %s: %s" % ("REFUSED" if self.enforce else "would refuse", typ or event[7:], why))
        return not self.enforce, d

    @property
    def signs(self):
        """This server has shown that it signs: ask for widget pages with their proof."""
        return self.moves_must_be_signed

    def page(self, text, widget, rev, transparent, device_id):
        """A widget page asked for with its proof: (html, csp, verified), or None = do not show it. What was SIGNED is what is shown."""
        got = None
        try:
            o = json.loads(text)
            x = o.get("signed")
            if not isinstance(x, dict):
                p = o.get("page") or {}
                got, why = (str(p["html"]), str(p.get("csp") or "")), "it is not signed"
            else:
                m = json.loads(x["m"])
                got = (m["html"], str(m.get("csp") or "")) if isinstance(m.get("html"), str) else None
                why = self._signer_problem(x)
                if not why and not p256.verify(PAGE, x.get("m"), x.get("sig"), x["pub"]):
                    why = "bad signature"
                if not why:
                    why = self._not_me(m, device_id)
                if not why and (m.get("widget") != str(widget) or m.get("rev") != int(rev) or m.get("transparent") is not bool(transparent)):
                    why = "signed as another page"
                if not why and not got:
                    why = "unreadable signature"
        except (TypeError, KeyError, ValueError, AttributeError):
            why = "it is not signed" if got is None else "unreadable signature"
        if not why:
            return got + (True,)
        self._say("%s widget %s: %s" % (self._no(), widget, why))
        return None if self.enforce or got is None else got + (False,)

    @staticmethod
    def offline_safe(payload, has_file, has_page=lambda a: False):
        """What may play while locked: pictures, video and sound already on this device, and a widget page only where
        `has_page` says this device holds a checked copy that needs nothing from the server (slide_cache.for_lock). No web page,
        bundle, stream, trigger, shader or remote timeline."""
        def ok(a):
            if isinstance(a, dict) and a.get("widget_id") and not a.get("content_id") and not a.get("remote_url"):
                return bool(has_page(a))
            return (isinstance(a, dict) and a.get("content_id") and not a.get("widget_id") and not a.get("remote_url")
                    and str(a.get("mime_type") or "").startswith(("image/", "video/", "audio/")) and has_file(str(a["content_id"])))
        payload = payload if isinstance(payload, dict) else {}
        out = {k: payload[k] for k in SAFE_KEYS if k in payload}
        out["assignments"] = [a for a in payload.get("assignments") or [] if ok(a)]
        if ok(payload.get("default_content")):
            out["default_content"] = payload["default_content"]
        return out

    # ---- playlist signatures, report only
    def on_unsigned(self):
        """True = play it (this server has not told us, in a signature, to refuse such a playlist)."""
        if self.signs:
            self._say(self._no() + " this playlist: it is not signed")
        return not self.enforce

    def _no(self):
        return "REFUSED" if self.enforce else "would refuse"

    def on_signature(self, x, device_id):
        """The verdict: 'ok', or what enforcement would have refused. Also returns the signed file facts."""
        why, facts = self._judge(x if isinstance(x, dict) else {}, device_id)
        if why == "ok":
            self._say("signature ok", "info")
        else:
            self._say(self._no() + " this playlist: " + why)
        return why, facts

    def _signer_problem(self, x):
        """Is this signer the one we trust? None = yes."""
        pem, cert = x.get("pub"), x.get("cert")
        try:
            kid = p256.key_id(pem)
        except (ValueError, TypeError, AttributeError):
            return "no signer key"
        certified = (isinstance(cert, dict) and any(p256.verify(CERT, cert.get("manifest"), cert.get("sig"), k) for k in self._release())
                     and json.loads(cert["manifest"]).get("pub") == pem)
        only = self._s.get("signer")
        if self.hosted:
            if not certified:
                return "signer is not certified"
            if only and only != kid:
                return "signer was retired by the all-clear"
        elif only and only != kid:
            return "signer changed"
        return None

    def _judge(self, x, device_id):
        why = self._signer_problem(x)
        if why:
            return why, {}
        pem = x["pub"]
        if not p256.verify(PLAYLIST, x.get("m"), x.get("sig"), pem):
            return "bad signature", {}
        m = json.loads(x["m"])
        if m.get("device") != device_id:
            return "signed for another screen", {}
        if self.verified_id and self.verified_id != device_id and m.get("was") != self.verified_id:
            return "the server calls this screen by another name", {}
        if m.get("seq", 0) < (self._s.get("seq") or 0):
            return "older than what was already signed", {}
        if not self._s.get("signer") and not self.hosted:
            self._save(signer=p256.key_id(pem))                    # first contact is trusted (build 0)
        if m.get("seq") != self._s.get("seq") or str(m.get("org") or "") != self.org or self.verified_id != device_id:
            self._save(dev=device_id, seq=m.get("seq"), org=str(m.get("org") or "") or None, enforce=True if m.get("enforce") is True else None)
        self._own_lock(m.get("lock"))
        for n in m.get("notes") or []:
            self._say("signer note: " + str(n)[:80], "info")
        return "ok", with_revs(m.get("facts") or {}, m.get("payload"))
