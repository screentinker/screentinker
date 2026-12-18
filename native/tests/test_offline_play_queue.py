"""Port of server/test/offline-play-queue.test.js + android OfflinePlayQueueTest.kt (#299)."""
import itertools
import json
import os

from screentinker_native.logic.offline_play_queue import (BATCH, MAX_ENTRIES, WIRE_KEYS, OfflinePlayQueue,
                                                      make_play, new_id)

_n = itertools.count()


def play(**over):
    kw = dict(client_event_id="evt-%d" % next(_n), content_id="c1", content_name="clip.mp4",
              started_at=1_800_000_000, ended_at=1_800_000_020, completed=True)
    kw.update(over)
    return make_play(**kw)


def test_constants_match_android():
    assert MAX_ENTRIES == 50000 and BATCH == 500


def test_THE_BUG_a_play_recorded_offline_is_kept():
    q = OfflinePlayQueue()
    q.add(play())
    assert q.size() == 1 and len(q.peek_batch()) == 1


def test_a_whole_outage_of_plays_survives():
    q = OfflinePlayQueue()
    for i in range(1040):
        q.add(play(started_at=1_800_000_000 + i * 20))
    assert q.size() == 1040 and q.dropped == 0


def test_a_panel_offline_for_weeks_cannot_fill_its_storage():
    q = OfflinePlayQueue(100)
    for i in range(1000):
        q.add(play(started_at=1_800_000_000 + i))
    assert q.size() == 100 and q.dropped == 900


def test_when_full_it_drops_the_oldest_and_counts_it():
    q = OfflinePlayQueue(3)
    for i in "abcd":
        q.add(play(client_event_id=i))
    assert [p["client_event_id"] for p in q.peek_batch()] == ["b", "c", "d"]
    assert q.dropped > 0


def test_entries_are_removed_only_by_ack_never_by_peeking():
    q = OfflinePlayQueue()
    q.add(play(client_event_id="x"))
    q.add(play(client_event_id="y"))
    q.peek_batch()
    assert q.size() == 2
    q.ack(["x"])
    assert q.size() == 1 and q.peek_batch()[0]["client_event_id"] == "y"


def test_ack_by_id_survives_a_queue_that_moved_under_the_flush():
    q = OfflinePlayQueue()
    q.add(play(client_event_id="old1"))
    q.add(play(client_event_id="old2"))
    batch = q.peek_batch()
    q.add(play(client_event_id="new1"))
    q.ack([p["client_event_id"] for p in batch])
    assert q.size() == 1 and q.peek_batch()[0]["client_event_id"] == "new1"


def test_a_flush_is_batched():
    q = OfflinePlayQueue()
    for _ in range(BATCH * 3):
        q.add(play())
    assert len(q.peek_batch()) == BATCH


def test_it_round_trips_through_serialize_restore():
    q = OfflinePlayQueue()
    q.add(play(client_event_id="keep-me", started_at=1_799_999_000, ended_at=1_799_999_020))
    q.add(play(client_event_id="me-too", started_at=1_799_999_100, ended_at=1_799_999_120))
    back = OfflinePlayQueue()
    back.restore(q.serialize())
    assert back.size() == 2
    first = back.peek_batch()[0]
    assert first == {"client_event_id": "keep-me", "content_id": "c1", "widget_id": None,
                     "content_name": "clip.mp4", "started_at": 1_799_999_000, "ended_at": 1_799_999_020,
                     "completed": True}


def test_a_corrupt_store_costs_the_backlog_never_the_boot():
    for junk in [None, "", "   ", "{", "not json", '[{"broken":', "[1,2,3]", "[{}]", '{"a":1}', 42]:
        q = OfflinePlayQueue()
        q.restore(junk)
        assert q.size() == 0, junk


def test_entries_without_the_fields_that_make_them_meaningful_are_refused():
    q = OfflinePlayQueue()
    q.add({"client_event_id": "no-start"})
    q.add({"started_at": 1_800_000_000})
    q.add(play(client_event_id="good"))
    assert q.size() == 1 and q.peek_batch()[0]["client_event_id"] == "good"
    q2 = OfflinePlayQueue()
    q2.restore('[{"client_event_id":"ok","started_at":1799999000},{"started_at":1799999000},'
               '{"client_event_id":"no-start"},{"client_event_id":"neg","started_at":-5},'
               '{"client_event_id":"str","started_at":"1799999000"}]')
    assert [p["client_event_id"] for p in q2.peek_batch()] == ["ok"]


