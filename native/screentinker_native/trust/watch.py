"""The player's own line to the lock service, separate from its server. Outgoing only."""
import asyncio
import hashlib
import os
import random
import time

# Asked side by side, so one domain, provider or relay that is down, or keeps quiet, cannot hide a lock. A note counts by its
# signature alone, whichever address it came from. Placeholders: nothing answers at either yet.
LOCK_URLS = ("https://lock.screentinker.com", "https://lock.bytetinker.com")
_seen = {}


def _urls(guard, url):
    one = url or os.environ.get("ST_LOCK_URL")
    return [u.rstrip("/") for u in guard.lock_urls([one] if one else LOCK_URLS)]


async def _ask(session, url, guard, me, now=False, bad=""):
    import aiohttp
    params = {"after": str(guard.serial), "d": me, "org": guard.org, "oafter": str(guard.org_serial), "r": "1" if guard.retired else "0",
              "t": str(time.time_ns())}         # never the same address twice: a cache in front must not answer "nothing new"
    if now:
        params["now"] = "1"
    if bad:
        params["bad"] = bad
    async with session.get(url + "/v1/note", params=params, allow_redirects=False, timeout=aiohttp.ClientTimeout(total=90)) as r:
        if r.status == 200:
            return await r.json(content_type=None), 0
        if r.status == 204:
            return None, min(300.0, float(r.headers.get("Retry-After") or 0))
        raise ValueError("HTTP %s" % r.status)


async def run(guard, on_note, url=None, retry=(30.0, 300.0)):
    """Never returns. One line per address (two at most). A self-hosted screen contacts nobody but its own owner's address."""
    await asyncio.gather(*(_line(guard, on_note, url, retry, i) for i in range(2)))


async def _line(guard, on_note, url, retry, i):
    """Never returns, never raises."""
    import aiohttp
    wait = retry[0]
    me = "%016x" % random.SystemRandom().getrandbits(64)          # counts screens, does not name them
    told = 0.0                                                    # refusals up to here have been reported on this line
    while True:
        at = _urls(guard, url)[i:i + 1]
        if not at:
            await asyncio.sleep(5.0)
            continue
        try:
            async with aiohttp.ClientSession() as s:
                while _urls(guard, url)[i:i + 1] == at:
                    asked = time.monotonic()
                    ask = asyncio.ensure_future(_ask(s, at[0], guard, me, bad=guard.bad(told)))
                    org = guard.org
                    try:
                        # Just learned which customer this screen belongs to? Ask again at once with it, or
                        # a freeze of that customer waits for the held request to run out.
                        while not ask.done() and guard.org == org:
                            await asyncio.wait({ask}, timeout=1.0)
                        if not ask.done():
                            continue
                        note, pause = ask.result()
                        told = asked
                        guard.answered()
                    finally:
                        ask.cancel()
                    if note is not None:
                        before = guard.mark
                        on_note(note)
                        if guard.mark == before:
                            raise ValueError("a note that changed nothing")       # do not spin on it
                    await asyncio.sleep(pause)
                    wait = retry[0]
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, OSError):
            await asyncio.sleep(wait * random.uniform(0.5, 1.5))
            wait = min(retry[1], wait * 2)


async def before_playing(guard, on_note, facts, path_of, url=None, limit=8.0, ask=True):
    """The "Verifying" step: hear about a lock and check the saved files BEFORE anything plays. Returns
    (what was found out about the lock service, wrong files, files there was no time for). Bounded: no
    internet must never mean a blank screen, so when time is up the last good content plays."""
    import aiohttp
    end, line = time.monotonic() + limit, "self-hosted"

    async def notes(at):
        async with aiohttp.ClientSession() as s:
            for _ in range(6):                      # at most: key cancelled, everyone, this customer
                note, _pause = await _ask(s, at, guard, "", now=True)
                before = guard.mark
                guard.answered()
                if note is None:
                    return "reached"
                on_note(note)
                if guard.mark == before:
                    return "sent a note that changed nothing"
        return "reached"

    async def one(at):
        try:
            return await notes(at)
        except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, OSError) as e:
            return "not reachable (%s)" % type(e).__name__
    # `ask` is false on a screen no lock service ever answered: it must not start later for one that is not there. run() asks anyway.
    asks = {asyncio.ensure_future(one(u)) for u in _urls(guard, url)} if ask else set()
    if not ask:
        line = "never answered yet, not waited for"
    left, said = time.monotonic() + limit * 0.6, []
    while asks and time.monotonic() < left:
        done, asks = await asyncio.wait(asks, timeout=max(0.0, left - time.monotonic()), return_when=asyncio.FIRST_COMPLETED)
        said += [t.result() for t in done]
        if "reached" in said:                       # the other address gets one more second, not the whole wait
            left = min(left, time.monotonic() + 1.0)
    for t in asks:
        t.cancel()
    if said or asks:
        line = "reached" if "reached" in said else said[0] if said else "not reachable (TimeoutError)"
    bad, late = await asyncio.to_thread(_within, facts, path_of, end)
    return line, bad, late


def _within(facts, path_of, end):
    bad, late = [], 0
    for cid, f in (facts or {}).items():
        if time.monotonic() >= end:
            late += 1
            continue
        try:
            bad += wrong_files({cid: f}, path_of, end)
        except TimeoutError:
            late += 1
    return bad, late


def sha_of(p, end=None, known_as=None):
    """Each version of a file is read once."""
    st = os.stat(p)
    key = (str(known_as or p), st.st_size, st.st_mtime_ns)
    if key not in _seen:
        h = hashlib.sha256()
        with open(p, "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
                if end is not None and time.monotonic() >= end:
                    raise TimeoutError
        if len(_seen) > 5000:
            _seen.clear()
        _seen[key] = h.hexdigest()
    return _seen[key]


def rev_on_disk(p):
    try:
        with open(p + ".rev") as f:
            return int(f.read().strip() or 0)
    except (OSError, ValueError):
        return 0


def wrong_files(facts, path_of, end=None):
    """Content ids whose file on disk is not the signed one."""
    bad = []
    for cid, f in (facts or {}).items():
        p = path_of(cid)
        if not p:
            continue
        try:
            have = rev_on_disk(p)
            if f.get("rev") and have and have != f["rev"]:
                continue                                 # an earlier version, checked when it arrived
            if sha_of(p, end) != f.get("sha256"):
                bad.append(cid)
        except TimeoutError:
            raise
        except (OSError, AttributeError):
            continue
    return bad
