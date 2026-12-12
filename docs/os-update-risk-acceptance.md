# OS update findings: snooze and formal risk acceptance

Code: `server/lib/os-risk.js` (the rules), `server/routes/os-updates.js` (`/api/os-updates/risk/*`),
`frontend/js/components/os-risk-modals.js` and the Security findings card in
`frontend/js/views/os-updates.js`. Tests: `server/test/os-risk.test.js`, `server/test/os-risk-e2e.test.js`.
User guide: `frontend/guides/digital-signage-screen-health-settings.html#snooze-accept`.

## Findings

A finding is one security warning code on one screen, from `healthWarnings()` in
`lib/device-health.js`, on a fresh report only:

| Code | Meaning |
| --- | --- |
| `os_security_updates` | security updates are waiting |
| `reboot_required` | a reboot is needed to finish updates |
| `os_upgrade_failed` | the last OS upgrade failed |
| `old_security_patch` | the device's security patch is more than six months old |

Other health warnings (power, heat, disk, plain non-security updates) are not findings and cannot be
snoozed or accepted.

## States

Every open finding is in exactly one state, decided in this order by `classifier()`:

1. **accepted**: the organization's latest acceptance has not expired and its snapshot names this
   screen and this code. Shows the expiry date.
2. **snoozed**: an active snooze covers it (this screen, or organization-wide; one code, or all).
   Shows the end date, who and why.
3. **overdue**: the organization's latest acceptance has expired.
4. **pending**: anything else. A finding that appears mid-cycle is pending.

The dashboard groups them as accepted and current / pending or snoozed / overdue for renewal.

## Tier one: snooze

- Per screen (workspace admin) or per organization (org admin), for 7, 30 or 90 days.
- The organization's maximum is 30 days unless an org admin sets 90 (`os_snooze_max_days`).
- One click and a reason (3 to 500 characters). No typed confirmation.
- The `os_risk_snoozes` row records who (id and name), when, how long and why; the activity log
  gets an `os_finding_snoozed` line. Ending one early (`DELETE`) records `ended_by` and logs
  `os_snooze_ended`.
- A screen snooze is refused (409) when the screen has no open, unaccepted finding it would cover.

## Tier two: formal risk acceptance

- Org admins only, organization-wide. The request carries `confirm: "I accept the risk"`, compared
  exactly after trimming; anything else is a 400.
- The `os_risk_acceptances` row keeps the admin's id, name and email, the time, the phrase, and a
  JSON snapshot of every screen in the organization (all workspaces) with an open finding, and the
  findings. Every workspace in the organization gets an `os_risk_accepted` activity line.
- It expires at 00:00 UTC on the organization's fixed annual renewal date (`os_risk_renewal_md`,
  "MM-DD"; 02-29 is not allowed). The first acceptance sets the date if none is set. The expiry is
  the first renewal date more than 30 days after the acceptance, so renewing early does not move it.
- A new acceptance (the renewal) is allowed when there is none, when the latest expired (overdue),
  or in the 30 days before it expires. Otherwise 409: snooze new findings until the window opens.
- The renewal refreshes the snapshot and ends every active snooze in the organization with
  `ended_reason = 'rolled'` and `acceptance_id` set, so the snoozed findings become accepted ones.
- Changing the renewal date affects the next acceptance only; the current one keeps its expiry.

## Invariants

- No finding is dismissed for good without an acceptance on record. There is no dismiss endpoint;
  snoozes always expire; acceptance rows are never updated or deleted by the code.
- An id from another organization (a screen or a snooze) answers 404. A non-org-admin sees the
  acceptance snapshot only for their own workspace's screens.
- The routes are JWT-only (`/api/os-updates` is in `JWT_ONLY_ROUTERS`) and behind `resolveTenancy`.
- The tables are not replicated by the mesh. A trust export carries them (category `audit`); an
  import does not restore them, because screen ids change in a move.
