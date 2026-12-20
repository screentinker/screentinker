# Proposed release notes: TimeTinker 1.0.0-experimental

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

- Disaster-recovery backup and restore tools (`plugins/timetinker/tools/`); ScreenTinker's own
  backup script does not include plugin data, so add them to your routine.

Known limitations: text only (no photos or video yet); no email delivery; internet-facing submissions
need a separate ingress that is not part of this version; a screen that is physically offline
keeps showing what it had until it reconnects, even if access was revoked meanwhile; sharing a private capsule with chosen
people is not available yet; ScreenTinker's backup script does not include plugin data (see the
operator guide). A scheduled reveal is enforced by the server, not by cryptography.
