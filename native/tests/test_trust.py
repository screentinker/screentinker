"""The Pi and Windows player's own checks (trust/). The samples are the ones the Android player is tested with, signed by the
signer's own code, so all three sides have to agree. Test keys only."""
import asyncio
import base64
import json
import os
import re

import pytest

from screentinker_native.trust import check_update as U
from screentinker_native.trust import p256, watch
from screentinker_native.trust.guard import TrustGuard, before_trouble, live_keys

HERE = os.path.dirname(os.path.abspath(__file__))
ANDROID = os.path.join(HERE, "..", "..", "android", "app", "src", "test")


def _json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _pem(b64):
    return "-----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----" % b64


V = _json(os.path.join(ANDROID, "resources", "trust-vectors.json"))
R = _json(os.path.join(ANDROID, "resources", "trust-review.json"))
UP = _json(os.path.join(HERE, "trust_update_vectors.json"))
with open(os.path.join(ANDROID, "java", "com", "remotedisplay", "player", "trust", "LabKeys.kt"), encoding="utf-8") as _f:
    LAB = [_pem(k) for k in re.findall(r'"(MFkw[^"]+)"', _f.read())]
EMERGENCY, RELEASE = LAB[0], tuple(LAB[1:])


class Store(dict):
    def set(self, k, v):
        self[k] = json.loads(json.dumps(v))


def guard(url="https://screentinker.com", store=None):
    g = TrustGuard(Store() if store is None else store, keys=(EMERGENCY, RELEASE))
    if url:
        g.note_server(url)
    return g


def said(g, x):
    r = g.on_signature(x, "d1")
    return r[0] if isinstance(r, tuple) else r


# ---- p256
def test_p256_accepts_the_real_one_and_nothing_near_it():
    n = V["lock"]
    ok = lambda **k: p256.verify(k.get("label", "st-statement/1\n"), k.get("m", n["m"]), k.get("sig", n["sig"]), k.get("key", EMERGENCY))
    raw = base64.b64decode(n["sig"])
    r, s = int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")
    b = lambda r, s: base64.b64encode(r.to_bytes(32, "big") + s.to_bytes(32, "big")).decode()
    assert ok()
    assert not ok(m=n["m"] + " ") and not ok(label="st-playlist/1\n") and not ok(key=RELEASE[0])
    for sig in (b(0, s), b(r, 0), b(0, 0), b(r, p256.N), b(p256.N, s), b(r ^ 1, s), b(s, r), base64.b64encode(raw[:63]).decode(),
                base64.b64encode(raw + b"\0").decode(), "", "not base64!", None, 5):
        assert not ok(sig=sig), sig


def test_p256_refuses_a_point_that_is_not_on_the_curve():
    der = bytearray(base64.b64decode("".join(EMERGENCY.splitlines()[1:-1])))
    der[-1] ^= 1
    with pytest.raises(ValueError):
        p256.load(_pem(base64.b64encode(bytes(der)).decode()))


# ---- the lock
def test_lock_unlock_replay_and_restart():
    store = Store()
    g = guard(store=store)
    assert g.on_note(V["forged"]) == "not signed by the emergency key"
    assert g.on_note(V["wrongScope"]) == "bad note" and not g.locked
    assert g.on_note(V["lock"]) == "lock" and g.locked
    assert guard(None, store).locked, "survives a restart"
    assert g.on_note(V["unlock"]) == "unlock" and not g.locked
    assert g.on_note(V["lock"]) == "old note" and not g.locked
    assert g.on_note(V["lock2"]) == "lock"


def test_self_hosted_is_never_locked_by_us():
    g = guard("https://signs.example.org")
    assert g.on_note(V["lock"]) == "self-hosted: ignored" and not g.locked and g.lock_urls(["ours"]) == []


def test_one_customer_is_frozen_alone():
    g = guard()
    assert g.on_note(V["freezeA"]) == "for another customer"
    assert said(g, V["orgGood"]) == "ok"
    assert g.on_note(V["freezeB"]) == "for another customer"
    assert g.on_note(V["freezeA"]) == "lock" and g.locked
    assert g.on_note(V["unfreezeA"]) == "unlock" and g.on_note(V["freezeA"]) == "old note"