def test_ids_are_unique_across_rapid_creation():
    assert len({new_id() for _ in range(2000)}) == 2000


def test_the_wire_shape_matches_server_and_android():
    p = play(client_event_id="e1", started_at=1_799_990_000, ended_at=1_799_990_020)
    assert sorted(p.keys()) == sorted(WIRE_KEYS) == ["client_event_id", "completed", "content_id",
                                                     "content_name", "ended_at", "started_at", "widget_id"]
    assert make_play("x", 1)["content_name"] == "Unknown"


def test_clear_empties_it():
    q = OfflinePlayQueue()
    q.add(play())
    q.clear()
    assert q.size() == 0


# ---- file persistence (Pi) ----

def test_save_and_load_through_a_file(tmp_path):
    path = str(tmp_path / "sub" / "offline-plays.json")
    q = OfflinePlayQueue(path=path)
    q.add(play(client_event_id="persisted"))
    assert q.save() is True
    stored = json.loads(open(path).read())
    assert stored["v"] == 2 and stored["r"][0][:2] == [-1, "persisted"]
    assert not [f for f in os.listdir(os.path.dirname(path)) if f.startswith(".offline-plays.")]
    back = OfflinePlayQueue(path=path)
    back.load()
    assert back.peek_batch()[0]["client_event_id"] == "persisted"


def test_load_of_a_missing_or_truncated_file_is_an_empty_queue(tmp_path):
    q = OfflinePlayQueue(path=str(tmp_path / "nope.json"))
    q.load()
    assert q.size() == 0
    p = tmp_path / "trunc.json"
    p.write_text('[{"client_event_id":"a","started_at":1')
    q2 = OfflinePlayQueue(path=str(p))
    q2.load()
    assert q2.size() == 0


def test_save_without_a_path_or_to_an_unwritable_dir_reports_false(tmp_path):
    assert OfflinePlayQueue().save() is False
    blocker = tmp_path / "file"
    blocker.write_text("x")
    assert OfflinePlayQueue(path=str(blocker / "q.json")).save() is False


# ---- #1252: a week of plays, compact storage, throttled writes ----

from screentinker_native.logic import offline_play_queue as opq


def test_v2_round_trip_keeps_every_field():
    q = OfflinePlayQueue()
    a = make_play(q.new_id(), 1_800_000_000, content_id="c1", content_name="ad one.mp4", ended_at=1_800_000_016, completed=True)
    b = make_play(q.new_id(), 1_800_000_016, widget_id="w9", content_name="menu", ended_at=None, completed=False)
    c = make_play("legacy-uuid-without-dot", 1_799_999_990, content_id="c1", content_name="ad one.mp4", ended_at=1_800_000_000)
    for x in (a, b, c):
        q.add(x)
    back = OfflinePlayQueue()
    back.restore(q.serialize())
    assert back.peek_batch() == [a, b, c]


def test_a_v1_backlog_from_before_the_upgrade_still_loads():
    v1 = json.dumps([play(client_event_id="old-1"), play(client_event_id="old-2", ended_at=None)])
    q = OfflinePlayQueue()
    q.restore(v1)
    assert [p["client_event_id"] for p in q.peek_batch()] == ["old-1", "old-2"]


def test_session_ids_are_unique_and_differ_between_sessions():
    a, b = OfflinePlayQueue(), OfflinePlayQueue()
    ids = {a.new_id() for _ in range(5000)} | {b.new_id() for _ in range(5000)}
    assert len(ids) == 10000


def test_a_full_week_is_small_on_disk():
    q = OfflinePlayQueue()
    names = ["ad %d.mp4" % i for i in range(40)]
    t = 1_800_000_000
    for i in range(MAX_ENTRIES):
        q.add(make_play(q.new_id(), t, content_id="c%d" % (i % 40), content_name=names[i % 40], ended_at=t + 16, completed=True))
        t += 16
    text = q.serialize()
    assert q.size() == MAX_ENTRIES and q.dropped == 0
    assert len(text) < 1_600_000, len(text)          # ~1.3M chars: fits a 5 MB localStorage quota
    back = OfflinePlayQueue()
    back.restore(text)
    assert back.size() == MAX_ENTRIES and back.peek_batch(3) == q.peek_batch(3)


