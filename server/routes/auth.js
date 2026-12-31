const express = require('express');
const router = express.Router();
// Anyone can call these, and every handler below lowercases, trims or hashes these fields: a
// number or an object in one of them was an unhandled TypeError. Refused up front instead.
router.use(require('../lib/api-errors').textFields(['email', 'password', 'current_password', 'name', 'token', 'mfa_token']));
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db/database');
const { generateToken, bumpTokenVersion, generateMfaPendingToken, verifyMfaPendingToken, requireAuth, requireAdmin, requireSuperAdmin, isPlatformRole, isPlatformStaff, PLATFORM_ROLES } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const { logActivity, getClientIp } = require('../services/activity');
const { authenticationFailure, AUTH_METHOD } = require('../lib/http-logging');
const totp = require('../lib/totp');
const totpLockout = require('../lib/totp-lockout');
const loginLockout = require('../lib/login-lockout');
const QRCode = require('qrcode');
const { sendSignupEmails, sendVerificationEmail, sendPasswordResetEmail, sendAccountDeletedEmail } = require('../services/signupEmails');
const passwordReset = require('../lib/passwordReset');
const emailVerify = require('../lib/emailVerify');
const actionPage = require('../lib/action-page');
const emailSvc = require('../services/email');
const { deleteUserCascade, OrgHasOtherMembersError, previewUserDelete, drainBeforeUserDelete } = require('../lib/user-deletion');
// How a log line names a person: account id + masked address, never the address (lib/log-privacy.js).
const { personRef, maskEmail } = require('../lib/log-privacy');
const config = require('../config');
const { hiddenPages, mixerAvailable } = require('../lib/hidden-pages');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const oidc = require('../lib/oidc');
const oidcProviders = require('../lib/oidc-providers');
const saml = require('../lib/saml');
const orgRemoved = require('../lib/org-removed');
const { isPublicEmailDomain } = require('../lib/public-email-domains');
const GOOGLE_ISSUER = 'https://accounts.google.com';
const passkeys = require('../lib/passkeys');
const setupCode = require('../lib/setup-code');

// Phase 2.1: find or create the user's default org+workspace. Returns the
// workspace_id to embed in the JWT. Idempotent: if the user already has
// memberships (e.g. migrated from Phase 1), returns the first one without
// creating anything.
// #12: allowCreate gates the MINT path only. An existing membership is always
// returned (idempotent). When allowCreate is false and the user has no
// membership, returns null - the caller is created org-less and an admin /
// operator assigns them to a workspace afterward.
/** Is there an unexpired workspace invite for this address? (Matched case-insensitively, as accept-invite does.) */
function hasPendingInvite(email) {
  if (!email) return false;
  try {
    // Joined to workspaces: an invite to a workspace since deleted is no invite (and /my-invites
    // could not show it, leaving the person workspace-less with nothing on screen to explain why).
    return !!db.prepare(`SELECT 1 FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id
                          WHERE lower(i.email) = lower(?) AND i.expires_at > strftime('%s','now') LIMIT 1`).get(String(email));
  } catch { return false; }
}

function ensureDefaultOrgForUser(user, { allowCreate = true, ignoreInvites = false } = {}) {
  const existing = db.prepare(`
    SELECT w.id FROM workspaces w
    JOIN workspace_members wm ON wm.workspace_id = w.id
    WHERE wm.user_id = ?
    ORDER BY wm.joined_at ASC LIMIT 1
  `).get(user.id);
  if (existing) return existing.id;
  if (!allowCreate) return null;
  // Someone who was INVITED is joining a team, not starting one: no organization of their own. The
  // dashboard accepts the invite straight after sign-in (app.js consumeAcceptInvite), which is where
  // their workspace comes from. A personal one beside it was never wanted. (This is about where they
  // land, not trials: the trial is per account either way, and lib/trial-screens.js counts re-used
  // screens per workspace for that reason.)
  // "Create my own workspace" on the no-workspace screen passes ignoreInvites: an invite must never
  // be a way to keep someone OUT (anyone can invite any address).
  if (!ignoreInvites && hasPendingInvite(user.email)) return null;

  // No memberships -> mint a fresh org and Default workspace owned by user.
  const orgId = uuidv4();
  const wsId  = uuidv4();
  const orgName = (user.name && user.name.trim())
    ? `${user.name}'s organization`
    : `${user.email}'s organization`;
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO organizations (
      id, name, owner_user_id, plan_id,
      stripe_customer_id, stripe_subscription_id,
      subscription_status, subscription_ends
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      orgId, orgName, user.id, user.plan_id || 'free',
      user.stripe_customer_id || null, user.stripe_subscription_id || null,
      user.subscription_status || 'active', user.subscription_ends || null
    );
    db.prepare(`INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')`).run(orgId, user.id);
    db.prepare(`INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, 'Default', ?)`).run(wsId, orgId, user.id);
    db.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')`).run(wsId, user.id);
  });
  tx();
  return wsId;
}

const nowSec = () => Math.floor(Date.now() / 1000);

function logFailedLogin(email, ip, reason, method = null) {
  // Pass a method for password/TOTP failures that should count toward a ban.
  // Other refusals stay in the audit log; do not decide this from the reason text.
  if (method) authenticationFailure(ip, method);
  try {
    // An attempt on an existing account names it by id and masked address (lib/log-privacy.js): the
    // row outlives the account. user_id stays NULL: the row is not the person's own activity (it
    // would count as "last active" for lib/account-cleanup.js). What was typed for NO account is
    // kept as typed: that is the evidence of guessing or enumeration, and no person's record.
    const typed = typeof email === 'string' ? email : String(email == null ? '' : email);
    const acct = typed.includes('@') ? db.prepare('SELECT id, email FROM users WHERE email = ?').get(typed.trim().toLowerCase()) : null;
    // What was typed is quoted, so it can never pose as a server-written "user <id> (...)" reference
    // (services/activity.js reveals one only at the start of a failed-login row).
    const who = acct ? personRef(acct.id, acct.email) : `typed "${typed.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    db.prepare('INSERT INTO activity_log (user_id, action, details, ip_address) VALUES (NULL, ?, ?, ?)')
      .run('auth:login_failed', `${who} - ${reason}`, ip);
  } catch {}
}

/*
 * Stamp the moment this user was last handed a session.
 *
 * ⚠️ EVERY PATH THAT MINTS A SESSION MUST CALL THIS, not just /login. It was called from the two
 * interactive login finishers only, so a user who signed up and was handed a session on the spot
 * (POST /register, below) was never stamped and read as "never logged in" for ever. On the hosted
 * instance that was 132 of 349 accounts, 43 of which were actively publishing playlists and
 * uploading content at the time. The column is read by admin views and was about to be used to
 * pick accounts for deletion, so an under-report here is not cosmetic.
 *
 * Kept separate from logSuccessfulLogin because a signup is NOT a login: it must not write an
 * `auth:login_success` row that no interactive login produced. Workspace switching (which re-mints
 * a token for an already-authenticated user) deliberately does not call either.
 */
function stampLastLogin(userId) {
  try {
    // Signing in also cancels a pending stale-account deletion notice (lib/account-cleanup.js).
    db.prepare("UPDATE users SET last_login = strftime('%s','now'), cleanup_warned_at = NULL, cleanup_delete_after = NULL WHERE id = ?").run(userId);
  } catch {}
}

function logSuccessfulLogin(userId, email, ip) {
  try {
    // Phase 2.2 writer-leak fix: stamp the user's oldest workspace so this
    // login event is queryable in tenant-scoped activity views. Multi-workspace
    // users still land on one row; the activity dashboard already shows
    // per-user context separately from per-workspace context.
    const ws = db.prepare(
      'SELECT workspace_id FROM workspace_members WHERE user_id = ? ORDER BY joined_at ASC LIMIT 1'
    ).get(userId);
    // ⚠️ The address stays plain in the person's OWN row: it is how lib/log-privacy.js learns every
    // address they signed in with, to find it in other rows when the account is deleted (a failed
    // login typed with an old one). Their own rows are masked at that point (scrubOwnRows).
    db.prepare('INSERT INTO activity_log (user_id, action, details, ip_address, workspace_id) VALUES (?, ?, ?, ?, ?)')
      .run(userId, 'auth:login_success', email, ip, ws?.workspace_id || null);
  } catch {}
  stampLastLogin(userId);
}

// ==================== Local Auth ====================

// Returns true if new account creation is allowed at this moment.
// First-user setup (empty DB) is always allowed so a fresh install can be initialized.
function canRegister() {
  if (!config.disableRegistration) return true;
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  return userCount === 0;
}

function inviteAllowsRegistration(inviteId, email) {
  if (typeof inviteId !== 'string' || !inviteId || typeof email !== 'string' || !email) return false;
  try {
    return !!db.prepare(`SELECT 1 FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id
                          WHERE i.id = ? AND lower(i.email) = lower(?) AND i.expires_at > strftime('%s','now')`).get(inviteId.slice(0, 100), email.trim());
  } catch { return false; }
}

// Register
router.post('/register', (req, res) => {
  // QA pass 3 (journey-f4): with public sign-up off (DISABLE_REGISTRATION), an INVITED person can
  // still make their account: the invite link carries its id (the credential, sent to that address),
  // and it must be an unexpired invite for exactly this email. Otherwise turning sign-up off, as the
  // platform notice suggests, would also lock out everyone the admins invite.
  if (!canRegister() && !inviteAllowsRegistration(req.body && req.body.invite_id, req.body && req.body.email)) {
    return res.status(403).json({ error: 'Public registration is disabled. Contact your administrator.' });
  }
  const { email, password, name, createOrg } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  // Which marketing button led here (data-cta on the homepage and pricing page), for the signup funnel.
  // A short label of our own, never free text: anything that is not one is dropped.
  const signupSrc = typeof req.body.signup_src === 'string' && /^[a-z0-9_-]{1,32}$/.test(req.body.signup_src) ? req.body.signup_src : null;
  /*
   * Registration accepted anything with an @ in it, so `<img/src=q/onerror=alert(1)>@acme.test`
   * became a real row — markup with no spaces, which is why it also slipped the asserted-email
   * check. Rendering is escaped now, but an address that is not an address has no business being
   * stored: it is displayed on operator screens, put in emails, and compared against domains.
   */
  if (!ASSERTED_EMAIL_RE.test(String(email).toLowerCase()) || /[<>"'`\\]/.test(String(email))) {
    return res.status(400).json({ error: 'Enter a valid email address' });
  }
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  /*
   * An organization that requires single sign-on must not have password accounts created at its
   * domains — not even by a stranger. Two things went wrong without this: the account was issued a
   * working session immediately (a bypass), and it then held the address forever, because
   * upsertFederatedUser refuses to adopt a row that has a password. Registering ceo@acme.test
   * before the real CEO's first login left that address dead in BOTH directions with no
   * self-service way out.
   */
  let ssoOnlyOrg = null;
  try {
    ssoOnlyOrg = oidcProviders.ssoOnlyForEmail(email);
  } catch (e) {
    console.error('[register] SSO-only status unavailable, refusing registration:', e && e.message);
    ssoOnlyOrg = { unavailable: true };
  }
  if (ssoOnlyOrg) {
    return res.status(403).json({
      error: 'That domain uses single sign-on. Sign in with your organization instead of creating a password.',
      code: 'sso_required',
    });
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) return res.status(409).json({ error: 'Email already registered' });

  // A fresh self-hosted server: the first account (the platform admin) needs the setup code from
  // the server log (lib/setup-code.js). Null everywhere else.
  const setupRefusal = setupCode.check(req.body.setup_code, { ip: setupCode.clientAddress(req) });
  if (setupRefusal) return res.status(setupRefusal.status).json(setupRefusal.body);

  const id = uuidv4();
  const passwordHash = bcrypt.hashSync(password, 10);

  // First user becomes platform_admin with enterprise plan (self-hosted) or free plan with Pro trial.
  // Phase 1 renamed the legacy 'superadmin' role to 'platform_admin'; new bootstrap users get the new name directly.
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  const role = userCount === 0 ? 'platform_admin' : 'user';
  const isFirstUser = userCount === 0;
  const { plan, trialStarted } = signupPlan(isFirstUser); // hosted: Pro trial; self-hosted: see signupPlan

  // Email verification: require it for a normal local signup only when we can actually send
  // the mail. The bootstrap (first) user is never gated — a fresh install must not lock out
  // its own admin — and neither is an instance with no email transport configured (a self-host
  // that can't send would otherwise strand every signup). email_verified column DEFAULTs to 1,
  // so we only ever write 0 here on the require-verification path.
  const requireVerify = !isFirstUser && emailSvc.isConfigured();
  const emailVerified = requireVerify ? 0 : 1;

  /*
   * email_proven = 0 always: typing an address into this form proves nothing about owning it, and
   * with no email transport the account is marked verified (no banner) without any mail being
   * sent. GET /my-invites hands out invite ids only to a proven address, so a stranger who
   * registers bob@ first no longer collects Bob's invites. The verification link (or a password
   * reset link) sets it to 1; the invite link itself still works for whoever was given it.
   */
  db.prepare(`
    INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, trial_started, trial_plan, email_verified, email_proven)
    VALUES (?, ?, ?, ?, 'local', ?, ?, ?, ?, ?, 0)
  `).run(id, email.toLowerCase(), name || email.split('@')[0], passwordHash, role, plan, trialStarted, trialStarted ? 'pro' : null, emailVerified);
  if (isFirstUser) setupCode.consume();
  // First- and last-touch source (lib/referral-source.js): hostnames, a landing path and UTM values
  // only, cleaned and classified here; anything malformed is dropped. Hosted only (record() no-ops).
  const touch = require('../lib/referral-source').signupMeta(req.body.attribution, { ownHost: (() => { try { return new URL(process.env.APP_URL || '').hostname; } catch (e) { return 'screentinker.com'; } })() });
  require('../lib/conversion-events').record(db, { userId: id, event: 'signup', meta: { method: 'password', ...(signupSrc ? { src: signupSrc } : {}), ...touch } });

  const user = db.prepare('SELECT id, email, name, role, auth_provider, avatar_url, plan_id, stripe_customer_id, stripe_subscription_id, subscription_status, subscription_ends, email_verified FROM users WHERE id = ?').get(id);
  // #12: org-on-create. Per-request createOrg overrides the deployment default
  // (config.autoCreateOrgOnSignup). The first user is always given an org so a
  // fresh install is never left headless. When neither applies, the user is
  // created org-less and lands on the "no workspaces yet" state until an admin
  // assigns them.
  const createOrgForUser = isFirstUser
    || (createOrg !== undefined ? !!createOrg : config.autoCreateOrgOnSignup);
  const workspaceId = ensureDefaultOrgForUser(user, { allowCreate: createOrgForUser });
  // The sign-in routes sit outside the request logger, so an account's own events are written
  // here, one row each, never with a password, code or token in it.
  logActivity(user.id, 'auth:registered', null, null, getClientIp(req), workspaceId || null);

  // Welcome + admin-notify emails (hosted instance only, idempotent, async).
  sendSignupEmails(user, req);

  // Verification email (issue a token first) whenever this signup needs to confirm its address.
  if (requireVerify) {
    const vtoken = emailVerify.issue(user.id);
    sendVerificationEmail(user, vtoken, req);
  }

  // Hosted (SELF_HOSTED unset) HARD-BLOCKS an unverified local signup: no session until they
  // click the link. Self-host is a soft nudge — fall through and issue the session; the client
  // shows a "verify your email" banner (user.email_verified === 0) with a resend button.
  if (requireVerify && !config.selfHosted) {
    return res.status(201).json({ verification_required: true, email: user.email });
  }

  // This signup is being handed a live session, so it counts as the user's most recent one. The
  // early return above (hosted + verification required) issues NO session and is deliberately not
  // stamped: those accounts really have never had one.
  stampLastLogin(user.id);
  const token = generateToken(user, workspaceId, { authTime: nowSec() });
  res.status(201).json({ token, user, current_workspace_id: workspaceId });
});

/*
 * 3.0: the account facts the app shell decides on, folded into GET /me.
 *
 * - self_hosted: conversion UI never shows when true (nor when hide_billing).
 * - subscription_status: the past-due banner (app.js) read user.subscription_status, which /me never
 *   returned, so the banner vanished on the first /me refresh. Now it is here.
 * - trial / plan: the same numbers /api/subscription/me reports, from the same getUserPlan.
 * - ui_mode / onboarded_at: per-account, server-side (a new browser keeps both).
 * Any failure degrades to the 2.x shape rather than failing /me.
 */
function accountSummary(userId, workspaceId) {
  const out = { self_hosted: config.selfHosted, ui_mode: 'advanced', onboarded_at: null,
    sponsor_prompt: false };
  try {
    const row = db.prepare('SELECT ui_mode, onboarded_at, subscription_status, created_at FROM users WHERE id = ?').get(userId);
    if (!row) return out; // support / recovery identities: full menu, no guide, no billing facts
    // Language and theme, read separately so an install still missing the columns keeps working.
    try {
      Object.assign(out, require('../lib/account-prefs').readPrefs(db.prepare('SELECT language, theme FROM users WHERE id = ?').get(userId)));
    } catch (_) { /* columns absent: the browser's own choice stands */ }
    // 'broadcast' is the full dashboard with the vision mixer as its home (views/mixer.js).
    // Broadcast (the vision mixer and everything on it) exists on self-hosted instances only.
    // #1069: ST_HIDE_MIXER takes it away too; the stored choice is kept for when the switch goes off.
    out.ui_mode = row.ui_mode === 'simple' ? 'simple' : (row.ui_mode === 'broadcast' && mixerAvailable() ? 'broadcast' : 'advanced');
    out.onboarded_at = row.onboarded_at || null;
    out.sponsor_prompt = sponsorEligible(row.created_at);
    // QA pass 3 (journey-f14): "What's new" is news only to someone who used an older version: not
    // on an install that was never upgraded, nor to an account made after this release.
    out.account_created_at = row.created_at || null;
    try { out.install_upgraded = !!db.prepare("SELECT 1 FROM app_settings WHERE key = 'last_upgraded_at'").get(); } catch { out.install_upgraded = false; }
    out.subscription_status = row.subscription_status || null;
    // Whose plan the shell talks about: the person's own, or (limits per organization) the plan of
    // the organization they are working in. A member with a trial of their own, working in an
    // organization on a paid plan, was shown "Pro trial: 14 days left" over that organization.
    const limits = require('../middleware/subscription');
    const subject = limits.limitSubject(userId, workspaceId);
    const plan = limits.subjectPlan(subject);
    if (plan && subject.scope === 'org') out.subscription_status = plan.subscription_status || null;
    if (plan) {
      out.plan_name = plan.plan_display_name || plan.plan_name || null;
      out.plan_limits = { max_devices: plan.max_devices, max_storage_mb: plan.max_storage_mb };
      // Lets the UI mark a paid feature before someone fills in a form the server will refuse.
      out.plan_features = { remote_url: !!plan.remote_url, remote_control: !!plan.remote_control };
      out.trial = {
        active: !!plan.trial_active,
        days_left: plan.trial_days_left || 0,
        end: plan.trial_end ? new Date(plan.trial_end * 1000).toISOString() : null,
        plan: plan.trial_plan || null,
        expired_at: plan.trial_expired_at ? new Date(plan.trial_expired_at * 1000).toISOString() : null,
      };
    }
  } catch (e) {
    console.warn('[auth/me] account summary unavailable:', e.message);
  }
  return out;
}

/*
 * Self-hosted only: may the dashboard ask the operator to sponsor the project (frontend
 * plan-nudges.js; it also limits the ask to platform admins who finished setup, and to the dismissals)?
 * - Off entirely with ST_HIDE_SPONSOR=true.
 * - An install that has been UPGRADED from an earlier version is established: yes, straight away.
 * - A fresh install: only once the account is SPONSOR_FRESH_INSTALL_DAYS old, so nobody is asked for
 *   money on the day they try it.
 */
const SPONSOR_FRESH_INSTALL_DAYS = 3;
function sponsorEligible(createdAt) {
  if (!config.selfHosted || config.hideSponsor) return false;
  try {
    if (db.prepare("SELECT 1 FROM app_settings WHERE key = 'last_upgraded_at'").get()) return true;
  } catch { /* no app_settings: treat as a fresh install */ }
  return !!createdAt && (Date.now() / 1000 - createdAt) >= SPONSOR_FRESH_INSTALL_DAYS * 86400;
}

/*
 * The plan a new account starts on. Hosted: a 14-day Pro trial (services/trialExpiry.js ends it).
 * Self-hosted: the first account is enterprise, and since 3.0 so is every later one unless the
 * operator asks for the 2.x trial with SELF_HOSTED_SIGNUP_PLAN=trial — a trial clock that drops a
 * colleague on the operator's own server to two screens was a nag with nobody to pay.
 */
function signupPlan(isFirstUser) {
  if (config.selfHosted && (isFirstUser || config.selfHostedSignupPlan === 'enterprise')) {
    return { plan: 'enterprise', trialStarted: null };
  }
  return { plan: 'pro', trialStarted: Math.floor(Date.now() / 1000) };
}

