"""Proof of play when something cuts into an item or covers the screen.

An item that left the screen early was always closed with completed=True: an emergency alert cutting
in mid-ad, and a full-screen trigger overlay (which also let the ad underneath run on and logged
nothing for itself). Now an interrupt closes the item as cut short, at the moment it happened; a cover
stops the loop under it and logs nothing there; and when the cover lifts the loop carries on with a
play row of its own. The trigger overlay logs each item it shows as a 'trigger' row."""
import pytest

QtCore = pytest.importorskip("PySide6.QtCore")

from screentinker_native.logic.offline_play_queue import OfflinePlayQueue, make_play  # noqa: E402


@pytest.fixture(scope="module")
def qapp():
    app = QtCore.QCoreApplication.instance() or QtCore.QCoreApplication([])
    yield app


def _w(i, dur=5):
    return {"id": i, "widget_id": "w%d" % i, "mime_type": "text/html", "filename": "W%d" % i, "duration_sec": dur}


def _alert(i=9):
    return {"id": i, "widget_id": "cap%d" % i, "widget_type": "cap_alert", "mime_type": "text/html",
            "filename": "Alert", "duration_sec": 30, "interrupt": True}


def _controller(log):
    from screentinker_native.player.controller import PlaylistController

    def on_log(event, item, completed, at_ms=None):
        log.append((event, item.widget_id, completed) + ((at_ms,) if at_ms is not None else ()))
    return PlaylistController(on_item_changed=lambda it: None, on_playlist_empty=lambda: None, on_play_log=on_log)


def test_a_cover_from_before_the_item_started_ends_it_no_earlier_than_its_start(qapp):
    # The loop advanced while the cover command was in flight: the cover's moment is older than the
    # item now on screen. Its play_end must not land before its play_start (review on #1278).
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    started = c.item_started_at
    assert c.begin_cover("local", at_ms=started - 60000) is True
    assert log[-1] == ("play_end", "w1", False, started)


def test_a_natural_advance_still_closes_the_item_as_completed(qapp):
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    c.next()
    assert log == [("play_start", "w1", False), ("play_end", "w1", True), ("play_start", "w2", False)]


def test_THE_BUG_an_emergency_alert_closes_the_item_it_cuts_into_as_cut_short(qapp):
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    c.update_playlist([_w(1), _w(2), _alert()])
    assert ("play_end", "w1", False) in log, log
    assert log[-1] == ("play_start", "cap9", False)


def test_a_cover_cuts_the_item_short_at_its_moment_and_stops_the_loop(qapp):
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    at = c.item_started_at + 500
    assert c.begin_cover("local", at_ms=at) is True
    assert log[-1] == ("play_end", "w1", False, at)
    assert c.covered and not c._advance.isActive()
    n = len(log)
    c.next()                                     # an advance under the cover does nothing
    c.on_video_complete()
    assert len(log) == n and c.current_item.widget_id == "w1"


def test_uncovering_moves_on_to_the_next_item_with_a_row_of_its_own(qapp):
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    c.begin_cover("local")
    assert c.end_cover("local") is True
    assert log[-1] == ("play_start", "w2", False)
    assert not c.covered and c._advance.isActive()


def test_replay_shows_the_covered_item_again_as_a_new_play(qapp):
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    c.begin_cover("local")
    c.end_cover("local", after="replay")
    assert log[-2:] == [("play_end", "w1", False), ("play_start", "w1", False)]


def test_two_owners_the_screen_is_uncovered_when_the_last_leaves(qapp):
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    assert c.begin_cover("local") is True
    assert c.begin_cover("trigger") is False     # already covered: nothing closed twice
    assert [e for e in log if e[0] == "play_end"] == [("play_end", "w1", False)]
    assert c.end_cover("trigger") is False and c.covered
    assert c.end_cover("local") is True and not c.covered
    assert c.end_cover("local") is False         # a second end is a no-op