def test_a_bad_v2_row_costs_that_row_not_the_backlog():
    q = OfflinePlayQueue()
    q.restore(json.dumps({"v": 2, "p": ["pre"], "s": ["c"], "r": [
        [0, "1", 0, -1, 0, 1_800_000_000, 10, 1], "junk", [9, "x", 0, -1, 0, 5, 1, 1], [0, "2", 0, -1, 0, 20, -1, 0]]}))
    got = q.peek_batch()
    assert [p["client_event_id"] for p in got] == ["pre.1", "pre.2"]
    assert got[1]["started_at"] == 1_800_000_025 and got[1]["ended_at"] is None


def test_large_backlog_writes_are_throttled_but_forced_on_shutdown(tmp_path, monkeypatch):
    monkeypatch.setattr(opq, "PERSIST_EAGER_MAX", 3)
    path = str(tmp_path / "plays.json")
    q = OfflinePlayQueue(path=path)
    for i in range(3):
        q.add(play(started_at=1_800_000_000 + i))
        assert q.save() is True                      # small queue: every add is written
    q.add(play(started_at=1_800_000_100))
    assert q.save() is False                         # past the eager size, inside the window: deferred
    assert len(json.loads(open(path).read())["r"]) == 3
    assert q.save(force=True) is True                # shutdown writes what is pending
    assert len(json.loads(open(path).read())["r"]) == 4
    if q._save_timer:
        q._save_timer.cancel()


# ---- delivery: a batch leaves the queue only on a reply that accounts for it -------------------
# Until 3.4.x flush_offline_plays cleared the batch 4 s after sending it, even when aemit returned
# False, so a send into a dying socket or a refused write lost up to 500 plays. The rules are the JS
# queue's (server/test/offline-play-delivery.test.js); these pin the Python port to them.

from screentinker_native.logic import offline_play_queue as opq  # noqa: E402


def _queue(n, start=1_800_000_000):
    q = OfflinePlayQueue()
    for i in range(n):
        q.add(play(client_event_id=q.new_id(), started_at=start + i * 15, ended_at=start + i * 15 + 15))
    return q


def _reply(batch, ids=None, **extra):
    d = {"received": len(batch["plays"]), "batch_id": batch["batch_id"],
         "ids": [p["client_event_id"] for p in batch["plays"]] if ids is None else ids}
    d.update(extra)
    return d


def test_THE_BUG_no_reply_never_clears_by_time_and_the_same_batch_goes_again():
    q = _queue(5)
    b1 = q.next_batch(0.0)
    assert b1 and len(b1["plays"]) == 5
    assert q.next_batch(4.0) is None, "nothing new while the batch awaits its reply"
    assert q.size() == 5
    assert q.wait_sec(4.0) == opq.ACK_TIMEOUT_SEC - 4.0
    b2 = q.next_batch(opq.ACK_TIMEOUT_SEC)
    assert b2["batch_id"] == b1["batch_id"] and b2["plays"] == b1["plays"]
    assert q.on_ack(_reply(b2)) is True
    assert q.size() == 0 and q.wait_sec(0.0) == -1


def test_a_late_reply_for_batch_A_cannot_clear_batch_B():
    q = _queue(600)
    a = q.next_batch(0.0)
    late_a = _reply(a)
    assert q.on_ack(_reply(q.next_batch(opq.ACK_TIMEOUT_SEC)))   # A resent and settled
    b = q.next_batch(opq.ACK_TIMEOUT_SEC + 1)
    assert len(b["plays"]) == 100
    q.on_ack(late_a)
    assert q.size() == 100, "B stays queued"
    assert q.next_batch(opq.ACK_TIMEOUT_SEC + 2) is None, "and still awaits its own reply"


def test_retry_keeps_the_rest_and_waits_for_the_timeout():
    q = _queue(5)
    b = q.next_batch(0.0)
    first_two = [p["client_event_id"] for p in b["plays"][:2]]
    assert q.on_ack(_reply(b, ids=first_two, retry=True)) is True
    assert q.size() == 3
    assert q.next_batch(1.0) is None, "no hot loop"
    again = q.next_batch(opq.ACK_TIMEOUT_SEC)
    assert again["batch_id"] == b["batch_id"] and len(again["plays"]) == 3