// Login
/** A user whose every workspace membership is on a COPIED workspace exists here only as a copy. */
function isCopiedUser(userId) {
  try {
    const r = db.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN w.origin_node_id IS NOT NULL THEN 1 ELSE 0 END) AS copied
        FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ?`).get(userId);
    return !!(r && r.total > 0 && r.copied === r.total);
  } catch (e) { return false; }
}

/*
 * A bcrypt compare against a hash nobody knows the password of, for the login paths that have no
 * real hash to check (unknown address, account without a password). Without it those answered in
 * about 1 ms against about 60 ms for a real account, which told anyone timing the reply whether
 * the address exists. Cost 10, the same as every stored hash. Made on first use, not at boot.
 */
let dummyHash = null;
function burnPasswordCompare(password) {
  if (!dummyHash) dummyHash = bcrypt.hashSync(crypto.randomBytes(18).toString('base64'), 10);
  try { bcrypt.compareSync(String(password || ''), dummyHash); } catch { /* timing only */ }
}

router.post('/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

  /*
   * The DOMAIN check runs BEFORE the account lookup, deliberately.
   *
   * Answering `403 sso_required` only for addresses that exist turned this endpoint into an
   * account-existence oracle: a wrong password got 403 for a real address and 401 for an invented
   * one. Whether a domain uses single sign-on is already public — /sso/discover answers it for
   * anyone — so refusing on the domain alone reveals nothing new, and it reveals it identically
   * for addresses that exist and addresses that do not.
   */
  /*
   * SSO-only refusal, arranged so it is neither an account-existence oracle NOR a way to brick the
   * instance.
   *
   * Two constraints pull against each other. Answering 403 only for addresses that EXIST turned
   * this into an enumeration oracle. But hoisting the check above the account lookup — the obvious
   * cure — silently killed the platform_admin break-glass, because role is not known until the row
   * is read. That is worse than it sounds: on a self-hosted instance the operator IS the org owner,
   * and the guard that stops an admin locking themselves out GUARANTEES their address is inside the
   * enforced set. Approving a removal request needs a platform admin to be signed in, so the
   * recovery loop closed on itself and the only way back was a shell.
   *
   * Both hold if the operator is let through on a CORRECT PASSWORD and nothing else: every wrong
   * answer is the identical 403, whether the address exists, does not exist, or belongs to the
   * operator. The only observable difference needs the password, which an enumerator does not have.
   */
  const domainEnforced = (() => {
    try { return oidcProviders.ssoOnlyForEmail(email); } catch (e) {
      console.error('[login] SSO-only status unavailable, refusing password login:', e && e.message);
      return { unavailable: true };
    }
  })();
  const ssoRefusal = () => {
    logFailedLogin(email, getClientIp(req), 'Password login refused: domain requires SSO');
    return res.status(403).json({
      error: 'Your organization requires single sign-on. Use the single sign-on button to continue.',
      code: 'sso_required',
      sso_start: '/api/auth/sso/start',
    });
  };

  const user = db.prepare('SELECT * FROM users WHERE email = ? AND auth_provider = ?').get(email.toLowerCase(), 'local');
  if (!user) {
    // One bcrypt on this path too, so the time taken does not say whether the address exists.
    burnPasswordCompare(password);
    // An unknown address at an enforced domain answers exactly like a known one — see above.
    if (domainEnforced) return ssoRefusal();
    logFailedLogin(email, getClientIp(req), 'User not found', AUTH_METHOD.PASSWORD);
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  // The break-glass: the operator may still sign in with a password at an enforced domain, but a
  // WRONG password answers with the same refusal everyone else gets, so nothing is learned.
  const breakGlass = domainEnforced && user.role === 'platform_admin' && !domainEnforced.unavailable;
  if (domainEnforced && !breakGlass) { burnPasswordCompare(password); return ssoRefusal(); }

  /*
   * SSO-ONLY. The organization that owns this VERIFIED domain requires its identity provider, so a
   * password is not an alternative way in — otherwise the MFA, conditional access and instant
   * deprovisioning the customer bought are all reachable around.
   *
   * ⚠️ platform_admin is exempt, and that exemption is load-bearing rather than a convenience. The
   * operator is the one who approves turning this OFF. If the operator's own address sits at an
   * SSO-only domain and that identity provider breaks, nobody can sign in to approve anything and
   * the instance is bricked with no path out. The exemption is the break-glass; it applies to the
   * people who run the server, never to a customer's own admins.
   *
   * Said plainly rather than as "invalid email or password": this is not a credential failure and
   * pretending otherwise sends the user to reset a password that will never work. The domain
   * already answered `sso: true` publicly, so naming it reveals nothing new.
   */
  if (user.role !== 'platform_admin') {
    /*
     * A throw here means we could not determine the answer (schema drift, a broken read). Treat
     * that as "SSO is required" rather than letting a 500 escape or, worse, letting the login
     * through: the whole point of this gate is that a password must not be an alternative way in,
     * and "we could not check" is not "there is nothing to check".
     */
    let enforced = null;
    try {
      // By MEMBERSHIP as well as by domain — an account inside the tenant at an outside address
      // was the demonstrated way around this.
      enforced = oidcProviders.ssoOnlyForUser(user);
    } catch (e) {
      console.error('[login] SSO-only status unavailable, refusing password login:', e && e.message);
      enforced = { unavailable: true };
    }
    if (enforced) {
      /*
       * Reached only when the ADDRESS's domain is not enforced but the user is a MEMBER of an
       * organization that requires single sign-on — an off-domain contractor, say. The generic 401
       * is deliberate: a distinct answer here would put the existence oracle back, for exactly the
       * accounts an attacker would most like to enumerate. These people cannot sign in by any
       * route (their domain is not verified, so their org's provider will not assert for them
       * either), which is why enabling SSO-only now names them to the admin up front instead of
       * leaving them to discover it here.
       */
      logFailedLogin(email, getClientIp(req), 'Password login refused: member of an SSO-only organization');
      return res.status(401).json({ error: 'Invalid email or password' });
    }
  }

  // Per-ACCOUNT brute-force lockout (lib/login-lockout), on top of the per-IP limiter in
  // server.js. Checked BEFORE bcrypt so a locked account costs no hashing work.
  //
  // The response is deliberately IDENTICAL to a wrong password: a distinct 429 would tell
  // an attacker "this account exists and is under attack", turning the endpoint into an
  // account-existence oracle. The trade is that a locked-out legitimate user sees the
  // generic message, so the trip is written to activity_log AND the server console (#472).
  //
  // ⚠️ Do NOT "still check the password and say 'locked' if it is correct" (suggested in
  // #472). A different answer for the right password during the lock lets an attacker keep
  // guessing straight through it and stop on the changed answer: the lock would stop nothing.
  if (loginLockout.isLocked(user.id)) {
    loginLockout.warnLocked(user.id, personRef(user.id, user.email));
    logFailedLogin(email, getClientIp(req), 'Locked out (too many failed passwords)', AUTH_METHOD.PASSWORD);
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  /*
   * Scale-out (docs/scale-out-design.md §5.3): a COPIED account has no password hash here by
   * design — the replica must never verify a password, or it has become an identity provider. If
   * this node holds copied workspaces and a primary is configured, the login goes to the primary
   * as the user's own request; the token that comes back verifies here (shared JWT_SECRET) and the
   * copied user row carries the rest. Only for a row that is a copy: a local account with no hash
   * (SSO-only, provisioned) keeps today's refusal below.
   */
  if (!user.password_hash && config.primaryUrl && isCopiedUser(user.id)) {
    return require('../lib/replica-proxy').proxyToPrimary(req, res, config);
  }

  if (!user.password_hash || !bcrypt.compareSync(password, user.password_hash)) {
    if (!user.password_hash) burnPasswordCompare(password);
    if (breakGlass) {
      // Same answer as every other address at this domain: the operator's existence is not a fact
      // this endpoint gives away to someone who cannot type their password.
      loginLockout.recordFailure(user.id);
      return ssoRefusal();
    }
    const rec = loginLockout.recordFailure(user.id);
    if (rec.lockedUntil) {
      logActivity(null, 'auth:login_locked', `${personRef(user.id, user.email)} - locked after repeated failures`, null, getClientIp(req));
      loginLockout.warnLocked(user.id, personRef(user.id, user.email));
    }
    logFailedLogin(email, getClientIp(req), 'Wrong password', AUTH_METHOD.PASSWORD);
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  // Password proven. Clear the counter HERE rather than in issueSession: the TOTP and
  // email-verification branches below return before issueSession is ever reached, so a
  // reset placed there would never fire for those accounts.
  loginLockout.reset(user.id);

  // 3.0: deactivated by the organization's identity provider (SCIM). Said only AFTER the password
  // is proven, so it tells nobody without the password that the account exists.
  if (user.disabled_at) {
    logFailedLogin(email, getClientIp(req), 'Account deactivated by its organization');
    return res.status(403).json({ error: 'This account has been deactivated by your organization.', code: 'account_disabled' });
  }

  // Email verification gate. Unverified LOCAL accounts are asked to confirm on login — this
  // covers both new signups AND existing users who predate the feature (grandfathered locals are
  // email_verified=0). Gated ONLY where we can actually send the mail (isConfigured), so an
  // instance with no email transport never locks anyone out. Existing users never received a
  // signup email, so (re)send one here (guarded against re-mailing a still-valid token). HOSTED
  // hard-blocks — no session, no MFA step; self-host is a soft nudge (login proceeds, client
  // shows a banner). SSO + platform admins are grandfathered to 1, so this never trips for them.
  if (!user.email_verified && emailSvc.isConfigured()) {
    ensureVerificationEmail(user, req);
    if (!config.selfHosted) {
      return res.json({ verification_required: true, email: user.email });
    }
  }

  // #100: password OK. If TOTP is enabled, DON'T issue a session yet - return an
  // mfa_pending token; the client completes via POST /api/auth/totp/verify. This is
  // the ONLY place TOTP gates (interactive password login). The SSO routes and the
  // API-token path never reach here, so both bypass TOTP by construction.
  if (user.totp_enabled) {
    // 3.0: `passkey` tells the second step it may offer "Use a passkey instead" (routes/passkeys.js).
    // Only someone who just proved the password learns it.
    return res.json({ mfa_required: true, mfa_token: generateMfaPendingToken(user), passkey: passkeys.countForUser(user.id) > 0 });
  }
  issueSession(req, res, user);
});

// #100: finish an interactive login - shared by /login (no TOTP) and /totp/verify
// (after TOTP). Logs the successful login + issues the full session JWT.
function issueSession(req, res, user, extra = {}) {
  logSuccessfulLogin(user.id, user.email, getClientIp(req));
  const workspaceId = ensureDefaultOrgForUser(user, { allowCreate: config.autoCreateOrgOnSignup });
  const token = generateToken(user, workspaceId, { authTime: nowSec() });
  // #100: callers pass a SELECT * row. Strip password_hash AND the TOTP internals
  // (the encrypted secret + the replay counter) so no secret/internal rides in the
  // response body - "secrets never in responses", same as the API token work.
  const safeUser = publicUser(user);
  res.json({ token, user: safeUser, current_workspace_id: workspaceId, ...extra });
}

// ==================== Email verification (signup) ====================
// (Re)send a verification email for an unverified user, UNLESS a still-valid token is already
// pending — so a login-gated user isn't re-mailed on every attempt. Callers have already checked
// emailSvc.isConfigured(). `user` is a SELECT * row (carries email_verify_expires).
function ensureVerificationEmail(user, req) {
  const now = Math.floor(Date.now() / 1000);
  if (user.email_verify_expires && user.email_verify_expires > now) return; // valid token still out
  const token = emailVerify.issue(user.id);
  sendVerificationEmail(user, token, req);
}

// The emailed link lands here (GET, unauthenticated — the user isn't logged in yet).
//
// ⚠️ #876: THE GET CHANGES NOTHING. Mail filters (Defender Safe Links, Mimecast, Proofpoint) open
// the link before the person does; when this GET verified, the scanner used the one-time token and
// the person's own click then showed "verification failed". Now the GET shows a confirm button and
// the POST below verifies. A link already used on a verified account goes straight to the
// "verified" sign-in (a second click is not an error).
router.get('/verify-email', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const p = emailVerify.peek(token);
  if (p.state === 'already') return res.redirect('/app#/login?verified=1');
  if (p.state !== 'valid') return res.redirect('/app#/login?verify_error=1');
  return actionPage.send(res, 200, {
    title: 'Confirm your email address',
    body: '<p>Press the button to confirm this address and finish setting up your ScreenTinker account.</p>',
    form: { action: '/api/auth/verify-email', button: 'Confirm my email', fields: { token } },
  });
});

// The confirm button posts here (a plain form, so urlencoded; JSON works too). Redirects into the
// app with the same flash flags the old GET used, so the login page needs no change.
router.post('/verify-email', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
  const r = emailVerify.consume(req.body?.token);
  if (r && !r.already) logActivity(r.id, 'auth:email_verified', null, null, getClientIp(req));
  return res.redirect(303, r ? '/app#/login?verified=1' : '/app#/login?verify_error=1');
});

// Resend the verification email. Unauthenticated (the hosted gate blocks the session, so the
// user has no token) and rate-limited in server.js. Always returns a generic success so it
// never reveals whether an address exists or is already verified.
router.post('/resend-verification', (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  if (email) {
    const user = db.prepare("SELECT * FROM users WHERE email = ? AND auth_provider = 'local'").get(email);
    if (user && !user.email_verified) {
      const token = emailVerify.issue(user.id);
      sendVerificationEmail(user, token, req);
    }
  }
  res.json({ ok: true });
});

// ==================== Self-service password reset ====================
// Two endpoints, both unauthenticated by necessity (the user cannot log in).
//
// The request endpoint ALWAYS answers the same way — same status, same body — whether the
// address exists, is an SSO identity with no local password, or is malformed. Anything
// else turns it into an account-existence oracle, which is the classic mistake here.
//
// Completing a reset deliberately does NOT return a session. The user logs in afterwards,
// so a TOTP-enabled account still has to clear its second factor; issuing a token here
// would turn "read one email" into a full session and quietly bypass MFA.
const RESET_GENERIC_OK = { ok: true, message: 'If that address has an account, a reset link is on its way.' };

/*
 * An account whose identity provider no longer exists — and why it may reset a password.
 *
 * A federated row normally must NOT be resettable: the identity provider owns that account, and
 * offering a password would be a way around it. But a provider can be deleted, and the row it
 * created outlives it, pointing at a slug nothing answers to. Such an account cannot log in by any
 * route: no provider to authenticate against, no password to reset, and registration refuses the
 * address as taken.
 *
 * That is not only an accident. A tenant can claim a domain it does not own (claims are not yet
 * verified — see the README), sign in as an address there, delete its provider, and leave the real
 * owner permanently unable to reach an account bearing their own address.
 *
 * Proving control of the MAILBOX is the right way out, and it is strictly stronger evidence than
 * the identity-provider assertion that created the row. So an orphaned account may reset, and doing
 * so returns it to a local account. A row whose provider still exists is untouched by this.
 */
/*
 * What an identity provider is allowed to call an email address.
 *
 * Exactly one @, no whitespace, no control characters, a domain with at least one dot. Deliberately
 * stricter than the RFC — this is not validating what may exist in the world, it is deciding what
 * this system will key an ACCOUNT on, and every exotic form is a way for two spellings to look like
 * one address to a human and two to the database.
 */
const ASSERTED_EMAIL_RE = /^[^\s@\x00-\x1f]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * May this provider speak for this address?
 *
 * A pure function on purpose: the confinement it implements is the single control standing between
 * per-organization SSO and an account-takeover primitive, and a control that can only be exercised
 * by standing up a hostile identity provider is a control that does not get tested. It was in fact
 * shipped untested once — the test named after it asserted only that a provider row carried two
 * fields, and passed with the guard deleted.
 *
 * `provider.emailDomains` is the VERIFIED set (see rowToProvider), so this cannot be satisfied by a
 * domain the tenant merely typed.
 */
function emailAllowedForProvider(provider, email) {
  // Instance-wide providers are the operator's own choice and keep the trust they have always had.
  if (!provider.organizationId) return true;
  const addr = String(email || '').toLowerCase();
  /*
   * Malformed addresses are refused rather than tidied. `victim@evil.test@acme.test\n` used to pass
   * — lastIndexOf('@') took `acme.test\n`, and trimming turned it into an allowed domain — so an
   * address that is not one thing got treated as belonging to a domain it only ended with. Anything
   * carrying whitespace, control characters or a second @ is not an address this will reason about.
   */
  if (!ASSERTED_EMAIL_RE.test(addr)) return false;
  const at = addr.lastIndexOf('@');
  if (at === -1) return false;
  const domain = addr.slice(at + 1).trim();
  if (!domain) return false;
  // Lowercased on both sides: forEmail lowercases when routing, and a row that differed in case
  // would otherwise route a user in and then reject them at the callback.
  const allowed = String(provider.emailDomains || '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(domain);
}

function isOrphanedFederated(user) {
  if (!user || user.auth_provider === 'local') return false;
  /*
   * ⚠️ ONLY an organization provider's slug, never an instance one.
   *
   * This used to ask "does anything answer to that slug?", which cannot tell DELETED apart from
   * NOT CURRENTLY CONFIGURED. Unsetting GOOGLE_CLIENT_ID — or fat-fingering MICROSOFT_TENANT_ID to
   * `common`, a typo the provider code already refuses — therefore made every account on that
   * provider password-resettable instance-wide, and irreversibly: the reset rewrites auth_provider
   * to 'local', so restoring the variable does not restore the binding. An organization that chose
   * SSO to enforce its IdP's MFA would have had that silently downgraded to mailbox access.
   *
   * Org slugs are generated as `org` + 12 hex (see org-sso.js), so the shape is decisive: an env
   * provider can never match it, and an unconfigured env provider is UNAVAILABLE, not deleted.
   *
   * Deleting an org provider now returns its users to local accounts outright (org-sso.js), so this
   * only catches rows stranded some other way — an interrupted delete, a restored backup.
   */
  if (!/^org[0-9a-f]{12}$/.test(String(user.auth_provider))) return false;
  return !oidcProviders.ownerOf(user.auth_provider);
}

router.post('/forgot-password', (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  // Respond identically no matter what happens below.
  try {
    if (email) {
      const candidate = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      // A local account, or one stranded by a deleted provider — see isOrphanedFederated above.
      const user = candidate && (candidate.auth_provider === 'local' || isOrphanedFederated(candidate))
        ? candidate : null;
      if (user) {
        if (!emailSvc.isConfigured()) {
          // Loud, because the user will wait for an email that can never arrive and the
          // generic response cannot tell them.
          console.error(`[password-reset] NO EMAIL TRANSPORT CONFIGURED: reset requested for ${personRef(user.id, user.email)} cannot be delivered.`);
        } else {
          const token = passwordReset.issue(user.id);
          sendPasswordResetEmail(user, token, req).catch(e =>
            console.error('[password-reset] send failed:', e && e.message));
          logActivity(user.id, 'auth:password_reset_requested', null, null, getClientIp(req));
        }
      }
    }
  } catch (e) {
    console.error('[password-reset] request error:', e && e.message);
  }
  return res.json(RESET_GENERIC_OK);
});

router.post('/reset-password', (req, res) => {
  const { token, password } = req.body || {};
  if (!password || String(password).length < passwordReset.MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `Password must be at least ${passwordReset.MIN_PASSWORD_LENGTH} characters` });
  }
  const userId = passwordReset.consume(token, String(password));
  if (!userId) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
  // Someone who locked themselves out guessing must not stay locked out after proving
  // control of the mailbox and choosing a new password.
  loginLockout.reset(userId);
  // 3.0: whoever held a session before the reset (the reason people reset) is signed out.
  bumpTokenVersion(userId);
  const u = db.prepare('SELECT email, auth_provider FROM users WHERE id = ?').get(userId);
  /*
   * Return a stranded federated row to a local account. Without this the reset would "succeed" and
   * change nothing anyone can use: POST /login only ever looks at auth_provider = 'local', so the
   * new password would be unreachable and the account still lost.
   */
  if (isOrphanedFederated(u)) {
    db.prepare("UPDATE users SET auth_provider = 'local', provider_id = NULL WHERE id = ?").run(userId);
    console.log(`[password-reset] ${personRef(u.id, u.email)} reclaimed from deleted provider ${u.auth_provider}`);
    logActivity(userId, 'auth:federated_account_reclaimed', `was ${u.auth_provider}`, null, getClientIp(req));
  }
  logActivity(userId, 'auth:password_reset_completed', null, null, getClientIp(req));
  console.log(`[password-reset] password changed for ${personRef(userId, u && u.email)}`);
  // No session on purpose — see above.
  return res.json({ ok: true, message: 'Password updated. You can now sign in.' });
});

// ==================== TOTP MFA (#100) ====================
// Opt-in per-user, LOCAL accounts only (SSO IdPs own MFA). Enrollment is a two-step
// confirm (setup -> enable) so a mistyped secret can't lock anyone out. Recovery
// codes are shown ONCE at enable, stored SHA-256-hashed, single-use.

const RECOVERY_CODE_COUNT = 10;

function recoveryCodesRemaining(userId) {
  return db.prepare('SELECT COUNT(*) AS n FROM totp_recovery_codes WHERE user_id = ? AND used_at IS NULL').get(userId).n;
}

// Atomically replace a user's recovery codes - no window where old + new both verify
// (tightening #3). Returns the plaintext set (shown ONCE).
function resetRecoveryCodes(userId) {
  const { plain, hashes } = totp.generateRecoveryCodes(RECOVERY_CODE_COUNT);
  db.transaction(() => {
    db.prepare('DELETE FROM totp_recovery_codes WHERE user_id = ?').run(userId);
    const ins = db.prepare('INSERT INTO totp_recovery_codes (id, user_id, code_hash) VALUES (?, ?, ?)');
    for (const h of hashes) ins.run(uuidv4(), userId, h);
  })();
  return plain;
}

// Consume one single-use recovery code (mark used). True if a fresh code matched.
function consumeRecoveryCode(userId, input) {
  if (!input) return false;
  const row = db.prepare('SELECT id FROM totp_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
    .get(userId, totp.hashRecoveryCode(input));
  if (!row) return false;
  db.prepare("UPDATE totp_recovery_codes SET used_at = strftime('%s','now') WHERE id = ?").run(row.id);
  return true;
}

/*
 * #993: who may enrol TOTP. Password accounts, and accounts that sign in through an organization's
 * DIRECTORY (LDAP) provider: a directory checks a password and offers no second factor, so TOTP is
 * the only MFA such an account can have. OIDC and SAML accounts stay refused; their identity
 * provider owns MFA.
 */
function isDirectoryAccount(authProvider) {
  if (!authProvider || authProvider === 'local') return false;
  try {
    const row = db.prepare('SELECT kind FROM org_sso_providers WHERE slug = ?').get(String(authProvider));
    return !!(row && row.kind === 'ldap');
  } catch { return false; }
}
const totpEligible = (u) => !!u && (u.auth_provider === 'local' || isDirectoryAccount(u.auth_provider));

router.get('/totp/status', requireAuth, (req, res) => {
  const u = db.prepare('SELECT totp_enabled, auth_provider, password_hash FROM users WHERE id = ?').get(req.user.id);
  const method = accountDeletion.reauthMethod(u);
  res.json({
    enabled: !!u.totp_enabled,
    eligible: totpEligible(u),
    // What turning it on will ask for (POST /totp/setup, checkPresence).
    reauth: { method, recent_sign_in: accountDeletion.recentSignIn(req.authTime), window_seconds: accountDeletion.REAUTH_WINDOW_S },
    recovery_codes_remaining: u.totp_enabled ? recoveryCodesRemaining(req.user.id) : 0,
  });
});

// Step 1: mint a pending secret + return the otpauth:// URI + a ready-to-render QR
// data URL (drawn server-side with the already-bundled `qrcode` lib, same as the
// device-owner provisioning QR). The raw secret is also returned for manual entry.
//
// Asks for proof of presence first (checkPresence: the password, or for a directory account a
// sign-in in the last few minutes), like adding a passkey. Enabling TOTP ends every other session
// and its codes are then needed to sign in, so a lifted session that could enrol its own
// authenticator would lock the owner out. Only this step needs it: /totp/enable confirms the
// pending secret minted here, which nobody without presence can have.
router.post('/totp/setup', requireAuth, asyncRoute(async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!totpEligible(u)) return res.status(400).json({ error: 'TOTP is only for password and directory accounts; your identity provider manages MFA.' });
  if (u.totp_enabled) return res.status(409).json({ error: 'TOTP already enabled. Disable it first to re-enroll.' });
  const refused = checkPresence(req, u, req.body || {}, 'turn on two-factor authentication');
  if (refused) return res.status(refused.status).json(refused.body);
  const secret = totp.generateSecret();
  db.prepare("UPDATE users SET totp_secret_enc = ?, totp_enabled = 0, updated_at = strftime('%s','now') WHERE id = ?")
    .run(totp.encryptSecret(secret), req.user.id);
  // Fold the instance host into the QR label so users with accounts on more than one
  // ScreenTinker can tell them apart in their authenticator app (#100). trust-proxy is set,
  // so req.get('host') is the public host even behind Cloudflare/nginx.
  const host = (req.get('host') || '').replace(/[^A-Za-z0-9.:-]/g, '').slice(0, 60);
  const otpauth_uri = totp.keyuri(u.email, secret, host || undefined);
  let qr_data_url = null;
  // QR is a convenience — if it fails, the client still has otpauth_uri + secret for manual entry.
  try { qr_data_url = await QRCode.toDataURL(otpauth_uri, { errorCorrectionLevel: 'M', margin: 1, width: 240 }); }
  catch (e) { /* fall through with qr_data_url = null */ }
  res.json({ otpauth_uri, secret, qr_data_url });
}));

// Step 2: confirm a code from the user's app, THEN enable + issue recovery codes (once).
router.post('/totp/enable', requireAuth, (req, res) => {
  const u = db.prepare('SELECT totp_secret_enc, totp_enabled, totp_last_step, auth_provider FROM users WHERE id = ?').get(req.user.id);
  if (!totpEligible(u)) return res.status(400).json({ error: 'TOTP unavailable for SSO accounts.' });
  if (u.totp_enabled) return res.status(409).json({ error: 'TOTP already enabled.' });
  if (!u.totp_secret_enc) return res.status(400).json({ error: 'Start with POST /api/auth/totp/setup.' });
  const step = totp.verifyCode(req.body.code, totp.decryptSecret(u.totp_secret_enc), u.totp_last_step);
  if (!step) return res.status(400).json({ error: 'Invalid code' });
  db.prepare("UPDATE users SET totp_enabled = 1, totp_last_step = ?, updated_at = strftime('%s','now') WHERE id = ?")
    .run(step, req.user.id);
  // 3.0: sessions that never passed the second factor end now; this one carries on with a new token.
  bumpTokenVersion(req.user.id);
  logActivity(req.user.id, 'auth:totp_enabled', null, null, getClientIp(req));
  res.json({ enabled: true, recovery_codes: resetRecoveryCodes(req.user.id), token: generateToken(req.user, req.jwtWorkspaceId || null, { authTime: req.authTime }) }); // shown ONCE
});

// Disable: re-auth with a current code (or a recovery code) so a hijacked session
// can't silently strip MFA. Clears the secret + all recovery codes.
router.post('/totp/disable', requireAuth, (req, res) => {
  const u = db.prepare('SELECT totp_secret_enc, totp_enabled, totp_last_step FROM users WHERE id = ?').get(req.user.id);
  if (!u.totp_enabled) return res.status(400).json({ error: 'TOTP is not enabled.' });
  // The same per-account lockout as the sign-in code step: this code is all that stands between a
  // lifted session and an account with its second factor stripped.
  if (totpLockout.isLocked(req.user.id)) return res.status(429).json({ error: 'Too many invalid codes. Try again later.' });
  const ok = !!totp.verifyCode(req.body.code, totp.decryptSecret(u.totp_secret_enc), u.totp_last_step)
    || consumeRecoveryCode(req.user.id, req.body.code);
  if (!ok) { totpLockout.recordFailure(req.user.id); return res.status(400).json({ error: 'Invalid code' }); }
  totpLockout.reset(req.user.id);
  db.transaction(() => {
    db.prepare("UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL, totp_last_step = 0, updated_at = strftime('%s','now') WHERE id = ?").run(req.user.id);
    db.prepare('DELETE FROM totp_recovery_codes WHERE user_id = ?').run(req.user.id);
  })();
  bumpTokenVersion(req.user.id); // 3.0: see /totp/enable
  logActivity(req.user.id, 'auth:totp_disabled', null, null, getClientIp(req));
  res.json({ enabled: false, token: generateToken(req.user, req.jwtWorkspaceId || null, { authTime: req.authTime }) });
});

// Regenerate recovery codes: re-auth (current code) + ATOMIC replace (tightening #3).
router.post('/totp/recovery-codes/regenerate', requireAuth, (req, res) => {
  const u = db.prepare('SELECT totp_secret_enc, totp_enabled, totp_last_step FROM users WHERE id = ?').get(req.user.id);
  if (!u.totp_enabled) return res.status(400).json({ error: 'TOTP is not enabled.' });
  if (totpLockout.isLocked(req.user.id)) return res.status(429).json({ error: 'Too many invalid codes. Try again later.' });
  const step = totp.verifyCode(req.body.code, totp.decryptSecret(u.totp_secret_enc), u.totp_last_step);
  if (!step) { totpLockout.recordFailure(req.user.id); return res.status(400).json({ error: 'Invalid code' }); }
  totpLockout.reset(req.user.id);
  db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, req.user.id);
  const freshCodes = resetRecoveryCodes(req.user.id);
  logActivity(req.user.id, 'auth:totp_recovery_codes_regenerated', null, null, getClientIp(req));
  res.json({ recovery_codes: freshCodes });
});

// Second login step: exchange an mfa_pending token + a code (TOTP or recovery) for a
// full session. Per-route 10/min rate-limit (server.js) + per-user lockout (#87 model).
router.post('/totp/verify', asyncRoute(async (req, res) => {
  const { mfa_token, code } = req.body;
  if (!mfa_token || !code) return res.status(400).json({ error: 'mfa_token and code required' });
  let decoded;
  // verifyMfaPendingToken is the ONLY accessor that accepts the pre-TOTP audience; a full
  // session token presented here is rejected by it (audience mismatch).
  try { decoded = verifyMfaPendingToken(mfa_token); } catch { return res.status(401).json({ error: 'mfa session expired' }); }
  if (!decoded.mfa_pending || !decoded.id) return res.status(401).json({ error: 'invalid mfa token' });
  if (totpLockout.isLocked(decoded.id)) return res.status(429).json({ error: 'Too many invalid codes. Try again later.' });

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.id);
  if (!user || !user.totp_enabled) return res.status(401).json({ error: 'invalid mfa token' });

  // TOTP first (with intra-window replay block via totp_last_step), then a recovery code.
  const step = totp.verifyCode(code, totp.decryptSecret(user.totp_secret_enc), user.totp_last_step);
  let viaRecovery = false;
  if (step) {
    db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, user.id);
  } else if (consumeRecoveryCode(user.id, code)) {
    viaRecovery = true;
  } else {
    totpLockout.recordFailure(decoded.id);
    logFailedLogin(user.email, getClientIp(req), 'Bad TOTP/recovery code', AUTH_METHOD.TOTP);
    return res.status(401).json({ error: 'Invalid code' });
  }
  totpLockout.reset(decoded.id);
  // Deactivated (SCIM) after the password step but before the code: the same refusal POST /login
  // gives, said only once the second factor is proven.
  if (user.disabled_at) {
    logFailedLogin(user.email, getClientIp(req), 'Account deactivated by its organization');
    return res.status(403).json({ error: 'This account has been deactivated by your organization.', code: 'account_disabled' });
  }
  /*
   * #993: a directory (LDAP) sign-in that stopped for this code. Its account and membership writes
   * were deferred until now (completeFederatedLogin onMfa), so they happen here, through the same
   * function and every check in it, again: a provider disabled or a domain released in the minutes
   * since is refused. Errors answer as JSON (jsonRedirects), like the directory sign-in itself.
   */
  if (decoded.fed) {
    const fed = decoded.fed;
    let provider = null;
    try { provider = oidcProviders.get(String(fed.slug || '')); } catch { provider = null; }
    if (!provider || provider.kind !== 'ldap') return res.status(401).json({ error: 'That sign-in has expired' });
    let admitted = null;
    await completeFederatedLogin(req, jsonRedirects(res), {
      provider, claims: { sub: String(fed.sub), email: String(fed.email), name: String(fed.name || '') }, tag: 'ldap',
      onAdmitted: (u) => { admitted = u; },
    });
    if (!admitted) return;   // refused, and already answered
    if (admitted.id !== user.id) return res.status(401).json({ error: 'That sign-in has expired' });
    return issueSession(req, res, db.prepare('SELECT * FROM users WHERE id = ?').get(admitted.id), {
      via_recovery: viaRecovery,
      recovery_codes_remaining: recoveryCodesRemaining(user.id),
    });
  }
  issueSession(req, res, user, {
    via_recovery: viaRecovery,
    recovery_codes_remaining: recoveryCodesRemaining(user.id),
  });
}));

// ==================== Passkeys (3.0) ====================
// WebAuthn sign-in, second factor and management: routes/passkeys.js. Handed the same finisher a
// password login uses, so a passkey sign-in is logged, stamped and tokened identically.
router.use('/passkeys', require('./passkeys')({ issueSession, logFailedLogin, ensureVerificationEmail }));

// ==================== Google OAuth ====================

/*
 * REMOVED 2026-08-10: POST /api/auth/google and POST /api/auth/microsoft.
 *
 * Both authenticated with an ACCESS token and neither checked who it was issued for. Google's path
 * fell back to `tokeninfo?access_token=` and read the email out of the reply; Microsoft's handed the
 * bearer token to Graph /me and trusted that. Graph — and tokeninfo — will describe the user behind
 * a token minted for SOMEBODY ELSE'S application, so any site a user signed into that requested
 * `email` or `User.Read` could replay their token here and be handed a session as them.
 *
 * Nothing is lost by deleting them: the login page called `google.accounts.oauth2` and
 * `new msal.PublicClientApplication`, and neither SDK was ever loaded by any page in this app, so
 * both buttons threw ReferenceError on click. The feature had never worked.
 *
 * Replaced by the OIDC routes at the bottom of this file, which verify an ID token's signature,
 * issuer, audience and our own nonce, and which cover Google, Microsoft and any other provider
 * through one code path. See lib/oidc.js.
 */


// ==================== User Management ====================

// Get current user + tenancy context.
// Phase 2.1: response shape extended with current_workspace, current_organization,
// roles, and the list of accessible workspaces. Legacy fields (user object at
// the top level) are preserved so existing frontend code continues to work.
router.get('/me', requireAuth, resolveTenancy, (req, res) => {
  // Platform admins see every workspace in the system (via the LEFT JOIN they
  // still get their own workspace_role for direct memberships; NULL elsewhere,
  // matching accessContext's actingAs semantics). Regular users see every
  // workspace they can reach via either path: direct workspace_members row, OR
  // org_owner / org_admin on the parent organization. Mirrors the access
  // logic in accessibleWorkspaceIds() (lib/tenancy.js); kept as a separate
  // query rather than reusing it because /me needs full row shape, not just
  // IDs. Role is read from the signed JWT (not user-supplied), so non-admins
  // cannot reach the admin branch. No cap on the admin list yet - revisit at
  // 50+ workspaces when dropdown UX without search starts to degrade.
  //
  // Each accessible_workspaces entry also carries `can_admin: bool` so the
  // UI can render admin affordances (rename pencil etc.) only where the
  // caller has permission. The server still enforces permission on the
  // actual mutation routes regardless of this advisory flag.
  // device_count: correlated subquery on workspaces.id. Equality fails on NULL
  // so unclaimed pair-pool devices (workspace_id IS NULL) are correctly excluded.
  // Microseconds per row at current scale (~37 rows worst case for platform_admin);
  // not optimizing - revisit if the admin list grows past a few hundred workspaces.
  // #13: platform staff (admin OR operator) SEE every workspace (visibility).
  // can_admin below is computed separately from isPlatformRole (owner only), so
  // operators see all workspaces but get can_admin:false on each.
  const isPlatformStaffUser = isPlatformStaff(req.user.role);
  const isPlatformAdmin = isPlatformRole(req.user.role);
  const accessible = isPlatformStaffUser
    ? db.prepare(`
        SELECT w.id, w.name, w.organization_id, o.name AS organization_name,
               wm.role AS workspace_role, om.role AS org_role,
               COALESCE(w.live_video_enabled, 0) AS live_video_enabled,
               (SELECT COUNT(*) FROM devices WHERE workspace_id = w.id) AS device_count
        FROM workspaces w
        JOIN organizations o ON o.id = w.organization_id
        LEFT JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ?
        LEFT JOIN organization_members om ON om.organization_id = w.organization_id AND om.user_id = ?
        ORDER BY o.name, w.name
      `).all(req.user.id, req.user.id)
    : db.prepare(`
        SELECT w.id, w.name, w.organization_id, o.name AS organization_name,
               wm.role AS workspace_role, om.role AS org_role,
               COALESCE(w.live_video_enabled, 0) AS live_video_enabled,
               (SELECT COUNT(*) FROM devices WHERE workspace_id = w.id) AS device_count
        FROM workspaces w
        JOIN organizations o ON o.id = w.organization_id
        LEFT JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ?
        LEFT JOIN organization_members om ON om.organization_id = w.organization_id AND om.user_id = ?
        WHERE wm.user_id IS NOT NULL
           OR (om.user_id IS NOT NULL AND om.role IN ('org_owner', 'org_admin'))
        ORDER BY o.name, w.name
      `).all(req.user.id, req.user.id);

  // Compute can_admin per workspace. Mirrors canAdminWorkspace() in lib/permissions.js
  // but uses already-joined org_role to avoid another N+1 query per workspace.
  for (const w of accessible) {
    w.can_admin = isPlatformAdmin
      || w.org_role === 'org_owner' || w.org_role === 'org_admin'
      || w.workspace_role === 'workspace_admin';
    // Members → "Whole organization" (GET /workspaces/:id/organization-members): the same rule the
    // endpoint enforces, as a capability flag so org_role itself stays server-side.
    w.can_view_org_members = isPlatformStaffUser
      || w.org_role === 'org_owner' || w.org_role === 'org_admin';
    delete w.org_role; // internal-only; don't leak to client
  }

  const currentOrg = req.organizationId
    // owner_plan_id: plans belong to the person who pays, the org owner. A workspace admin invited
    // into an Enterprise organization has a plan of their own (often free), so a check on their
    // plan alone hid Enterprise features such as white-label branding from them.
    ? db.prepare(`SELECT o.id, o.name, COALESCE(o.widget_sandbox_isolation_disabled, 0) AS widget_sandbox_isolation_disabled, COALESCE(o.live_field_patch, 0) AS live_field_patch, COALESCE(o.pdf_max_edge, 1920) AS pdf_max_edge, ${require('../middleware/subscription').billingSource() === 'org' ? 'o.plan_id' : 'u.plan_id'} AS owner_plan_id
        FROM organizations o LEFT JOIN users u ON u.id = o.owner_user_id WHERE o.id = ?`).get(req.organizationId)
    : null;

  /*
   * The organizations this caller is allowed to create a workspace inside used to live here and got
   * lifted out — a hosted instance carries every tenant on the server, and shipping that list on
   * every /me hit (which is every page load) was wasted bandwidth for the only consumer (the
   * workspace-create modal). It is now GET /api/workspaces/target-orgs, fetched lazily when the
   * modal opens. See server/routes/workspaces.js for the matching route.
   */

  res.json({
    ...req.user,
    // Read straight from the row (the JWT predates this field) so the client's verify banner
    // reflects live state after reload. Fail-open to verified if somehow absent.
    email_verified: db.prepare('SELECT email_verified FROM users WHERE id = ?').get(req.user.id)?.email_verified ?? 1,
    hide_billing: config.hideBilling, // #116: client hides the Subscription nav + guards #/billing
    // #1069: the pages this instance hides (ST_HIDE_*), by nav id. The client hides their nav entries
    // and sends their addresses home; the server 404s the APIs that belong to them (lib/hidden-pages.js).
    // Plus the core pages this person's member groups hide in the active workspace (lib/page-access.js).
    // Hidden plugin pages are left out of GET /api/plugin-pages instead.
    // #1153 step 3: readonly_pages, the core pages they may see but not change (never one hidden).
    // #1192: a person limited to some folders and playlists (lib/resource-scope.js) gets `scope` (the
    // folders, playlists and slide decks they reach) and every page but theirs hidden: the other
    // pages' APIs answer them 403 scope_restricted.
    ...(() => {
      const pa = require('../lib/page-access');
      const rscope = require('../lib/resource-scope');
      const access = pa.accessForReq(db, req);
      const scope = req.workspaceId ? rscope.describeScope(db, req, req.workspaceId) : null;
      const byScope = scope ? rscope.pagesHiddenByScope(Object.keys(pa.CORE_PAGES), scope) : [];
      const hidden = [...new Set([...hiddenPages(), ...access.core, ...byScope])];
      return { hidden_pages: hidden, readonly_pages: [...access.readonly].filter((p) => !hidden.includes(p)), scope };
    })(),
    // 3.0: everything the app shell needs to pick a menu, a first-run route and a trial banner,
    // without a second request. See accountSummary().
    ...accountSummary(req.user.id, req.workspaceId),
    // #329: same idea as hide_billing above — a capability the client cannot infer without asking.
    // `enroll` decides whether the Servers nav appears (the honest "is this node part of a mesh in
    // any way?"); `hub` gates the aggregate reads (/mesh/orgs, /alerts, /uptime, /devices), which
    // live in the hub router and 404 on a node that only reports upward.
    mesh: {
      enroll: !!(req.app.locals.mesh && req.app.locals.mesh.enroll),
      hub: !!(req.app.locals.mesh && req.app.locals.mesh.hub),
    },
    // #945: plugin dashboard pages. Present ONLY when PLUGINS_ENABLED is set, so an install with
    // plugins off sends nothing new and the dashboard never asks /api/plugin-pages (P1).
    ...(config.pluginsEnabled ? { plugin_pages: true } : {}),
    current_workspace_id: req.workspaceId,
    // origin_node_id: set when this workspace is a COPY held on a replica (docs/scale-out.md); the
    // client uses it only to say where things that are not copied (playback history) live.
    current_workspace: req.workspace ? { id: req.workspace.id, name: req.workspace.name, organization_id: req.workspace.organization_id, origin_node_id: req.workspace.origin_node_id || null } : null,
    current_organization: currentOrg,
    current_workspace_role: req.workspaceRole,
    current_org_role: req.orgRole,
    is_platform_admin: req.isPlatformAdmin,
    acting_as: req.actingAs,
    accessible_workspaces: accessible,
  });
});

/*
 * The no-workspace screen (frontend views/no-workspace.js). An invited signup gets no workspace of its
 * own (ensureDefaultOrgForUser), and the dashboard normally accepts the invite straight after sign-in
 * from the link it was opened with. These two cover every other way in: the invite opened in another
 * browser, or one the person never asked for.
 *   GET  /my-invites      the unexpired invites addressed to this account's email, to accept from here.
 *   POST /own-workspace   "Create my own workspace instead", wherever signups get one at all.
 */
router.get('/my-invites', requireAuth, (req, res) => {
  let invites = [];
  // An invite id is what accept-invite needs, and until now it was only ever in the emailed link. So
  // list them only to an account that has PROVED it owns the address: a self-hosted server issues a
  // session before verification, and anyone can register any address.
  const me = db.prepare('SELECT email_verified, email_proven FROM users WHERE id = ?').get(req.user.id);
  if (!me || me.email_verified === 0) return res.json({ invites, can_create_own: !!config.autoCreateOrgOnSignup, verify_required: !!me });
  // An account an administrator created is verified (no banner) without its owner ever having
  // shown they hold the address: the administrator set the password. The emailed invite link still
  // works for the real owner; the list is simply not offered until a mailed link has been used.
  if (me.email_proven === 0) return res.json({ invites, can_create_own: !!config.autoCreateOrgOnSignup, proof_required: true });
  try {
    invites = db.prepare(`SELECT i.id, i.role, i.expires_at, w.name AS workspace_name, o.name AS organization_name, u.email AS invited_by_email
                            FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id
                            LEFT JOIN organizations o ON o.id = w.organization_id LEFT JOIN users u ON u.id = i.invited_by
                           WHERE lower(i.email) = lower(?) AND i.expires_at > strftime('%s','now')
                           ORDER BY i.created_at DESC`).all(String(req.user.email || ''));
  } catch { /* no invites table: nothing to list */ }
  res.json({ invites, can_create_own: !!config.autoCreateOrgOnSignup });
});

router.post('/own-workspace', requireAuth, (req, res) => {
  if (!config.autoCreateOrgOnSignup) return res.status(403).json({ error: 'Ask your administrator to add you to a workspace.' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'Account not found' });
  const workspaceId = ensureDefaultOrgForUser(user, { allowCreate: true, ignoreInvites: true });
  const token = generateToken(req.user, workspaceId, { authTime: req.authTime });
  res.json({ token, current_workspace_id: workspaceId });
});

// Switch the active workspace. Validates the user has access (direct
// workspace_member, org-level admin in the parent org, or platform_admin),
// then mints a fresh JWT with the new current_workspace_id.
router.post('/switch-workspace', requireAuth, (req, res) => {
  const { workspace_id } = req.body || {};
  if (!workspace_id) return res.status(400).json({ error: 'workspace_id required' });

  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspace_id);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });

  // #13: platform staff (admin OR operator) can switch into any workspace.
  const isPlatformStaffUser = isPlatformStaff(req.user.role);
  const wsMember = db.prepare('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(ws.id, req.user.id);
  const orgMember = db.prepare(`
    SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?
  `).get(ws.organization_id, req.user.id);
  const canAct = isPlatformStaffUser
    || !!wsMember
    || (orgMember && (orgMember.role === 'org_owner' || orgMember.role === 'org_admin'));

  if (!canAct) return res.status(403).json({ error: 'Access denied to that workspace' });

  const token = generateToken(req.user, ws.id, { authTime: req.authTime });
  res.json({ token, current_workspace_id: ws.id });
});

// Update current user
router.put('/me', requireAuth, (req, res) => {
  const { name, password, current_password, email_alerts, ui_mode, onboarded } = req.body;
  /*
   * ⚠️ A password change is checked IN FULL before anything else in this request is written.
   * The preference and name updates below used to run first, so a request with a wrong
   * current_password was refused with 401 and had still changed the account.
   */
  if (password) {
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const row = db.prepare('SELECT password_hash, auth_provider FROM users WHERE id = ?').get(req.user.id);
    if (!row) return res.status(404).json({ error: 'User not found' });
    if (row.auth_provider !== 'local') {
      return res.status(400).json({ error: `Your account signs in via ${row.auth_provider}. Manage your password there.` });
    }
    if (row.password_hash) {
      /*
       * GHSA-rvxj 12.1: the same per-account lockout as login and account deletion. ⚠️ WHY: a
       * stolen session could otherwise guess current_password here without limit and, on a hit,
       * set a new one: a session theft turned into an account takeover. Checked BEFORE bcrypt, so
       * a locked account says nothing about whether the guess was right (see the login comment).
       */
      if (loginLockout.isLocked(req.user.id)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
      if (!current_password || !bcrypt.compareSync(current_password, row.password_hash)) {
        loginLockout.recordFailure(req.user.id);
        return res.status(401).json({ error: 'Current password is incorrect' });
      }
      loginLockout.reset(req.user.id);
    }
  }
  // 3.0 preferences. Validated narrowly: anything else is ignored, not stored.
  if (ui_mode === 'simple' || ui_mode === 'advanced' || (ui_mode === 'broadcast' && mixerAvailable())) {
    db.prepare("UPDATE users SET ui_mode = ?, updated_at = strftime('%s','now') WHERE id = ?").run(ui_mode, req.user.id);
  }
  if (onboarded === true) {
    db.prepare("UPDATE users SET onboarded_at = COALESCE(onboarded_at, strftime('%s','now')) WHERE id = ?").run(req.user.id);
  }
  // Dashboard language and theme follow the account (lib/account-prefs.js). Unknown values are
  // ignored; null or '' clears the choice so the browser's own one stands again.
  {
    const prefs = require('../lib/account-prefs');
    const lang = prefs.pickLanguage(req.body.language);
    const theme = prefs.pickTheme(req.body.theme);
    if (lang.set) db.prepare("UPDATE users SET language = ?, updated_at = strftime('%s','now') WHERE id = ?").run(lang.value, req.user.id);
    if (theme.set) db.prepare("UPDATE users SET theme = ?, updated_at = strftime('%s','now') WHERE id = ?").run(theme.value, req.user.id);
  }
  let freshToken = null;
  if (name) {
    db.prepare('UPDATE users SET name = ?, updated_at = strftime(\'%s\',\'now\') WHERE id = ?')
      .run(name, req.user.id);
  }
  if (email_alerts !== undefined) {
    db.prepare('UPDATE users SET email_alerts = ?, updated_at = strftime(\'%s\',\'now\') WHERE id = ?')
      .run(email_alerts ? 1 : 0, req.user.id);
  }
  if (password) {
    const hash = bcrypt.hashSync(password, 10);
    // #10: a successful password change clears must_change_password, releasing
    // the first-login change-password gate.
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = strftime(\'%s\',\'now\') WHERE id = ?')
      .run(hash, req.user.id);
    // 3.0: a new password ends every OTHER session; this one gets a fresh token (the client stores
    // `token` when present) so changing your password does not sign you out of the tab you did it in.
    bumpTokenVersion(req.user.id);
    freshToken = generateToken(req.user, req.jwtWorkspaceId || null, { authTime: req.authTime });
    logActivity(req.user.id, 'auth:password_changed', null, null, getClientIp(req));
  }
  // ui_mode / onboarded_at are read back through GET /me (accountSummary), not here, so this keeps
  // the 2.x column list and works on any users table that has them.
  const user = db.prepare('SELECT id, email, name, role, auth_provider, avatar_url, plan_id, email_alerts, must_change_password FROM users WHERE id = ?').get(req.user.id);
  res.json(freshToken ? { ...user, token: freshToken } : user);
});

// 3.0: "Sign out everywhere else". Ends every session but this one, which gets a fresh token.
router.post('/sessions/revoke-others', requireAuth, (req, res) => {
  if (String(req.user.id).includes(':')) return res.status(400).json({ error: 'Not available for this session' });
  bumpTokenVersion(req.user.id);
  logActivity(req.user.id, 'auth:sessions_revoked', null, null, getClientIp(req));
  res.json({ ok: true, token: generateToken(req.user, req.jwtWorkspaceId || null, { authTime: req.authTime }) });
});

// ==================== Self-service account deletion ====================
// Google Play's account-deletion requirement, and the privacy policy's promise. The data is removed
// by the same cascade an admin's delete uses (lib/user-deletion.js); lib/account-deletion.js holds
// the re-authentication rule, the refusals and the Stripe cancellation. docs/accounts.md explains
// the whole flow.
const accountDeletion = require('../lib/account-deletion');

// A break-glass recovery session or a support engineer's session is not the account holder: those
// identities are synthetic and have no account of their own to delete, and neither may delete the
// account of the person they are helping.
const notAccountHolder = (req) => req.sessionKind !== 'user' || String(req.user.id).includes(':')
  || ['recovery', 'support'].includes(req.user.auth_provider);
const NOT_ELIGIBLE = {
  error: 'This session cannot delete an account. Sign in as the account holder to delete it.',
  code: 'session_not_eligible',
};
const LAST_ADMIN = {
  error: 'You are the only platform admin on this server. Make another account a platform admin first (Platform → Users), otherwise nobody could manage this server after you leave.',
  code: 'last_platform_admin',
};
// Scale-out (docs/scale-out.md): an account COPIED onto this replica lives on the primary, so the
// question and the deletion go there, as the person's own request (the same rule as POST /login).
// Deleting the local copy alone would leave the real account, and its subscription, untouched.
const onPrimary = (user) => !!(config.primaryUrl && !user.password_hash && isCopiedUser(user.id));

function sharedOrgRefusal(orgs) {
  const shared = orgs.filter((o) => o.shared);
  return {
    error: `You own ${shared.length === 1 ? 'an organization' : `${shared.length} organizations`} with other members (${shared.map((o) => o.name).join(', ')}). Transfer ownership to another member or remove the other members first (Members, or the organization's settings), then delete your account.`,
    code: 'org_has_other_members',
    organizations: shared.map((o) => ({ id: o.id, name: o.name, members: o.members })),
  };
}