def test_an_alert_raised_under_a_cover_is_shown_not_skipped_when_it_lifts(qapp):
    log = []
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    c.begin_cover("local")
    c.update_playlist([_w(1), _w(2), _alert()])
    assert not any(e[0] == "play_start" and e[1] == "cap9" for e in log), "nothing is logged under a cover"
    c.end_cover("local")
    assert log[-1] == ("play_start", "cap9", False)


def test_the_offline_queue_carries_an_overlay_play_and_keeps_the_plain_shape(tmp_path):
    plain = make_play("a", 100, content_id="c", ended_at=110, completed=True)
    assert set(plain) == {"client_event_id", "content_id", "widget_id", "content_name", "started_at", "ended_at", "completed"}
    ov = make_play("b", 110, content_name="Price card", ended_at=116, completed=True,
                   trigger_type="cover", overlay_id="5012345678900", overlay_name="Price card")
    assert ov["trigger_type"] == "cover" and ov["overlay_id"] == "5012345678900"
    assert "trigger_type" not in make_play("c", 1, trigger_type="bogus")
    q = OfflinePlayQueue(path=str(tmp_path / "q.json"))
    q.add(plain)
    q.add(ov)
    q.save()
    r = OfflinePlayQueue(path=str(tmp_path / "q.json"))
    r.load()
    assert r.peek_batch() == [plain, ov]


def test_ago_ms_is_bounded():
    from screentinker_native.app import MAX_AGO_MS, _ago_ms
    assert _ago_ms(None) == 0
    assert _ago_ms(9000, now_ms=10000) == 1000
    assert _ago_ms(11000, now_ms=10000) == 0
    assert _ago_ms(1, now_ms=10 ** 12) == MAX_AGO_MS


# ---------------------------------------------------------------------------- the trigger overlay
class _Stage:
    def __init__(self):
        self.props = {}

        class _Sig:
            def emit(self, *a):
                pass
        self.showItem = _Sig()
        self.clearSurface = _Sig()

    def set(self, k, v):
        self.props[k] = v


class _Cache:
    def is_usable(self, cid):
        return True


class _Bundles:
    def __init__(self):
        self.have = set()

    def get(self, cid, rev):
        return "<html>" if cid in self.have else None


class _Engine:
    def __init__(self, controller):
        self.controller = controller
        self.bundles = _Bundles()
        self.n = 0

    def item_dict(self, it, fit="contain", loop=True):
        return {"kind": "image"}

    def _new_token(self, surface, it):
        self.n += 1
        return "t%d" % self.n


class _App:
    def __init__(self, controller):
        self.stage = _Stage()
        self.cache = _Cache()
        self.engine = _Engine(controller)
        self.rows = []
        self.fetched = []

    def log_remote(self, *a, **k):
        pass

    def overlay_play(self, event, trigger_type, name, **k):
        self.rows.append((event, trigger_type, name, k.get("overlay_id"), k.get("overlay_name"),
                          k.get("content_id"), k.get("completed", True)))

    def restore_mute(self):
        pass

    def triggers_once_finished(self):
        self.overlay.hide()

    def triggers_hide_now(self):
        self.overlay.hide()

    def fetch_bundle(self, cid, rev):
        self.fetched.append((cid, rev))


def _trigger(mode="once", cap=0, items=None):
    return {"id": "trg-1", "name": "Price check", "mode": mode, "max_duration_sec": cap,
            "items": items or [{"id": 1, "content_id": "card", "filename": "card.png", "mime_type": "image/png",
                                "duration_sec": 6}]}


def _overlay(qapp, log):
    from screentinker_native.ui.extras import TriggerOverlay
    c = _controller(log)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    app = _App(c)
    app.overlay = TriggerOverlay(app)
    return c, app


def test_a_trigger_cuts_the_ad_short_and_logs_its_item_as_a_trigger_row(qapp):
    log = []
    c, app = _overlay(qapp, log)
    app.overlay.show(_trigger())
    assert ("play_end", "w1", False) in log, "the ad under the overlay is cut short"
    assert c.covered
    assert app.rows == [("play_start", "trigger", "card.png", "trg-1", "Price check", "card", True)]
    app.overlay._once_done()                      # played through once, not capped
    assert app.rows[-1] == ("play_end", "trigger", "card.png", "trg-1", "Price check", "card", True)
    for _ in range(5):
        qapp.processEvents()
    QtCore.QThread.msleep(5)
    qapp.processEvents()
    assert not c.covered and log[-1] == ("play_start", "w2", False), "the loop moves on when it clears"


