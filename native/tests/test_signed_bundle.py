"""Signing (trust/): an HTML bundle's page is code like a widget's. Blocking on: the checked page or nothing, never the server's own
address and never a copy kept before the server signed. Nothing signed: exactly as before."""
import types

import pytest

pytest.importorskip("PySide6.QtCore")

from screentinker_native.player import slide_cache as SC  # noqa: E402
from screentinker_native.player.engine import PlaybackEngine  # noqa: E402
from screentinker_native.player.items import BUNDLE_MIME, Item  # noqa: E402


def rig(tmp_path, signs=False, enforce=False, locked=False, old=None):
    pages = SC.SlidePageCache(str(tmp_path / "pages"))
    pages.trust = types.SimpleNamespace(signs=signs, enforce=enforce, locked=locked)
    asked = []
    e = PlaybackEngine.__new__(PlaybackEngine)
    e.config = types.SimpleNamespace(server_url="http://srv", device_id="d1")
    e.app = types.SimpleNamespace(trust=pages.trust, slide_pages=pages, fetch_bundle=lambda c, r: asked.append((c, r)))
    e.wall = None
    e.bundles = types.SimpleNamespace(get=lambda c, r: old)
    return e, pages, asked


IT = Item.parse({"content_id": "b1", "content_rev": 4, "mime_type": BUNDLE_MIME, "filename": "x.zip"})


def held(pages, key, checked):
    (open(pages.root + "/" + key.file_name, "w")).write("<html><head></head>CHECKED</html>")
    (open(pages.root + "/" + key.file_name + SC.CSP_SUFFIX, "w")).write(SC.SIGNED_MARK if checked else "")


def test_nothing_signed_is_as_before(tmp_path):
    e, _, asked = rig(tmp_path)
    d = e.item_dict(IT)
    assert d["kind"] == "web" and d["source"] == "http://srv/api/content/b1/bundle?rev=4" and asked == [("b1", 4)]
    e, _, _ = rig(tmp_path, old="<p>kept</p>")
    assert "kept" in e.item_dict(IT)["html"]


def test_blocking_shows_the_checked_page_or_nothing(tmp_path):
    e, pages, asked = rig(tmp_path, signs=True, enforce=True, old="<p>kept</p>")
    key = e.slide_key(IT)
    assert SC.server_render_url("http://srv", "d1", key) == "http://srv/api/content/b1/bundle?device=d1&rev=4"
    assert e.item_dict(IT) is None and e.page_waiting(IT) and not asked
    held(pages, key, checked=False)
    assert e.item_dict(IT) is None and e.page_waiting(IT)
    held(pages, key, checked=True)
    d = e.item_dict(IT)
    assert d["kind"] == "html" and "CHECKED" in d["html"] and not e.page_waiting(IT)


def test_signed_but_not_blocking_still_plays_what_it_has(tmp_path):
    e, _, _ = rig(tmp_path, signs=True, old="<p>kept</p>")
    assert "kept" in e.item_dict(IT)["html"] and not e.page_waiting(IT)
