"""#969: a slide's page, fonts and media held on disk and answered from there (player/slide_cache.py).

The fetch tests run against a real local aiohttp server: the page, a font with an ETag, and the
server going away."""
import asyncio
import os

import aiohttp
import pytest
from aiohttp import web

from screentinker_native.player import slide_cache as SC

PAGE = """<!doctype html><html><head><style>
@font-face{font-family:'Inter';src:url('/fonts/inter-latin.woff2') format('woff2')}
@font-face{font-family:'Mine';src:url(/fonts/u/My%20Font.ttf)}
@font-face{font-family:'Bad';src:url('/fonts/../etc/passwd')}
</style></head><body><img src="/uploads/content/abc.png" data-st-cid="c1"></body></html>"""


def slide(wid="w1", rev=7, media=None, **kw):
    a = {"widget_id": wid, "widget_rev": rev, "widget_type": "slide", "widget_media": media or []}
    a.update(kw)
    return a


# ---------------------------------------------------------------------------------------------- media
def test_media_entries_takes_only_stored_files_once():
    items = [
        slide(media=[
            {"content_id": "c1", "filepath": "abc.png", "content_rev": 5, "mime_type": "image/png"},
            {"content_id": "c2", "filepath": "clip.mp4", "content_rev": "9"},
            {"content_id": "c3", "filepath": "x.jpg", "remote_url": "https://example.com/x.jpg"},
            {"content_id": "c4", "filepath": None},
            {"content_id": "c5", "filepath": "../secret.png"},
            {"content_id": "c6", "filepath": "a\\b.png"},
            "junk",
        ]),
        slide("w2", media=[{"content_id": "c1", "filepath": "abc.png", "content_rev": 5}]),
        {"content_id": "plain", "filepath": "plain.mp4"},            # not a slide: no widget_media
    ]
    got = SC.media_entries(items)
    assert sorted(got) == ["abc.png", "clip.mp4"]
    assert got["abc.png"] == SC.MediaEntry("c1", "abc.png", 5, "image/png")
    assert got["clip.mp4"].rev == 9 and got["clip.mp4"].mime == "video/mp4"   # from the extension


def test_is_slide():
    assert SC.is_slide(slide())
    assert SC.is_slide({"widget_id": "w", "widget_media": []})              # no widget_type sent
    assert not SC.is_slide({"widget_id": "w", "widget_type": "clock"})
    assert not SC.is_slide({"widget_type": "slide"})                        # no widget id
    assert not SC.is_slide(None)


def test_urls():
    k = SC.PageKey("w1", 7, True)
    assert SC.local_url(k) == "st-slide://slide/api/widgets/w1/render?rev=7&transparent=1"
    assert SC.server_render_url("http://s:3001/", "dev 1", k) == \
        "http://s:3001/api/widgets/w1/render?device=dev%201&rev=7&transparent=1"
    assert SC.server_render_url("http://s", "", SC.PageKey("w1", 3)) == "http://s/api/widgets/w1/render?d=&rev=3"


def test_font_paths():
    assert SC.font_paths(PAGE) == ["/fonts/inter-latin.woff2", "/fonts/u/My%20Font.ttf"]
    assert SC.font_paths("") == []


# ---------------------------------------------------------------------------------------------- server
class FakeServer:
    def __init__(self):
        self.hits = []
        self.font_status = 200

    async def render(self, req):
        self.hits.append(("page", req.match_info["wid"], dict(req.query)))
        if req.match_info["wid"] == "missing":
            return web.Response(status=404, text="no")
        return web.Response(text=PAGE, content_type="text/html")

    async def font(self, req):
        self.hits.append(("font", req.path, req.headers.get("If-None-Match")))
        if self.font_status != 200:
            return web.Response(status=self.font_status)
        if req.headers.get("If-None-Match") == '"v1"':
            return web.Response(status=304)
        return web.Response(body=b"FONTDATA:" + req.path.encode(), content_type="font/woff2", headers={"ETag": '"v1"'})


