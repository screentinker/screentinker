# TimeTinker operator guide

## Before an event

1. **Enable** the plugin (README, Install).
2. **Networks.** Phones submit through ScreenTinker's fenced kiosk door. They must be on the
   venue network that the server's LAN fence (or the plugin's networks setting) allows. Check from a
   phone on the venue Wi-Fi before doors open. If every phone looks "local" or every phone is
   refused, read "Where every client looks local" in `docs/plugins.md` (proxies and container
   networking can hide the real address).
3. **Create the campaign.** Plugins > TimeTinker > Campaigns > New campaign, pick a template.
   - *Address phones use to reach this server*: the QR code points here. Use an address phones on
     the venue network can open, for example `http://192.168.1.10:3001`. Not `localhost`.
   - Set the submission window, the reveal and an optional expiry. Times are entered in the
     campaign's time zone and stored in UTC. The reveal must be in the future.
   - Moderation is on by default. Turning it off makes consented public entries visible at the
     reveal without review; the change is in the audit log.
4. **Questions.** Edit, add, reorder or turn off questions until the campaign is sealed.
5. **Screens.** Campaign > Screens and QR shows the submission page, its QR code, the voting page and
   the **display code**. In ScreenTinker, add a widget (TimeTinker: countdown, scan to take part,
   reveal, then and now, leaderboard, or memories), paste the display code, and put it on a
   playlist. A display code from another workspace shows "paste a display code" and nothing else.
   Christmas campaigns (festive theme) show the **snow globe** artwork; untick "Christmas snow globe
   artwork" on a widget for the campaign's plain colors. A widget's own accent and text colors still
   apply over the globe.
6. **Open** the campaign (Open for submissions).

## During the event

- **Moderation** tab: the queue shows public entries waiting for review. Select and approve, reject or
  hide in bulk; add a reason. Private entries are never displayed and their text stays sealed even
  to moderators.
- A participant who asks to be removed: find the entry (search by text or handle), **Hide** it.
  It leaves every screen on the next refresh (screens poll every 30 seconds).
- Per-phone limits (entries per participant, a short wait between entries) and ScreenTinker's own
  per-address rate limit and 16 KiB body cap apply to every request.
- A leaked or abused QR code: Screens and QR > **Revoke and replace codes**. Every printed code and
  every widget using the old display code stops working; paste the new display code into widgets.

## Sealing and the reveal

- With no separate deadline, collection ends at the reveal time. With neither date, collection stays open until manually closed.
- At the submission deadline the scheduler seals the campaign (scheduled, if a reveal is set).
- At the reveal time the scheduler reveals it. "Reveal" by hand is accepted only after the reveal
  time; nothing reveals early, by hand, by the scheduler, or by an import.
- The scheduler runs every 15 seconds. If the server was down across the deadline and the reveal
  time, the first pass after start seals AND reveals (tested), and Scheduled reveals shows how late
  it was. Reveals are recorded once, however many passes or processes run.
  Until that first pass, screens are already told the truth: "closed" after the deadline (no more
  invitations to take part) and "opening" after the reveal time, with no entry text until the reveal
  is recorded.
- Time comes from the server's own clock: keep it synchronised (NTP). If the wall clock jumps forward
  by more than 5 minutes between passes, reveals are held for two passes (about 30 seconds) and the
  jump is logged; after that the new time is trusted, because a server cannot tell a correction from a
  mistake. A clock that goes back never re-opens or un-reveals anything.

## What screens do when things go wrong

| Situation | Screen |
| --- | --- |
| Network loss, server down, timeouts, HTTP 5xx, rate limited | Keeps what it had, marked "Offline: showing the last update"; the countdown keeps running on the last known server time |
| Freshly loaded and the server is unreachable | "Waiting for the server..." |
| Codes revoked, campaign or workspace deleted, plugin disabled, screen outside the fence (401, 403, 404, 410) | Drops that campaign's entries at once, including the one on screen, and shows "This display is not available right now"; the QR code is hidden. It keeps asking (every minute) and recovers by itself when access returns |
| An entry hidden or rejected after the reveal | Gone at the next refresh (30 seconds) |
| Physically offline when access is revoked | Cannot know: it keeps showing what it had until it reconnects or reloads. Revocation reaches a screen only when it can talk to the server |

## Removing an entry when its author asks

Moderation > the entry's row: **Hide** takes it off every screen at the next refresh but keeps it
(moderators and backups still have it). **Delete** (workspace admins) erases it for good, with its
prediction, votes and coin links. Neither reaches copies made before: if the entry was in a public
archive you downloaded, or HolidayTinker imported it, export a fresh public archive and run
HolidayTinker's **Reconcile** (it lists the withdrawn entry and removes its copy).

## After the reveal

- **Predictions**: record what actually happened, a verdict and commentary next to each prediction.
  The original prediction never changes.
- **Voting**: if enabled, phones on the venue network can rate predictions at the voting page. It is
  a show of hands (one per browser per prediction), not a verified count.
- **Archive** when you are done. Archived campaigns still feed the Memories widget. With a retention
  period set, an archived campaign is deleted that many days later.