// What deleting would remove and what stands in the way, for the dialog to explain BEFORE it asks
// for a password. Read-only.
router.get('/me/deletion', requireAuth, (req, res) => {
  if (notAccountHolder(req)) return res.status(403).json(NOT_ELIGIBLE);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (onPrimary(user)) return require('../lib/replica-proxy').proxyToPrimary(req, res, config);
  res.json(accountDeletion.deletionInfo(db, user, { authTime: req.authTime, sessionKind: req.sessionKind }));
});

/*
 * Delete MY account. Body: { confirm: <the account's email>, password?, code? }.
 *
 * Checked in this order, and nothing is changed until every check has passed:
 *   1. the session belongs to the account holder (not recovery / support);
 *   2. `confirm` is the account's email address, typed;
 *   3. re-authentication: the password (+ TOTP or recovery code when 2FA is on); an account with no
 *      password must have signed in within the last 10 minutes (lib/account-deletion.js);
 *   4. not the server's last platform admin; no organization they own has other members;
 *   5. Stripe subscriptions cancelled (hosted) - a failure stops here with nothing deleted;
 *   6. sessions revoked, then the cascade; API tokens go with the user row (ON DELETE CASCADE).
 *
 * Wrong credentials answer 403, not 401: the dashboard treats any 401 as "signed out" and would
 * drop the session the person is about to retry with. Rate-limited in server.js.
 */