def test_a_capped_or_cleared_trigger_item_is_not_completed(qapp):
    log = []
    c, app = _overlay(qapp, log)
    app.overlay.show(_trigger(cap=2))             # 2 s cap on a 6 s item
    app.overlay._once_done()
    assert app.rows[-1][0] == "play_end" and app.rows[-1][-1] is False
    app.overlay.show(_trigger(mode="until_cleared"))
    app.overlay.hide()                            # cleared
    assert app.rows[-1][0] == "play_end" and app.rows[-1][-1] is False


def _two_items():
    return [{"id": i, "content_id": "c%d" % i, "filename": "c%d.png" % i, "mime_type": "image/png", "duration_sec": 6}
            for i in (1, 2)]


@pytest.mark.parametrize("last_completed", [True, False])
def test_a_once_trigger_ends_with_its_last_item_and_never_starts_the_first_again(qapp, last_completed):
    # The items finish before once_timer (an item shorter than its duration_sec, or one that failed):
    # wrapping used to start item 0 again and then close it as completed (review on #1278).
    log = []
    c, app = _overlay(qapp, log)
    app.overlay.show(_trigger(items=_two_items()))
    app.overlay.next()                            # item 1 ended: item 2
    app.overlay.next(completed=last_completed)    # item 2 ended (or failed) before once_timer
    starts = [r for r in app.rows if r[0] == "play_start"]
    assert [r[2] for r in starts] == ["c1.png", "c2.png"], app.rows
    assert app.rows[-1] == ("play_end", "trigger", "c2.png", "trg-1", "Price check", "c2", last_completed)
    assert app.overlay.trigger is None and not app.overlay.once_timer.isActive()


def test_an_until_cleared_trigger_still_wraps(qapp):
    log = []
    c, app = _overlay(qapp, log)
    app.overlay.show(_trigger(mode="until_cleared", items=_two_items()))
    app.overlay.next()
    app.overlay.next()
    assert [r[2] for r in app.rows if r[0] == "play_start"] == ["c1.png", "c2.png", "c1.png"]
    app.overlay.hide()


def test_a_bundle_is_fetched_once_at_a_time_and_a_failure_is_not_retried_at_once(qapp):
    import asyncio
    import socket
    import types
    from screentinker_native.app import App
    with socket.socket() as sk:                   # a port nothing listens on: the fetch fails at once
        sk.bind(("127.0.0.1", 0))
        port = sk.getsockname()[1]
    sent = []

    class _A:
        BUNDLE_RETRY_SEC = App.BUNDLE_RETRY_SEC
        config = types.SimpleNamespace(server_url="http://127.0.0.1:%d" % port)

        def on_net(self, coro):
            sent.append(coro)
            return object()
    a = _A()
    fetch = App.fetch_bundle.__get__(a)
    fetch("b1", 3)
    fetch("b1", 3)                                # a payload while the first is in flight
    fetch("b1", 4)                                # another revision is another bundle
    assert len(sent) == 2
    for co in sent:
        asyncio.run(co)
    assert a._bundle_fetching == set()
    fetch("b1", 3)
    assert len(sent) == 2, "a failed bundle waits BUNDLE_RETRY_SEC before another try"
    a._bundle_failed[("b1", 3)] -= App.BUNDLE_RETRY_SEC + 1
    fetch("b1", 3)
    assert len(sent) == 3
    sent[-1].close()


def test_a_bundle_fetch_with_no_network_loop_does_not_stay_busy(qapp):
    from screentinker_native.app import App

    class _A:
        BUNDLE_RETRY_SEC = App.BUNDLE_RETRY_SEC

        def on_net(self, coro):
            coro.close()
            return None
    a = _A()
    App.fetch_bundle.__get__(a)("b1", 3)
    assert a._bundle_fetching == set()


