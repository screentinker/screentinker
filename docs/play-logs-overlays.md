# Proof of play when something covers the screen

A play row used to say an item was fully played whenever the player moved on from it, even when it
never reached its end. Two cases were common:

- An **emergency alert** cutting into an ad: the ad's row closed with `completed = 1`.
- A **full-screen trigger overlay**: the ad underneath kept playing (muted) on its own timer and was
  logged as a full, completed play, and the overlay logged nothing at all. A 16 s ad covered for 6 s
  of it read 16 s, completed, and the trigger's content had no row.

## What is logged now (native player)

**Cut short.** An item that leaves the screen because something cut into it is closed with
`completed = 0`, at the moment it happened. Its `duration_sec` is how long it was really on screen.
That covers an emergency alert (`PlaylistController._play_current(prev_completed=False)`) and
anything that covers the screen (below). A natural end (its timer, the video's end) is unchanged.

**Covered.** While something covers the whole screen the playlist is *covered*
(`PlaylistController.begin_cover` / `end_cover`): the item underneath was closed as cut short when the
cover went up, nothing advances under the cover, and nothing is logged for what plays there. When the
cover lifts the loop moves on to the next item, which gets its own row. If the item changed under the
cover (an alert was raised, the playlist was edited), that item is shown as a new play instead of
being skipped. Several things can cover at once; the screen is uncovered when the last one leaves.

**Trigger overlay rows.** Each item a fired trigger shows gets a row of its own:

| column | value |
|---|---|
| `trigger_type` | `'trigger'` |
| `content_id`, `content_name` | the item the overlay showed |
| `overlay_id`, `overlay_name` | the trigger's id and name |
| `completed` | 1 when it ran its course (a `once` trigger that played through); 0 when it was cleared, capped by `max_duration_sec`, replaced by a higher-priority trigger, or failed |

**Cover rows (another app's window).** An app on the same PC that puts a full-screen window over the
player (a price checker's "price check" card, a kiosk app lifted to the front) tells the player on the
local control API, with the existing local API secret:

```
POST /api/command   {"type": "cover_start", "name": "Price card", "ref": "5012345678900", "at": 1766140804123}
POST /api/command   {"type": "cover_end"}
```

| field | |
|---|---|
| `name` | what covers the screen; the row's content name. Default `Cover`. At most 120 characters. |
| `ref` | an optional reference the reports show (a barcode). At most 120 characters. |
| `at` | when it really happened, epoch ms. Ignored when more than 120 s back or 5 s ahead. Default: when the player received the command. |
| `max_sec` | `cover_start`: end the cover by itself after this long without a `cover_end` (1–600, default 30), so an app that crashed with its window up never leaves the loop stopped. |
| `after` | `next` (default) moves on to the next item when uncovered; `replay` shows the covered item again as a new play. Either command may set it. |

The reply comes at once, before anything runs; the moment is taken when the request arrives. The
covered item is closed as cut short at `at`, and the cover gets a row: `trigger_type = 'cover'`,
`content_name` and `overlay_name` = `name`, `overlay_id` = `ref`, `content_id` NULL. A `cover_start`
for something else while covered (the next scan) closes the first cover's row and opens a new one; the
same `name` and `ref` again only extends it. A cover ended by `max_sec` is closed with `completed = 0`.
`GET /api/status` shows the open cover, if any, with its `name` and `ref` (behind the local API secret).
A cover's end is never logged before the start of the item it cut short: the player clamps its moment, and the
server clamps every close (`ended_at >= started_at`, `duration_sec >= 0`).

`cover_start` / `cover_end` are not device commands: no dashboard sends them, and they change nothing
on screen. They are a list of their own on the panel (`LOCAL_API_PLAY_COMMANDS`), outside the
room-control allowlist that `server/test/local-api-allowlist.test.js` holds to the Kotlin copy.

**A trigger fires faster the first time.** The bundle zip was cached at assignment, but the flattened
page the overlay shows was fetched from the server on the first fire (6.5 s from fire to content in a
field test, and nothing at all with the server down). The player now fetches every trigger bundle's
page when the payload arrives (`TriggerOverlay.prepare`).

## Wire

`device:play-event` `play_start` / `play_end` gain optional fields. Older servers ignore them.

| field | meaning |
|---|---|
| `ago_ms` | how long before it was sent the event really happened, by the player's clock (0–120000). The server subtracts it from its own clock, so a player whose clock is off still lands on the right second. |
| `trigger_type` | `'trigger'` or `'cover'` for an overlay row. Anything the server does not list is an ordinary play. |
| `overlay_id`, `overlay_name` | the trigger's id and name, or the cover's reference and name (bounded to 120 / 200 characters, control characters removed). |

The offline queue's plays carry the same three overlay keys when they are overlay plays; an ordinary
play keeps its exact shape. `play_offline` stores them.

**The payload says what the server stores**: `play_log_overlays: ['trigger', 'cover']`. A player sends overlay
rows only for the types listed, so an older server, which would store them as `'playlist'` rows it
could never close, gets none. Cut-short ends need nothing from the server.

**Throttle.** Overlay rows are not counted against the playlist's 2 s throttle (`PLAY_LOG_MIN_GAP_MS`,
`lib/play-throttle`): an overlay cutting into an ad a second after it started would have been dropped.
They have a throttle of their own (`lib/play-overlay`), one row per item per second and at most four a
second per device, which only bounds a runaway sender.

## Reports

- **Summary, Top content, the hourly rollup**: a trigger's item is a play of that content and counts
  like any other play. A cover is not a play of any content and is left out, like a layout step.
- **`GET /api/reports/plays` and the proof-of-play export** keep trigger rows unless
  `?exclude_triggers=1`, and leave cover rows out unless `?include_covers=1`. The export has three new
  columns after the existing ones: **Source** (`playlist`, `layout`, `trigger`, `cover`), **Overlay**
  (the trigger's or cover's name) and **Overlay ref** (the trigger's id or the cover's reference).
- Rows from players without this change are unchanged: `trigger_type = 'playlist'`, no overlay columns.

## Platforms

Native player (Windows, Linux, macOS). The Android and web players still log a trigger overlay as
before (nothing for the overlay, the item underneath completed), and answer `cover_start` with 403
`command_not_permitted`, so a sender can tell; the server side works for any player that sends the
fields above.
