# HolidayTinker and privacy

**Local by default.** HolidayTinker stores data in `$DATA_DIR/plugin-data/holidaytinker`.
The server plugin makes no outbound requests. By default, widgets load no external services.
Enabling live radio connects the display directly to stream.halloweenradio.net. Enabling the
NORAD website loads www.noradsanta.org and its resources in a sandboxed frame, where that site
can use its own cookies and storage. Those providers
can see the display's IP address and browser details. The plugin passes no guest names,
display codes, workspace IDs or addresses to those services. The optional locally generated
NORAD QR opens a third-party website only when someone follows it on their own device.
Leave external features off on restricted networks. Refresh cached widgets after a settings change.

## Defaults

| Setting | Default |
| --- | --- |
| Guest participation | Off |
| Personal greetings (first names on screens, including stocking embroidery) | Off, and no names stored. The cabin's stockings are embroidered only with these names, sent in the live feed, never in the cached screen page |
| Guest messages | Always held for approval; there is no auto-publish switch |
| Showing a guest's nickname | Only if the experience shows nicknames AND the guest ticks "show my nickname" (unticked by default). The same rule applies to the trivia scoreboard |
| Keeping a guest's message as a memory for future years | Only if the guest ticks "also keep it as a Christmas memory" (unticked) |
| Meal poll on phones | Off |
| Audio | Silent and nothing requested; the fireplace plays only an item you choose from your own library, and nothing at all when muted or at volume 0 |
| North Pole location | A general area you type; default "Your neighborhood". No address, no GPS, nothing from devices |

## What a guest's phone does

A guest scans the QR code on a screen. The participation code is in the URL fragment (after `#`),
which browsers do not send to servers, so it is not written to access logs. The page asks for an
optional nickname, shows the household's participation notice, lets the guest write a message,
**shows a preview**, and sends only after the guest **ticks a consent box** ("I am happy for this to
be shown on the screens here after the hosts approve it"). A second, optional box asks whether the
message may also be kept as a Christmas memory for future years. The server records both answers.
Nothing reaches a screen until a workspace editor approves it.

The phone keeps a random session id so a guest can change a vote or a trivia answer instead of adding
another. The server stores only a hash of it, keyed by the experience (it cannot be followed across
experiences), with the nickname, and removes it after the experience's retention period.

Guests on mobile data cannot reach the door: it answers only on the networks your LAN fence allows.

## Memories (past Christmases)

A memory comes from one of three places, and the dashboard shows which:

1. **Typed by an editor** in the dashboard.
2. **Saved from this year's messages** ("Save this year's approved messages as memories"): the hosts'
   own messages, and guest messages only when the guest ticked "keep it as a Christmas memory". A
   guest's nickname comes along only under the same rule as on screens. Hiding, rejecting or removing
   the message later removes the memory saved from it.
3. **Imported from a TimeTinker public archive**: only entries whose authors chose a public visibility
   (never "only at this event", never private) and separately agreed to "keep it for future
   memories", re-checked here whatever the file says. Each keeps its source (campaign, entry, archive,
   when imported), so it is never duplicated and can be removed on its own or with its whole import.

**An import is a copy.** When an entry is later hidden or deleted in TimeTinker, its copy here does
not change by itself: there is no live connection between plugins in ScreenTinker. Download a fresh
public archive from TimeTinker and use **Memories > Reconcile**: it lists, then removes, the copies
that the archive says were withdrawn, or that are no longer in a campaign the archive marks complete.
It never removes memories typed here or saved from messages, and never anything about campaigns the
file does not contain. Removed copies are remembered (by source id only, no text), so an older archive
cannot bring them back silently.

Memories imported or saved by HolidayTinker 0.9 carry no record of their authors' reuse consent. Since
0.10 they are **held off the screens** ("waiting for review") until a current TimeTinker archive
confirms them (the matching entry has reuse consent) or the operator removes them.

## Photos

- Only workspace editors add photos, in the dashboard. Guests **cannot upload photos**: the plugin
  kiosk door caps request bodies at 16 KiB, and HolidayTinker does not work around that limit (for
  example by chunking). A future core feature could change this; see KNOWN-LIMITATIONS.
- Each upload is checked by its content (JPEG, PNG or WebP only), refused above 8 MB or 40 megapixels
  before decoding, then decoded and **re-encoded** on ScreenTinker's image worker. The new JPEG has
  **no EXIF**: camera details and GPS location are gone (a test checks this with a planted GPS tag).
  The original bytes are deleted at once, and an original left behind by a crash mid-upload is
  deleted at the next start.
- There is **no face detection or recognition** anywhere. Guess Who rounds are photos and names an
  editor picks by hand.
- A per-workspace byte budget (300 MB) bounds storage.

## What screens receive

Screens get only approved messages and photos of their experience, memories that are not held,
without guest session data, codes, or Secret Santa information. Pages that players cache (for up to a
year) carry no guest content and no personal names (first names, roulette names, Secret Santa
people), so hiding a message, removing a memory or rotating a code takes effect at the next poll (20
seconds, 4 during games); the item on screen leaves at once instead of finishing its turn.

## Who can read what in the dashboard

| Data | Who |
| --- | --- |
| Approved messages and photos, memories, settings | Viewers, editors, admins (viewers never see a guest's nickname unless the guest agreed to show it) |
| Pending, rejected and hidden messages and photos (the moderation queue) | Editors and admins |
| Display and participation codes | Editors and admins |
| Secret Santa draw | Nobody in the dashboard; each person's claim code is shown once, at the draw, to the admin who runs it |
| Everything | Whoever operates the server (the data folder and its backups) |

## Secret Santa

The draw is kept on the server; each person gets a private claim code once, at the draw, which only
a workspace admin can perform. Only hashes of the codes are stored. Screens show only that names were
drawn. Honest limit: the organizer sees every code at the draw, so an organizer who wanted to could
look up a match; the dashboard shows whether each code has been opened.

## Retention and deletion

- Guest messages and guest sessions (nicknames) are removed after the experience's retention period
  (default 30 days), checked hourly. A memory a guest agreed to keep stays until it is deleted.
- Delete one memory, one TimeTinker import, one experience (with its messages and photos), or
  **Settings > Delete all HolidayTinker data** for the workspace.
- Restoring a backup with "replace everything" (admins only) deletes the replaced photos, records and
  files, before restoring.
- When a workspace is deleted, its HolidayTinker data goes with it (hook `workspace.deleted`). A
  sweep catches workspaces deleted while the plugin was off, after a 7-day grace period, and never
  deletes anything when every workspace looks missing (a restore next to the wrong ScreenTinker
  database).
- The audit log records actions (who changed what kind of thing), never message text, names or codes.

## Export

**Settings > Backup** downloads settings, experiences (with memories, their sources, import batches
and removal records), messages and photo details as JSON. It leaves out guest session hashes,
individual votes, the Secret Santa draw and claim hashes, and the photo files. Plugin data is not part
of ScreenTinker's organization export.
