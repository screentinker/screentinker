# Live TV, IPTV, camera feeds and HDMI input

Play a **live stream on a screen**: an IPTV/TV channel over HLS, or an `rtsp://` / `rtsps://`
camera/NVR on an Android or native Raspberry Pi / Windows / Mac player. A live stream is an ordinary playlist item, so it schedules, sits in a zone, and
takes a dwell time like any other content.

> **This is the opposite of live *view*.** [`live-video.md`](live-video.md) is the *dashboard
> watching a screen* (go2rtc + WebRTC). This page is a *screen playing a live source*. They share
> nothing but the word "live".

**The server never touches the stream.** ScreenTinker validates the URL's shape and hands it to the
player; the player opens it directly. So:

- The URL can be a **LAN address** (`http://10.0.0.9/live.m3u8`, `rtsp://192.168.1.20:554/stream`) that
  the server itself could never reach.
- A 5 Mbps channel on 40 screens is 40 screens pulling from your source, **not** 40 streams through
  ScreenTinker's WAN link.
- Nothing is uploaded, transcoded, or cached server-side. If the source is down, the item skips on the
  player; the rest of the playlist keeps going.

## Two transports

| | HLS (`video/hls`) | RTSP (`video/rtsp`) |
|---|---|---|
| **URL** | an `http(s)` `.m3u8` | an `rtsp://` or `rtsps://` URL (credentials in the URL allowed, [never shown back](#camera-passwords)) |
| **Plays on** | web player, BrightSign / webOS, Tizen, native Android | native **Android** (ExoPlayer, forced over TCP) and the native **Raspberry Pi / Windows / Mac** player (Qt + FFmpeg) |
| **e-ink** | skipped (single-zone e-ink cannot play video) | skipped |
| **Latency** | a few seconds (HLS segments) | sub-second |
| **Fan-out** | one source feeds many screens | a camera caps its own sessions; does **not** fan out |
| **Extra infra** | none | none |

Which to use: **HLS** for a TV/IPTV channel and for anything that must reach non-Android screens or
many screens at once; **RTSP** for a camera/NVR shown on an Android or native Pi/Windows/Mac screen where you want the
lowest latency. If you have a camera but need it on many screens or on browser/TV players, bridge it to HLS
(see [Fan-out](#fan-out-many-screens-off-one-camera) below).

## Adding a live stream

1. **Content library → Add content → Live stream.** Paste the URL:
   - HLS: `https://…/channel.m3u8`
   - RTSP: `rtsp://user:pass@10.0.0.5/stream`
   - RTSPS (RTSP over TLS): `rtsps://user:pass@10.0.0.5:7441/stream`

   ScreenTinker classifies it automatically: an `http(s)` `.m3u8` becomes `video/hls`, an `rtsp://`
   or `rtsps://` URL becomes `video/rtsp`. Give it a channel name (optional) and add it. It appears in the library's
   **Live** filter.
2. **Add it to a playlist** like any other item.
3. **Set the dwell** (the item's duration):
   - **0** = stay on this stream until something else takes over (the next schedule window, a trigger,
     or a manual skip). Use this for a screen that is *just* the channel or camera.
   - **N seconds** = show the live stream for N seconds, then rotate to the next item. Use this to mix
     a channel into a rotation. (Default dwell for a live item is 300s.)
4. **Publish the playlist.** Like every playlist change, a live item does not reach devices until you
   Publish.

A live stream works **full screen or inside a single zone** of a multi-zone layout, so you can put a
channel in one quadrant and normal content in the others.

## What reaches which screen

Live items are **capability-gated**, so a player only ever receives a stream it can actually open:

- `video/hls` is sent only to a player that declares `playback.hls` (web, BrightSign / webOS, Tizen,
  native Android).
- `video/rtsp` is sent only to a player that declares `playback.rtsp` (native Android and the native
  Pi / Windows / Mac player), and an `rtsps://` item only to one that also declares `playback.rtsps`
  (those players from 3.0.2). A 3.0.1 player would open an `rtsps://` URL as plain RTSP, so it never
  gets one.
- A player that declares neither (an old build, e-ink) simply never receives the item and shows the
  rest of the playlist. Nothing errors, nothing goes black.

This gating happens server-side in the device socket, per transport, so the same playlist can contain
an RTSP camera and still play correctly on a Tizen TV in the same workspace (that TV just skips the
RTSP item).

## RTSPS (RTSP over TLS)

`rtsps://` encrypts the camera connection, picture and login included. UniFi Protect's share links are
`rtsps://…:7441/…` by default; most other cameras offer RTSPS as an option. Without a port in the URL,
the player uses RTSPS's standard 322.

**The camera's certificate is checked** (the screen's trusted authorities, plus the host name in the
URL), exactly as a browser checks a website. A camera that fails the check is refused before it is
sent the username and password, and the screen retries it with the usual backoff.

UniFi share links end in `?enableSrtp`. Keep it as UniFi gives it. With it, the camera also
encrypts the RTP inside the TLS connection (SRTP). The native player plays that as it is, and the
Android player leaves the parameter out when connecting, because Android's media engine has no
SRTP and the TLS connection already encrypts the stream.

Many cameras ship a **self-signed** certificate (UniFi Protect included), which no screen can verify.
For those, tick **Camera uses a self-signed certificate** when you add the stream (or in the item's
Edit dialog). The stream is still encrypted; the screen only stops checking who answers, for that
camera alone. Leave it off for a camera with a proper certificate. Changing it reconnects a screen
that is showing the stream.

On the native Pi / Windows / Mac player, Qt is never given the `rtsps://` URL, because FFmpeg (Qt's
video engine) does not verify TLS certificates and can't be told to. The player makes the TLS
connection itself, checks the certificate on it, and relays that same connection to Qt as plain RTSP
on 127.0.0.1. The video always travels over TCP inside the encrypted connection: a request from Qt for
RTP over UDP, which would carry the picture outside it, is turned down by the relay, and Qt then asks
for TCP.

## Camera passwords and share tokens

Only the screens that play a stream ever receive its password. Everywhere else (the content library,
the playlist editor, device pages, the API, MCP, the Manager app, `/view` links) the URL
comes back as `rtsp://user:********@camera/…`: the username stays visible so you can tell which camera
account an item uses.

Some systems put the secret in the path instead. A UniFi Protect share link,
`rtsps://192.168.1.10:7441/Ab12Cd34Ef56Gh78?enableSrtp`, has no password: the token
`Ab12Cd34Ef56Gh78` opens the stream on its own. A path segment that looks like such a token (16 or more
letters and digits, mixed case) is masked the same way, `rtsps://192.168.1.10:7441/********?enableSrtp`,
and a stream added without a name is named after the host rather than the token. Ordinary camera paths
(`Streaming/Channels/101`, `h264Preview_01_main`, `cam/realmonitor`) are shown as they are.

To keep the saved password or token when you edit an item, leave the stars as they are. To change it,
type the new one, or paste the whole new link. Changing the camera's address, port or `rtsp`/`rtsps`
while the stars are in place is refused: type the password or paste the link again for the new
address. That stops anyone with edit access from pointing the stream at a host of their own to collect
the secret from a screen.

Data exports (Settings → Data & privacy, and the organization export) are the exception: they are
backups, so they keep the full URL and an import restores working cameras. Store export files
accordingly.

## Fisheye (360°) cameras: a normal view you can move

A 360° camera (UniFi's AI 360 and the like) sends one round fisheye picture. Tick **Fisheye camera:
show a normal view** in the camera's Edit dialog and the screen shows a flat, upright view cut out of
that circle instead: "digital PTZ". Nothing moves on the camera, and every screen can point its own
way.

- **Pan** turns the view around the camera, **tilt** goes from straight down out to the horizon (or,
  for a wall camera, up and down), and **zoom** is the field of view (20°–120°).
- **The picture is always upright.** "Up" comes from **how the camera is mounted**: looking down
  (ceiling, or high on a wall pointing down), looking up (floor or desk), or facing out (flat on a
  wall). Tilt stops at the edge of the lens, so the view can never swing over the top and flip.
  **Lens** settings (the lens angle, 180° by default, and a one-time **straighten** for a camera
  mounted a little crooked) are under the Lens heading.
- **Steer it live.** In the Edit dialog, pick a screen under **Steer live on a screen**: moving the
  sliders moves the view on that screen at once, so you point the camera by watching the real screen.
  **Saved view** puts it back. **Save Changes** stores the view, and every screen showing the camera
  moves to it straight away, without a republish.
- **Touch** (off unless you tick **Let people move it by touch on the screen**): drag to pan and tilt,
  pinch to zoom, double-tap for the saved view. In a layout, only the zone under the finger moves.
- The view fills the screen or zone it is in: zoom is the width of the view, and the height follows
  the shape of the screen.

It works full screen and in layout zones, on the Android player and the native Pi / Windows / Mac
player (`playback.fisheye`). Other players show the round picture as it comes. The `camera_view`
command steers it from the API too: `{"content_id": "…", "pan": 30, "tilt": 50, "zoom": 70}`, or
`{"content_id": "…", "reset": true}`; a screen that is offline is told so rather than sent a stale
view later.

## When a camera is down

A stream that fails skips to the next item. When it is the **only** item that can play, the screen
retries it after 2, 4, 8 and 15 seconds, then every 30 seconds, so a camera that comes back is picked
up within half a minute without being hammered while it is away. Editing the stream's URL reconnects a
screen showing it at once.

## Fan-out: many screens off one camera

An RTSP camera limits its own concurrent sessions, and RTSP plays only on the Android and native
players. For **many screens off one camera**, or for **browser and TV players**, run an on-site **RTSP-to-HLS bridge** and point a
`video/hls` item at its HLS output. ScreenTinker does not run this for you and still never fetches the
stream — the bridge is yours, on your LAN.

[go2rtc](https://github.com/AlexxIT/go2rtc) is a good fit (it is the same sidecar used for live
*view*, but here it is a standalone bridge you run yourself). A minimal bridge config:

```yaml
# go2rtc.yaml — pulls one RTSP camera, exposes it as HLS for any number of screens
streams:
  lobby_cam: rtsp://user:pass@192.168.1.20:554/Streaming/Channels/101

# go2rtc serves HLS at http://<bridge-host>:1984/api/stream.m3u8?src=lobby_cam
```

Then add a live stream in ScreenTinker pointed at
`http://<bridge-host>:1984/api/stream.m3u8?src=lobby_cam`. Now every player type can show the camera,
and the camera only ever sees the single pull from the bridge.

> **Credentials and this bridge.** Screens fetch `/api/stream.m3u8` (and its segments) from the bridge
> **without credentials**; a player has no way to send go2rtc's login. So if you set `api.username` /
> `api.password` on this bridge, playback stops with 401s. Either keep this bridge unauthenticated and
> its port 1984 reachable only from the screens' private network (never the internet), or run a
> separate unauthenticated go2rtc just for playback and keep the protected one for live view.
> `api.local_auth` does not help here: it only decides whether go2rtc asks callers on 127.0.0.1 for the
> password, and screens are never on the bridge's loopback. This is a different go2rtc from the live
> *view* sidecar in [live-video.md](live-video.md), which should always have a username and password.

> HLS adds a few seconds of latency versus native RTSP. For a lobby/overview camera that is fine; for
> a low-latency spot on a single Android panel, prefer native `video/rtsp`.

## Live input: the screen's own HDMI IN

An Android TV box with an **HDMI input** — the Fire TV Cube (3rd gen) is the tested one — can show
whatever is plugged into it as an ordinary playlist item: a cable or satellite box, a games console, a
camera, another signage player.

- **Add it:** Content → **Live input (HDMI IN)**, pick the input (or "First HDMI input"), give it a
  name. It is stored as `video/hdmi-in` with `remote_url` `hdmi://<port>` (`hdmi://` = the first
  input). There is nothing to fetch and nothing leaves the box.
- **Duration is dwell**, like a live stream: 5 minutes by default, `0` = stay until skipped.
- **Zones:** it plays boxed into a zone, and other zones can sit **on top of it** — a channel logo, a
  lower-third, a score bug — when they have a higher `z_index` and transparent content (a PNG with
  alpha, or a web widget with a transparent background).
- **Who gets it:** only a player that **found an HDMI input on that device** declares
  `playback.hdmi_in`, and the server sends the item to nobody else. A Fire TV Stick, a phone, a web
  player, Tizen, BrightSign, the Pi and e-ink skip it, and the rest of the playlist plays as normal.
- **No picture:** a source that is off or unplugged shows nothing for 15 s after tuning (10 s if the
  picture drops mid-play), then the item is skipped like a dead stream. A zone that holds only the
  input re-tunes every 10 s instead, so plugging the cable back in brings the picture back on its own
  (verified on a Fire TV Cube by pulling the cable).

> ⚠️ **It can never be captured.** The picture is a hardware video layer. Fire OS refuses
> `screencap` while it is on screen, and an app reading its own window gets black where it sits. So
> the dashboard screenshot shows a **"Live HDMI input" card in the input's place**, with everything
> around and above it (other zones, overlays) captured normally, and the dashboard preview shows a
> card too. Recording or re-streaming the input is not possible.

**Size the zone to the source.** The box scales the input in hardware and always keeps its aspect
ratio, so a 16:9 source in a zone that is not 16:9 is letterboxed. On a 1080p screen a zone 75% wide
and 75% tall is exactly 1440 × 810. If there are still black bars inside the picture, check the
source's own output: a player sending 1920 × 1200 (16:10) is pillarboxed into any 16:9 space.

Untested so far: HDCP-protected sources (most cable boxes), and audio levels from the input.

## Security and privacy

- **Credentials in an RTSP URL are allowed** (`rtsp://user:pass@host/…`), because an IP camera is
  addressed that way and the server never opens the connection. They are stored with the content row
  like any other remote URL; treat the library accordingly. Prefer a dedicated view-only camera
  account.
- **LAN sources stay on the LAN.** Because the player opens the URL, a `rtsp://192.168.x.x` or
  `http://10.x.x.x` source never has to be exposed to the internet or to the ScreenTinker server.
- ScreenTinker validates only the **shape** of the URL (is it an `.m3u8` / an `rtsp://`), not its
  contents. A bad or offline stream fails to a skip on the player.

## Troubleshooting

- **The stream does not appear on a screen.** Check the player type against the table above: RTSP only
  plays on native Android; e-ink skips all live items. Confirm the item was **published**.
- **It plays on Android but not on a TV/BrightSign.** That item is `video/rtsp`, which only Android can
  open. Bridge it to HLS (above) for other players.
- **A zone with a live stream never rotates.** Give the item a non-zero dwell if you want it to hand
  off; a dwell of 0 intentionally stays until the window/schedule changes.
- **Black or frozen frame on Android.** Usually the source: too few HLS segments (a very short
  low-latency window can starve the decoder), or a camera refusing the session. RTSP is forced over
  TCP for NAT/firewall friendliness; a camera that only speaks UDP RTP will not connect.

## Under the hood

For maintainers: the transport helpers (`LIVE_MIME`, `RTSP_MIME`, `classifyLiveUrl`,
`looksLikeHlsUrl`, `looksLikeRtspUrl`, `validatePlayerOpenedUrl`, `validateRtspUrl`) live in
[`server/lib/remote-url.js`](../server/lib/remote-url.js); the add-live route is `POST /api/content/hls`
in [`server/routes/content.js`](../server/routes/content.js); per-transport gating is in
[`server/ws/deviceSocket.js`](../server/ws/deviceSocket.js) against the `playback.hls` / `playback.rtsp`
capabilities from [`server/lib/player-capabilities.js`](../server/lib/player-capabilities.js); dwell
defaults are in [`server/lib/item-duration.js`](../server/lib/item-duration.js). On Android, the
fullscreen and per-zone RTSP sources (`RtspMediaSource` with `setForceUseRtpTcp(true)`) are in
`MediaPlayerManager` and `ZoneManager`; the web zone renderer routes `video/hls` through an
element-scoped hls.js attach so several zone streams can run at once.