async def _with_server(fn):
    fs = FakeServer()
    app = web.Application()
    app.router.add_get("/api/widgets/{wid}/render", fs.render)
    app.router.add_get("/fonts/{tail:.*}", fs.font)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    try:
        async with aiohttp.ClientSession() as s:
            return await fn(fs, s, "http://127.0.0.1:%d" % port)
    finally:
        await runner.cleanup()


def test_fetch_stores_page_and_fonts_then_revalidates(tmp_path):
    pages = SC.SlidePageCache(str(tmp_path))
    key = SC.PageKey("w1", 7)

    async def go(fs, s, server):
        assert not pages.is_ready(key)
        assert await pages.fetch(s, server, "dev1", key)
        assert pages.is_ready(key)
        assert fs.hits[0] == ("page", "w1", {"device": "dev1", "rev": "7"})
        fonts = [h for h in fs.hits if h[0] == "font"]
        # aiohttp decodes the request path; the stored name is the raw path the page wrote.
        assert [h[1] for h in fonts] == ["/fonts/inter-latin.woff2", "/fonts/u/My Font.ttf"]
        assert open(pages.font_file("/fonts/inter-latin.woff2"), "rb").read() == b"FONTDATA:/fonts/inter-latin.woff2"
        assert pages.font_mime("/fonts/inter-latin.woff2") == "font/woff2"
        # Held: a second sweep does not fetch the page again.
        fs.hits.clear()
        assert await pages.fetch(s, server, "dev1", key)
        assert fs.hits == []
        # A font revalidates by ETag (304 keeps the stored copy).
        assert await pages.fetch_font(s, server, "/fonts/inter-latin.woff2")
        assert fs.hits[-1] == ("font", "/fonts/inter-latin.woff2", '"v1"')
        assert pages.font_file("/fonts/inter-latin.woff2")
    asyncio.run(_with_server(go))


def test_fetch_refuses_errors_and_bad_ids(tmp_path):
    pages = SC.SlidePageCache(str(tmp_path))

    async def go(fs, s, server):
        assert not await pages.fetch(s, server, "", SC.PageKey("missing", 1))
        assert not await pages.fetch(s, server, "", SC.PageKey("../x", 1))
        assert not pages.page_file(SC.PageKey("missing", 1))
        # A font the server cannot give: the page is held but not ready.
        fs.font_status = 500
        assert await pages.fetch(s, server, "", SC.PageKey("w2", 1))
        assert pages.page_file(SC.PageKey("w2", 1)) and not pages.is_ready(SC.PageKey("w2", 1))
        # The next sweep fills the font in without fetching the page again.
        fs.font_status = 200
        fs.hits.clear()
        assert await pages.fetch(s, server, "", SC.PageKey("w2", 1))
        assert pages.is_ready(SC.PageKey("w2", 1))
        assert not [h for h in fs.hits if h[0] == "page"]
    asyncio.run(_with_server(go))


def test_fetch_with_the_server_gone_keeps_what_is_held(tmp_path):
    pages = SC.SlidePageCache(str(tmp_path))
    key = SC.PageKey("w1", 7)

    async def warm(fs, s, server):
        assert await pages.fetch(s, server, "", key)
        return server
    server = asyncio.run(_with_server(warm))

    async def gone():
        async with aiohttp.ClientSession() as s:
            assert await pages.fetch(s, server, "", key)                      # held: no request at all
            assert await pages.fetch_font(s, server, "/fonts/inter-latin.woff2")   # kept on failure
            assert not await pages.fetch(s, server, "", SC.PageKey("w9", 1))
    asyncio.run(gone())
    assert pages.is_ready(key)