/*
 * Proof that the account holder is at the keyboard, not just a session (lib/account-deletion.js):
 * the password (+ TOTP or a recovery code when two-factor is on), or, with no password, a sign-in
 * in the last few minutes. Shared by account deletion and the email change (#965). Returns null when
 * proven, else { status, body } to send. `doing` finishes the "sign in again, then ..." sentence.
 */
function checkPresence(req, user, body, doing) {
  const method = accountDeletion.reauthMethod(user);
  if (method === 'password') {
    if (loginLockout.isLocked(user.id)) return { status: 429, body: { error: 'Too many attempts. Try again later.' } };
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || !bcrypt.compareSync(password, user.password_hash)) {
      loginLockout.recordFailure(user.id);
      return { status: 403, body: { error: 'Current password is incorrect', code: 'reauth_failed' } };
    }
    if (user.totp_enabled) {
      if (totpLockout.isLocked(user.id)) return { status: 429, body: { error: 'Too many invalid codes. Try again later.' } };
      const code = typeof body.code === 'string' ? body.code.trim() : '';
      const step = code ? totp.verifyCode(code, totp.decryptSecret(user.totp_secret_enc), user.totp_last_step) : null;
      if (step) db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, user.id);
      else if (!(code && consumeRecoveryCode(user.id, code))) {
        totpLockout.recordFailure(user.id);
        return { status: 403, body: { error: 'Enter the code from your authenticator app (or a recovery code).', code: 'reauth_code_required' } };
      }
      totpLockout.reset(user.id);
    }
    loginLockout.reset(user.id);
    return null;
  }
  if (!accountDeletion.recentSignIn(req.authTime)) {
    return { status: 403, body: {
      error: `For your security, sign in again, then ${doing} within 10 minutes.`,
      code: 'reauth_recent_sign_in_required',
      window_seconds: accountDeletion.REAUTH_WINDOW_S,
      sso_start: accountDeletion.deletionInfo(db, user).reauth.sso_start,
    } };
  }
  return null;
}

// ==================== Changing the account's email address (#965) ====================
// lib/email-change.js explains the rules. GET says what the dialog needs; POST asks for a change
// (proof of presence, then a link to the new address and a notice to the old); DELETE cancels a
// pending one. The link lands on GET /confirm-email-change and its button posts the change.
const emailChange = require('../lib/email-change');
const { sendEmailChangeConfirm, sendEmailChangeRequestedNotice, sendEmailChangedNotice } = require('../services/signupEmails');

const SELF_BLOCK_TEXT = {
  sso: 'Your account signs in through single sign-on, so its email address comes from your identity provider. Change it there.',
  disabled: 'This account has been deactivated by your organization.',
  not_found: 'User not found',
};

function emailChangeInfo(user, req) {
  const block = req.sessionKind !== 'user' || String(user.id).includes(':') ? 'session_not_eligible' : emailChange.selfServiceBlock(user);
  const method = accountDeletion.reauthMethod(user);
  return {
    email: user.email,
    blocked: block,
    pending: emailChange.pending(user),
    can_send_mail: emailSvc.isConfigured(),
    reauth: {
      method,
      totp_required: method === 'password' && !!user.totp_enabled,
      recent_sign_in: accountDeletion.recentSignIn(req.authTime),
      window_seconds: accountDeletion.REAUTH_WINDOW_S,
    },
  };
}

router.get('/me/email', requireAuth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(emailChangeInfo(user, req));
});

router.post('/me/email', requireAuth, (req, res) => {
  if (notAccountHolder(req)) return res.status(403).json({ error: 'This session cannot change the account\'s email address. Sign in as the account holder.', code: 'session_not_eligible' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (onPrimary(user)) return require('../lib/replica-proxy').proxyToPrimary(req, res, config);
  const block = emailChange.selfServiceBlock(user);
  if (block) return res.status(block === 'sso' ? 409 : 403).json({ error: SELF_BLOCK_TEXT[block], code: block === 'sso' ? 'sso_managed' : block });
  // Without a way to send the link there is no way to prove the new address, and no change.
  if (!emailSvc.isConfigured()) {
    return res.status(409).json({ error: 'This server cannot send email, so an address change cannot be confirmed. Ask the server\'s administrator to set up email.', code: 'email_not_configured' });
  }
  const body = req.body || {};
  const email = emailChange.normalise(body.email);
  // The address is checked before the password, so a typo costs nothing and never counts as a
  // failed attempt. It says nothing a signed-in person could not learn from the sign-up form.
  const bad = emailChange.checkNewAddress(user, email, { ssoOnlyForEmail: oidcProviders.ssoOnlyForEmail });
  if (bad) return res.status(bad.status).json({ error: bad.error, code: bad.code });
  const refused = checkPresence(req, user, body, 'change your email address');
  if (refused) return res.status(refused.status).json(refused.body);

  const token = emailChange.request(user.id, email);
  sendEmailChangeConfirm(user, email, token, req).catch((e) => console.warn('[email-change] confirm mail failed:', e && e.message));
  sendEmailChangeRequestedNotice(user, email).catch((e) => console.warn('[email-change] notice mail failed:', e && e.message));
  // Plain in their own row on purpose (see logSuccessfulLogin): masked when the account is deleted.
  logActivity(user.id, 'auth:email_change_requested', `to ${email}`, null, getClientIp(req));
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  res.json({ ok: true, pending: emailChange.pending(fresh) });
});

router.delete('/me/email', requireAuth, (req, res) => {
  if (notAccountHolder(req)) return res.status(403).json({ error: 'This session cannot change the account\'s email address.', code: 'session_not_eligible' });
  const cancelled = emailChange.cancel(req.user.id);
  if (cancelled) logActivity(req.user.id, 'auth:email_change_cancelled', null, null, getClientIp(req));
  res.json({ ok: true, cancelled });
});

// The link mailed to the new address. Unauthenticated (it may be opened on a phone with no
// session). ⚠️ #876: the GET changes nothing; it shows a button whose POST does.
router.get('/confirm-email-change', (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const p = emailChange.peek(token);
  if (p.state !== 'valid') {
    return actionPage.send(res, 400, {
      title: 'This link has expired',
      body: '<p>This email change link is no longer valid. It may have been used already, replaced by a newer one, or cancelled. Sign in and ask for the change again under Settings, Account.</p>',
    });
  }
  return actionPage.send(res, 200, {
    title: 'Confirm your new email address',
    body: '<p>Press the button to make this address the one your ScreenTinker account signs in with.</p>',
    form: { action: '/api/auth/confirm-email-change', button: 'Confirm my new address', fields: { token } },
  });
});

router.post('/confirm-email-change', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
  const r = emailChange.confirm(req.body?.token);
  if (!r.ok) {
    return res.redirect(303, `/app#/login?email_change_error=${r.code === 'email_taken' ? 'taken' : 'invalid'}`);
  }
  const user = db.prepare('SELECT name FROM users WHERE id = ?').get(r.userId) || {};
  // Plain in their own row on purpose (see logSuccessfulLogin): masked when the account is deleted.
  logActivity(r.userId, 'auth:email_changed', `from ${r.oldEmail} to ${r.newEmail}`, null, getClientIp(req));
  sendEmailChangedNotice({ name: user.name, oldEmail: r.oldEmail, newEmail: r.newEmail }).catch((e) => console.warn('[email-change] changed notice failed:', e && e.message));
  emailChange.syncStripeEmail(r.userId, r.newEmail);
  return res.redirect(303, '/app#/login?email_changed=1');
});

router.delete('/me', requireAuth, asyncRoute(async (req, res) => {
  if (notAccountHolder(req)) return res.status(403).json(NOT_ELIGIBLE);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (onPrimary(user)) return require('../lib/replica-proxy').proxyToPrimary(req, res, config);
  const body = req.body || {};

  const typed = typeof body.confirm === 'string' ? body.confirm.trim().toLowerCase() : '';
  if (!typed || typed !== String(user.email).toLowerCase()) {
    return res.status(400).json({ error: 'Type your email address exactly to confirm.', code: 'confirm_mismatch' });
  }

  const refused = checkPresence(req, user, body, 'delete your account');
  if (refused) return res.status(refused.status).json(refused.body);

  if (accountDeletion.isLastPlatformAdmin(db, user)) return res.status(409).json(LAST_ADMIN);
  const orgs = accountDeletion.ownedOrganizations(db, user.id);
  if (orgs.some((o) => o.shared)) return res.status(409).json(sharedOrgRefusal(orgs));

  let cancelled = [];
  try {
    cancelled = await accountDeletion.cancelSubscriptions(db, user, orgs.map((o) => o.id), require('../lib/stripe-client').get());
  } catch (e) {
    console.error(`[account-deletion] Stripe cancellation failed for ${user.id}; nothing deleted:`, e && e.message);
    return res.status(502).json({
      error: 'Your subscription could not be cancelled, so nothing was deleted. Try again in a few minutes, or contact support.',
      code: 'billing_cancel_failed',
    });
  }

  // Every session ends with the row anyway (resolveSessionUser: user_not_found); bumping first also
  // covers a reader that races the delete.
  bumpTokenVersion(user.id);
  // #946: the history of the organizations going with them is cleared in small batches first.
  await drainBeforeUserDelete(db, user.id);
  let files;
  try {
    files = deleteUserCascade(db, { targetId: user.id, actingAdminId: accountDeletion.fallbackOwner(db, user.id) });
  } catch (e) {
    // The orgs were re-checked a moment ago, but a member may have joined in between.
    if (e instanceof OrgHasOtherMembersError) return res.status(409).json(sharedOrgRefusal(accountDeletion.ownedOrganizations(db, user.id)));
    throw e;
  }

  // The audit row names the account by its id only: the email, name and everything else are what
  // was just deleted, and keeping them here would undo the deletion. user_id is NULL because the
  // row it would point at is gone (and the column is a foreign key).
  logActivity(null, 'account_self_deleted',
    `user ${user.id}; organizations deleted: ${orgs.length}; subscriptions cancelled: ${cancelled.length}`,
    null, getClientIp(req));
  // The generic request audit (services/activity.js activityLogger) would write this request with
  // the deleted user's id after the response, which the foreign key refuses: it is recorded above.
  req.user = null;

  if (emailSvc.isConfigured()) {
    Promise.resolve().then(() => sendAccountDeletedEmail(user, req)).catch(() => { /* best effort */ });
  }
  res.json({
    deleted: true,
    organizations_deleted: orgs.length,
    subscriptions_cancelled: cancelled.length,
    files_removed: (files && files.files_removed) || 0,
  });
}));

// List users - platform admins see all, admins see team members only
router.get('/users', requireAuth, requireAdmin, (req, res) => {
  if (PLATFORM_ROLES.includes(req.user.role)) {
    // One aggregate query (no N+1): each user carries workspace_count, and for
    // an exactly-one membership the single workspace id/name + org name (used by
    // the admin Users page Workspace column). MAX() over a single grouped row
    // yields that row's values; the CASE blanks them when count != 1 so we never
    // surface a single workspace name for a multi-membership user.
    const users = db.prepare(`
      SELECT u.id, u.email, u.name, u.role, u.auth_provider, u.avatar_url, u.plan_id, u.created_at, u.last_login,
             COUNT(wm.workspace_id) AS workspace_count,
             CASE WHEN COUNT(wm.workspace_id) = 1 THEN MAX(w.id)   END AS workspace_id,
             CASE WHEN COUNT(wm.workspace_id) = 1 THEN MAX(w.name) END AS workspace_name,
             CASE WHEN COUNT(wm.workspace_id) = 1 THEN MAX(o.name) END AS organization_name
      FROM users u
      LEFT JOIN workspace_members wm ON wm.user_id = u.id
      LEFT JOIN workspaces w ON w.id = wm.workspace_id
      LEFT JOIN organizations o ON o.id = w.organization_id
      GROUP BY u.id
      ORDER BY u.created_at ASC
    `).all();
    res.json(users);
  } else {
    // Admin sees themselves + users in their teams
    const users = db.prepare(`
      SELECT DISTINCT u.id, u.email, u.name, u.role, u.auth_provider, u.avatar_url, u.plan_id, u.created_at
      FROM users u
      LEFT JOIN team_members tm ON u.id = tm.user_id
      WHERE u.id = ? OR tm.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
      ORDER BY u.created_at ASC
    `).all(req.user.id, req.user.id);
    res.json(users);
  }
});

// Delete user (superadmin only)
/*
 * #947: what deleting this person would take with it. The dashboard shows it before asking for
 * confirmation; DELETE below refuses without it. An organization with nothing in it (no screens,
 * playlists or media, e.g. the empty one every signup gets) is listed but needs no confirmation.
 */
const orgNeedsConfirm = (o) => (o.screens + o.playlists + o.media) > 0;
router.get('/users/:id/delete-preview', requireAuth, requireSuperAdmin, (req, res) => {
  const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  const p = previewUserDelete(db, target.id);
  res.json({ user: target, shared_organizations: p.shared,
    organizations: p.solo.map((o) => ({ ...o, needs_confirmation: orgNeedsConfirm(o) })) });
});

router.delete('/users/:id', requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
  const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  // #18: a bare DELETE FROM users fails the FK constraints (23 uncascaded refs).
  // deleteUserCascade resolves every reference in one transaction: hard-deletes
  // orgs the user solely owns, preserves (unlinks/reassigns) resources in orgs
  // they don't own, and refuses if they own a shared org.
  const preview = previewUserDelete(db, target.id);
  if (preview.shared.length) {
    return res.status(409).json({ error: 'User owns an organization with other members - reassign ownership before deleting', shared_organizations: preview.shared });
  }
  // #947: an organization with something in it goes only when the request names it
  // (?confirm_orgs=<id>,<id>): a stale dashboard or a script can no longer take one by accident.
  const confirmed = new Set(String(req.query.confirm_orgs || '').split(',').map((s) => s.trim()).filter(Boolean));
  const unconfirmed = preview.solo.filter((o) => orgNeedsConfirm(o) && !confirmed.has(o.id));
  if (unconfirmed.length) {
    return res.status(409).json({
      error: `Deleting ${target.email} also permanently deletes ${unconfirmed.map((o) => `${o.name} (${o.screens} screens, ${o.playlists} playlists, ${o.media} media)`).join(', ')}. Confirm the organization${unconfirmed.length === 1 ? '' : 's'} to go ahead, or hand ${unconfirmed.length === 1 ? 'it' : 'them'} to someone first.`,
      code: 'DELETES_ORGANIZATIONS', organizations: preview.solo.map((o) => ({ ...o, needs_confirmation: orgNeedsConfirm(o) })),
    });
  }
  // #946: their organizations' play and telemetry history goes first, in small batches, so the
  // cascade's one transaction stays small (lib/user-deletion.js drainTenantHistory).
  await drainBeforeUserDelete(db, target.id);
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(target.id)) return res.status(404).json({ error: 'User not found' });
  try {
    deleteUserCascade(db, { targetId: target.id, actingAdminId: req.user.id });
  } catch (e) {
    if (e instanceof OrgHasOtherMembersError) return res.status(409).json({ error: e.message });
    throw e;
  }
  logActivity(req.user.id, 'delete_user', `target: ${personRef(target.id, target.email)}${preview.solo.length ? `; organizations deleted with them: ${preview.solo.map((o) => `${o.name} (${o.id})`).join(', ')}` : ''}`, null, getClientIp(req));
  res.json({ success: true, organizations_deleted: preview.solo.map((o) => ({ id: o.id, name: o.name })) });
}));

