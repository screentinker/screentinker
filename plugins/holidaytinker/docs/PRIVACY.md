# HolidayTinker and privacy

**Private by default, local only.** HolidayTinker stores everything on your ScreenTinker server, in
its own folder (`$DATA_DIR/plugin-data/holidaytinker`). It makes no network requests of its own (its
manifest allows no hosts), loads nothing from the internet on screens or phones, has no analytics,
telemetry, advertising, accounts or licence checks, and no AI.

## Defaults

| Setting | Default |
| --- | --- |
| Guest participation | Off |
| Personal greetings (first names on screens) | Off, and no names stored |
| Guest messages | Always held for approval; there is no auto-publish switch |
| Showing a guest's nickname | Only if the guest ticks "show my nickname" and the experience shows nicknames |
| Meal poll on phones | Off |
| Audio | Silent; the fireplace plays only a file you choose from your own library |
| North Pole location | A general area you type; default "Your neighborhood". No address, no GPS, nothing from devices |

## What a guest's phone does

A guest scans the QR code on a screen. The participation code is in the URL fragment (after `#`),
which browsers do not send to servers, so it is not written to access logs. The page asks for an
optional nickname, shows the household's participation notice, lets the guest write a message,
**shows a preview**, and sends only after the guest **ticks a consent box** ("I am happy for this to
be shown on the screens here after the hosts approve it"). The server records that consent with the
message. Nothing reaches a screen until a workspace editor approves it.

The phone keeps a random session id so a guest can change a vote or a trivia answer instead of adding
another. The server stores only a hash of it, keyed by the experience (it cannot be followed across
experiences), and only as long as it is needed for that experience's games.

Guests on mobile data cannot reach the door: it answers only on the networks your LAN fence allows.

## Photos

- Only workspace editors add photos, in the dashboard. Guests **cannot upload photos**: the plugin
  kiosk door caps request bodies at 16 KiB, and HolidayTinker does not work around that limit (for
  example by chunking). A future core feature could change this; see KNOWN-LIMITATIONS.
- Each upload is checked by its content (JPEG, PNG or WebP only), refused above 8 MB or 40 megapixels
  before decoding, then decoded and **re-encoded** on ScreenTinker's image worker. The new JPEG has
  **no EXIF**: camera details and GPS location are gone (a test checks this with a planted GPS tag).
  The original bytes are deleted at once.
- There is **no face detection or recognition** anywhere. Guess Who rounds are photos and names an
  editor picks by hand.
- A per-workspace byte budget (300 MB) bounds storage.

## What screens receive

Screens get only approved messages and photos of their experience, without guest session data, codes,
or Secret Santa information. Pages that players cache carry no guest content at all, so hiding a
message or rotating a code takes effect at the next poll (20 seconds, 4 during games).

## Secret Santa

The draw is kept on the server; each person gets a private claim code once, at the draw, which only
a workspace admin can perform. Only hashes of the codes are stored. Screens show only that names were
drawn. Honest limit: the organizer sees every code at the draw, so an organizer who wanted to could
look up a match; the dashboard shows whether each code has been opened.

## Retention and deletion

- Guest messages are removed after the experience's retention period (default 30 days), checked
  hourly.
- Delete one experience (with its messages and photos), or **Settings > Delete all HolidayTinker
  data** for the workspace.
- When a workspace is deleted, its HolidayTinker data goes with it (hook `workspace.deleted`), and a
  sweep catches workspaces deleted while the plugin was off.
- The audit log records actions (who changed what kind of thing), never message text, names or codes.

## Export

**Settings > Backup** downloads settings, experiences, messages and photo details as JSON. It leaves
out guest session hashes, individual votes, the Secret Santa draw and claim hashes, and the photo
files. Plugin data is not part of ScreenTinker's organization export.