def test_the_server_cannot_pass_on_a_lock():
    """A new screen has seen no note yet, so an old lock would work on it. Notes come from the lock service only."""
    from screentinker_native.net import link
    with open(link.__file__, encoding="utf-8") as f:
        assert "trust-note" not in f.read()
    g = guard()
    g.on_note(V["lock"])
    assert not g.admit("device:trust-note", V["unlock"])[0]


def test_another_address_starts_over():
    g = guard()
    g.answered()
    g.on_note(V["lock"])
    g.note_server("https://eu.screentinker.com")
    assert not g.locked and g.serial == 0 and not g.heard
    assert g.on_note(V["lock"]) == "lock", "a lock still in force reaches it again"


def test_only_the_spare_key_cancels_the_main_one():
    g = guard()
    assert g.on_note(V["retireByMain"]) != "retired" and not g.retired
    assert g.on_note(V["retire"]) == "retired" and g.on_note(V["retire"]) == "old note"
    assert said(g, V["orgGood"]) != "ok" and said(g, V["orgSpare"]) == "ok"


# ---- what is signed
def test_playlist_signatures():
    g = guard()
    assert said(g, V["good"]) == "ok"
    assert said(g, V["older"]) == "older than what was already signed"
    assert said(g, V["other"]) == "signed for another screen"
    assert said(g, V["thief"]) == "signer is not certified"
    g.on_note(V["unlock"])
    assert said(g, V["good"]) == "signer was retired by the all-clear"


def test_blocking_goes_on_and_off_inside_the_signature():
    g = guard()
    assert not g.enforce
    assert said(g, V["enforceOn"]) == "ok" and g.enforce
    assert said(g, V["enforceOff"]) == "ok" and not g.enforce


def test_moves():
    g = guard()
    assert not g.moves_must_be_signed
    assert said(g, V["good"]) == "ok" and g.moves_must_be_signed
    x, to = V["move"], json.loads(V["move"]["m"])["payload"]
    assert g.check_move(None, to, "d1") == "it is not signed"
    assert g.check_move(x, to, "d2") == "signed for another screen"
    assert g.check_move(x, {"url": "https://evil.example"}, "d1") == "signed for another address"
    assert g.check_move(x, to, "d1") == "ok"
    g._save(move_at=json.loads(x["m"])["at"])
    assert g.check_move(x, to, "d1") == "this move was already used"
    g.moved("https://evil.example", None)
    assert g.hosted, "an unsigned move never leaves the lock's reach"


def test_history_goes_back_to_before_the_trouble():
    h = [{"at": 1000, "p": {"n": 1}}, {"at": 5000, "p": {"n": 2}}]
    note = lambda **k: {"m": json.dumps({"serial": 5000 + 3600_000, **k})}
    assert before_trouble(h, note(since=1500)) == {"n": 1}
    assert before_trouble(h, note(since=500)) == {}, "the owner said when: nothing newer plays"
    assert before_trouble(h, note()) == {"n": 2}
    assert before_trouble(h, {"m": json.dumps({"serial": 1})}) == {"n": 1}
    assert before_trouble([], note()) is None and before_trouble(h, {}) is None


# ---- the line to the lock service
def _served(answer, work):
    """`answer(query)` -> a note, or None for "nothing new"."""
    from aiohttp import web

    async def main():
        async def note(req):
            n = answer(req.query)
            return web.json_response(n) if n else web.Response(status=204)
        app = web.Application()
        app.router.add_get("/v1/note", note)
        run = web.AppRunner(app)
        await run.setup()
        site = web.TCPSite(run, "127.0.0.1", 0)
        await site.start()
        try:
            return await work("http://127.0.0.1:%d" % site._server.sockets[0].getsockname()[1])
        finally:
            await run.cleanup()
    return asyncio.run(main())


def test_a_lock_is_heard_before_playing():
    g = guard()
    line, bad, late = _served(lambda q: None if g.locked else V["lock"], lambda u: watch.before_playing(g, g.on_note, None, lambda i: None, url=u, limit=5))
    assert (line, bad, late) == ("reached", [], 0) and g.locked and g.heard