// Update user platform role (platform admin only).
// #14: this manages users.role (the PLATFORM-level role) only - workspace and
// org roles are managed in the members views. Whitelist is the current model:
// 'user' and 'platform_admin' (the legacy 'admin'/'superadmin' strings are gone
// after normalization and are no longer accepted here).
const ASSIGNABLE_PLATFORM_ROLES = ['user', 'platform_operator', 'platform_admin'];
router.put('/users/:id/role', requireAuth, requireSuperAdmin, (req, res) => {
  const { role } = req.body;
  if (!ASSIGNABLE_PLATFORM_ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  // Self-demotion guard: a platform admin can't strip their own platform role
  // (would lock themselves out of platform admin actions).
  if (req.params.id === req.user.id && !isPlatformRole(role)) return res.status(400).json({ error: 'Cannot demote yourself' });
  const target = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, req.params.id);
  // A billing:read token can only be minted by a platform admin (routes/tokens.js); one who is no
  // longer one keeps none. requireBillingRead also re-checks the owner's role on every use.
  if (!isPlatformRole(role)) {
    db.prepare("UPDATE api_tokens SET revoked_at = strftime('%s','now') WHERE user_id = ? AND scope = 'billing:read' AND revoked_at IS NULL").run(target.id);
  }
  // This router is mounted before the generic mutation logger, so the most privileged change on
  // the instance is written here.
  if (target.role !== role) {
    logActivity(req.user.id, 'platform_role_changed', `target: ${personRef(target.id, target.email)} from ${target.role} to ${role}`, null, getClientIp(req));
  }
  // 3.0: a demoted platform admin's open dashboard sockets sit in platform-wide rooms; drop them.
  try { require('../ws/dashboardSocket').disconnectUserSockets(req.params.id); } catch (_) { /* socket layer not up */ }
  res.json({ success: true });
});

// Admin password reset for another user.
// Superadmins: can reset any local user. Admins: can reset members of teams
// they own (and never a superadmin). Self-reset routes through PUT /me with
// current_password — this endpoint is the override path.
router.put('/users/:id/password', requireAuth, requireAdmin, (req, res) => {
  const { password } = req.body;
  if (!password || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  if (req.params.id === req.user.id) {
    return res.status(400).json({ error: 'Use Settings > Change Password for your own account' });
  }
  const target = db.prepare('SELECT id, email, role, auth_provider FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.auth_provider !== 'local') {
    return res.status(400).json({ error: `User signs in via ${target.auth_provider} — password reset does not apply` });
  }

  if (!PLATFORM_ROLES.includes(req.user.role)) {
    // Admin path: must own a team that includes the target, and target must
    // be a regular user (cannot reset another admin's or a platform_admin's
    // password — that would be a lateral-takeover vector).
    if (target.role !== 'user') {
      return res.status(403).json({ error: 'Admins can only reset passwords for regular users' });
    }
    const sharedOwnedTeam = db.prepare(`
      SELECT 1 FROM team_members tm_admin
      JOIN team_members tm_target ON tm_admin.team_id = tm_target.team_id
      WHERE tm_admin.user_id = ? AND tm_admin.role = 'owner'
        AND tm_target.user_id = ?
      LIMIT 1
    `).get(req.user.id, req.params.id);
    if (!sharedOwnedTeam) {
      return res.status(403).json({ error: 'You can only reset passwords for members of teams you own' });
    }
  }

  const hash = bcrypt.hashSync(password, 10);
  db.prepare("UPDATE users SET password_hash = ?, updated_at = strftime('%s','now') WHERE id = ?")
    .run(hash, req.params.id);
  bumpTokenVersion(req.params.id); // 3.0: the target's existing sessions end with the old password
  try { require('../ws/dashboardSocket').disconnectUserSockets(req.params.id); } catch (_) { /* socket layer not up */ }

  // Explicit audit entry — the generic activity logger captures the route
  // and target id, but a labeled detail string makes the audit log readable.
  // Never include the password; just who reset whose password.
  logActivity(req.user.id, 'password_reset_for_user', `target: ${personRef(req.params.id, target.email)}`, null, getClientIp(req));
  res.json({ success: true });
});

// Get auth config (public - tells frontend which providers are available)
router.get('/config', (req, res) => {
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  /*
   * `providers` is the whole SSO surface now: slug + display name, nothing else. The browser no
   * longer needs a client id, because it never talks to a provider itself — it follows a link to
   * /api/auth/oidc/<slug>/start and the server builds the authorization request. That is what
   * removed the need for a provider SDK on this page, and with it the CSP exception one would need.
   */
  const providers = oidcProviders.publicList();
  res.json({
    providers,
    // Kept so a cached older login page hides its buttons rather than drawing dead ones. The client
    // ids are deliberately no longer echoed — nothing in the browser has any use for them.
    googleEnabled: providers.some((p) => p.slug === 'google'),
    microsoftEnabled: providers.some((p) => p.slug === 'microsoft'),
    localEnabled: true,
    // #950: draw the generic "Sign in with single sign-on" button. One bit about the instance
    // (some organization here has its own provider); never which, never for which domain.
    org_sso: oidcProviders.anyOrgSso(),
    needsSetup: userCount === 0,
    // A fresh self-hosted server: the first account needs the code printed in the server log.
    setup_code_required: userCount === 0 && setupCode.enforced(),
    registration_enabled: !config.disableRegistration || userCount === 0,
    // 3.0: whether new accounts here start on a trial (hosted only), so the login page does not
    // advertise one on a self-hosted server that gives every account the full plan.
    trial_offered: !config.selfHosted,
    // #1327: whether a password reset email can be sent at all. One bit about the instance, the same for
    // everyone; POST /forgot-password still answers identically whatever this says.
    password_reset_email: emailSvc.isConfigured(),
    // 3.0: whether "Sign in with a passkey" can work here, and at which address (lib/passkeys.js).
    // The page compares `origin` with its own: on any other address the browser would refuse.
    passkeys: (() => {
      const rp = passkeys.rpConfig(req);
      return { enabled: rp.enabled, origin: rp.enabled ? rp.origin : null };
    })(),
  });
});

/*
 * First-run setup with single sign-on: the setup code is checked here, before the trip to the
 * identity provider, and a short-lived signed cookie carries the result to the account creation
 * at the end of it (upsertFederatedUser). The password form sends the code with /register instead.
 * Rate-limited in server.js; wrong codes count toward the same lockout.
 */
router.post('/setup/verify', (req, res) => {
  if (!setupCode.required()) return res.json({ ok: true, required: false });
  const refused = setupCode.check((req.body || {}).setup_code, { ip: setupCode.clientAddress(req) });
  if (refused) return res.status(refused.status).json(refused.body);
  setupCode.setProofCookie(req, res);
  res.json({ ok: true, required: true });
});

/*
 * Break-glass (scripts/reset-admin.js): trade the SINGLE-USE recovery token, which this request
 * has just consumed in requireAuth, for a session token that stays good until the same expiry, so
 * the dashboard (many requests) works. Revoked by `reset-admin.js --revoke-all` like the token it
 * came from. Only the single-use token may ask; a session cannot extend or copy itself.
 */
router.post('/recovery/session', requireAuth, (req, res) => {
  const c = req.recoveryClaims;
  if (req.sessionKind !== 'recovery' || !c || !c.jti) return res.status(403).json({ error: 'Only a recovery token from reset-admin.js can start a recovery session' });
  if (c.session_of) return res.status(400).json({ error: 'This is already a recovery session token' });
  const grant = require('../lib/recovery-grant').startSession(c.jti);
  if (!grant) return res.status(401).json({ error: 'Invalid or expired token' });
  const ttl = Math.max(1, grant.expiresAt - Math.floor(Date.now() / 1000));
  const token = jwt.sign(
    { id: c.id, email: c.email, role: c.role, recovery: true, jti: grant.jti, session_of: c.jti },
    config.jwtSecret, { expiresIn: ttl, algorithm: 'HS256' },
  );
  res.json({ token, expires_at: grant.expiresAt });
});

/*
 * QA pass 3 (journey-f1): the invite link opened on a signed-out browser landed on a plain sign-in
 * page that said nothing about the invite, so a new colleague had to guess "Create Account". This
 * says who invited them, to what and as what, and the address it is for, so the page can greet them
 * and fill it in. PUBLIC, like the link: the invite id is the credential (a random UUID sent to that
 * address), and the answer is only what the link's own email already said. It never says whether an
 * account exists for the address. Rate-limited in server.js.
 */
router.get('/invite-preview/:inviteId', (req, res) => {
  let row = null;
  try {
    row = db.prepare(`SELECT i.email, i.role, i.expires_at, w.name AS workspace_name, u.name AS inviter_name, u.email AS inviter_email
                        FROM workspace_invites i JOIN workspaces w ON w.id = i.workspace_id
                        LEFT JOIN users u ON u.id = i.invited_by
                       WHERE i.id = ?`).get(String(req.params.inviteId || '').slice(0, 100));
  } catch { row = null; }
  if (!row || row.expires_at <= Math.floor(Date.now() / 1000)) return res.status(404).json({ error: 'Invite not found or expired' });
  res.json({ email: row.email, role: row.role, workspace_name: row.workspace_name, invited_by: row.inviter_name || row.inviter_email || null });
});

// Accept a workspace invite. Mounted here (under /api/auth) rather than in
// routes/workspaces.js because the invite id is the only thing the caller
// has - they don't necessarily know which workspace it targets yet, so
// /api/workspaces/:id/... wouldn't fit. requireAuth gates access; the
// invite's email is matched against the authenticated user's email
// case-insensitively, so a logged-in account can only accept invites
// addressed to its own email.
router.post('/accept-invite/:inviteId', requireAuth, (req, res) => {
  const invite = db.prepare('SELECT * FROM workspace_invites WHERE id = ?').get(req.params.inviteId);
  if (!invite) return res.status(404).json({ error: 'Invite not found' });

  const now = Math.floor(Date.now() / 1000);
  if (invite.expires_at <= now) {
    db.prepare('DELETE FROM workspace_invites WHERE id = ?').run(invite.id);
    return res.status(410).json({ error: 'Invite has expired' });
  }

  if (String(invite.email).toLowerCase() !== String(req.user.email).toLowerCase()) {
    return res.status(403).json({ error: 'This invite is for a different email address' });
  }

  const ws = db.prepare('SELECT id, name, organization_id FROM workspaces WHERE id = ?').get(invite.workspace_id);
  if (!ws) {
    // Workspace was deleted between invite creation and accept. Clean up.
    db.prepare('DELETE FROM workspace_invites WHERE id = ?').run(invite.id);
    return res.status(410).json({ error: 'Workspace no longer exists' });
  }

  const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(ws.organization_id);

  // Idempotent: if the user already has a workspace_members row, return
  // success without changing the role (don't silently demote/upgrade), and
  // still consume the invite. The invitee's intent ("I want access") is
  // already satisfied either way.
  const existing = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
    .get(ws.id, req.user.id);

  /*
   * 3.0 organization import (lib/trust/import.js): a member of the imported organization carries the
   * organization role they had (org_role), and one who had no workspace of their own (org_only)
   * gets only that. Never a promotion: an existing organization membership is left as it is, the
   * same rule as the workspace membership above. Nothing else about the account changes.
   */
  const orgRole = ['org_owner', 'org_admin', 'org_member'].includes(invite.org_role) ? invite.org_role : null;
  const txn = db.transaction(() => {
    if (!existing && !(orgRole && invite.org_only)) {
      db.prepare(`
        INSERT INTO workspace_members (workspace_id, user_id, role, invited_by)
        VALUES (?, ?, ?, ?)
      `).run(ws.id, req.user.id, invite.role, invite.invited_by);
    }
    if (orgRole) {
      db.prepare('INSERT OR IGNORE INTO organization_members (organization_id, user_id, role, invited_by) VALUES (?, ?, ?, ?)')
        .run(ws.organization_id, req.user.id, orgRole, invite.invited_by);
    }
    db.prepare('DELETE FROM workspace_invites WHERE id = ?').run(invite.id);
    // #970: an admin invited them back, so the organization's single sign-on lets them in again:
    // cleared by the account and by the address (the invite's and the account's, the same one
    // compared case-insensitively above), since a removal by address outlives a deleted account.
    orgRemoved.clearRemoval(db, ws.organization_id, { userId: req.user.id, emails: [invite.email, req.user.email] });
    // Joining someone's workspace is not a first run: the first-run guide walks you through pairing
    // a first screen in a workspace of your OWN, which an invitee does not need (app.js
    // maybeStartFirstRun). Same stamp as PUT /me { onboarded: true }; never cleared.
    db.prepare("UPDATE users SET onboarded_at = COALESCE(onboarded_at, strftime('%s','now')) WHERE id = ?").run(req.user.id);
  });
  txn();
  require('../lib/resource-scope').membershipChanged(req.user.id);   // #1192: a new membership may be limited by a group

  // Stamp workspaceId so activityLogger captures tenant attribution.
  req.workspaceId = ws.id;
  logActivity(req.user.id, 'workspace:invite_accepted',
    `${ws.name} as ${existing ? existing.role + ' (already a member)' : invite.role}`, null, getClientIp(req), ws.id);

  res.json({
    workspace_id: ws.id,
    workspace_name: ws.name,
    organization_name: org?.name || null,
    role: existing ? existing.role : invite.role,
    already_member: !!existing,
  });
});


// ==================== OpenID Connect (generic SSO) ====================
/*
 * ONE flow for every provider — Google, Microsoft, Okta, Keycloak, Authentik, anything that speaks
 * OIDC. Authorization Code + PKCE, run server-side, which is why there is no provider SDK on the
 * login page and no third-party script origin in the CSP.
 *
 * It replaces two endpoints that could not tell WHO a token was minted for. Detail in lib/oidc.js;
 * the short version is that identity now comes from an ID token whose signature, issuer, audience
 * and OUR nonce are all checked, instead of from an access token handed to a userinfo endpoint.
 *
 * ⚠️ TOTP: an SSO login does not prompt for it, matching the existing documented behaviour at the
 * password-login branch above ("The SSO routes and the API-token path never reach here"). The
 * second factor is the identity provider's job in this flow. Changing that is a product decision,
 * not something this refactor should do silently.
 */

// The transaction is held in a short-lived signed cookie rather than server memory so that a
// restart mid-login, or a second server process, does not strand the user on a dead state.
const OIDC_TX_COOKIE = 'st_oidc_tx';
// Holds a completed session for the seconds between the provider redirect and the page claiming it.
const SSO_CLAIM_COOKIE = 'st_sso_claim';
const OIDC_TX_TTL_S = 600;

/*
 * The only shape of a user row that may leave the server.
 *
 * Two call sites each stripped `password_hash, totp_secret_enc, totp_last_step` and stopped there,
 * so every login response also carried `password_reset_hash` and `email_verify_hash` — live
 * credentials for taking the account over, handed to the browser. They are hashes of random tokens
 * and only ever went to the account's own page, so this is hygiene rather than a takeover, but it
 * means a logged-in XSS reads a working reset hash. Denylisted in ONE place so the next field
 * nobody thinks about has somewhere obvious to go.
 */
const PRIVATE_USER_FIELDS = [
  'password_hash', 'totp_secret_enc', 'totp_last_step',
  'password_reset_hash', 'password_reset_expires',
  'email_verify_hash', 'email_verify_expires',
];

function publicUser(row) {
  if (!row) return row;
  const out = { ...row };
  for (const f of PRIVATE_USER_FIELDS) delete out[f];
  return out;
}

function readCookie(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    /*
     * ⚠️ decodeURIComponent THROWS on a malformed escape — `Cookie: st_oidc_tx=%` is a URIError.
     * Anyone can send that, and this function is called before the handler's try block, so the
     * throw used to reach the async boundary and take the process down (see asyncRoute below).
     * A cookie we cannot decode is a cookie we do not have.
     */
    try { return decodeURIComponent(value); } catch { return null; }
  }
  return null;
}

/*
 * Wrap an async handler so a rejection becomes a 500 instead of killing the server.
 *
 * Express 4 does not await handlers, so an async one that throws produces an unhandled rejection,
 * and server.js turns that into process.exit(1) — one malformed request, one dead instance, on a
 * restart loop. This has now bitten three separate times on these routes (a state comparison, a
 * cookie decode, a provider whose secret would not decrypt), each time because something threw
 * OUTSIDE the handler's own try block. Fixing the individual throws does not fix the shape, so
 * every async route here goes through this instead.
 */
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch((err) => {
    console.error('[auth] unhandled error in %s %s:', req.method, req.path, err && err.message);
    // Wrapped: if responding THROWS, the rejection has no handler and kills the process — the
    // guard against process death causing process death.
    try {
      if (res.headersSent) return;
      // These are browser redirects, not API calls; a JSON body would be shown as text.
      if (req.path.startsWith('/oidc/') || req.path.startsWith('/saml/')) return backToApp(res, { sso_error: 'server_error' });
      res.status(500).json({ error: 'Something went wrong' });
    } catch (e2) {
      console.error('[auth] failed to report an error:', e2 && e2.message);
    }
  });
}

/*
 * The origin the provider will redirect back to. APP_URL pins it, exactly as the signup and invite
 * mails do, because the redirect_uri must match what is registered with the provider CHARACTER FOR
 * CHARACTER — deriving it from the request Host would break the moment someone reaches the box by
 * a second name, and would be attacker-controlled input in the bargain.
 */
