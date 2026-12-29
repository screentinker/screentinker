"""What the player asks its own server for."""
import aiohttp


def no_downgrade():
    """An https:// server stays https://. Plain http is only ever what somebody typed, never where a redirect led."""
    async def on_redirect(_session, _ctx, p):
        to = p.response.headers.get("Location") or ""
        if p.url.scheme in ("https", "wss") and to.lower().startswith(("http:", "ws:")):
            raise aiohttp.ClientError("refused: %s redirects to an address without SSL" % p.url.host)
    t = aiohttp.TraceConfig()
    t.on_request_redirect.append(on_redirect)
    return t