def test_a_service_that_never_answered_is_not_waited_for():
    asked = []
    g = guard()
    line, _, _ = _served(lambda q: asked.append(1), lambda u: watch.before_playing(g, g.on_note, None, lambda i: None, url=u, limit=5, ask=g.heard))
    assert not asked and "not waited for" in line and not g.heard


def test_the_running_line_locks_too():
    async def work(url):
        t = asyncio.ensure_future(watch.run(g, g.on_note, url=url, retry=(0.05, 0.1)))
        for _ in range(100):
            if g.locked:
                break
            await asyncio.sleep(0.05)
        t.cancel()
    g = guard()
    _served(lambda q: V["lock"] if int(q["after"]) < 10 else None, work)
    assert g.locked and g.heard


# ---- updates
def _check(s, **k):
    return U.check(k.get("kind", "pi"), k.get("sha", UP["sha256"]), k.get("version", "3.6.0"), {"signature": s} if s else {}, tuple(k.get("keys", UP["release"])))


def test_only_a_release_signature_counts():
    assert _check(UP["good"]) == "ok" and _check(UP["spare"]) == "ok"
    assert _check(None) == "the server sent no release signature"
    for s in ("evil", "wrongLabel"):
        assert _check(UP[s]) == "not signed by the ScreenTinker release key"
    for k in ({"kind": "win"}, {"sha": "cd" * 32}, {"version": "3.6.1"}):
        assert _check(UP["good"], **k) == "the signature is for a different package"
    assert _check(UP["good"], keys=UP["release"][1:]) != "ok", "a cancelled main key"


def test_the_cancelled_key_is_kept_where_the_player_cannot_reach_it(tmp_path, monkeypatch):
    monkeypatch.setattr(U, "RELEASE", tuple(UP["release"]))
    state, root = tmp_path / "state.json", tmp_path / "root" / "cancelled.json"
    assert U.keys_now(str(state), str(root)) == U.RELEASE
    state.write_text(json.dumps({"trust": {"retired": {"m": UP["retire"]["m"], "sig": UP["good"]["sig"]}}}))
    assert U.keys_now(str(state), str(root)) == U.RELEASE, "a made-up cancellation changes nothing"
    state.write_text(json.dumps({"trust": {"retired": UP["retire"]}}))
    assert U.keys_now(str(state), str(root)) == U.RELEASE[1:]
    state.unlink()
    assert U.keys_now(str(state), str(root)) == U.RELEASE[1:], "still cancelled when the player forgets it"
    assert len(live_keys(U.RELEASE, UP["retire"])) == 1


def test_older_releases():
    for a, b in (("3.5.0", "3.5.1"), ("3.6.0~rc1", "3.6.0"), ("3.6.0-rc2", "3.6.0-rc10"), ("rubbish", "3.5.0")):
        assert U.older(a, b), (a, b)
    for a, b in (("3.5.1", "3.5.0"), ("3.5.0", "3.5.0"), ("3.10.0", "3.9.9"), ("3.6.0", "3.6.0~rc1")):
        assert not U.older(a, b), (a, b)


def test_blocking_asks_for_a_signed_release(tmp_path):
    state = tmp_path / "state.json"
    state.write_text(json.dumps({"trust": {"enforce": True}}))
    assert U.RELEASES_ARE_SIGNED is True
    assert U.required(str(state)) and not U.required(str(tmp_path / "none"))
    state.write_text(json.dumps({"trust": {"enforce": False}}))
    assert not U.required(str(state))


def test_the_player_does_not_download_what_root_would_refuse(tmp_path, monkeypatch):
    good, state = UP["good"], tmp_path / "state.json"
    m = json.loads(good["manifest"])
    monkeypatch.setattr(U.check, "__defaults__", (tuple(UP["release"]),))
    offer = {"sha256": m["sha256"], "signature": good}
    ask = lambda info, now="0.0.1": U.offer_problem(m["kind"], info, str(state), now)
    assert ask({}) is None, "nothing is blocked here"
    state.write_text(json.dumps({"trust": {"enforce": True}}))
    assert ask(offer) is None
    assert "no release signature" in ask({"sha256": m["sha256"]})
    assert "different package" in ask({"sha256": "0" * 64, "signature": good})
    assert "older" in ask(offer, "99.0.0")
    assert ask({"sha256": None, "signature": 5}) and ask({"signature": {"manifest": "x", "sig": "y"}})