function publicOrigin(req) {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

const redirectUriFor = (req, slug) => `${publicOrigin(req)}/api/auth/oidc/${slug}/callback`;

// Send the browser back to the SPA. Errors travel as a code the login page can translate; the
// token travels in the FRAGMENT, which browsers do not send to servers and proxies do not log.
function backToApp(res, params) {
  // The reason a sign-in was turned away, for the operator (an error code only, never a token).
  if (params && params.sso_error) console.warn(`[sso] sign-in refused: ${params.sso_error}`);
  const qs = new URLSearchParams(params).toString();
  res.redirect(`/app#/login?${qs}`);
}

// A link attempt starts from Settings while signed in, so it must end there — bouncing an
// authenticated user to the login page to report the outcome reads as "you were signed out".
function backToSettings(res, params) {
  const qs = new URLSearchParams(params).toString();
  res.redirect(`/app#/settings?${qs}`);
}

/*
 * 3.0: single sign-on for the ScreenTinker Manager app (android-admin/).
 *
 * Google and most identity providers refuse to sign in inside an app's WebView, so the app runs the
 * whole round trip in the phone's browser (a Custom Tab) and must get the session back across that
 * boundary. The browser's cookie jar is not the app's, so the claim cookie below cannot do it.
 *
 * The app starts with ?app_challenge=<BASE64URL(SHA-256(verifier))> (the PKCE shape); it rides in
 * the signed transaction. At the end, instead of the cookie, the browser is sent to
 * screentinker-manager://sso?code=<random> — a single-use, 2-minute code that names a row here and
 * carries nothing itself. The app swaps it at POST /sso/app-exchange together with the VERIFIER,
 * which never left the app: another app that intercepts the redirect holds a code it cannot use.
 */
const APP_REDIRECT = 'screentinker-manager://sso';
const APP_CODE_TTL_S = 120;
const APP_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

function appChallengeOf(req) {
  const c = String((req.query && req.query.app_challenge) || '');
  return APP_CHALLENGE_RE.test(c) ? c : null;
}

function backToManagerApp(res, params) {
  res.redirect(`${APP_REDIRECT}?${new URLSearchParams(params).toString()}`);
}

function issueAppCode({ token, workspaceId, challenge }) {
  const code = crypto.randomBytes(32).toString('base64url');
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  db.prepare("DELETE FROM app_sso_codes WHERE expires_at < strftime('%s','now')").run();
  db.prepare('INSERT INTO app_sso_codes (code_hash, token, workspace_id, challenge, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(hash, token, workspaceId || null, challenge, Math.floor(Date.now() / 1000) + APP_CODE_TTL_S);
  return code;
}

router.post('/sso/app-exchange', (req, res) => {
  const { code, verifier } = req.body || {};
  if (typeof code !== 'string' || typeof verifier !== 'string' || code.length > 100 || verifier.length < 43 || verifier.length > 128) {
    return res.status(400).json({ error: 'code and verifier are required' });
  }
  const expired = () => res.status(401).json({ error: 'That sign-in has expired. Try again.' });
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  // Single use: the row is gone whatever happens next, so a code can never be tried twice.
  const row = db.transaction(() => {
    const r = db.prepare('SELECT * FROM app_sso_codes WHERE code_hash = ?').get(hash);
    if (r) db.prepare('DELETE FROM app_sso_codes WHERE code_hash = ?').run(hash);
    return r;
  })();
  if (!row || row.expires_at < Math.floor(Date.now() / 1000)) return expired();
  const got = Buffer.from(crypto.createHash('sha256').update(verifier).digest('base64url'));
  const want = Buffer.from(String(row.challenge));
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return expired();
  let session;
  try { session = jwt.verify(row.token, config.jwtSecret, { algorithms: ['HS256'] }); } catch { return expired(); }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.id);
  if (!user) return expired();
  // Deactivated between the provider's callback and this exchange: the code is spent, no token.
  if (user.disabled_at) return res.status(403).json({ error: 'This account has been deactivated by your organization.', code: 'account_disabled' });
  res.json({ token: row.token, user: publicUser(user), current_workspace_id: row.workspace_id || null });
});

// Which providers this instance offers. Public: it is what draws the login buttons.
router.get('/providers', (req, res) => {
  res.json({ providers: oidcProviders.publicList() });
});

/*
 * Does this email address belong to an organization with its own identity provider?
 *
 * ⚠️ Answers with a BOOLEAN and nothing else. It deliberately does not return the provider's slug
 * or its display name, because both identify a CUSTOMER: a lookup that answered
 * "yes — Acme Corp SSO" would turn a guessed domain into confirmation that Acme buys this product,
 * and the slug would hand out a working entry point to their tenant's login.
 *
 * "example.com uses SSO" is the smallest answer that still lets the page draw the right button, and
 * it is something anyone could infer by watching an employee log in. The domain-to-provider mapping
 * stays server-side: POST /sso/start does the lookup again and redirects, so the browser never
 * learns which provider it is being sent to until the provider itself says so.
 *
 * It also never reveals whether the ACCOUNT exists — only the domain is matched — so this cannot be
 * walked to enumerate users.
 */
router.get('/sso/discover', (req, res) => {
  const provider = oidcProviders.forEmail(req.query.email);
  /*
   * `required` says the organization has turned off password sign-in for this domain, so the login
   * page can hide the password box instead of letting someone type a password that is going to be
   * refused. It is only ever present when `sso` is already true, so it tells an outsider nothing
   * they could not learn by asking the same question one field earlier.
   *
   * ⚠️ Presentation only. The refusal is enforced in POST /login — a hidden field is a courtesy,
   * not a control, and anyone can post the form directly.
   */
  res.json({
    sso: !!provider,
    required: provider ? !!oidcProviders.ssoOnlyForEmail(req.query.email) : false,
    /*
     * #993: the organization signs its people in against its own directory, so the login page asks
     * for the DIRECTORY password and posts it to /ldap/login instead of offering a redirect. Only
     * ever true alongside `sso`, so it says nothing about a domain discover would not already name.
     */
    ...(provider && provider.kind === 'ldap' ? { ldap: true } : {}),
  });
});

/*
 * Begin an organization SSO login for an email address.
 *
 * POST, so the address travels in a body rather than in a URL that lands in browser history, proxy
 * logs and any Referer sent by the provider's page. The lookup happens here rather than in the
 * browser for the reason above: the slug is never published.
 */
/*
 * ⚠️ /sso/start IS A DOMAIN ORACLE TOO, so its MISSES are held to discover's budget.
 *
 * /sso/discover is 10/min per IP "so it cannot be walked to enumerate which customers use SSO" —
 * but /sso/start answers the same question (start_url vs 404 unknown_provider) and had to be raised
 * to 120/min so a whole office behind one egress IP can sign in. That made discover's limit
 * decorative: anyone could walk domains through start twelve times faster.
 *
 * So start counts its MISSES per IP (an unknown or disabled domain), and once an IP has had
 * SSO_START_MISS_MAX of them in the window, EVERY start from it is refused until the window clears
 * — hits included. Refusing only the misses would not do: a 429 would then itself mean "no SSO
 * here", the same oracle. Real sign-ins do not miss (the page asks discover first and calls start
 * only on a yes), so an office never meets this; a probe meets it after ten guesses, as on discover.
 */
const SSO_START_MISS_MAX = 10;
const SSO_START_MISS_WINDOW_MS = 60000;
const ssoStartMisses = new Map();   // ip -> [timestamps of misses]
function ssoStartMissesFor(ip, now) {
  const fresh = (ssoStartMisses.get(ip) || []).filter((t) => t > now - SSO_START_MISS_WINDOW_MS);
  if (fresh.length) ssoStartMisses.set(ip, fresh); else ssoStartMisses.delete(ip);
  return fresh;
}
// Bounded: an IP's entry goes when its misses age out, and this sweeps the ones nobody revisits.
setInterval(() => { const now = Date.now(); for (const ip of [...ssoStartMisses.keys()]) ssoStartMissesFor(ip, now); }, SSO_START_MISS_WINDOW_MS).unref();

router.post('/sso/start', express.urlencoded({ extended: false }), (req, res) => {
  const ip = getClientIp(req);
  const now = Date.now();
  const misses = ssoStartMissesFor(ip, now);
  if (misses.length >= SSO_START_MISS_MAX) {
    res.set('Retry-After', String(Math.max(1, Math.ceil((misses[0] + SSO_START_MISS_WINDOW_MS - now) / 1000))));
    return res.status(429).json({ error: 'Too many requests, try again later' });
  }
  const provider = oidcProviders.forEmail((req.body && req.body.email) || req.query.email);
  if (!provider) ssoStartMisses.set(ip, [...misses, now]);
  /*
   * ⚠️ ANSWER WITH JSON when the page asks for it, rather than a redirect.
   *
   * This used to be a plain <form method="POST"> that 302'd on to the provider. Chrome applies
   * `form-action` to the WHOLE redirect chain, and the dashboard's CSP sets `form-action 'self'`
   * (server.js), so the hop to the identity provider was aborted — silently. The user clicked
   * "Continue with single sign-on" and NOTHING happened: no navigation, no error, an unchanged
   * page. Per-organization SSO, the whole point of this feature, could never work in a browser.
   *
   * The origins cannot simply be allowlisted: they are supplied by customers at runtime. So the
   * page fetches this, then navigates itself — a script-initiated navigation is not governed by
   * form-action. The redirect is kept for a caller without JavaScript, where the chain is
   * same-origin up to the point the provider's own page takes over.
   *
   * The slug in the answer is not a disclosure: following the old redirect put it in the address
   * bar, the network log and history anyway. What stays private is the mapping for a domain the
   * caller cannot name — an unknown domain answers exactly like a disabled one.
   */
  const wantsJson = String(req.get('accept') || '').includes('application/json');
  if (!provider) {
    if (wantsJson) return res.status(404).json({ error: 'unknown_provider', code: 'unknown_provider' });
    return res.redirect('/app#/login?sso_error=unknown_provider');
  }
  // #993: a directory (LDAP) provider has no redirect. The page asks for the password instead.
  if (provider.kind === 'ldap') {
    if (wantsJson) return res.json({ ldap: true });
    return res.redirect('/app#/login');
  }
  const startUrl = `/api/auth/${provider.kind === 'saml' ? 'saml' : 'oidc'}/${encodeURIComponent(provider.slug)}/start`;
  if (wantsJson) return res.json({ start_url: startUrl });
  res.redirect(startUrl);
});

/**
 * Begin an OIDC round trip.
 *
 * `extra` is merged into the signed transaction, which is how LINK mode is carried: the tx is
 * server-signed and lives in an httpOnly cookie, so the browser can neither read nor forge which
 * account a link is for. Login and link therefore share one flow — the same PKCE, state, nonce and
 * verification — instead of a second copy that drifts.
 */
async function beginOidc(req, res, provider, extra = {}, onError = backToApp, asJson = false) {
  try {
    const doc = await oidc.discover(provider.issuer);
    const pkce = oidc.createPkce();
    const nonce = oidc.randomToken();
    const state = oidc.randomToken();

    const tx = jwt.sign(
      { typ: 'oidc-tx', slug: provider.slug, nonce, verifier: pkce.verifier, state, ...extra },
      config.jwtSecret,
      // HS256 explicitly, and a `typ` the session verifier does not accept: two token kinds signed
      // with one secret must never be interchangeable, even if today only `slug` happens to stop it.
      { expiresIn: OIDC_TX_TTL_S, algorithm: 'HS256' },
    );
    res.cookie(OIDC_TX_COOKIE, tx, {
      httpOnly: true,
      sameSite: 'lax',            // the provider returns via a top-level GET, which Lax allows
      secure: req.protocol === 'https',
      maxAge: OIDC_TX_TTL_S * 1000,
      path: '/api/auth',
    });

    const url = new URL(doc.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', provider.clientId);
    url.searchParams.set('redirect_uri', redirectUriFor(req, provider.slug));
    url.searchParams.set('scope', provider.scopes);
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', pkce.challenge);
    url.searchParams.set('code_challenge_method', pkce.method);
    /*
     * A LINK start is fetched, not navigated to.
     *
     * The session lives in localStorage and travels as an Authorization header, so a top-level
     * `location.href` to an authenticated route arrives anonymous — which is exactly how this first
     * shipped, and it 401'd every time. The caller therefore fetches this with its token and gets
     * the authorize URL back to navigate to itself. The transaction cookie is still set by this
     * response, because a same-origin fetch stores Set-Cookie normally.
     */
    if (asJson) return res.json({ url: url.toString() });
    res.redirect(url.toString());
  } catch (err) {
    console.error(`[oidc] ${provider.slug} start failed:`, err.message);
    if (asJson) return res.status(502).json({ error: 'The provider could not be reached' });
    onError(res, { sso_error: 'provider_unavailable' });
  }
}

/*
 * 3.0: content requests (lib/content-requests.js) on an SSO-gated form. A requester has NO account
 * and gets none: the organization's identity provider vouches for who they are, and the result is a
 * short-lived ticket for one form, nothing else. The round trip is the sign-in one (same PKCE, state,
 * nonce, SAML request binding and assertion checks); `rq` in the signed transaction is what sends the
 * callback to finishRequesterSso instead of completeFederatedLogin, so no session, no user row and no
 * org membership can come out of it.
 */
function requesterBack(res, code, params) {
  const qs = new URLSearchParams(params).toString();
  res.redirect(code ? `/r/${encodeURIComponent(code)}#${qs}` : `/r/status#${qs}`);
}
function requesterBackById(res, formId, params) {
  let code = null;
  try { code = (db.prepare('SELECT code FROM request_forms WHERE id = ?').get(String(formId)) || {}).code || null; } catch (_) { /* gone */ }
  requesterBack(res, code, params);
}

async function beginRequesterSso(req, res, provider, form) {
  const onError = (r, params) => requesterBack(r, form.code, params);
  // A directory (LDAP) provider has no round trip to send a requester through.
  if (provider.kind === 'ldap') return onError(res, { sso_error: 'provider_unavailable' });
  if (provider.kind !== 'saml') return beginOidc(req, res, provider, { rq: form.id }, onError);
  try {
    const requestId = saml.newRequestId();
    const url = await saml.samlFor(provider, publicOrigin(req), { generateUniqueId: () => requestId })
      .getAuthorizeUrlAsync('', undefined, {});
    const tx = jwt.sign({ typ: 'saml-tx', slug: provider.slug, rid: requestId, rq: form.id }, config.jwtSecret, { expiresIn: OIDC_TX_TTL_S, algorithm: 'HS256' });
    const secure = req.protocol === 'https';
    res.cookie(SAML_TX_COOKIE, tx, { httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', maxAge: OIDC_TX_TTL_S * 1000, path: SAML_TX_PATH });
    res.redirect(url);
  } catch (err) {
    console.error(`[saml] ${provider.slug} requester start failed:`, err.message);
    onError(res, { sso_error: 'provider_unavailable' });
  }
}

/*
 * The assertion has passed every check a sign-in gets. What is left is whether THIS person may use
 * THIS form: the provider must be the form's organization's, and the address one it may speak for
 * (emailAllowedForProvider — the same confinement a sign-in has) and verified.
 */
function finishRequesterSso(req, res, { provider, claims, formId }) {
  const email = String(claims.email || '').toLowerCase().trim();
  const out = require('../lib/content-requests').ssoTicket({
    formId, provider, email, name: claims.name,
    emailAllowed: !!email && emailAllowedForProvider(provider, email),
    emailVerified: oidcProviders.emailIsVerified(claims, provider),
  });
  if (out.error) {
    console.warn(`[sso] requester for form ${formId} refused: ${out.error}`);
    return requesterBack(res, out.code, { sso_error: out.error });
  }
  // The ticket rides in the FRAGMENT: browsers do not send it to servers and proxies do not log it.
  return requesterBack(res, out.code, { ticket: out.ticket, name: out.name, email: out.email });
}

router.get('/oidc/:slug/start', asyncRoute(async (req, res) => {
  const provider = oidcProviders.get(req.params.slug);
  if (!provider || provider.kind === 'ldap') return backToApp(res, { sso_error: 'unknown_provider' });
  const app = appChallengeOf(req);
  if (provider.kind === 'saml') {
    return res.redirect(`/api/auth/saml/${encodeURIComponent(provider.slug)}/start${app ? `?app_challenge=${app}` : ''}`);
  }
  await beginOidc(req, res, provider, app ? { app } : {});
}));

/*
 * SAML 2.0 (lib/saml.js): an organization's provider can be SAML instead of OIDC. SP-initiated only.
 * After the assertion is verified, the SAME post-login path as OIDC runs (completeFederatedLogin),
 * so every rule that makes per-org SSO safe applies identically.
 */
/*
 * ⚠️ LOGIN CSRF. node-saml checks that a response answers SOME request we issued (saml_requests is
 * global, so a scaled-out node can finish it), but not that THIS browser issued it. Without a binding,
 * an attacker starts a login, keeps their own SAMLResponse, and auto-posts it from a victim's browser:
 * the victim is signed into the attacker's account and whatever they upload lands there. OIDC binds
 * with the signed st_oidc_tx cookie; this is the same idea for SAML.
 *
 * ⚠️ SameSite=None, not Lax: the IdP returns with a cross-site POST, which Lax does not carry. None
 * requires Secure, so over plain http (dev) it falls back to Lax — SAML sign-in needs HTTPS in
 * practice, which every IdP demands of an ACS URL anyway.
 */
const SAML_TX_COOKIE = 'st_saml_tx';
const SAML_TX_PATH = '/api/auth/saml';

router.get('/saml/:slug/start', asyncRoute(async (req, res) => {
  const provider = oidcProviders.get(req.params.slug);
  if (!provider || provider.kind !== 'saml') return backToApp(res, { sso_error: 'unknown_provider' });
  try {
    const requestId = saml.newRequestId();
    const url = await saml.samlFor(provider, publicOrigin(req), { generateUniqueId: () => requestId })
      .getAuthorizeUrlAsync('', undefined, {});
    const app = appChallengeOf(req);
    const tx = jwt.sign(
      { typ: 'saml-tx', slug: provider.slug, rid: requestId, ...(app ? { app } : {}) },
      config.jwtSecret,
      { expiresIn: OIDC_TX_TTL_S, algorithm: 'HS256' },   // a typ no other verifier accepts
    );
    const secure = req.protocol === 'https';
    res.cookie(SAML_TX_COOKIE, tx, {
      httpOnly: true,
      secure,
      sameSite: secure ? 'none' : 'lax',
      maxAge: OIDC_TX_TTL_S * 1000,
      path: SAML_TX_PATH,
    });
    res.redirect(url);
  } catch (err) {
    console.error(`[saml] ${provider.slug} start failed:`, err.message);
    backToApp(res, { sso_error: 'provider_unavailable' });
  }
}));

// The IdP posts here, cross-site, so this route has its own form parser (urlencoded is not global).
router.post('/saml/:slug/acs', express.urlencoded({ extended: false, limit: '512kb' }), asyncRoute(async (req, res) => {
  const provider = oidcProviders.get(req.params.slug);
  if (!provider || provider.kind !== 'saml') return backToApp(res, { sso_error: 'unknown_provider' });
  const body = req.body || {};
  if (typeof body.SAMLResponse !== 'string' || !body.SAMLResponse) return backToApp(res, { sso_error: 'no_code' });

  // The browser binding (see SAML_TX_COOKIE). Checked BEFORE validation so a response posted from a
  // browser that never started a login does not even spend the request ID; one-shot either way.
  const raw = readCookie(req, SAML_TX_COOKIE);
  const secure = req.protocol === 'https';
  res.clearCookie(SAML_TX_COOKIE, { path: SAML_TX_PATH, httpOnly: true, secure, sameSite: secure ? 'none' : 'lax' });
  let tx = null;
  try {
    tx = raw ? jwt.verify(raw, config.jwtSecret, { algorithms: ['HS256'] }) : null;
    if (tx && (tx.typ !== 'saml-tx' || tx.slug !== provider.slug || typeof tx.rid !== 'string')) tx = null;
  } catch { tx = null; }
  if (!tx) {
    console.warn(`[saml] ${provider.slug} response without this browser's login transaction`);
    return backToApp(res, { sso_error: 'expired' });
  }

  let profile;
  try {
    ({ profile } = await saml.samlFor(provider, publicOrigin(req)).validatePostResponseAsync({ SAMLResponse: body.SAMLResponse }));
    if (!profile) throw new Error('no assertion in the response');
  } catch (err) {
    console.warn(`[saml] ${provider.slug} response refused: ${err.message}`);
    return backToApp(res, { sso_error: 'verification_failed' });
  }
  // A valid response to a request someone ELSE started (login CSRF), or to an older one of ours.
  if (profile.inResponseTo !== tx.rid) {
    console.warn(`[saml] ${provider.slug} response answers a request this browser did not start`);
    return backToApp(res, { sso_error: 'bad_state' });
  }
  if (!saml.issuerMatches(profile, provider)) {
    console.warn(`[saml] ${provider.slug} assertion issuer ${JSON.stringify(String(profile.issuer || '').slice(0, 200))} is not the configured IdP`);
    return backToApp(res, { sso_error: 'verification_failed' });
  }
  if (saml.isTransientNameId(profile)) {
    console.warn(`[saml] ${provider.slug} sent a transient NameID; a persistent one is required`);
    return backToApp(res, { sso_error: 'saml_transient_nameid' });
  }
  // One use per assertion, atomically: a replayed (or doubly submitted) response fails here.
  if (!saml.consumeAssertion(saml.assertionIdOf(profile))) {
    console.warn(`[saml] ${provider.slug} assertion replayed or without an ID`);
    return backToApp(res, { sso_error: 'verification_failed' });
  }
  const claims = saml.profileToClaims(profile);
  if (!claims.sub) return backToApp(res, { sso_error: 'verification_failed' });
  try {
    if (tx.rq) return finishRequesterSso(req, res, { provider, claims, formId: tx.rq });
    return await completeFederatedLogin(req, res, { provider, claims, tag: 'saml', app: tx.app || null });
  } catch (err) {
    console.error(`[saml] ${provider.slug} sign-in failed:`, err.message);
    return backToApp(res, { sso_error: 'server_error' });
  }
}));

// What the IdP needs from us: our entityID, ACS address and the bindings we use.
router.get('/saml/:slug/metadata', (req, res) => {
  const provider = oidcProviders.get(req.params.slug);
  if (!provider || provider.kind !== 'saml') return res.status(404).type('text/plain').send('Unknown provider');
  try {
    const xml = saml.samlFor(provider, publicOrigin(req)).generateServiceProviderMetadata(null, null);
    res.type('application/samlmetadata+xml').send(xml);
  } catch (err) {
    res.status(500).type('text/plain').send('This provider is not fully configured.');
  }
});

/*
 * #993: sign in with an organization's Active Directory / LDAP directory (lib/ldap-auth.js).
 *
 * The login page has already asked /sso/discover about the address and been told `ldap: true`, so
 * it posts the address and the DIRECTORY password here (JSON, never a URL). After the directory
 * says yes, the SAME post-login path as OIDC and SAML runs (completeFederatedLogin): confinement to
 * verified domains, SSO-only, account linking and adoption, org membership, the removal and SCIM
 * tombstones, and the one-shot claim cookie. It answers JSON instead of redirecting (see
 * jsonRedirects), and the page then claims the session at /sso/claim exactly as after a redirect.
 *
 * ⚠️ Every refusal that is about the PERSON answers the same 401: wrong password, no such entry,
 * more than one entry, outside the admission group, locked out, or an address at a domain without a
 * directory provider. Only "the directory could not be reached" differs, and that is about the
 * organization's server, not about whether an account exists.
 *
 * Rate limits, all three of which must trip before the customer's directory locks the account:
 * per IP in server.js (10 requests a minute), per IP across addresses, and per account (by typed
 * address and by directory DN) with the provider's own max-attempts and window (lib/ldap-lockout.js).
 */
const ldapLockout = require('../lib/ldap-lockout');
const secretbox = require('../lib/secretbox');

/** completeFederatedLogin speaks in redirects; this turns them into the JSON the page expects. */
function jsonRedirects(res) {
  return {
    get headersSent() { return res.headersSent; },
    // security-ok(cookie-flags): a pass-through for completeFederatedLogin's claim cookie, which sets httpOnly, sameSite lax and secure itself
    cookie: (...args) => res.cookie(...args),
    redirect: (url) => {
      const params = new URLSearchParams(String(url).split('?')[1] || '');
      const code = params.get('sso_error');
      if (code) {
        console.warn(`[ldap] sign-in refused after the directory accepted it: ${code}`);
        return res.status(code === 'server_error' ? 500 : 403).json({ error: code, code });
      }
      if (params.get('sso') === '1') return res.json({ ok: true, claim: true });
      return res.status(500).json({ error: 'server_error', code: 'server_error' });
    },
  };
}

router.post('/ldap/login', asyncRoute(async (req, res) => {
  const body = req.body || {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const ip = getClientIp(req);
  const invalid = () => res.status(401).json({ error: 'Invalid email or password', code: 'invalid_credentials' });

  // ⚠️ Refused here, before anything else, and again inside lib/ldap-auth.authenticate: Active
  // Directory answers a bind with an EMPTY password as a successful anonymous bind.
  if (!email || !password) return res.status(400).json({ error: 'Email and password required', code: 'missing_credentials' });
  if (password.length > require('../lib/ldap-auth').MAX_PASSWORD_LENGTH) return invalid();

  let provider;
  try { provider = oidcProviders.forEmail(email); } catch (e) {
    console.error('[ldap] provider lookup failed:', e && e.message);
    return res.status(503).json({ error: 'provider_unavailable', code: 'provider_unavailable' });
  }
  if (!provider || provider.kind !== 'ldap') {
    logFailedLogin(email, ip, 'Directory sign-in for an address without a directory provider');
    return invalid();
  }

  const policy = ldapLockout.policyFor(provider.ldapConfig);
  const acctKey = ldapLockout.keys.account(provider.id, email);
  const ipKey = ldapLockout.keys.ip(ip);
  const dnKeyFor = (dn) => ldapLockout.keys.dn(provider.id, dn);
  const lockedOut = (why) => {
    logFailedLogin(email, ip, `Directory sign-in refused (${why})`, AUTH_METHOD.PASSWORD);
    return invalid();
  };

  // Decrypted here and nowhere earlier. A key rotation (new JWT_SECRET) makes it undecryptable: that
  // is a configuration fault for the admin, not a failed password for the person.
  const bindPassword = provider.ldapBindPasswordEnc ? secretbox.decrypt(provider.ldapBindPasswordEnc) : null;
  if (!bindPassword) {
    console.error(`[ldap] ${provider.slug}: the service account password is missing or could not be decrypted; re-enter it in Settings`);
    return res.status(503).json({ error: 'provider_unavailable', code: 'provider_unavailable' });
  }

  /*
   * ⚠️ Everything from here to the first await is SYNCHRONOUS on purpose: one in-flight attempt per
   * address, and the attempt is counted (reserved) BEFORE the directory is asked, so parallel
   * requests cannot all pass a check that none of them has recorded yet (lib/ldap-lockout.js).
   */
  if (!ldapLockout.claim(acctKey)) return lockedOut('another attempt for this address is in progress');
  const held = [acctKey];
  const reserved = [];
  let dnHeld = null;
  try {
    const ipToken = ldapLockout.tryReserve(ipKey, ldapLockout.IP_POLICY);
    if (!ipToken) return lockedOut('too many failures from this address');
    reserved.push(ipToken);
    const acctToken = ldapLockout.tryReserve(acctKey, policy);
    if (!acctToken) { ldapLockout.refund(ipToken); return lockedOut('locked out'); }
    reserved.push(acctToken);

    let lockedAtBind = null;
    const result = await require('../lib/ldap-auth').authenticate(
      { ...provider, bindPassword },
      { email, password },
      {
        // Same rules for the directory ACCOUNT, still synchronous: claim, then reserve, then bind.
        beforeBind: (dn) => {
          const k = dnKeyFor(dn);
          if (!ldapLockout.claim(k)) { lockedAtBind = 'another attempt for this account is in progress'; return true; }
          held.push(k);
          dnHeld = k;
          const t = ldapLockout.tryReserve(k, policy);
          if (!t) { lockedAtBind = 'locked out'; return true; }
          reserved.push(t);
          return false;
        },
      },
    );

    if (!result.ok && result.reason === 'unavailable') {
      console.warn(`[ldap] ${provider.slug}: directory unavailable (${result.detail})${result.cause ? `: ${result.cause.message}` : ''}`);
      logFailedLogin(email, ip, `Directory sign-in failed: directory unavailable (${result.detail})`);
      // Not the person's failure, unless their bind may have reached the directory.
      if (!result.bindAttempted) reserved.forEach(ldapLockout.refund);
      return res.status(503).json({ error: 'provider_unavailable', code: 'provider_unavailable' });
    }
    if (!result.ok) {
      // Already counted (reserved) for the address, the source and, if found, the account: a locked,
      // unknown or out-of-group address costs exactly what a wrong password costs.
      if (lockedAtBind) return lockedOut(lockedAtBind);
      // Locked by THIS failure (a locked account never gets this far: tryReserve refuses it).
      if (ldapLockout.isLocked(acctKey, policy)) {
        logActivity(null, 'auth:login_locked', `directory sign-in for ${maskEmail(email)} via ${provider.slug} locked after ${policy.max} failures`, null, ip);
      }
      logFailedLogin(email, ip, `Directory sign-in failed (${result.reason})`, AUTH_METHOD.PASSWORD);
      return invalid();
    }

    // A success: the account's counters clear, and the source gets this attempt back (but keeps any
    // earlier failures: one valid account must not wash out a spray from the same address).
    ldapLockout.reset(acctKey);
    if (dnHeld) ldapLockout.reset(dnHeld);
    ldapLockout.refund(ipToken);
    // The sign-in itself is audited by completeFederatedLogin (auth:login_success), as for OIDC and
    // SAML, or by /totp/verify when the account has a second factor.
    try {
      return await completeFederatedLogin(req, jsonRedirects(res), {
        provider, claims: result.claims, tag: 'ldap',
        /*
         * A directory gives no second factor of its own (an OIDC or SAML IdP does), so an account that
         * enrolled TOTP here gets the same second step a password sign-in gets.
         */
        // The pending sign-in rides in the signed mfa token; /totp/verify finishes it. A passkey is not
        // offered as the second step here: that route issues a session without finishing it.
        onMfa: (user, fed) => res.json({ mfa_required: true, mfa_token: generateMfaPendingToken(user, { fed }), passkey: false }),
      });
    } catch (err) {
      console.error(`[ldap] ${provider.slug} sign-in failed:`, err.message);
      if (!res.headersSent) res.status(500).json({ error: 'server_error', code: 'server_error' });
    }
  } finally {
    held.forEach(ldapLockout.release);
  }
}));

/*
 * Link an EXISTING account to an instance-wide provider.
 *
 * Signing in with a provider never adopts an account that has a password — that would let anyone who
 * can make a provider assert an address inherit the account behind it. So the owner proves they are
 * the owner first, by being signed in, and starts the link themselves. The account is taken from the
 * SESSION, never from the email in the returned token.
 *
 * ⚠️ INSTANCE-WIDE PROVIDERS ONLY. An organization's provider is chosen by a customer; letting one
 * attach itself to a platform account would hand that customer whatever the account can do. Org
 * membership arrives through the normal org SSO path, which is domain-confined.
 */
/*
 * Unlink, and set a password in the SAME operation.
 *
 * Not two steps. An account whose only credential is a provider has nothing to fall back on the
 * moment that link is removed, so "unlink now, set a password next" leaves a window — and a failure
 * in between leaves an account nobody can sign into at all. The new password is therefore required
 * up front and written in one transaction with the unlink.
 */
//
// It adds a password, a credential that outlives every session and the provider's own controls, so
// it asks for presence (checkPresence: for these password-less accounts, a sign-in in the last few
// minutes) and then ends the account's other sessions; this one gets a fresh token.
router.post('/oidc/unlink', requireAuth, (req, res) => {
  const password = String((req.body || {}).password || '');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'Account not found' });
  if (user.auth_provider === 'local') {
    return res.status(400).json({ error: 'This account already signs in with a password' });
  }
  if (password.length < passwordReset.MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `Password must be at least ${passwordReset.MIN_PASSWORD_LENGTH} characters` });
  }
  const refused = checkPresence(req, user, {}, 'set a password');
  if (refused) return res.status(refused.status).json(refused.body);

  const was = user.auth_provider;
  db.prepare("UPDATE users SET auth_provider = 'local', provider_id = NULL, password_hash = ? WHERE id = ?")
    .run(bcrypt.hashSync(password, 10), user.id);
  bumpTokenVersion(user.id);
  logActivity(user.id, 'auth:sso_unlinked', `was ${was}`, null, getClientIp(req));
  console.log(`[oidc] ${was} unlinked from ${personRef(user.id, user.email)} (password set)`);
  res.json({ ok: true, auth_provider: 'local', token: generateToken(req.user, req.jwtWorkspaceId || null, { authTime: req.authTime }) });
});

router.get('/oidc/:slug/link/start', requireAuth, asyncRoute(async (req, res) => {
  const provider = oidcProviders.get(req.params.slug);
  if (!provider) return res.status(404).json({ error: 'Unknown provider' });
  if (provider.organizationId) {
    return res.status(400).json({ error: 'Only this server\'s own providers can be linked' });
  }
  // JSON, not a redirect — see beginOidc. The browser cannot send a bearer token on a navigation.
  await beginOidc(req, res, provider, { link: req.user.id }, backToSettings, true);
}));

router.get('/oidc/:slug/callback', asyncRoute(async (req, res) => {
  const provider = oidcProviders.get(req.params.slug);
  if (!provider || provider.kind === 'saml' || provider.kind === 'ldap') return backToApp(res, { sso_error: 'unknown_provider' });

  // The provider itself can refuse (consent declined, admin policy). That is not an error here.
  if (req.query.error) {
    console.warn(`[oidc] ${provider.slug} returned ${req.query.error}`);
    return backToApp(res, { sso_error: 'provider_refused' });
  }

  const raw = readCookie(req, OIDC_TX_COOKIE);
  res.clearCookie(OIDC_TX_COOKIE, { path: '/api/auth' });
  if (!raw) return backToApp(res, { sso_error: 'expired' });

  let tx;
  try {
    tx = jwt.verify(raw, config.jwtSecret, { algorithms: ['HS256'] });
    if (tx.typ !== 'oidc-tx') throw new Error('not a login transaction');
  } catch {
    return backToApp(res, { sso_error: 'expired' });
  }

  // A content-request round trip (beginRequesterSso) reports its failures on the form, not the login page.
  const backFail = tx.rq ? (r, params) => requesterBackById(r, tx.rq, params) : backToApp;

  // CSRF: the state we minted, in the cookie only we could set, must match the one coming back.
  // Compared in constant time so a wrong state cannot be discovered a character at a time.
  const got = String(req.query.state || '');
  const want = String(tx.state || '');
  /*
   * Compared as BYTES, not characters.
   *
   * `got.length` is UTF-16 code units; Buffer.from() produces UTF-8 bytes. A state of 43 characters
   * containing one multi-byte character is 43 chars but 44 bytes, so the guard passed and
   * timingSafeEqual threw ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH — inside an async handler, which
   * Express 4 does not catch, which server.js turns into process.exit. One crafted request per
   * restart was enough to take an instance down.
   */
  const gotBuf = Buffer.from(got, 'utf8');
  const wantBuf = Buffer.from(want, 'utf8');
  if (gotBuf.length !== wantBuf.length || !crypto.timingSafeEqual(gotBuf, wantBuf)) {
    return backFail(res, { sso_error: 'bad_state' });
  }
  if (tx.slug !== provider.slug) return backFail(res, { sso_error: 'bad_state' });
  if (!req.query.code) return backFail(res, { sso_error: 'no_code' });

  let claims;
  try {
    const tokens = await oidc.exchangeCode({
      issuer: provider.issuer,
      clientId: provider.clientId,
      clientSecret: provider.clientSecret,
      code: String(req.query.code),
      redirectUri: redirectUriFor(req, provider.slug),
      verifier: tx.verifier,
    });
    claims = await oidc.verifyIdToken(tokens.id_token, {
      issuer: provider.issuer,
      clientId: provider.clientId,
      nonce: tx.nonce,
    });
  } catch (err) {
    console.error(`[oidc] ${provider.slug} verification failed:`, err.message);
    return backFail(res, { sso_error: 'verification_failed' });
  }

  if (tx.rq) return finishRequesterSso(req, res, { provider, claims, formId: tx.rq });
  return completeFederatedLogin(req, res, { provider, claims, link: tx.link || null, app: tx.app || null });
}));

/*
 * EVERY federated sign-in ends here — OIDC (the callback above) and SAML (the ACS below) alike — so
 * the rules that make per-org SSO safe are written once: confinement to verified domains, SSO-only
 * enforcement, the email-verified policy, account linking and adoption, org membership, and the
 * cookie hand-off. `claims` is { sub, email, name, picture?, email_verified? }; `link` is the
 * account a "link" flow started from (OIDC only).
 */
/**
 * #970: removed from this organization by an admin (routes/org-ownership.js), and not invited back
 * since. By the account, and by the address (lib/org-removed.js): a removal outlives the removed
 * person deleting their account and signing up again with the same address. `emails` are every
 * address this sign-in speaks for (the asserted one and the account's own); case and surrounding
 * whitespace do not matter.
 */
function removedFromOrg(orgId, userId, ...emails) {
  if (orgRemoved.isRemovedFromOrg(db, orgId, { userId })) return true;
  return emails.some((email) => orgRemoved.isRemovedFromOrg(db, orgId, { email }));
}

/** 3.0: is this person provisioned into the organization by SCIM and currently deactivated there? */
function scimDeactivated(orgId, userId) {
  try {
    return !!db.prepare('SELECT 1 FROM scim_users WHERE organization_id = ? AND user_id = ? AND active = 0').get(orgId, userId);
  } catch (e) {
    if (/no such table/i.test(e.message)) return false;
    throw e;
  }
}

/**
 * Make someone a member of an organization because its single sign-on vouched for them: an
 * org_member, and a viewer in its first workspace. Least privilege on purpose; an admin promotes.
 * Never changes an existing membership (INSERT OR IGNORE), so nobody is demoted or promoted by
 * signing in.
 */
function addSsoMember(orgId, user, tag) {
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_member')")
      .run(orgId, user.id);
    /*
     * ⚠️ And a WORKSPACE, or they land somewhere else entirely.
     *
     * ensureDefaultOrgForUser (after this) looks for a workspace_members row, not an
     * organization_members one — so writing only the org membership left it finding nothing and
     * minting the user a brand-new personal organization, which then became their CURRENT one.
     * The customer's Members page still read "Members (1)": their staff signed in successfully
     * and were invisible to the admin, managing a private org of their own.
     */
    const target = db.prepare(
      'SELECT id FROM workspaces WHERE organization_id = ? ORDER BY created_at LIMIT 1'
    ).get(orgId);
    if (target) {
      db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')")
        .run(target.id, user.id);
    } else {
      console.warn(`[${tag}] org ${orgId} has no workspace; ${personRef(user.id, user.email)} has no place to land`);
    }
  })();
  require('../lib/resource-scope').membershipChanged(user.id);   // #1192
}

