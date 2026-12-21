# Proposed release notes: TimeTinker 1.2.0-experimental

**New (experimental, optional): TimeTinker, digital time capsules for your screens.** Capture today.
Discover tomorrow.

- Collect messages and predictions from phones by QR code, moderate them, and reveal them on a date
  you choose on countdown, reveal, then-and-now, leaderboard and memories widgets.
- Private by default; public display needs the author's consent and a moderator. Screens never
  receive anything before its reveal time.
- Templates for CypherCon, Christmas, New Year's Eve, graduations, team reviews, anniversaries and
  family memories, plus a five-minute demo mode.
- Personal capsules for signed-in members, prediction outcomes and audience votes, challenge coin
  serials with private claim codes, versioned export and import.
- Self-hosted only: enable with `PLUGINS_ENABLED=true` and Admin > Plugins. Phones and screens must
  be on the site network (LAN fence). Not available on screentinker.com hosted.

- Event-only entries stay at the event: they are shown on that event's screens and never written to
  a public archive. Keeping an entry for future memories (another collection, next year's screens)
  is a separate, optional consent on the phone; older entries never gain it.
- Public archives say which earlier entries were withdrawn, so HolidayTinker can reconcile its copies.
- Organizers can delete a single entry for good when its author asks.
- Disaster-recovery backup and restore tools (`plugins/timetinker/tools/`); ScreenTinker's own
  backup script does not include plugin data, so add them to your routine.

Known limitations: copies already downloaded or imported elsewhere are not changed when an entry is
hidden or deleted here (reconcile them from a fresh archive); text only (no photos or video yet); no email delivery; internet-facing submissions
need a separate ingress that is not part of this version; a screen that is physically offline
keeps showing what it had until it reconnects, even if access was revoked meanwhile; sharing a private capsule with chosen
people is not available yet; ScreenTinker's backup script does not include plugin data (see the
operator guide). A scheduled reveal is enforced by the server, not by cryptography.

- **Christmas snow globe (1.2.0).** Christmas campaigns (festive theme) show their screens beside an
  illuminated snow globe holding a wax-sealed letter, with drifting golden light, letter-style
  type and a gentle "unseal" as each entry appears. On by default for festive campaigns
  ("Christmas snow globe artwork" on each widget); other themes are unchanged. Reduced motion stills
  it. The artwork travels inside the page (about 0.35 MB), so it works offline.
