# TimeTinker privacy and retention

## Defaults

- Private by default: a participant's default visibility is private, and every signed-in capsule is
  private to its owner.
- Public display requires the author's explicit consent AND moderator approval (moderation can be
  turned off per campaign; that change is audited).
- Nothing leaves the server: no telemetry, no analytics service, no AI provider, no email (email
  delivery is not part of 1.0).

## What screens and public pages can ever receive

One function (`lib/feed.js`) produces every public payload. An entry is included only if the campaign
is revealed and the server clock is past its reveal time, the entry is approved and not hidden, the
author chose a public visibility, and the author consented. Attribution is shown only for "public,
with my name". The rendered widget pages that players cache contain no entry text at all; entries
arrive at run time from the fenced kiosk door and are drawn as plain text.

Offline caches: a screen keeps the last feed page it fetched **in memory** while the page stays
open; nothing is written to the screen's storage. A screen that the server refuses (codes revoked,
campaign or workspace deleted, outside the fence) drops that content at once. An entry hidden after
the reveal disappears at the screen's next refresh (30 seconds). A screen that is **physically
offline** when access is revoked or an entry is hidden cannot learn of it, and keeps showing what it
already had until it reconnects or reloads. This is a limit of any offline display, documented rather
than hidden.

## Who can read what

| Data | Who |
| --- | --- |
| Public entries, before the reveal | Workspace editors and admins (to moderate). |
| Private campaign entries | Nobody in the dashboard before the reveal; workspace admins after it. Workspace admins' full backup download contains them (it has to, to restore). |
| A personal capsule | Its owner only, before sealing and after the reveal. Not other members, not workspace or organization admins, not platform staff. |
| Your own campaign entry | Whoever holds its receipt, after the reveal. |
| Everything | Whoever operates the server (the database file). **A scheduled reveal is not cryptographic time-locking.** |

## What is stored

Text, question, timestamps (UTC), optional display name, visibility, consent, moderation state and
history (actor, action, reason), a keyed hash of the participant's random browser key, SHA-256 of
receipts and coin claim codes, vote categories with a keyed voter hash, and an audit log of actions
(who, what, which id; never message text). Signed-in capsules store the owner's user id.

## Retention and deletion

- Per campaign: "delete this many days after archiving". The scheduler deletes the campaign and all
  of its entries, votes, predictions and coin links when the period passes.
- Deleting a campaign or capsule deletes its content immediately (daily snapshots keep a copy for up
  to 7 days, and disaster-recovery backups for as long as the operator keeps them).
- Deleting a workspace (or an account that takes its workspace) deletes all of its TimeTinker data at
  once (hook). Workspaces deleted while the plugin was off are cleaned by a sweep after a 7-day grace
  period; the sweep never deletes when every known workspace is missing (a restore onto the wrong
  server). Disabling the plugin keeps the data.
- The audit log keeps the latest 20,000 actions per workspace.

## Immutability

A submission's text and an original prediction cannot be rewritten: database triggers refuse it.
Moderation changes whether something is shown, never what it says.

## Exports

- Full backup: workspace admins only; contains private campaign entries (needed to restore), never
  other people's personal capsules, never participant key hashes or individual voters.
- Public archive: only what a screen could show.
- My capsules: the signed-in owner's own capsules only.