## The three-minute Christmas demo

Overview > **Try Christmas in three minutes** creates a separate campaign named `DEMO: ...` that opens now,
collects for 2 minutes and reveals 1 minute after sealing, on the real server clock. Approve a few
entries while it collects and watch the screens reveal them. It never changes a real campaign or any
clock. Delete it afterwards (Campaigns > open it > Delete). The API accepts other durations
(`POST /api/plugins/timetinker/demo` with `collect_seconds`, `reveal_after_seconds`).

## CypherCon 2027 runbook

1. New campaign from the **CypherCon** template (the "HACK THE FUTURE" CypherCon 2027 campaign,
   terminal theme, six questions). Set the real CypherCon 2028 reveal date and time (the template only suggests one).
2. Optional coins: Challenge coins > prefix `CC27-FN`, count, label. The CSV of serials and claim
   codes is downloaded **once**; keep it safe and print claim codes inside the packaging.
3. Screens: a "scan to take part" widget near the doors, a countdown on the main wall.
4. At CypherCon 2028: the reveal, then and now, and leaderboard widgets on the same screens; turn on
   voting and put the voting page QR on a slide.

## Christmas runbook

New campaign from **Christmas: Dear Future Me**. The suggested reveal is December 25 of the following year at 9 a.m.
in your browser’s time zone. Verify the date and zone before collecting. For a family wall, use a private capsule per person (My capsules) instead: those stay
private to each signed-in member.

## Public archives and other collections

Import and export > **Download public archive** gives only entries whose authors chose a public
visibility (never event-only, never private), that a moderator approved, that are revealed, and whose
authors ticked "keep it for future memories". It is what HolidayTinker imports as memories. Each
archive also lists, per campaign, entries that were shared but are now hidden, rejected or pending
(`withdrawn`), so the importer can remove its copies; it does not contain their text.

## Backup and restore

Four different things, on purpose:

| | What | Who | Contains |
| --- | --- | --- | --- |
| 1 | **Disaster-recovery backup** (`tools/backup.js`) | Operator with shell access | Everything of every workspace, including personal capsules, plus `secret.key` |
| 2 | **Portable campaign export** (Import and export > Download full backup) | Workspace admin | This workspace's campaigns, entries (private ones too, to be restorable), moderation history, predictions, outcomes, vote counts, coins. No personal capsules of anyone, no participant keys, no plugin secret |
| 3 | **Public archive** | Workspace editor | Only what a screen could show |
| 4 | **My capsules** | Each signed-in member | Their own capsules |

ScreenTinker's `scripts/backup.sh` does **not** include plugin data. Back up TimeTinker next to it:

```bash
# while the server runs, from the ScreenTinker server/ directory
node ../plugins/timetinker/tools/backup.js --data-dir /data --out /backups/timetinker-$(date +%F)
```

This writes a private directory (mode 0700) with a consistent, integrity-checked copy of
`timetinker.db`, `secret.key` and a `manifest.json` (counts and SHA-256). Treat it as secret: the key
signs every QR and display code.

Restore (tested into a clean environment, with identical records afterwards):

1. Stop ScreenTinker.
2. Restore ScreenTinker's own database from the **same point in time** (workspaces and accounts
   live there).
3. `node ../plugins/timetinker/tools/restore.js --from /backups/timetinker-2027-04-15 --data-dir /data`
   (checks checksums, integrity and schema; moves the current TimeTinker data aside, never deletes it).
4. Start ScreenTinker. Pending reveals happen on time; missed ones on the first pass.

| Restored without | Effect |
| --- | --- |
| `secret.key` | Printed QR codes and widget display codes stop working: Revoke and replace codes on each campaign, reprint. Receipts, coin claim codes and all data are unaffected |
| The matching core database | TimeTinker deletes nothing: its background sweep waits 7 days for a missing workspace and never deletes while every one of its workspaces is missing (it logs a warning). Restore the right core database, or delete the plugin data yourself |

Local snapshots: TimeTinker also copies its database every day in a worker thread to
`$DATA_DIR/plugin-data/timetinker/snapshots/` (the last 7, integrity-checked). Settings shows their
health. They are on the same disk: they protect against mistakes, not against losing the disk.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Phone: "Connect to the event Wi-Fi" | The phone is outside the fence, or a proxy hides its address (see Networks above). |
| Phone: "This link is not valid any more" | Codes were rotated; reprint the QR. |
| Screen: "paste a display code" | Wrong or rotated code, or a code from another workspace. |
| Screen shows the countdown but no entries after the reveal | The screen cannot reach the kiosk door (fence), or no entry is approved, consented and public. Campaign > Screens and QR > "What screens would show right now" uses the same filter. |
| Screen footer "Offline: showing the last update" | The screen lost the server; it keeps what it had and the countdown keeps running. |
| Screen: "This display is not available right now" | The server refused it: codes rotated, campaign deleted, or the screen is outside the fence. Paste the current display code, or fix the fence. It recovers by itself once allowed. |
| Settings: snapshot "Last attempt failed (disk_full)" | Free disk space; it retries on its own (30 minutes, doubling to a day). Earlier snapshots are kept. |