def test_an_older_server_counts_only_and_the_reply_owed_to_a_resend_is_swallowed():
    q = _queue(600)
    q.next_batch(0.0)
    q.next_batch(opq.ACK_TIMEOUT_SEC)                    # sent twice on this connection
    assert q.on_ack({"received": 500, "written": 500}) is True
    assert q.size() == 100
    q.next_batch(opq.ACK_TIMEOUT_SEC + 1)                # B, its send lost
    assert q.on_ack({"received": 500, "written": 0}) is False
    assert q.size() == 100
    q.connection_changed()
    assert q.on_ack({"received": 100, "written": 100}) is False, "nothing in flight on this connection"
    assert q.size() == 100


def test_after_a_reply_with_ids_a_count_only_reply_settles_nothing():
    """V-5: an older primary's count-only answer relayed late by a replica that already settled A."""
    q = _queue(1000)  # B as big as A: the received-count check cannot tell them apart
    a = q.next_batch(0.0)
    assert q.on_ack({"batch_id": a["batch_id"], "ids": [p["client_event_id"] for p in a["plays"]], "queued": True})
    q.next_batch(1.0)
    assert q.on_ack({"received": 500, "written": 500}) is False
    assert q.size() == 500
    q.connection_changed()
    q.next_batch(2.0)
    assert q.on_ack({"received": 500, "written": 500}) is True, "a new connection to an older server still settles"
    assert q.size() == 0


def test_resends_back_off_to_the_cap():
    q = _queue(1)
    t, waits = 0.0, []
    for _ in range(6):
        q.next_batch(t)
        w = q.wait_sec(t)
        waits.append(w)
        t += w
    assert waits == [30.0, 60.0, 120.0, 240.0, 300.0, 300.0]


def _lift_app_offline_methods():
    """The App methods that deliver the queue, lifted out of app.py (it imports PySide6)."""
    import ast
    import asyncio
    import logging
    import textwrap
    import time
    import types
    src_path = os.path.join(os.path.dirname(__file__), "..", "screentinker_native", "app.py")
    src = open(src_path, encoding="utf-8").read()
    cls = next(n for n in ast.parse(src).body if isinstance(n, ast.ClassDef) and n.name == "App")
    ns = {"asyncio": asyncio, "time": time, "log": logging.getLogger("t"), "make_play": make_play}
    out = {}
    for n in cls.body:
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and "offline" in n.name:
            exec(compile(textwrap.dedent(ast.get_source_segment(src, n)), "app.py", "exec"), ns)
            out[n.name] = ns[n.name]
    return out, types


def test_app_keeps_a_batch_aemit_could_not_send(monkeypatch):
    """aemit returns False (the socket was torn down mid-emit): the batch must stay queued."""
    import asyncio
    methods, types = _lift_app_offline_methods()
    sent = []

    class Link:
        connected = True

        async def aemit(self, ev, payload):
            sent.append(payload)
            return False

    async def instant(*_a, **_k):
        return None

    async def go():
        app = types.SimpleNamespace(play_queue=_queue(5), link=Link(), config=types.SimpleNamespace(device_id="d1"),
                                    loop=asyncio.get_event_loop(), _flush_in_flight=False, _offline_ready=False,
                                    _offline_flush_handle=None)
        for name, f in methods.items():
            setattr(app, name, types.MethodType(f, app))
        if hasattr(app, "_offline_link"):
            app._offline_link("registered")
        monkeypatch.setattr(asyncio, "sleep", instant)   # the old 4 s grace, without the wait
        await app.flush_offline_plays()
        monkeypatch.undo()
        h = getattr(app, "_offline_flush_handle", None)
        if h is not None:
            h.cancel()
        return app

    app = asyncio.new_event_loop().run_until_complete(go())
    assert sent and sent[0]["event"] == "play_offline"
    assert app.play_queue.size() == 5, "nothing leaves the queue without a reply"
    assert sent[0].get("batch_id"), "the batch is named so the reply can settle it"
