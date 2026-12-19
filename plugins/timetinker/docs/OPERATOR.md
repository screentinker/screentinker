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

- At the submission deadline the scheduler seals the campaign (scheduled, if a reveal is set).
- At the reveal time the scheduler reveals it. The button "Reveal" is accepted only after the
  reveal time; nothing can reveal early, by hand or by the scheduler.
- If the server is down at the reveal time, the reveal happens on the first scheduler pass after it
  comes back (within seconds of boot) and Scheduled reveals shows how late it was.
- A wall clock that jumps forward a lot holds reveals for two passes (about 30 seconds) and logs it.

## After the reveal

- **Predictions**: record what actually happened, a verdict and commentary next to each prediction.
  The original prediction never changes.
- **Voting**: if enabled, phones on the venue network can rate predictions at the voting page. It is
  a show of hands (one per browser per prediction), not a verified count.
- **Archive** when you are done. Archived campaigns still feed the Memories widget. With a retention
  period set, an archived campaign is deleted that many days later.

## The five-minute demo

Overview > **Run a five-minute demo** creates a separate campaign named `DEMO: ...` that opens now,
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

New campaign from **Christmas: Dear Future Me** (reveal suggested for 25 December 2027, 09:00 UTC; set
your zone). For a family wall, use a private capsule per person (My capsules) instead: those stay
private to each signed-in member.

## Backup and restore

- **In-app**: Import and export > *Download full backup* (workspace admins): every campaign of this
  workspace with entries, moderation history, predictions, outcomes, vote counts and coins. *Restore
  from a backup file* imports it as new campaigns. Imports are capped at 8 MiB (about 10,000 entries).
- **Files**: TimeTinker keeps everything in `$DATA_DIR/plugin-data/timetinker/`:
  `timetinker.db` (SQLite, WAL), `secret.key` (signs QR and display codes) and
  `snapshots/timetinker-YYYY-MM-DD.db` (a daily consistent copy, the last 7 kept). ScreenTinker's
  `scripts/backup.sh` does **not** copy plugin data: add that folder to your own backups. To restore,
  stop the server, put `timetinker.db` (from a snapshot) and `secret.key` back, start it. Without the
  original `secret.key`, QR and display codes must be replaced (Revoke and replace codes); receipts and
  coin claim codes keep working.
- **Personal capsules** are only in the file backup and in each owner's own *Download my capsules*;
  the workspace backup never contains other people's private capsules.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Phone: "Connect to the event Wi-Fi" | The phone is outside the fence, or a proxy hides its address (see Networks above). |
| Phone: "This link is not valid any more" | Codes were rotated; reprint the QR. |
| Screen: "paste a display code" | Wrong or rotated code, or a code from another workspace. |
| Screen shows the countdown but no entries after the reveal | The screen cannot reach the kiosk door (fence), or no entry is approved, consented and public. Campaign > Screens and QR > "What screens would show right now" uses the same filter. |
| Screen footer "Offline: showing the last update" | The screen lost the server; it keeps what it had and the countdown keeps running. |
