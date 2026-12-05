# Preview, Remote and Terminal per display

Three settings on a display's **Settings** tab, below "Nightly reboot", decide what the dashboard
may see of that screen and what it may do on it. All three default to how ScreenTinker has always
worked, so nothing changes until someone changes a display's settings.

| Setting | Values | Default | Who may change it |
|---|---|---|---|
| Preview | Automatic, Only on request, Off | Automatic | anyone who can edit the display |
| Remote control | on, off | on | anyone who can edit the display |
| Terminal | on, off | on | workspace admins only, never an API token |

The rules are enforced by the server. Hiding a button is not the protection: a dashboard tab that
was open before the change, a script, or an API client asking anyway gets the same refusal.

## Preview

The preview is the picture of the screen on the device page, on the Displays page and in Remote.
Taking it costs the player CPU time and upload bandwidth.

- **Automatic** (`auto`): as before. A screenshot every 5 s while someone has the display open, one
  every 30 s on the Displays page, a refresh after a content change, and
  [live video](live-video.md) where it is switched on.
- **Only on request** (`manual`): no automatic pictures and no live video. A picture is taken only
  when someone presses **Screenshot** or starts a Remote session. Screen verification still asks.
- **Off** (`off`): no pictures of this screen at all, for screens that show something nobody at the
  dashboard should see. Switching to Off also deletes the stored picture, stops screen verification
  for the display, ends a running live stream and a running Remote session, and refuses the Remote
  picture stream from then on. The Remote keys (volume, back, home and so on) keep working, because
  they do not need the picture.

When to use which:

- **Slow or poor connections** (mobile, satellite, a busy shared line): *Only on request* stops the
  regular uploads that compete with the content the screen has to download.
- **Data billed by volume** (a SIM in the player or the router): every automatic screenshot is
  paid traffic. *Only on request* takes a picture only when somebody actually wants one.
- **Slow players**: capturing and encoding a screenshot every few seconds takes time a weak player
  needs for playback. *Only on request* or *Off* spares it.
- **Confidential screens** (a reception desk, a control room, a screen with personal data): *Off*.

> **Only on request is not an access control.** A request counts as "a person pressed the button"
> because the dashboard says so: anyone who can read the display can ask for a picture whenever
> they like. To keep a screen out of sight, use **Off**; it is the setting the server refuses on
> every path.

### Mirrors

A display-link mirror shows its original's content, so it must not be a way round the original's
setting. A mirror uses the **stricter** of its own preview setting and its original's. Switching an
original to Off also clears its mirrors' pictures. The API reports the mode that applies as
`preview_mode_effective` next to the display's own `preview_mode`.

### Where it is enforced

Every path that produces, stores or serves a picture checks the mode that applies (mirrors
included): the dashboard's screenshot request, the refresh after a content change, screen
verification (scheduled and "Check now", which answers `VERIFY_PREVIEW_OFF`), every frame a player
sends in (frames of an Off display are dropped), `GET /api/devices/:id/screenshot`, the device
detail and list, the read from a mesh parent, and every live video path (`GET /devices/:id/live`,
the WebRTC proxy, `dashboard:live-publish` and both ways a player publishes into go2rtc). Talk is
not affected.

## Remote control

Off hides the **Remote** tab and refuses remote sessions, touches and keys for the display, on the
dashboard socket and for an older tab that still shows the pad (`reason: 'remote_disabled'`).
Switching it off ends a running session. Stopping a session is never refused.

## Terminal

Off hides the interactive terminal and the shell command for the display. The server refuses the
`shell` command on every path (REST, dashboard, group and workspace commands) with
`TERMINAL_DISABLED`, and refuses opening a terminal session with `terminal_disabled`. Switching it
off ends open terminal sessions. Installing an APK, which shares the Terminal tab, is not affected.

Only a workspace admin may change this switch, and an API token may not change it at all, so a
token or an editor cannot switch a terminal back on.

## Copy settings

[Copy screen configuration](copy-screen-configuration.md) copies Preview and Remote control with
the other behaviour settings, and a copied Off acts like a saved one (the picture is deleted, a
running session ends). The Terminal switch is never copied: it stays a workspace admin's decision
on each display.

## API

`PUT /api/devices/:id` takes `preview_mode` (`auto`, `manual` or `off`; anything else is a 400),
`remote_enabled` and `terminal_enabled` (`1` or `0`). `GET /api/devices/:id` and the list return
them, plus `preview_mode_effective`. See [openapi.yaml](openapi.yaml).

The settings that survive a delete and re-pair are a fixed list that does not include these three,
so a re-paired display starts at the defaults.
