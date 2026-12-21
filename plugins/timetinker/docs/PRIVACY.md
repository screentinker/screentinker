# TimeTinker privacy and retention

## Defaults

- Private by default: a participant's default visibility is private, and every signed-in capsule is
  private to its owner.
- Public display requires the author's explicit consent AND moderator approval (moderation can be
  turned off per campaign; that change is audited).
- Reuse beyond the event (keeping an entry "for future memories", so it can be copied into a public
  archive and another collection) is a **second, separate, unticked** consent, offered only for the
  public visibilities. Entries written before 1.1.0 have no reuse consent and are never made
  portable after the fact.
- Nothing leaves the server on its own: no telemetry, no analytics service, no AI provider, no email
  (email delivery is not part of this version).

## The four visibilities, exactly

| Choice on the phone | Shown on this event's screens and voting page after the reveal (if approved) | Name shown | Can ever be in a public archive |
| --- | --- | --- | --- |
| Keep it private | Never | Never | Never |
| Show it publicly, without my name | Yes | No | Only with the separate "keep it for future memories" consent |
| Show it publicly, with my name or handle | Yes | Yes | Only with the separate "keep it for future memories" consent |
| Show it only at this event | Yes | No | **Never** (event-only entries are never kept or exported) |

The name a participant types is stored and visible to the organizers (moderators and workspace
admins) whatever visibility they choose; the phone page says so. It is shown publicly only for "with
my name".

## What screens and public pages can ever receive

One function (`lib/feed.js` `isDisplayable`) decides every public payload. An entry is included only
if the campaign is revealed and the server clock is past its reveal time, the entry is approved and
not hidden, the author chose a public visibility (including "only at this event"), and the author
consented. The rendered widget pages that players cache contain no entry text at all; entries arrive
at run time from the fenced kiosk door and are drawn as plain text.

Offline caches: a screen keeps the last feed page it fetched **in memory** while the page stays
open; nothing is written to the screen's storage. A screen that the server refuses (codes revoked,
campaign or workspace deleted, outside the fence) drops that content at once. An entry hidden after
the reveal disappears at the screen's next refresh (30 seconds). A screen that is **physically
offline** when access is revoked or an entry is hidden cannot learn of it, and keeps showing what it
already had until it reconnects or reloads. This is a limit of any offline display, documented rather
than hidden.

## What may leave the event: the public archive

A second, stricter function (`lib/feed.js` `isPortable`) decides what goes into a **public archive**
(the downloadable file another plugin such as HolidayTinker can import): displayable as above, AND a
visibility of "publicly, without my name" or "publicly, with my name" (never event-only), AND the
author's separate reuse consent. Attribution travels only for "with my name". The archive also lists,
per campaign, the ids of entries that were reuse-consented but are no longer approved (hidden,
rejected, back to pending) as `withdrawn`, and says whether the campaign's portable entries are
`complete` in the file, so an importer can remove copies deliberately (see "Copies" below).

## Who can read what

| Data | Who |
| --- | --- |
| Public and event-only entries, before the reveal | Workspace editors and admins (to moderate), with the name entered. |
| Private campaign entries | Nobody in the dashboard before the reveal; workspace admins after it. Workspace admins' full backup download contains them at any time (it has to, to restore). |
| A personal capsule | Its owner only, before sealing and after the reveal. Not other members, not workspace or organization admins, not platform staff. |
| Your own campaign entry | Whoever holds its receipt, after the reveal. |
| Which campaign a challenge coin was linked to, and when | Workspace editors (the coin page), including links to private entries (never their text). |
| Everything | Whoever operates the server (the database file, and backups with `secret.key`). **A scheduled reveal is not cryptographic time-locking.** |

## What is stored

Text, question, timestamps (UTC), the display name entered, visibility, the public-display consent and
the reuse consent, moderation state and history (actor, action, reason), a keyed hash of the
participant's random browser key, SHA-256 of receipts and coin claim codes, vote categories with a
keyed voter hash, and an audit log of actions (who, what, which id; never message text or names).
Signed-in capsules store the owner's user id. Receipts are derived from the plugin secret and the
entry id (HMAC), so anyone holding both the database and `secret.key` (for example a disaster-recovery
backup) could recompute them; such a person can read every entry anyway.

## Removal and retention

- **One entry, on request:** a workspace admin deletes it from the moderation list. Its prediction,
  the votes and outcome on it, its coin links and its moderation history go with it, and the
  participant record (which holds the name) when nothing else of theirs remains. The audit log keeps
  only "entry deleted" and the id. Hiding an entry instead keeps it (moderators and backups still
  have it) but takes it off every screen.
- Per campaign: "delete this many days after archiving". The scheduler deletes the campaign and all
  of its entries, votes, predictions and coin links when the period passes.
- Deleting a campaign or capsule deletes its content immediately. Daily snapshots keep a copy for up
  to 7 days, and disaster-recovery backups for as long as the operator keeps them. The database is
  opened with `secure_delete`, so deleted text is overwritten in the file rather than left in free
  pages (snapshot and backup files are separate copies, removed only by their own rotation or by the
  operator).
- `tools/restore.js` moves the data it replaces aside as `timetinker.pre-restore-<time>`; delete
  that folder yourself once the restore is confirmed.
- Deleting a workspace (or an account that takes its workspace) deletes all of its TimeTinker data at
  once (hook). Workspaces deleted while the plugin was off are cleaned by a sweep after a 7-day grace
  period; the sweep never deletes when every known workspace is missing (a restore onto the wrong
  server). Disabling the plugin keeps the data.
- A personal capsule belongs to its owner's user id. If an account is removed but its workspace stays,
  its capsules stay too until the workspace is deleted (export and delete them first if that matters).
- The audit log keeps the latest 20,000 actions per workspace.

## Copies: what TimeTinker cannot reach

A downloaded file is a copy. Hiding or deleting an entry later changes this server only: it cannot
reach files already downloaded, or memories another plugin already imported. There is no live
cross-plugin connection in ScreenTinker's plugin API. What TimeTinker does instead: every later public
archive states the withdrawn entries, and HolidayTinker's **Reconcile** step removes its copies of
them on the operator's request (see HolidayTinker's docs). Removing an entry from someone else's copy
of a file is up to whoever holds it; the participant consent text says to ask an organizer.

## Immutability

A submission's text and an original prediction cannot be rewritten, and consent can be withdrawn but
never broadened, nor a visibility changed: database triggers refuse it. Moderation changes whether
something is shown, never what it says.

## Exports

- Full backup: workspace admins only; contains every campaign entry with its consents (needed to
  restore), never other people's personal capsules, never participant key hashes or individual voters.
- Public archive: editors; only portable entries (above), plus the withdrawn ids and completeness
  per campaign.
- My capsules: the signed-in owner's own capsules only.