/** Does this organization take its members from SCIM provisioning? */
function scimEnabled(orgId) {
  try {
    return !!db.prepare('SELECT 1 FROM org_scim_settings WHERE organization_id = ? AND enabled = 1').get(orgId);
  } catch (e) {
    if (/no such table/i.test(e.message)) return false;
    throw e;
  }
}

/**
 * #998: should a sign-in through an INSTANCE-WIDE provider join the organization that owns the
 * address's domain? Returns `{ orgId, domain }` to join, or `{ reason }` (and for a removed member
 * `domain` and `orgIdSkipped`) to leave everything as it was.
 *
 * Both sides must have agreed: the OPERATOR, by marking the provider as one whose word decides
 * membership (`domainJoin`: Google, gated on `hd`; a generic provider only with
 * OIDC_<SLUG>_DOMAIN_JOIN; Microsoft never), and the ORGANIZATION, by turning on
 * `organizations.sso_domain_join` (Settings, Single sign-on). Verifying a domain alone only routes.
 *
 * Every condition is a refusal, and a refusal is the old behaviour (a personal workspace where the
 * instance creates them, none where it does not), never a failed sign-in: the operator's provider
 * authenticated this person, the question is only where they land.
 *
 *  - The provider must say `email_verified: true` OUT LOUD. The login itself tolerates an omitted
 *    claim for an operator's provider that is configured to assume it (Entra omits it), but an
 *    Entra `email` is an editable attribute in whatever tenant issued it, and here it would decide
 *    which CUSTOMER someone belongs to. Omitted means "not proven" for this purpose.
 *  - From Google, only a Workspace-managed account of that very domain (the `hd` claim; see below).
 *  - Only a VERIFIED domain of an ENABLED organization provider (oidcProviders.orgForVerifiedDomain),
 *    exact match, never a consumer mail domain. A verified domain is the organization saying "people
 *    at this address are ours", the same statement that makes its own provider join them.
 *  - Only someone with NO membership anywhere: a brand-new account, or one the instance left
 *    org-less. An existing user is never moved or added to a second organization by signing in.
 *  - Not with a pending invite: an explicit invitation decides where they go.
 *  - Not someone an admin removed (#970), until they are invited back.
 *  - Not into an organization that provisions through SCIM: there the identity provider decides who
 *    is a member, and someone it did not provision is not one.
 *  - Not into an SSO-only organization (already refused before this; restated so a reorder cannot
 *    turn this into a way around its provider).
 */
function domainJoinTarget({ user, claims, email, provider }) {
  if (!provider || provider.organizationId || provider.domainJoin !== true) return { reason: 'provider_not_trusted_for_join' };
  if (!claims || claims.email_verified !== true) return { reason: 'email_not_asserted_verified' };
  /*
   * ASCII only, judged on what the provider SENT. Lowercasing first would let a look-alike through:
   * the Kelvin sign (U+212A) lowercases to `k`, so `x@\u212Araft.test` would become `x@kraft.test`.
   */
  if (!/^[\x21-\x7e]+$/.test(String(claims.email || '').trim())) return { reason: 'non_ascii_email' };
  // Not trimmed: the caller already normalised it, and anything still carrying whitespace is refused.
  const addr = String(email || '').toLowerCase();
  if (!ASSERTED_EMAIL_RE.test(addr)) return { reason: 'malformed_email' };
  const domain = addr.slice(addr.lastIndexOf('@') + 1);
  if (isPublicEmailDomain(domain)) return { reason: 'public_domain' };
  /*
   * Google verifies a CONSUMER account created on any address by mailing it once, and that account
   * outlives the mailbox: an ex-employee's personal Google login on their old work address still
   * says email_verified:true years later. Only an account the domain's own Google Workspace manages
   * carries `hd` (hosted domain), and that is the one the company can switch off. So for Google,
   * `hd` must name exactly this domain.
   */
  if (provider && provider.issuer === GOOGLE_ISSUER && String(claims.hd || '').toLowerCase() !== domain) {
    return { reason: 'google_not_workspace_managed' };
  }

  const member = db.prepare(`SELECT 1 FROM workspace_members WHERE user_id = ?
                             UNION ALL SELECT 1 FROM organization_members WHERE user_id = ? LIMIT 1`).get(user.id, user.id);
  if (member) return { reason: 'has_membership' };
  if (hasPendingInvite(addr)) return { reason: 'invited' };

  const owner = oidcProviders.orgForVerifiedDomain(addr);
  if (!owner) return { reason: 'no_verified_domain' };
  const orgId = owner.organization_id;
  if (owner.sso_only) return { reason: 'sso_only' };
  if (!owner.sso_domain_join) return { reason: 'org_not_opted_in' };
  if (removedFromOrg(orgId, user.id, addr, user.email)) return { reason: 'removed', domain, orgIdSkipped: orgId };
  if (scimDeactivated(orgId, user.id)) return { reason: 'scim_deactivated' };
  if (scimEnabled(orgId)) return { reason: 'scim_managed' };
  if (!db.prepare('SELECT 1 FROM workspaces WHERE organization_id = ? LIMIT 1').get(orgId)) return { reason: 'no_workspace' };
  return { orgId, domain };
}

