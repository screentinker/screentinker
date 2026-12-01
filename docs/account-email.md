# Accounts: changing the email address

An account's email address is what it signs in with, and what password resets, invitations and
notices are sent to. It can be changed in two ways (#965). The rules live in
`server/lib/email-change.js`.

## By the account holder

**Settings, Account, Change email.** Available to password and passkey accounts. A single sign-on
account's address is whatever its identity provider sends, and sign-in finds the account by that
address, so it is changed at the identity provider (and by SCIM, or an organization admin, below).

1. The person proves they are at the keyboard, by the same rule as deleting the account
   ([accounts.md, Re-authentication](accounts.md#re-authentication)): the password, plus the
   two-factor code when it is on, or a sign-in in the last 10 minutes for an account with no
   password.
2. The new address is held as **pending**. A link valid for 24 hours goes to the new address, and a
   notice goes to the current one, so a change the owner did not ask for shows up in a mailbox they
   still have. Settings shows the pending address with **Cancel change**.
3. The address changes only when the link is confirmed. As with every emailed link (#876) the link
   shows a button and only the button acts, because mail filters open links before people do.
   Confirming marks the address verified, clears any password-reset or verification link that was
   sent to the old address, updates the Stripe customer's email, and sends the old address a
   "your address was changed" notice. Sessions stay signed in.

Refused: an address another account uses (checked again at confirm time), an address at a domain
whose organization requires single sign-on (the same rule as registration), and any change on a
server that cannot send email (there would be no way to prove the new address).

## By an organization admin

**Members, Whole organization, Change email**, for an owner or admin of the organization whose own
address is verified.

⚠️ Only for people the organization's **own single sign-on** signs in, and only to an address on
one of its **verified domains**: the rule SCIM provisioning already applies. For anyone else the
button does not appear and the API answers `409 not_org_identity`. An admin who could point a
password account at an inbox they read could reset its password and take the account over. For a
single sign-on account the organization already controls the identity provider that vouches for
the address, so the change grants nothing new: it brings the account in line after the person was
renamed at the provider. It is written straight away, and both addresses get a notice.

## API

Dashboard session (JWT) only, like every `/api/auth` route.

| Route | What it does |
|---|---|
| `GET /api/auth/me/email` | `{ email, blocked, pending: { email, expires_at } \| null, can_send_mail, reauth }`. `blocked` is `null`, `sso`, `disabled` or `session_not_eligible`. |
| `POST /api/auth/me/email` | Body `{ email, password?, code? }`. Answers `{ ok, pending }`. Errors: `400 invalid_email`/`same_email`, `403 sso_required`, `403 reauth_failed`/`reauth_code_required`/`reauth_recent_sign_in_required`, `409 email_taken`/`sso_managed`/`email_not_configured`, `429` (5 per minute per IP, and the login / TOTP lockout). |
| `DELETE /api/auth/me/email` | Cancels a pending change. `{ ok, cancelled }`. |
| `GET /api/auth/confirm-email-change?token=` | The emailed link: a page with a confirm button. Changes nothing. |
| `POST /api/auth/confirm-email-change` | The button. Redirects to `#/login?email_changed=1`, or `?email_change_error=taken\|invalid`. |
| `PUT /api/organizations/:orgId/members/:userId/email` | Org admin. Body `{ email }`. Errors: `400 invalid_email`/`same_email`/`domain_not_verified`/`use_settings`, `403 email_unverified`, `404`, `409 not_org_identity`/`email_taken`. |