def _write(pages, key, html=PAGE):
    with open(os.path.join(pages.root, key.file_name), "w", encoding="utf-8") as f:
        f.write(html)
    for fp in SC.font_paths(html):
        name = os.path.join(pages.font_dir, SC._font_name(fp))
        open(name, "wb").write(b"F")
        open(name + ".meta", "w").write("font/woff2\n\"e\"")


def test_prune_keeps_listed_pages_and_their_fonts(tmp_path):
    pages = SC.SlidePageCache(str(tmp_path))
    old, new = SC.PageKey("w1", 6), SC.PageKey("w1", 7)
    _write(pages, old, "<style>@font-face{src:url(/fonts/old.woff2)}</style>")
    _write(pages, new)
    open(os.path.join(pages.root, "stray.html.tmp"), "w").write("x")
    pages.prune({new})
    assert pages.is_ready(new)
    assert not pages.page_file(old)
    assert not pages.font_file("/fonts/old.woff2")
    assert not os.path.exists(os.path.join(pages.root, "stray.html.tmp"))
    assert pages.wipe() > 0
    assert not pages.page_file(new) and os.listdir(pages.font_dir) == []


# ---------------------------------------------------------------------------------------------- resolve
def _resolver(tmp_path, held_media=True):
    pages = SC.SlidePageCache(str(tmp_path / "pages"))
    _write(pages, SC.PageKey("w1", 7, True))
    media_path = str(tmp_path / "c1.png")
    open(media_path, "wb").write(b"PNG")
    index = SC.media_entries([slide(media=[{"content_id": "c1", "filepath": "my photo.png", "content_rev": 5}])])

    def media_file(e):
        return media_path if held_media and e.content_id == "c1" else None
    return lambda url, server="http://srv:3001": SC.resolve(url, server, "dev1", pages, index, media_file), pages


def test_resolve_serves_what_is_held(tmp_path):
    r, pages = _resolver(tmp_path)
    kind, path, mime = r("st-slide://slide/api/widgets/w1/render?rev=7&transparent=1")
    assert kind == "file" and path == pages.page_file(SC.PageKey("w1", 7, True)) and mime.startswith("text/html")
    assert r("st-slide://slide/fonts/u/My%20Font.ttf")[:1] == ("file",)
    assert r("st-slide://slide/fonts/u/My%20Font.ttf")[2] == "font/woff2"
    assert r("st-slide://slide/uploads/content/my%20photo.png") == ("file", str(tmp_path / "c1.png"), "image/png")


def test_resolve_sends_the_rest_to_the_server(tmp_path):
    r, _ = _resolver(tmp_path, held_media=False)
    # Listed but not downloaded yet: streamed from the server, as before.
    assert r("st-slide://slide/uploads/content/my%20photo.png") == \
        ("redirect", "http://srv:3001/uploads/content/my%20photo.png")
    # Not listed at all, an unknown font, another rev of the page, anything else.
    assert r("st-slide://slide/uploads/content/other.png") == ("redirect", "http://srv:3001/uploads/content/other.png")
    assert r("st-slide://slide/fonts/nope.woff2") == ("redirect", "http://srv:3001/fonts/nope.woff2")
    assert r("st-slide://slide/api/widgets/w1/render?rev=8") == \
        ("redirect", "http://srv:3001/api/widgets/w1/render?device=dev1&rev=8")
    assert r("st-slide://slide/favicon.ico") == ("redirect", "http://srv:3001/favicon.ico")


def test_resolve_refuses_what_is_not_ours(tmp_path):
    r, _ = _resolver(tmp_path)
    assert r("http://srv:3001/uploads/content/my%20photo.png")[0] == "fail"
    assert r("st-slide://other/uploads/content/my%20photo.png")[0] == "fail"
    assert r("st-slide://slide/uploads/content/../../etc/passwd")[0] == "fail"
    assert r("st-slide://slide/api/widgets/w1/render?rev=x")[0] == "fail"
    # No server configured (unpaired): nothing to redirect to.
    assert r("st-slide://slide/uploads/content/other.png", server="")[0] == "fail"