def test_a_higher_priority_trigger_closes_the_first_ones_item_and_keeps_the_cover(qapp):
    log = []
    c, app = _overlay(qapp, log)
    app.overlay.show(_trigger(mode="until_cleared"))
    other = dict(_trigger(), id="trg-2", name="Alarm")
    app.overlay.show(other)
    assert app.rows[-2] == ("play_end", "trigger", "card.png", "trg-1", "Price check", "card", False)
    assert app.rows[-1][:5] == ("play_start", "trigger", "card.png", "trg-2", "Alarm")
    assert [e for e in log if e[0] == "play_end"] == [("play_end", "w1", False)], "the ad is closed once"


def test_prepare_fetches_each_trigger_bundle_page_before_the_first_fire(qapp):
    log = []
    c, app = _overlay(qapp, log)
    app.engine.bundles.have.add("cached")
    bundle = {"id": 2, "content_id": "pc", "filename": "card.zip",
              "mime_type": "application/vnd.screentinker.bundle+zip", "content_rev": 3}
    cached = dict(bundle, content_id="cached")
    app.overlay.prepare([_trigger(items=[bundle, cached, {"id": 3, "content_id": "img", "mime_type": "image/png"}]),
                         "junk", {"items": ["junk"]}])
    assert app.fetched == [("pc", 3)]


def test_the_compact_file_keeps_an_overlay_play_and_ordinary_rows_keep_eight_fields(tmp_path):
    q = OfflinePlayQueue(path=str(tmp_path / "q.json"))
    plain = make_play(q.new_id(), 100, content_id="c", ended_at=110, completed=True)
    ov = make_play(q.new_id(), 110, content_name="Price card", ended_at=116, completed=True,
                   trigger_type="cover", overlay_id="5012345678900", overlay_name="Price card")
    q.add(plain)
    q.add(ov)
    text = q.serialize()
    import json
    rows = json.loads(text)["r"]
    assert [len(r) for r in rows] == [8, 11]
    r = OfflinePlayQueue()
    r.restore(text)
    assert r.peek_batch() == [plain, ov]

# ---- The next item is made ready behind a cover, so it shows the moment the cover goes ----------------
# Without this, a screen on the default preload stage ("standard" = nothing ahead) only starts loading the
# next clip when the cover ends, and the covered ad stays on screen for the cold load (1-2 s on a Celeron).

def test_the_controller_tells_the_engine_once_when_the_screen_becomes_covered(qapp):
    calls = []
    c = _controller([])
    c.on_covered = lambda: calls.append(1)
    c.update_playlist([_w(1), _w(2)])
    c.start()
    c.begin_cover("local")
    c.begin_cover("trigger")                     # already covered: not again
    assert calls == [1]


def _slide(i):
    return {"id": i, "widget_id": "s%d" % i, "widget_type": "slide", "mime_type": "text/html",
            "filename": "S%d" % i, "duration_sec": 15}


def _cover_engine(tmp_path):
    from test_kiosk_session import _engine
    e, app = _engine(tmp_path)
    e.on_payload({"assignments": [_slide(1), _slide(2)]})   # no preload stage = "standard"
    return e, app


def _prepared(app):
    return [c[1] for c in app.stage.prepareItem.calls if c[1]]


def test_a_cover_prepares_the_next_item_even_on_the_standard_stage(qapp, tmp_path):
    e, app = _cover_engine(tmp_path)
    e._preload_next()                            # the ordinary timer: standard prepares nothing
    assert _prepared(app) == []
    e.controller.begin_cover("local")
    qapp.processEvents()
    got = _prepared(app)
    assert got and got[-1].get("prepared") is True and "s2" in str(got[-1].get("source", "")), got


def test_a_payload_that_drops_prepared_items_keeps_the_next_one_ready_behind_a_cover(qapp, tmp_path):
    e, app = _cover_engine(tmp_path)
    e.controller.begin_cover("local")
    qapp.processEvents()
    n = len(_prepared(app))
    e.on_payload({"assignments": [_slide(1), _slide(2)]})
    qapp.processEvents()
    assert len(_prepared(app)) > n
