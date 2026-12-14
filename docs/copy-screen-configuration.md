# Copy or swap a screen's configuration

Screens come down for painting, a refit or a move, and go back up in the wrong places. **Copy or
swap configuration** fixes that from the screen's page, without re-entering anything:

1. On the dashboard, use **Identify** (one screen, or all of them). Each panel shows its name and a
   QR code for a few seconds.
2. Walk past the panels. Scan the QR of a panel that is in the wrong place: it opens that screen's
   page, in the browser or in the ScreenTinker Manager app.
3. Press **Copy or swap configuration**, pick the screen whose configuration belongs in this spot
   (search by name, location or tag; each one shows whether it is online, and **Identify** makes
   that panel show its name too), and choose:
   - **Swap**: each screen takes the other's configuration. This is the one for remounted panels.
   - **Copy this screen's configuration to the other screen**, or
   - **Copy the other screen's configuration to this screen**. The source does not change.
4. The dialog lists every setting that differs, grouped in parts. Untick a part to leave it alone,
   then press **Swap configurations** or **Copy configuration**. Both screens get the change right
   away (or when they next connect).

You need to be able to edit both screens (a workspace member who is not a viewer, or an
organization admin). Both screens have to be in the same workspace: to bring a screen over from
another workspace, [move it](corporate-playlists.md) there first, then copy or swap.

## What moves

| Part | What it covers |
|---|---|
| Name, notes, tags and location | name, notes, tags, location label, latitude and longitude |
| What it plays | its own playlist, layout and default content (and the scheduler's current pick), and its own zone overrides (a group's stay with the group) |
| Display | orientation, background colour, schedule time zone, native 4K video, viewing distance and screen diagonal |
| Behaviour | daily reboot time, live video, [preview and Remote control](device-preview.md), guest screen sharing, languages; endpoints on a swap only |
| Groups | group memberships; on a swap, a sync group's leader role moves with the position |
| Schedules | the screen's own content schedules and power schedules |
| Triggers | which triggers target the screen |
| Video wall position | swap only: the wall seat (cell, rotation, canvas position) and the wall's leader role |

Screen sharing (meeting-room code, several presenters) and the accessibility viewing distance and
diagonal are workspace-admin settings, as on their own pages: a workspace admin's copy or swap
changes them (a new meeting-room code appears or the old one is withdrawn), an editor's leaves them
as they are and the dialog marks them "Workspace admins only".

A copied preview *Off* or Remote control *off* acts as if it had been saved on the screen: the
stored picture is deleted and a running live stream or Remote session ends. The Terminal switch is
never copied; it stays a workspace admin's decision on each screen.

A copy **shares** the playlist, layout and default content: it points the other screen at the same
ones, it does not duplicate them. Editing that playlist later changes both screens. A copy starts
with the name part unticked, since two screens with one name is rarely what is meant.

## What never moves

Everything about the panel itself stays with the panel: its pairing and device token, settings PIN,
trigger secret, local API secret, view-only access link, enrolment key, its hardware model, serial,
EDID and resolution, what it reports (orientation, time zone, versions, capabilities, status,
volume and brightness), its update (OTA) settings, its mirrors, and its Wi-Fi networks (passwords
stay with the panel using them, and a swapped list could strand a panel off its network). Who owns
the screen and which workspace it is in never change either; that is a workspace move.

The trigger listener (HTTP/UDP ports) and the local API are reached at the panel's own address with
its own secret, so they stay with the panel. Endpoints carry credentials in their headers, so a
copy never duplicates them; a swap moves them, since the rows simply change screens. That adds no
new exposure: an editor can already edit or repoint a screen's endpoints.

Also not moved: site cache assignments (a cache serves the LAN a panel is on; reassign it on the Site
caches page if a panel moved sites) and A/B test locations (`experiment_units.device_ids`, part of
the test's design and results).

The full list, with the reason for each column, is `server/lib/device-config-copy.js`
(`COPY_COLUMNS`, `ROW_TABLES`, `NEVER_COPY`). A test fails when a new `devices` column is in neither
list, so every new setting is classified before it ships.

## Video walls

A wall seat describes a position on the wall, not the panel in it, so a swap moves it: two panels
of one wall exchange cells; panels of two walls exchange walls; and if only one of the two is on a
wall, the other takes its seat and the first leaves the wall. The wall's leader role moves with the
seat. A copy never touches walls, because a seat holds one screen.

Walls and groups exclude each other. A change that would leave a screen on a wall and in a group is
refused (`CONFIG_COPY_WALL_GROUPS`), never resolved by quietly dropping groups: swap "Groups" and
"Video wall position" together, or untick "Groups" when copying onto a wall panel. The dialog says
so before you confirm. Rule-based groups follow the tags, name and time zone the screens end up
with; when that differs from the groups shown, the dialog lists where each screen really lands.

## Head office, scale-out and mirrors

- The change runs inside the head office (corporate) guard as the person making it, rule-based
  group moves included: if it would change which head office playlist a screen plays (copying tags
  in or out of a mandated group, say), an organization admin has to do it (`CORPORATE_MEMBERSHIP`),
  as with a tag edit on the screen's page. On a screen head office drives, its own playlist, layout
  and default content (`CORPORATE_OVERRIDE`), content schedules (`CORPORATE_SCHEDULE`) and store
  power schedules (`CORPORATE_DEVICE_CONTROL`) are the organization admins' to change, as on their
  own pages.
- Head office's own rules that name a screen (a device mandate, an emergency scope, slot content, a
  power schedule an org admin set) stay with that screen. A screen holds one power schedule, so when
  one of the screens has head office's, power schedules are left alone on both.
- A workspace copied from another server (scale-out) is refused: its screens are managed on their
  home server.
- A display-link mirror plays what its original plays, so it cannot be either side.

## API

```
GET  /api/devices/config-copy/preview?from_device_id=A&to_device_id=B&mode=copy|swap
POST /api/devices/config-copy   { from_device_id, to_device_id, mode: "copy" | "swap", classes?: [...] }
```

`classes` picks parts: `label`, `content`, `display`, `behaviour`, `groups`, `schedules`, `triggers`,
`wall` (swap only). Omitted, every part applies. A copy writes A onto B; a swap exchanges them.
API tokens need the `full` scope. Refusals carry a `code`: `CONFIG_COPY_OTHER_WORKSPACE`,
`CONFIG_COPY_MIRROR`, `CONFIG_COPY_WALL`, `CONFIG_COPY_WALL_GROUPS`, `CONFIG_COPY_REPLICATED`, `CONFIG_COPY_SAME`, or a
corporate code from the head office guard. Both screens get a `device.config_copy` or
`device.config_swap` entry in the activity log.