async function completeFederatedLogin(req, res, { provider, claims, link = null, tag = 'oidc', app = null, onMfa = null, onAdmitted = null }) {
  const email = String(claims.email || '').toLowerCase().trim();
  const linking = !!link;
  // The Manager app (app = its challenge) hears about a failure too, rather than a browser tab
  // showing the web login page.
  const forApp = !linking && !!app && APP_CHALLENGE_RE.test(app);
  const fail = linking ? backToSettings : (forApp ? backToManagerApp : backToApp);
  if (!email) return fail(res, { sso_error: 'no_email' });

  /*
   * ⚠️ AN ORGANIZATION'S PROVIDER MAY ONLY SPEAK FOR ITS OWN DOMAINS.
   *
   * Without this, per-org SSO is an account-takeover primitive, demonstrated end to end twice in
   * review: any org owner can point us at an identity provider they fully control, and such a
   * provider can assert ANY email with email_verified:true — including a platform_admin's. Every
   * check passes honestly, because the attacker IS the issuer.
   *
   * Instance-wide providers are exempt: the OPERATOR chose them, which is the trust they have
   * always had. An org provider is chosen by a customer, so it is confined to the domains that
   * customer registered — and a domain cannot be registered while another organization holds it.
   *
   * The domains are the VERIFIED ones — proved by a DNS record published in the domain itself — so
   * this is confinement to what the tenant demonstrably controls, not to what they typed.
   */
  /*
   * SSO-ONLY applies to EVERY route in, not just the password box.
   *
   * Confinement stops an org provider speaking for domains it does not own. This is the mirror
   * image: when an organization requires its identity provider, no OTHER provider may speak for
   * its people either — including the instance's own Google or Microsoft, which are not
   * domain-confined and would otherwise be an open side door around the MFA and deprovisioning the
   * customer turned this on for. Blocking passwords while leaving "Continue with Google" is not
   * requiring single sign-on; it is renaming the bypass.
   */
  const enforcedOrg = oidcProviders.ssoOnlyForEmail(email);
  if (enforcedOrg && enforcedOrg.slug !== provider.slug) {
    console.warn(`[${tag}] ${provider.slug} asserted ${maskEmail(email)}, but that organization requires ${enforcedOrg.slug}`);
    return backToApp(res, { sso_error: 'sso_required' });
  }

  if (!emailAllowedForProvider(provider, email)) {
    console.warn(`[${tag}] ${provider.slug} asserted ${maskEmail(email)}, outside its verified domains [${provider.emailDomains}]`);
    return backToApp(res, { sso_error: 'domain_not_allowed' });
  }
  /*
   * An unverified email is refused. The whole account model keys on email — linking, invites,
   * password reset — so accepting an address the provider itself will not vouch for would let
   * anyone who can type an address into a sloppy IdP arrive as its owner. Providers that omit the
   * claim entirely are treated as "not asserted", which is the same answer.
   */
  // `=== false` accepted an OMITTED claim, which is the opposite of what the comment above says.
  // But requiring `=== true` refused every Microsoft login, because Azure AD v2 omits the claim
  // entirely — so the policy now depends on WHO the provider is, not only on what it sent. An
  // explicit false is still refused, and an org-configured provider still cannot assume anything.
  // See oidcProviders.emailIsVerified() for why that division is the safe one.
  if (!oidcProviders.emailIsVerified(claims, provider)) {
    return fail(res, { sso_error: 'email_unverified' });
  }

  /*
   * LINK: attach this provider to the account that STARTED the link, and drop its password.
   *
   * The account comes from the signed transaction (i.e. from the session that began this), never
   * from the returned email — otherwise "linking" would be the very email-keyed takeover the login
   * path refuses. The email must still match the account's own, because login resolves an account by
   * the address the provider asserts: linking a different address would produce an account that
   * cannot be signed into, or would collide with someone else's.
   *
   * The password is DELETED rather than kept alongside. One credential at a time is the whole point
   * — a password left behind is a second way in that the user believes they replaced.
   */
  if (linking) {
    const target = db.prepare('SELECT id, email, auth_provider FROM users WHERE id = ?').get(link);
    if (!target) return backToSettings(res, { sso_error: 'server_error' });
    if (target.email.toLowerCase() !== email) {
      console.warn(`[${tag}] link refused: ${provider.slug} asserted ${maskEmail(email)} for account ${personRef(target.id, target.email)}`);
      return backToSettings(res, { sso_error: 'link_email_mismatch' });
    }
    // Someone else already signed in with this provider identity. Two accounts must never share one
    // provider subject, or whoever signs in second silently takes the first one's place.
    const taken = db.prepare('SELECT id FROM users WHERE provider_id = ? AND auth_provider = ? AND id != ?')
      .get(String(claims.sub), provider.slug, target.id);
    if (taken) return backToSettings(res, { sso_error: 'link_already_used' });

    db.prepare('UPDATE users SET auth_provider = ?, provider_id = ?, password_hash = NULL, avatar_url = COALESCE(?, avatar_url) WHERE id = ?')
      .run(provider.slug, String(claims.sub), claims.picture || null, target.id);
    logActivity(target.id, 'auth:sso_linked', `provider=${provider.slug}`, null, getClientIp(req));
    console.log(`[${tag}] ${provider.slug} linked to ${personRef(target.id, target.email)} (password cleared)`);
    return backToSettings(res, { sso_linked: provider.slug });
  }

  /*
   * #993: a directory (LDAP) sign-in proves a password and nothing more, so an account with TOTP
   * goes on to the same second step a password sign-in does. ⚠️ Decided HERE, before
   * upsertFederatedUser and the membership step, so the password alone writes NOTHING: no account
   * adopted or re-pointed, no organization joined. /totp/verify runs this function again (without
   * onMfa, with onAdmitted) once the code is proven, and only then do those writes happen. Every
   * check above (SSO-only, domain confinement, email verified) has already passed. The account is
   * found by address, as upsertFederatedUser finds it; TOTP only exists on an account that exists.
   * OIDC and SAML pass no onMfa: their identity provider owns MFA.
   */
  if (onMfa) {
    const pre = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (pre && pre.totp_enabled) {
      return onMfa(pre, { slug: provider.slug, sub: String(claims.sub), email, name: String(claims.name || '').slice(0, 200) });
    }
  }

  try {
    const result = upsertFederatedUser({ claims, email, provider, req });
    if (result.error) return backToApp(res, { sso_error: result.error });
    const { user, isNew } = result;
    // 3.0: deactivated through SCIM. The identity provider normally refuses first; this is what
    // holds when it does not (a different provider, a stale IdP session, provisioning lag).
    if (user.disabled_at) return fail(res, { sso_error: 'account_disabled' });
    // …and an organization's own SSO must not re-admit someone its provisioning deactivated: the
    // join below would otherwise hand them a fresh membership the moment they signed in.
    if (provider.organizationId && scimDeactivated(provider.organizationId, user.id)) {
      return fail(res, { sso_error: 'account_disabled' });
    }

    /*
     * A provider that belongs to an ORGANIZATION vouches for its own people, so anyone who signs in
     * through it becomes a member of that organization — otherwise a customer would configure SSO,
     * their staff would authenticate successfully, and each would land in a fresh empty org of their
     * own, which is the opposite of what they asked for.
     *
     * Membership is added, never changed: an existing member keeps whatever role they already have,
     * so an org_owner cannot be demoted by logging in, and a plain member cannot be promoted by one.
     * Instance-wide providers do none of this — they say nothing about which tenant anyone is in.
     */
    if (provider.organizationId) {
      const already = db.prepare(
        'SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ?'
      ).get(provider.organizationId, user.id);
      // #970: an admin took this person out of the organization. Signing in through its single
      // sign-on does not put them back; an admin inviting them again does (accept-invite clears it).
      if (!already && removedFromOrg(provider.organizationId, user.id, email, user.email)) {
        logActivity(user.id, 'org_sso_refused_removed', `via ${provider.name} org=${provider.organizationId}`, null, getClientIp(req));
        return fail(res, { sso_error: 'removed_from_org' });
      }
      if (!already) {
        addSsoMember(provider.organizationId, user, tag);
        // (userId, action, details, deviceId, ipAddress, workspaceId) — the org id is NOT the 4th
        // arg; it was landing in device_id, which has no FK to catch it.
        logActivity(user.id, 'org_sso_joined', `via ${provider.name} org=${provider.organizationId}`, null, getClientIp(req));
      }
    } else {
      /*
       * #998: an INSTANCE provider (the operator's Google / Microsoft / generic OIDC button) said
       * nothing about tenancy, so a first sign-in here always minted a personal organization, even
       * for someone whose company had set up SSO on this server and PROVED its domain. They arrived
       * in an empty workspace of their own while their colleagues were one organization over.
       *
       * Now such a person joins the organization that owns their domain, on the same terms as its
       * own provider would have given them. domainJoinTarget holds every condition; anything it
       * does not like falls through to exactly the old behaviour.
       */
      const join = domainJoinTarget({ user, claims, email, provider });
      if (join.orgId) {
        addSsoMember(join.orgId, user, tag);
        logActivity(user.id, 'org_sso_joined', `via ${provider.name} (verified domain ${join.domain}) org=${join.orgId}`, null, getClientIp(req));
      } else if (join.reason === 'removed') {
        logActivity(user.id, 'org_sso_refused_removed', `via ${provider.name} (verified domain ${join.domain}) org=${join.orgIdSkipped}`, null, getClientIp(req));
      }
    }

    // #993: the second half of a directory sign-in with TOTP (see onMfa above): the account and its
    // membership are now written, and /totp/verify issues the session itself.
    if (onAdmitted) return onAdmitted(user);

    logSuccessfulLogin(user.id, user.email, getClientIp(req));
    const workspaceId = ensureDefaultOrgForUser(user, { allowCreate: config.autoCreateOrgOnSignup });
    const token = generateToken(user, workspaceId, { authTime: nowSec() });
    if (isNew) sendSignupEmails(user, req);

    /*
     * ⚠️ The session token is NOT put in the redirect URL.
     *
     * An earlier version returned it in the fragment. That is a login-CSRF hole: anyone could send
     * a victim `/app#/login?sso_token=<their own token>` and the page would install it, silently
     * signing that person into the ATTACKER'S account — after which their uploads, playlists and
     * settings all land somewhere the attacker can read.
     *
     * Instead the token goes into a one-shot httpOnly cookie that only this origin can set, and the
     * page exchanges it at /sso/claim. A link cannot forge that cookie, so a token can only be
     * claimed by the browser that actually completed the login.
     */
    /*
     * The cookie carries a CLAIM token, not the session token itself. Two reasons, both learned:
     * every token here is signed with the same secret, so a token minted for another purpose (a
     * pre-TOTP `mfa_pending` one, say) was accepted by /sso/claim and returned the full user row;
     * and the session token lives for days, so a copy of it sitting in a Set-Cookie header is worth
     * stealing long after the login. This wrapper is good for 120 seconds and for nothing else.
     */
    if (forApp) {
      // The Manager app: a single-use code for the app to swap (see APP_REDIRECT above).
      return backToManagerApp(res, { code: issueAppCode({ token, workspaceId, challenge: app }) });
    }
    const claimToken = jwt.sign(
      { typ: 'sso-claim', tok: token, wsp: workspaceId || null },
      config.jwtSecret,
      { algorithm: 'HS256', expiresIn: 120 },
    );
    res.cookie(SSO_CLAIM_COOKIE, claimToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.protocol === 'https',
      maxAge: 120 * 1000,
      path: '/api/auth',
    });
    backToApp(res, { sso: '1' });
  } catch (err) {
    console.error(`[${tag}] ${provider.slug} sign-in failed:`, err.message);
    fail(res, { sso_error: 'server_error' });
  }
}

/*
 * Exchange the one-shot cookie for the session token.
 *
 * POST so it cannot be triggered by a link or an <img>, and the cookie is cleared on the way out.
 *
 * ⚠️ Clearing a cookie asks the BROWSER to forget it; it does not invalidate anything. What bounds
 * a leaked copy is the claim token's own 120-second expiry, which is why the session token is
 * wrapped rather than handed over directly. Do not restore the comment that used to claim this was
 * "already spent" — it was not, and a review demonstrated the same cookie claiming twice.
 */
router.post('/sso/claim', (req, res) => {
  const token = readCookie(req, SSO_CLAIM_COOKIE);
  res.clearCookie(SSO_CLAIM_COOKIE, { path: '/api/auth' });
  if (!token) return res.status(401).json({ error: 'No sign-in to complete' });

  let claims;
  try {
    // Pinned algorithm and an explicit `typ`: two token kinds signed with one secret must never be
    // interchangeable, and this endpoint accepted anything the secret had touched.
    claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'That sign-in has expired' });
  }
  if (claims.typ !== 'sso-claim' || !claims.tok) {
    return res.status(401).json({ error: 'That sign-in has expired' });
  }

  let session;
  try {
    session = jwt.verify(claims.tok, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'That sign-in has expired' });
  }
  /*
   * The wrapped token must be an ordinary SESSION token. Forging the wrapper needs the signing
   * secret, so this is not exploitable — but a `mfa_pending` token nested inside a valid wrapper
   * was accepted, which is the same interchangeability the outer typ check was added to close.
   * A session token carries no `aud` and no `mfa_pending`; anything else is a different kind.
   */
  if (session.mfa_pending || session.aud || !session.id) {
    return res.status(401).json({ error: 'That sign-in has expired' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.id);
  if (!user) return res.status(401).json({ error: 'That sign-in has expired' });
  // Deactivated between the provider's callback and this claim: the cookie is cleared, no token.
  if (user.disabled_at) return res.status(403).json({ error: 'This account has been deactivated by your organization.', code: 'account_disabled' });

  const safeUser = publicUser(user);
  res.json({ token: claims.tok, user: safeUser, current_workspace_id: claims.wsp || null });
});

/*
 * Find or create the account behind a verified set of claims.
 *
 * The linking rule is the one the Google path already used, kept deliberately: an existing account
 * WITH a password is never taken over by an SSO login — the owner proves control by logging in
 * locally and linking from Settings. An account with no password (already federated) is re-pointed
 * at whichever provider just authenticated it.
 */
function upsertFederatedUser({ claims, email, provider, req }) {
  const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!existing) {
    if (!canRegister()) return { error: 'registration_disabled' };
    const id = uuidv4();
    const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
    const isFirst = userCount === 0;
    // The first account on a fresh self-hosted server needs the setup code, given beforehand to
    // POST /setup/verify, which left a signed cookie (lib/setup-code.js).
    if (isFirst && req && setupCode.checkProof(readCookie(req, setupCode.PROOF_COOKIE))) return { error: 'setup_code_required' };
    const role = isFirst ? 'platform_admin' : 'user';
    const { plan, trialStarted } = signupPlan(isFirst);
    db.prepare(`
      INSERT INTO users (id, email, name, auth_provider, provider_id, avatar_url, role, plan_id, trial_started, trial_plan, email_verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(id, email, claims.name || '', provider.slug, String(claims.sub), claims.picture || '',
      role, plan, trialStarted, trialStarted ? 'pro' : null);
    if (isFirst) setupCode.consume();
    require('../lib/conversion-events').record(db, { userId: id, event: 'signup', meta: { method: 'sso' } });
    return { user: db.prepare('SELECT * FROM users WHERE id = ?').get(id), isNew: true };
  }

  if (existing.auth_provider !== provider.slug) {
    /*
     * An account WITH a password is normally never taken over by an SSO login — the owner proves
     * control by signing in locally. There is exactly one case where refusing is worse than
     * adopting, and it is a trap the previous design walked into:
     *
     * an organization that REQUIRES single sign-on, asserting an address at a domain it has PROVED
     * by DNS. There, the password is already refused by policy (403 sso_required), so refusing the
     * SSO login too shuts both doors — the member cannot sign in by any route, password reset
     * "succeeds" and changes nothing, and if that member is the last org admin the removal request
     * that would undo it can never be filed. A review locked an admin out of their own tenant this
     * way, with no route back short of SQL.
     *
     * Adopting is safe precisely because of what the two conditions already establish: the tenant
     * proved control of the domain (a DNS record they published), and the confinement check above
     * has already refused anything outside it. This is what every hosted identity product does with
     * a verified domain, and it is the only reading under which "requires single sign-on" is a
     * statement about the domain rather than about whoever happened to register first.
     */
    const ssoOnlyAdoption = !!provider.organizationId
      && !!oidcProviders.ssoOnlyForEmail(email)
      && emailAllowedForProvider(provider, email);
    if (existing.password_hash && !ssoOnlyAdoption) return { error: 'account_exists_local' };
    if (existing.password_hash && ssoOnlyAdoption) {
      // The password is dead by policy; clear it rather than leave a credential nobody may use.
      db.prepare('UPDATE users SET password_hash = NULL WHERE id = ?').run(existing.id);
      console.log(`[oidc] ${provider.slug} adopted ${personRef(existing.id, email)} (organization requires SSO for its verified domain)`);
    }
    /*
     * `password_hash IS NULL` was the wrong test for "safe to relink". Every SSO-created account has
     * a null password, so it meant "any federated account may be adopted by whichever provider spoke
     * last" — fine when the operator chose them all, an account takeover once a customer can add
     * one. An ORG provider therefore never adopts an account another provider established; the user
     * links it deliberately instead.
     */
    if (provider.organizationId) {
      /*
       * `existing.auth_provider && … !== 'local'` failed OPEN on an empty string, and compared
       * SLUGS, which got the two interesting cases backwards:
       *
       *   - a customer replacing their identity provider (or an admin who deleted one and made
       *     another) got a new random slug, so their own org could no longer sign its own people in
       *     — every SSO account in the tenant bricked, with no recovery route;
       *   - meanwhile an account owned by a DELETED provider looked adoptable to everyone.
       *
       * Ownership is therefore asked of the ORGANIZATION behind the slug, and the only states an
       * org provider may take over are its own org's, and `local` with no password — an invited
       * user who has not set one yet, which is a real and wanted case.
       *
       * An account established by a provider that no longer exists is deliberately NOT adoptable:
       * see the squatting note in the callback. It is recovered by proving control of the email
       * through password reset, not by another identity provider asserting it.
       */
      const owner = oidcProviders.ownerOf(existing.auth_provider);
      const sameOrg = !!(owner && owner.organizationId && owner.organizationId === provider.organizationId);
      const neverFederated = existing.auth_provider === 'local';
      if (!sameOrg && !neverFederated) return { error: 'account_exists_other_provider' };
    }
    db.prepare('UPDATE users SET auth_provider = ?, provider_id = ?, avatar_url = ? WHERE id = ?')
      .run(provider.slug, String(claims.sub), claims.picture || existing.avatar_url, existing.id);
    return { user: db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id), isNew: false };
  }

  /*
   * Same provider, but a DIFFERENT subject. `sub` is the provider's stable id and the email is not:
   * addresses get reassigned, especially inside companies. Refusing here is what stops a recycled
   * address inheriting the previous holder's account.
   */
  if (existing.provider_id && String(existing.provider_id) !== String(claims.sub)) {
    return { error: 'subject_mismatch' };
  }
  if (!existing.provider_id) {
    db.prepare('UPDATE users SET provider_id = ? WHERE id = ?').run(String(claims.sub), existing.id);
  }
  return { user: db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id), isNew: false };
}


// ---------------------------------------------------------------------------
// Support access (lib/support-access) — the customer's side and ours, in one place.
//
// Customer (any self-hosted admin):
//   POST   /support/request         mint a request code to send to support
//   GET    /support/status          open requests + live support sessions (+ can_issue for us)
//   DELETE /support/request/:code   withdraw a request
//   DELETE /support/grant/:jti      end a support session — takes effect on its next request
//   POST   /support                 (unauthenticated, rate-limited in server.js) redeem a token
//
// Us (the issuing instance only — SUPPORT_SIGNING_KEY_FILE set, platform admin):
//   POST   /support/generate        sign a token against a customer's request code
//
// Every step is written to the customer's activity log. The redeem route is the one that
// matters for abuse: it is behind the same per-IP limiter as login, the token is a 64-byte
// Ed25519 signature, and a valid token still needs an open request code from THIS instance.
// ---------------------------------------------------------------------------
const supportAccess = require('../lib/support-access');
const { generateSupportSessionToken } = require('../middleware/auth');

router.post('/support/request', requireAuth, requireAdmin, (req, res) => {
  const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 200) : null;
  const { code, expiresAt } = supportAccess.createRequest({ requestedBy: req.user.email, note });
  logActivity(req.user.id, 'support_request_created', `code=${code} expires=${expiresAt}${note ? ` note=${note}` : ''}`, null, getClientIp(req));
  res.json({ code, expires_at: expiresAt, ttl_hours: Math.round(supportAccess.REQUEST_TTL_SEC / 3600) });
});

router.get('/support/status', requireAuth, requireAdmin, (req, res) => {
  res.json({
    requests: supportAccess.listOpenRequests(),
    grants: supportAccess.listActiveGrants(),
    // Only the hosted instance holds the signing key. The Settings page shows the generator
    // when this is true, and nothing at all otherwise — a self-hoster never sees our tooling.
    can_issue: isPlatformRole(req.user.role) && supportAccess.canIssue(),
    max_hours: supportAccess.MAX_HOURS,
  });
});

router.delete('/support/request/:code', requireAuth, requireAdmin, (req, res) => {
  const n = supportAccess.cancelRequest(req.params.code);
  if (n) logActivity(req.user.id, 'support_request_cancelled', `code=${supportAccess.normaliseRequestCode(req.params.code)}`, null, getClientIp(req));
  res.json({ cancelled: n });
});

router.delete('/support/grant/:jti', requireAuth, requireAdmin, (req, res) => {
  const jti = String(req.params.jti || '');
  const n = supportAccess.revokeGrant(jti);
  if (n) logActivity(req.user.id, 'support_session_revoked', `jti=${jti}`, null, getClientIp(req));
  res.json({ revoked: n });
});

router.post('/support', (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!token) return res.status(400).json({ error: 'Support token required' });
  let grant;
  try {
    grant = supportAccess.redeemToken(token, { sourceIp: getClientIp(req) });
  } catch (err) {
    // The message set is small and deliberate (lib/support-access.verifyToken/redeemToken); it
    // tells a support engineer what to fix without telling a stranger anything about this
    // instance's open requests. Audited so a customer can see failed attempts too.
    logActivity(null, 'support_login_failed', `${err.message} ip=${getClientIp(req)}`, null, getClientIp(req));
    return res.status(401).json({ error: err.message });
  }
  const sessionToken = generateSupportSessionToken(grant);
  const user = supportAccess.supportUser({ id: `support:${grant.jti}`, by: grant.issuedBy });
  logActivity(`support:${grant.jti}`, 'support_login',
    `org=${grant.org} request=${grant.requestCode} by=${grant.issuedBy || '?'} reason=${grant.reason || ''} expires=${grant.expiresAt}`,
    null, getClientIp(req));
  res.json({ token: sessionToken, user, current_workspace_id: null, support_expires_at: grant.expiresAt });
});

router.post('/support/generate', requireAuth, requireSuperAdmin, (req, res) => {
  // Deliberately a 404, not a 403: on an instance without the key this endpoint does not exist.
  if (!supportAccess.canIssue()) return res.status(404).json({ error: 'Not found' });
  const { org, hours, reason, request_code: requestCode } = req.body || {};
  try {
    const { token, jti, expiresAt } = supportAccess.issueToken({ requestCode, org, hours, reason, issuedBy: req.user.email });
    logActivity(req.user.id, 'support_token_issued',
      `org=${org || 'Customer'} request=${supportAccess.normaliseRequestCode(requestCode)} jti=${jti} expires=${expiresAt} reason=${reason || ''}`,
      null, getClientIp(req));
    res.json({ token, jti, expires_at: expiresAt });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
// Exported for tests: these two carry the security decisions of the SSO flow, and testing them
// through a live identity provider only is how they shipped unverified the first time.
module.exports.emailAllowedForProvider = emailAllowedForProvider;
module.exports.upsertFederatedUser = upsertFederatedUser;
module.exports.isOrphanedFederated = isOrphanedFederated;
module.exports.scimDeactivated = scimDeactivated;
module.exports.domainJoinTarget = domainJoinTarget;
// 3.0 content requests: the SSO gate of a request form (routes/request-public.js) and its finish, for tests.
module.exports.beginRequesterSso = beginRequesterSso;
module.exports.finishRequesterSso = finishRequesterSso;
