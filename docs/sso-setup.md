# Single sign-on — setup guide

How to turn on SSO, for the two people who need it: the **operator** running the server, and an
**organization admin** bringing their company's own identity provider.

Everything below is OpenID Connect. One flow — Authorization Code with PKCE, completed server-side —
so the browser never talks to the provider directly and there is no SDK to load.

---

## Contents

- [Which kind of SSO do you want?](#which-kind-of-sso-do-you-want)
- [Operator: Google](#operator-google)
- [Operator: Microsoft / Entra ID](#operator-microsoft--entra-id)
- [Operator: any other provider](#operator-any-other-provider)
- [Organization admin: bring your own provider](#organization-admin-bring-your-own-provider)
- [Organization admin: SAML 2.0](#organization-admin-saml-20)
- [Organization admin: Active Directory / LDAP](#organization-admin-active-directory--ldap)
- [Requiring SSO for your organization](#requiring-sso-for-your-organization)
- [Linking an existing account](#linking-an-existing-account)
- [What users see at sign-in](#what-users-see-at-sign-in)
- [Troubleshooting](#troubleshooting)

---

## Which kind of SSO do you want?

There are two, and they are configured in completely different places.

| | Instance-wide | Per-organization |
|---|---|---|
| Configured by | the **operator**, in environment variables | an **org owner/admin**, in Settings → Single sign-on |
| Restart needed | yes | no |
| Who sees the button | everyone, on the login page | only people at that organization's **verified** domains |
| Typical use | "Sign in with Google" for anyone | a customer wiring up their own Entra/Okta tenant |

An organization's provider **overrides** the instance's for its own verified domains, and never
appears publicly — the login page reveals it only after someone enters an address at one of those
domains, so a guessed domain cannot confirm who your customers are.

---

## Operator: Google

Google is the simplest: one fixed issuer, and it reports whether an address is verified.

1. **console.cloud.google.com** → create a project (a dedicated one — if you reuse an auto-created
   AI Studio project and later tidy those up, you take sign-in down with it).
2. **Google Auth Platform** (formerly "OAuth consent screen"):
   - **App name** — users see this on the consent screen
   - **Audience**: External
   - Support and contact email
   - Scopes: nothing to add. `openid`, `email` and `profile` are implicit and non-sensitive, so
     **no Google verification review is required**.
3. **Clients → Create client → Web application**
   - **Authorized redirect URI**, exactly:
     ```
     https://your-domain.example/api/auth/oidc/google/callback
     ```
   - Leave *Authorized JavaScript origins* empty — the exchange is server-side.
4. **Audience → Test users**: while publishing status is *Testing*, only listed accounts can sign
   in. Add yourself, or **Publish app** (safe here, given the scopes).
5. Set the environment:
   ```bash
   GOOGLE_CLIENT_ID=…apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=…      # a Web application client needs one
   ```

> Google matches redirect URIs byte for byte. No trailing slash, `https` not `http`.

---

## Operator: Microsoft / Entra ID

Microsoft needs one decision up front: **whose accounts are signing in?** That decides both the app
registration and, crucially, the tenant ID you configure.

### The rule that catches everyone

`MICROSOFT_TENANT_ID` is **not** "where the app is registered". It is the directory that
**authenticates the user**, because it is what the ID token's `iss` will say. Those are different
things whenever the two differ — most obviously for personal accounts.

| Who signs in | Supported account types | `MICROSOFT_TENANT_ID` |
|---|---|---|
| Personal Microsoft accounts (outlook.com, hotmail, …) | **Personal Microsoft account users** | `9188040d-6c67-4c5b-b112-36a304b66dad` (Microsoft's consumer directory) |
| Your own staff | **Single tenant** | your **Directory (tenant) ID** |

⚠️ **`common`, `organizations` and `consumers` are refused, deliberately.** Two reasons that point
the same way. They cannot work: Microsoft's multi-tenant metadata advertises the issuer as the
literal template `https://login.microsoftonline.com/{tenantid}/v2.0`, so `iss` can never match. And
the obvious workaround is dangerous — accepting that template means accepting tokens from *every*
Azure tenant, which is [nOAuth](https://www.descope.com/blog/post/noauth): any tenant admin can set
an arbitrary, unverified `email` on one of their own users and be issued a session as that address.
Safe multi-tenant support needs per-tenant pinning (allowlist `tid`, key accounts on `oid`+`tid`
rather than email) and is not implemented. Setting one of these disables Microsoft sign-in with a
warning at boot rather than failing quietly.

### Steps

1. **portal.azure.com** → Entra ID → App registrations → **New registration**
   - **Name** — users see this on the consent screen
   - **Supported account types** — per the table above
   - **Redirect URI**: platform **Web**, value
     ```
     https://your-domain.example/api/auth/oidc/microsoft/callback
     ```
     ⚠️ **Web, not SPA.** A SPA registration is rejected at the token endpoint, because this exchange
     runs server-side and sends no browser `Origin`.
2. **Certificates & secrets → New client secret** → copy the **Value** (shown once, not the ID).
   A Web registration is a confidential client; the exchange fails without it.
3. **Token configuration → Add optional claim → ID → `email`.** Without it the token can arrive with
   no address at all, which fails as `no_email`.
4. Set the environment:
   ```bash
   MICROSOFT_CLIENT_ID=…
   MICROSOFT_TENANT_ID=…        # see the table — NOT necessarily the directory the app lives in
   MICROSOFT_CLIENT_SECRET=…
   ```

> **Entra never sends `email_verified`.** ScreenTinker treats a tenant-pinned Microsoft provider as
> vouching for the address rather than demanding a claim Microsoft does not emit — safe because the
> operator chose that provider and it is pinned to one directory. An explicit `email_verified: false`
> is still refused.

---

## Operator: any other provider

Okta, Auth0, Keycloak, Authentik, Zitadel — anything with a discovery document:

```bash
OIDC_PROVIDERS=okta,authentik              # comma-separated slugs
OIDC_OKTA_ISSUER=https://example.okta.com  # the base URL whose /.well-known/openid-configuration describes it
OIDC_OKTA_CLIENT_ID=…
OIDC_OKTA_CLIENT_SECRET=…                  # optional — PKCE means a public client works
OIDC_OKTA_NAME=Okta                        # optional button label
OIDC_OKTA_SCOPES=openid email profile      # optional
OIDC_OKTA_ASSUME_EMAIL_VERIFIED=true       # only if it verifies addresses but omits the claim
OIDC_OKTA_DOMAIN_JOIN=true                 # optional, see below
```

`OIDC_<SLUG>_DOMAIN_JOIN=true` lets a first sign-in through this provider join an organization that
verified the address's domain and opted in (see [Joining your organization on first
sign-in](#joining-your-organization-on-first-sign-in)). Set it only for a provider whose users are
all managed by their own organization's directory. Leave it off for a provider where people can
sign themselves up, that brokers personal logins (Google, GitHub and so on), or that federates
other organizations' identity providers (for example Auth0 or Okta with B2B connections): such a
provider can call a personal account, or another customer's account, on a work address "verified".

Redirect URI is `https://your-domain.example/api/auth/oidc/<slug>/callback`.

Set **`APP_URL`** so the redirect URI is pinned to one origin. It must match your provider's
registration exactly, and deriving it from the request `Host` would both break behind a second
hostname and take its value from the caller.

---

## Organization admin: bring your own provider

No environment variables, no restart, no operator involvement.

1. **Settings → Single sign-on → Add provider**
   - **Issuer** — for Entra, `https://login.microsoftonline.com/<your-tenant-guid>/v2.0`
   - **Client ID** and **Client secret** from your own app registration
   - **Email domains** you intend to claim
2. Copy the **redirect URI** shown in Settings and register it with your provider. It carries a
   generated slug, so two customers can neither collide on nor guess each other's.
3. **Verify each domain.** Publish the TXT record shown:
   ```
   _screentinker-verify.<your-domain>   TXT   st-verify=<token>
   ```
   Then press Verify. An unverified claim lapses after 8 hours and releases the domain.

Your provider may only assert addresses at domains you have **proved** you control. A domain can be
claimed by one organization only; a second claim is refused.

> Proof by CNAME is not accepted — it would need a wildcard zone we do not operate, and would turn a
> subdomain takeover into an apex takeover.

Once a domain is verified, your provider is trusted to assert addresses in it even if it omits
`email_verified` (as Entra does) — the DNS proof stands in for the claim. A provider that has
verified nothing assumes nothing.

### Joining your organization on first sign-in

Anyone who signs in through your provider for the first time becomes a member of your organization
(organization member, and viewer in its first workspace). An admin can raise their role afterwards.

People at your verified domains can also join when they use the **instance's own** sign-in button
instead of yours (the operator's "Sign in with Google", for example), rather than getting an empty
workspace of their own. This is **off by default**. Turn it on in **Settings → Single sign-on → Add
people at our verified domains when they sign in with this server's own buttons**. It then applies
only when **all** of these hold:

- the address's domain is exactly one you verified (`acme.com` does not cover `eng.acme.com`), and
  your provider is enabled
- the operator allows it for that button:
  - **Google**: always, but only for an account your Google Workspace manages for that same domain
    (Google's `hd` claim). A personal Google account registered on a work address does not join.
    An address on a secondary or alias domain of your Workspace does not join either, because `hd`
    names the primary domain.
  - **Microsoft**: never. Entra does not say whether an address is verified, and its `email` can be
    set to anything by an admin of that tenant.
  - **any other provider**: only if the operator set `OIDC_<SLUG>_DOMAIN_JOIN=true`
- the provider states `email_verified: true` (an omitted claim is not enough here)
- it is their first sign-in, or they are not in any organization yet. Existing accounts are never
  moved or added to a second organization
- they have no pending invitation (the invitation decides where they go)
- they were not removed from your organization by an admin (an invitation lets them back)
- your organization does not provision people through SCIM (with SCIM, your identity provider
  decides who is a member)

Otherwise they sign in exactly as before. Public mail domains (gmail.com, outlook.com and so on)
never join anyone. If your organization **requires** SSO, the instance's buttons are refused for
your domains altogether; see below.

> Joining through the instance's button does not pass through your identity provider, so its app
> assignments, conditional access and MFA are not consulted. If you rely on those to decide who may
> use ScreenTinker, leave this off and have people use **Sign in with single sign-on** instead.

---

## Organization admin: SAML 2.0

For identity providers you'd rather connect over SAML: Okta, Entra ID (Enterprise applications),
ADFS, Google Workspace, OneLogin, PingFederate, JumpCloud and so on.

1. **Settings → Single sign-on → Add provider**, and choose **SAML 2.0**.
2. Paste your IdP's **metadata XML**. It fills in the IdP entity ID, the sign-in URL and the
   signing certificate. You can also enter those three by hand.
3. Enter the **email domains** you intend to claim, and save.
4. Settings now shows three values. Give them to your IdP:
   - **SP entity ID (audience)**, `https://<server>/api/auth/saml/<slug>/metadata`
   - **ACS URL** (HTTP-POST), `https://<server>/api/auth/saml/<slug>/acs`
   - **SP metadata URL**: the same address as the entity ID. Some IdPs can import from it.
5. In the IdP, send the user's email address as an attribute named `email` (`mail` and the usual
   Microsoft claim URIs work too), or use an email-format NameID. The NameID must stay the same
   for each person: it is what we match an account on. Use a **persistent**, email-address or
   unspecified-but-stable NameID format. A **transient** NameID (a new random value at every
   sign-in) is refused with an error that says so, because it would sign someone in once and lock
   them out the next time.
6. **Verify each domain** with a DNS TXT record, exactly as for OIDC above.

What we require of every sign-in:

- **The assertion itself is signed** with the certificate you gave us. A signed response that
  wraps an unsigned assertion is refused.
- **It answers a sign-in we started, in the same browser.** IdP-initiated sign-in (clicking the
  tile in an IdP's app portal) is refused. Start from the ScreenTinker sign-in page instead: type
  your email and choose **Continue with single sign-on**. Starting a sign-in sets a short-lived
  cookie (`st_saml_tx`, 10 minutes) that ties it to the browser, so a response can't be posted
  from someone else's browser to sign them into a different account. That cookie has to survive
  the IdP's cross-site POST back to us, which browsers allow only over **HTTPS**, so SAML sign-in
  needs the server on HTTPS. Starting a second sign-in in another tab replaces the first one.
- **It comes from your IdP.** The assertion's Issuer must be the IdP entity ID you configured
  (a trailing `/` is ignored on both sides).
- **It's addressed to us and still current.** The audience must match, and there are 3 minutes of
  clock skew allowed.
- **It hasn't been used before.** Replaying a captured response fails.
- **The email is in one of your verified domains.**

Only the HTTP-Redirect binding is supported for the sign-in request. Every common IdP offers it.

To **rotate a certificate**, paste the old and the new certificate into the certificate field, one
after the other (up to four), and save. Remove the old one once the IdP has switched. **Test** on
the provider shows the certificate's expiry date.

Everything after the assertion is checked follows the same rules as OIDC: domain confinement,
**Require SSO**, account adoption, and joining your organization on first sign-in.

---

## Organization admin: Active Directory / LDAP

For an organization whose people sign in with an on-premises Active Directory or another LDAP
directory (OpenLDAP, FreeIPA, 389 Directory Server and so on), and that does not run an identity
provider in front of it. If you have Entra ID, Okta, ADFS or similar, prefer OIDC or SAML above:
they keep the password away from this server altogether.

**Where it fits.** This is mainly for **self-hosted and air-gapped** installs, where ScreenTinker
runs on the same network as the domain controllers. On the hosted service, the server would have to
reach your directory over the internet, which means publishing LDAPS (port 636) to the internet.
Most organizations should not do that; use OIDC or SAML instead.

### How sign-in works

1. The person types their work address on the login page and presses **Next**. The page learns
   that the address's domain uses a directory, and asks for the password with a note saying it is
   their work (directory) password.
2. The server connects to your directory over TLS, binds as the **service account**, and searches
   the **user search base** with the **search filter** for exactly one entry.
3. If you set an **admission group**, the entry must be a member of it.
4. The server binds **as that entry** with the typed password, on a separate connection.
5. From here it is the same as OIDC and SAML: the address must be in one of your **verified
   domains**, **Require single sign-on** applies, and a first sign-in creates the account and adds
   it to your organization.

The password is checked by your directory and is never stored here.

Someone at the domain who still has a password for ScreenTinker itself (typically the admin who set
the directory up) can choose **Use a password for this site instead** under the password box. That
choice is not offered when the organization requires single sign-on, because such a password is
refused anyway.

Not available for directory providers: the ScreenTinker Manager app's single sign-on hand-off and
content request forms that require single sign-on (both need a redirect to an identity provider).

### Setting it up

1. **Settings → Single sign-on → Add provider**, and choose **Active Directory / LDAP**.
2. Fill in:
   - **Server URL**: `ldaps://dc1.acme.local:636`, or `ldap://dc1.acme.local:389` with **StartTLS**
     ticked. A connection without TLS is refused: plain `ldap://` without StartTLS cannot be saved,
     and a server that refuses StartTLS fails the sign-in rather than continuing in clear text.
   - **CA certificate** (optional): the PEM of the CA that issued the directory's certificate,
     typically your internal AD Certificate Services root. When set, only this CA is trusted. The
     certificate's name must match the host in the URL.
   - **Bind DN** and **Bind password**: a read-only service account that can search the users. The
     password is stored encrypted (like the OIDC client secret), is never shown again, never leaves
     the server through the API, and is not included in organization exports or mesh replication.
     Leave it blank when editing to keep the stored one, unless you change the server URL,
     StartTLS, the CA certificate or the bind DN: then it must be typed again, so nobody can point
     the stored password at a different server without knowing it.
   - **User search base**: for example `OU=Staff,DC=acme,DC=local`.
   - **User search filter**: `{{email}}` is the address typed at sign-in and `{{username}}` is the
     part before the `@`. Both are escaped (RFC 4515) before they are put in the filter. The default
     is `(mail={{email}})`.
   - **Email attribute** (default `mail`) and **Name attribute** (default `displayName`). The email
     attribute decides which ScreenTinker account a person becomes, so it must be one that **only
     directory administrators can change** (not a self-service attribute) and that is **unique** in
     the search base. A search that matches two entries is refused, but a person who can edit their
     own `mail` can make it say a colleague's address.
   - **Only members of this group** (optional): the full DN of a group. People outside it cannot
     sign in.
   - **Failed attempts before lockout** and **Lockout window**: see below.
   - **Email domains**, verified with a DNS TXT record exactly as for OIDC.
3. Save, type an address into the box under the provider and press **Test connection**. It connects,
   binds as the service account, reads the search base and looks the address up (and checks the
   group). It never checks anyone's password, so it never counts towards a lockout. It only ever
   tests the saved settings, and is limited to 10 tests per 10 minutes per organization and per
   admin.

The directory host is an outbound address like any other: a private or loopback address must be
allowed with `OUTBOUND_ALLOW_HOSTS` (or `OUTBOUND_ALLOW_PRIVATE`), see
[outbound-requests.md](outbound-requests.md). On a self-hosted install that is usually
`OUTBOUND_ALLOW_HOSTS=dc1.acme.local,dc2.acme.local`.

### Active Directory notes

- **UPN or sAMAccountName.** People usually type their email address. If it is also their user
  principal name, use `(userPrincipalName={{email}})`. If their pre-Windows-2000 logon name is the
  part before the `@`, use `(sAMAccountName={{username}})`. To skip disabled accounts in the search,
  use `(&(sAMAccountName={{username}})(!(userAccountControl:1.2.840.113556.1.4.803:=2)))`. (A
  disabled account cannot bind anyway; the filter just makes the answer come sooner.)
- **The address that signs in is the one in the email attribute** of the entry the search found,
  which may differ from what was typed (for example someone who typed their UPN). It must be in one
  of your verified domains.
- **LDAPS on port 636** needs a certificate on each domain controller (AD Certificate Services
  issues one automatically to domain controllers when it is installed). Use the domain controller's
  name exactly as it appears in its certificate, and paste your CA's root certificate. StartTLS on
  389 works too.
- **Global catalog.** In a multi-domain forest, search the global catalog (`ldaps://dc1:3269`)
  with the forest root as the base, so users of every domain are found.
- **Group membership** is direct membership (`member` on the group, or `memberOf` on the user).
  Nested groups are not followed.

### Lockout: stopping before your directory does

Every failed attempt also lands in your directory, which keeps its own count and locks the account
for everything that person uses. So ScreenTinker has its own lockout, which must trip **first**:

- Set **Failed attempts before lockout** BELOW your directory's account lockout threshold (default
  here: 3).
- Set the **Lockout window** AT OR ABOVE your directory's "Reset account lockout counter after"
  (default here: 30 minutes).

The window slides, so no more than that many failed attempts for one account reach your directory
inside it. Attempts are counted per typed address and per directory account, so different spellings
of one account share a count. Each attempt is counted before your directory is asked (and given
back if it succeeds), and only one attempt per account can be in progress at a time, so sending many
requests at once does not get more of them through. Separately, each client address is limited to
10 sign-in requests a minute and 20 failed directory sign-ins per 15 minutes across all addresses. A locked-out attempt
gets exactly the same answer as a wrong password, so the login page never tells anyone whether an
account exists. Lockouts are in memory and clear when the server restarts. Remember that people
also fail passwords on their own computers and phones, which your directory counts and we cannot
see: leave headroom.

### What is recorded

Successful sign-ins appear in the activity log as for any other sign-in, failed ones as
`auth:login_failed` with the reason (wrong password, not found, not in the group, locked), and a
lockout as `auth:login_locked`. Creating, changing (which settings, by name) and testing the
provider are logged too. No password is ever written to a log.

### Two-factor authentication

A directory checks a password and nothing else, unlike an OIDC or SAML identity provider, which can
require MFA itself. So people who sign in through a directory provider can turn on **two-factor
authentication (TOTP)** under **Settings → Account**, and once they have, every directory sign-in
asks for the code (or a recovery code, or a passkey) after the password, exactly like a password
sign-in. We recommend it for everyone, and especially for organization owners and admins. An
account that had TOTP as a password account keeps it when it moves to directory sign-in. (OIDC and
SAML accounts still cannot enrol TOTP here: their identity provider owns MFA.)

When the code is needed, the directory password alone changes nothing: the account is not adopted
and does not join your organization until the code has been entered. The second step after a
directory password is a TOTP or recovery code; a passkey cannot be used for it.

### Known limits

- **Lockout can be used against a person.** Anyone who knows an address can make a few wrong
  attempts and keep that person locked out of ScreenTinker for the window. That is the deliberate
  trade: the alternative is letting the same attempts through to your directory, which would lock
  them out of everything. Their directory account itself is not affected.
- **Lockout counters live in each server process** and are forgotten on restart. With several
  servers behind a load balancer, each one counts separately, so set the attempts low enough that
  the number of servers times the attempts stays under your directory's threshold.
- **Response timing.** An address that is not found gets a dummy bind (to a name that cannot exist,
  with a random password) so it takes about as long as a wrong password. The two still differ by
  whatever your directory takes to look the name up, which can be measurable over many attempts.
- **Unknown addresses show up in your directory's logs.** The dummy bind for an address that is not
  found is a failed bind as a name that does not exist, so each such attempt adds one "unknown
  user" failure event to your directory's audit log (event 4625 on Active Directory). It cannot lock
  any account. The rate limits above bound how many there can be.
- **Paste your internal CA.** Without a pasted CA certificate, any publicly trusted certificate for
  the directory's host name is accepted. Someone who controls DNS for that name (for example an
  organization admin who also runs your public DNS) could get such a certificate for a server of
  their own, point the name at it, and receive the service account's password in the bind. Pasting
  the internal CA that issued your domain controllers' certificates closes this: only that CA is
  trusted.
- **One connection per attempt.** If the directory drops the connection in the middle of a sign-in,
  the attempt fails rather than reconnecting, because the library would reconnect without
  StartTLS.

### Empty passwords

An empty password is refused before the directory is contacted. Active Directory treats a bind with
an empty password as an anonymous bind and reports success, so without this anyone could sign in as
anyone.

---

## Requiring SSO for your organization

**Settings → Single sign-on → Require single sign-on.** Then, for anyone at your verified domains:

- passwords are refused
- other providers are refused, **including the instance's own Google/Microsoft** — otherwise
  "requires SSO" would just be renaming the bypass

⚠️ **Enabling this clears the passwords** of members at your verified domains. That is not reversible
without a reset.

Turning it **off** requires a platform administrator to approve the request, so one compromised org
admin cannot quietly reopen password login. Plan for that turnaround before you enable it.

---

## Linking an existing account

Signing in with a provider never takes over an account that already has a password — otherwise
anyone who could get a provider to assert your address would inherit your account. Link it
deliberately instead:

**Settings → Sign-in method → Link `<provider>`**

- An account has **one** credential. Linking **deletes** the password; afterwards you sign in with
  the provider only.
- **Unlink** asks for a new password and applies both changes together, so the account is never left
  without a way in.
- The provider account must use the **same email address** as the ScreenTinker account.
- Only the providers this server offers can be linked — an organization's own provider cannot attach
  itself to an account.

> ⚠️ If you link the **platform administrator** account, that provider becomes the only way in.
> Should it break, recovery is `scripts/reset-admin.js` on the server, not the login page.

---

## What users see at sign-in

The login page asks for an email address first and shows the password box only after you continue.
That is what lets it check whether the address belongs to an organization with its own provider
*before* offering a credential — so someone whose company requires SSO is shown that, rather than a
password box that was going to be refused. Correcting the address takes you back a step.

The instance's own providers are shown throughout.

---

## Troubleshooting

Errors appear as a message on the login page (or Settings, when linking). The exact code is in the
URL as `sso_error=…`, and the server logs a matching `[oidc]` line with the underlying reason.

| Code | What it means | Usual cause |
|---|---|---|
| `unknown_provider` | No such provider on this server | Slug typo; or `MICROSOFT_TENANT_ID` is multi-tenant, so Microsoft was disabled at boot — check the `[sso]` warning |
| `provider_unavailable` | Discovery or the token exchange failed | Wrong issuer URL; no outbound network; **missing client secret** on a confidential client |
| `provider_refused` | The provider itself said no | Consent declined; conditional-access policy; account not on the Google test-user list |
| `expired` | The round trip took too long | Left the tab open; started over in another tab |
| `bad_state` / `no_code` | The response did not match the request | Started in one browser and returned in another; a redirect URI that does not match the registration |
| `verification_failed` | The ID token did not verify | **Wrong tenant** — the log prints the `iss` actually seen; clock skew; wrong client ID |
| `no_email` | The token carried no address | Entra: add the **`email`** optional claim under Token configuration |
| `email_unverified` | The provider would not vouch for the address | The provider sent `email_verified: false`; or it omits the claim and is not eligible to assume (an org provider with no verified domain) |
| `account_exists_local` | That address already has a password | Sign in with the password, then **Settings → Sign-in method → Link** |
| `account_exists_other_provider` | The account belongs to a different provider | Unlink first, or sign in with the provider that owns it |
| `subject_mismatch` | Same address, different provider subject | The address was reassigned. Deliberate: it stops a recycled mailbox inheriting an account |
| `domain_not_allowed` | The provider asserted a domain it has not verified | Verify the domain, or check which address the provider is actually sending |
| `sso_required` | The organization requires its own provider | Use the organization's button, not the password box or an instance provider |
| `registration_disabled` | New accounts are turned off | The address has no account and self-registration is disabled |
| `link_email_mismatch` | The provider account has a different address | Sign in to the provider with the same address as the account |
| `link_already_used` | That provider identity is linked elsewhere | Unlink it from the other account first |

For an **Active Directory / LDAP** provider, errors are shown on the login page directly. "Invalid
email or password" covers a wrong password, an address the search did not find (or found twice),
someone outside the admission group, and a locked-out account, deliberately alike. "Your
organization's directory could not be reached" means the server could not connect, the TLS
certificate was not trusted, or the service account bind failed; **Test connection** says which,
and the server logs an `[ldap]` line with the underlying reason.

### Checks worth doing first

```bash
# What the server thinks is configured (public endpoint)
curl -s https://your-domain.example/api/auth/config

# Does the start URL carry the right issuer and redirect?
curl -s -o /dev/null -D - https://your-domain.example/api/auth/oidc/google/start | grep -i location

# Boot warnings, and every login outcome
docker logs <container> 2>&1 | grep -E '\[sso\]|\[oidc\]'
```

`/api/auth/config` reporting `microsoftEnabled: false` while `MICROSOFT_CLIENT_ID` is set almost
always means the tenant ID was rejected — look for the `[sso]` line at boot.
