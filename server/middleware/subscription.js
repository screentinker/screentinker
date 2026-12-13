const { db } = require('../db/database');
const config = require('../config');
const { isSupportSession } = require('../lib/support-access');

const { TRIAL_DAYS } = require('../lib/trial-days');

// The ONE way a lapsed trial becomes Free. Used by the lazy path below (getUserPlan) and by the
// nightly sweep (services/trialExpiry.js) so the two can never disagree on what "expired" writes.
//
// Sets plan_id='free', clears trial_started (so a later hand-granted plan is never re-downgraded
// — see the comment in getUserPlan) and stamps trial_expired_at with the moment the trial
// actually ended (trial_started + TRIAL_DAYS), NOT "now": the sweep may run days after the fact
// and the expiry email + the player's "Trial Expired" card both key on this column.
//
// Guarded by the same predicate as getUserPlan so a stray call on a paying / comped / active
// account is a no-op. Returns true when a row was flipped.
// Prepared lazily: some test fixtures build a minimal users table without the trial columns and
// require this module before any migration runs; a module-load prepare would throw there.
/*
 * WHICH TABLE HOLDS THE BILLING STATE (lib/org-billing.js, app_settings.billing_source).
 *
 * 'users' while the person pays (today), 'organizations' once the organization does. Every
 * statement below that changes or finds billing state runs against this table, and the id it is
 * given is an id IN this table: a user id today, an organization id after the switch. The column
 * names are the same on both, which is what lets one statement serve either.
 */
function billingSource() {
  try { return require('../lib/app-settings').get('billing_source', 'user') === 'org' ? 'org' : 'user'; }
  catch { return 'user'; }
}
const billingTable = () => (billingSource() === 'org' ? 'organizations' : 'users');
const _stmts = new Map();
/** A prepared statement for the active table; `sql` is a function of the table name. */
function billStmt(key, sql) {
  const t = billingTable();
  const k = t + ':' + key;
  if (!_stmts.has(k)) _stmts.set(k, db.prepare(sql(t)));
  return _stmts.get(k);
}
/** The person behind an account id: the user themself, or the organization's owner. */
function accountOwnerId(accountId) {
  if (billingTable() !== 'organizations') return accountId;
  try { const o = db.prepare('SELECT owner_user_id FROM organizations WHERE id = ?').get(accountId); return (o && o.owner_user_id) || null; }
  catch { return null; }
}

const EXPIRE_TRIAL_SQL = (T) => `
  UPDATE ${T}
     SET plan_id = 'free',
         trial_expired_at = trial_started + ${TRIAL_DAYS * 86400},
         trial_started = NULL
   WHERE id = ?
     AND trial_started IS NOT NULL
     AND trial_started + ${TRIAL_DAYS * 86400} <= CAST(strftime('%s','now') AS INTEGER)
     AND stripe_subscription_id IS NULL
     AND plan_id = trial_plan
     AND plan_id != 'free'
`;
function expireTrial(userId) {
  const flipped = billStmt('expireTrial', EXPIRE_TRIAL_SQL).run(userId).changes === 1;
  if (flipped) require('../lib/conversion-events').record(db, { userId: accountOwnerId(userId), event: 'trial_expired' });
  return flipped;
}

// Ids of every user whose trial has lapsed but who still sits on the trial plan. Same predicate
// as expireTrial; the sweep feeds these back through expireTrial one at a time.
//
// ⚠️ CAST(strftime(...) AS INTEGER): strftime returns TEXT, and in SQLite an INTEGER compares
// LESS THAN any TEXT, so `trial_started + N <= strftime('%s','now')` is ALWAYS true and
// `> strftime(...)` ALWAYS false. Compare against an integer or the predicate lies silently.
const EXPIRED_TRIAL_IDS_SQL = (T) => `
  SELECT id FROM ${T}
   WHERE trial_started IS NOT NULL
     AND trial_started + ${TRIAL_DAYS * 86400} <= CAST(strftime('%s','now') AS INTEGER)
     AND stripe_subscription_id IS NULL
     AND plan_id = trial_plan
     AND plan_id != 'free'
`;
function findExpiredTrialUserIds() {
  return billStmt('expiredTrialIds', EXPIRED_TRIAL_IDS_SQL).all().map(r => r.id);   // account ids (see billingTable)
}

/* ============================ dunning: a PAID subscription that stopped paying ============================
 *
 * Distinct from the trial path above and deliberately so. A trial ends on a clock nobody can pay to
 * stop; a failed payment is a customer who WANTS to pay and whose card did not work. So the first
 * seven days change nothing except what they are told, and only then do they fall to Free.
 *
 * ⚠️ The players are never touched by any of this. Degrading a paying customer's SCREENS over a
 * card problem turns a billing hiccup into a dark shopfront; falling to Free applies the Free
 * limits, exactly as an expired trial already does, and nothing else.
 *
 * ⚠️ CAST(strftime('%s','now') AS INTEGER) — same trap as the trial predicate above: strftime
 * returns TEXT and SQLite sorts every INTEGER below every TEXT, so an un-cast comparison is
 * silently always-true or always-false.
 */
const GRACE_DAYS = Math.max(0, Number(process.env.BILLING_GRACE_DAYS) || 7);

// Start the clock, once. `past_due_since IS NULL` makes a repeated failed invoice — Stripe retries
// several times per episode — leave the ORIGINAL failure time alone, which is what the grace is
// measured from. Returns true only for the first one.
function startGrace(userId, atSec = Math.floor(Date.now() / 1000)) {
  return billStmt('startGrace', (T) => `
    UPDATE ${T} SET past_due_since = ?, subscription_status = 'past_due'
     WHERE id = ? AND past_due_since IS NULL`).run(atSec, userId).changes === 1;
}

// A payment went through (or the subscription is active again): forget the episode entirely,
// including the email stamps, so a future lapse months from now is announced rather than silent.
function clearGrace(userId) {
  return billStmt('clearGrace', (T) => `
    UPDATE ${T}
       SET past_due_since = NULL, payment_failed_email_sent_at = NULL,
           subscription_lapsed_email_sent_at = NULL, subscription_status = 'active'
     WHERE id = ? AND past_due_since IS NOT NULL`).run(userId).changes === 1;
}

// Ids of subscribers whose grace has run out and who are still on a paid plan. Same predicate as
// downgradeLapsed; the sweep feeds these back through it one at a time.
function findLapsedSubscriberIds() {
  return billStmt('lapsedIds', (T) => `
    SELECT id FROM ${T}
     WHERE past_due_since IS NOT NULL
       AND past_due_since + ${GRACE_DAYS * 86400} <= CAST(strftime('%s','now') AS INTEGER)
       AND plan_id != 'free'`).all().map(r => r.id);
}

/*
 * Fall to Free. `stripe_subscription_id` is deliberately KEPT: it is how the reconcile finds this
 * account again if the customer fixes their card, and clearing it would orphan a subscription that
 * still exists in Stripe. `customer.subscription.deleted` is the event that clears it, because
 * that is the one that means the subscription is really gone.
 */
function downgradeLapsed(userId) {
  return billStmt('downgradeLapsed', (T) => `
    UPDATE ${T} SET plan_id = 'free', subscription_status = 'unpaid'
     WHERE id = ?
       AND past_due_since IS NOT NULL
       AND past_due_since + ${GRACE_DAYS * 86400} <= CAST(strftime('%s','now') AS INTEGER)
       AND plan_id != 'free'
       AND plan_comped = 0`).run(userId).changes === 1;
}

/*
 * The other half of the downgrade, and it was missing.
 *
 * downgradeLapsed() writes plan_id='free'. Recovery therefore has to put the plan BACK — clearing
 * the grace clock and writing subscription_status='active' on its own leaves someone who has just
 * paid sitting on Free limits, which from their side is indistinguishable from not having paid at
 * all. Called from every path that learns the money arrived: the invoice webhook, the subscription
 * webhook, and the daily reconcile.
 *
 * ⚠️ The plan id is CHECKED against the plans table first. A plan_id with no row grants nothing —
 * getUserPlan INNER JOINs plans — so writing an unknown one is strictly worse than leaving them on
 * Free, where at least the limits are real.
 */
function restorePlan(userId, planId) {
  if (!planId) return false;
  const known = db.prepare('SELECT 1 FROM plans WHERE id = ?').get(planId);
  if (!known) {
    console.warn(`[billing] refusing to restore unknown plan '${planId}' for user ${userId}`);
    return false;
  }
  return billStmt('restorePlan', (T) => `
    UPDATE ${T}
       SET plan_id = CASE WHEN plan_comped = 1 THEN plan_id ELSE ? END, subscription_status = 'active', past_due_since = NULL,
           payment_failed_email_sent_at = NULL, subscription_lapsed_email_sent_at = NULL
     WHERE id = ?`).run(planId, userId).changes === 1;
}

/*
 * Which of our plans a Stripe subscription represents.
 *
 * ⚠️ THE BILLED PRICE IS THE AUTHORITY; metadata.plan_id is only the fallback. Checkout stamps
 * subscription metadata ONCE and Stripe never changes it when the billing portal swaps the price —
 * and the portal is where every plan change happens. Metadata-first re-wrote the ORIGINAL plan
 * after every portal upgrade or downgrade, so billing and entitlement drifted apart in both
 * directions. Metadata still answers for a price no plan row knows (a hand-made price in the
 * Stripe dashboard, a plan whose price id was never configured here).
 *
 * planIdFromPrice is the strict half — null unless a plans row carries that price — for callers
 * that may only OVERWRITE a stored plan when Stripe's charge proves it (the reconcile).
 */
function planIdFromPrice(sub) {
  const priceId = sub && sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].price
    && sub.items.data[0].price.id;
  if (!priceId) return null;
  const row = db.prepare('SELECT id FROM plans WHERE stripe_price_monthly = ? OR stripe_price_yearly = ?')
    .get(priceId, priceId);
  return row ? row.id : null;
}
function planIdFromSubscription(sub) {
  return planIdFromPrice(sub) || (sub && sub.metadata && sub.metadata.plan_id) || null;
}

/*
 * The plan of a person (getUserPlan) or of an organization (getOrgPlan): the same rules read from
 * either table. getUserPlan is what almost everything calls and is unchanged while the person pays.
 *
 * ⚠️ The lapsed-trial self-heal below WRITES, and only to the table that currently holds the
 * billing state. Reading the OTHER table (a person's row once organizations pay: a copy) reports
 * the lapse without writing, or the write would land nowhere and this would call itself for ever.
 */
function getUserPlan(userId) { return getPlanFrom('users', userId); }
function getOrgPlan(orgId) { return getPlanFrom('organizations', orgId); }
function getPlanFrom(table, userId) {
  if (table !== 'users' && table !== 'organizations') return null;
  let user;
  try {
    user = db.prepare(`
    SELECT u.*, p.name as plan_name, p.display_name as plan_display_name,
           p.max_devices, p.max_storage_mb, p.remote_control, p.remote_url,
           p.priority_support, p.price_monthly, p.price_yearly
    FROM ${table} u
    JOIN plans p ON u.plan_id = p.id
    WHERE u.id = ?
  `).get(userId);
  } catch (e) {
    if (table === 'users') throw e;
    return null;   // no organizations table (single-tenant): nothing to read
  }

  // No user row (or no joinable plan) — return null so callers treat it as unrestricted
  // (checkDeviceAccess: `if (!plan) return { allowed: true }`). Previously the else branch
  // below dereferenced an undefined `user` ("Cannot set properties of undefined"), which — once
  // a claimed device's reclaim runs checkDeviceAccess — was swallowed by the caller's try/catch
  // and silently dropped the device to the provision-fresh path instead of reclaiming it.
  if (!user) return null;

  // Check if trial has expired
  if (user.trial_started) {
    const trialEnd = user.trial_started + (TRIAL_DAYS * 86400);
    const now = Math.floor(Date.now() / 1000);
    user.trial_active = now < trialEnd;
    user.trial_days_left = Math.max(0, Math.ceil((trialEnd - now) / 86400));
    user.trial_end = trialEnd;

    // Auto-downgrade an EXPIRED trial to free. Keyed on "no real paid subscription"
    // (stripe_subscription_id IS NULL) plus "still on the plan the trial granted"
    // (plan_id === trial_plan) — deliberately NOT on subscription_status.
    //
    // TRAP — do not reintroduce a subscription_status guard here: that column DEFAULTs to
    // 'active' and is only ever changed by Stripe webhook events. A `subscription_status !==
    // 'active'` check is therefore ALWAYS false for trial users who never touch Stripe — the
    // entire population this is meant to catch — so the downgrade never fired and every signup
    // kept Pro free forever.
    //
    // The `plan_id === user.trial_plan` clause is load-bearing: it protects comped / hand-
    // granted plans (e.g. an enterprise plan set manually, where plan_id !== trial_plan) from
    // being silently downgraded. Grandfathered users (trial_started IS NULL) never reach this
    // block at all.
    if (!user.trial_active && !user.stripe_subscription_id && user.plan_id === user.trial_plan && user.plan_name !== 'free') {
      if (table === billingTable() && expireTrial(userId)) {
        // Re-fetch with free plan
        return getPlanFrom(table, userId);
      }
      if (table !== billingTable()) {
        // A copy: answer as the downgrade will leave it, without writing.
        const free = db.prepare("SELECT name, display_name, max_devices, max_storage_mb, remote_control, remote_url, priority_support, price_monthly, price_yearly FROM plans WHERE id = 'free'").get();
        if (free) {
          Object.assign(user, { plan_id: 'free', plan_name: free.name, plan_display_name: free.display_name,
            max_devices: free.max_devices, max_storage_mb: free.max_storage_mb, remote_control: free.remote_control,
            remote_url: free.remote_url, priority_support: free.priority_support, price_monthly: free.price_monthly,
            price_yearly: free.price_yearly, trial_expired_at: user.trial_expired_at || user.trial_started + (TRIAL_DAYS * 86400) });
        }
      }
    }
  } else {
    user.trial_active = false;
    user.trial_days_left = 0;
  }

  return user;
}

function getUserDeviceCount(userId) {
  return db.prepare('SELECT COUNT(*) as count FROM devices WHERE user_id = ?').get(userId).count;
}

function getUserStorageMB(userId) {
  const result = db.prepare('SELECT COALESCE(SUM(file_size), 0) as total FROM content WHERE user_id = ?').get(userId);
  return Math.ceil(result.total / (1024 * 1024));
}

/*
 * WHOSE LIMITS APPLY (step 3 of moving payment to the organization, lib/org-billing.js).
 *
 * Until now every limit was the ACTING PERSON's: their plan, counted against the screens THEY
 * paired and the files THEY uploaded. So an invited member brought their own allowance into
 * someone else's workspace (a trial each, stacked), and a member on Free was held to two screens
 * inside an organization that pays for a hundred.
 *
 * `app_settings.limits_scope` chooses:
 *   absent / 'user'  exactly the behaviour above. Nothing below changes anything.
 *   'org'            the limits are the ORGANIZATION's: the plan of the organization the workspace
 *                    belongs to (read through its owner, which is where billing still lives),
 *                    counted across every screen and file in that organization.
 *
 * A request or screen with no workspace, or a workspace with no organization (an older
 * single-tenant database), has nothing to be scoped to and keeps the per-person rule in both modes.
 * Never throws: on any doubt the answer is the per-person subject, which is today's behaviour.
 */
function limitsScope() {
  // Once the organization pays, its limits are necessarily the organization's.
  if (billingSource() === 'org') return 'org';
  try { return require('../lib/app-settings').get('limits_scope', 'user') === 'org' ? 'org' : 'user'; }
  catch { return 'user'; }
}

/** { scope: 'user', userId } or { scope: 'org', orgId, userId: <the organization's owner> }. */
function limitSubject(userId, workspaceId) {
  const personal = { scope: 'user', userId, orgId: null };
  if (!workspaceId || limitsScope() !== 'org') return personal;
  try {
    const o = db.prepare(`SELECT o.id, o.owner_user_id FROM workspaces w JOIN organizations o ON o.id = w.organization_id
                           WHERE w.id = ?`).get(workspaceId);
    return (o && o.owner_user_id) ? { scope: 'org', userId: o.owner_user_id, orgId: o.id } : personal;
  } catch { return personal; }
}

// Read through the owner while the person pays; from the organization itself once it does.
const subjectPlan = (subject) => ((subject.scope === 'org' && subject.orgId && billingSource() === 'org')
  ? getOrgPlan(subject.orgId) : getUserPlan(subject.userId));

function subjectDeviceCount(subject) {
  if (subject.scope !== 'org') return getUserDeviceCount(subject.userId);
  return db.prepare(`SELECT COUNT(*) AS n FROM devices d JOIN workspaces w ON w.id = d.workspace_id
                      WHERE w.organization_id = ?`).get(subject.orgId).n;
}

/** The screens counted together, oldest first: what "the first N are within the plan" is read against. */
function subjectDeviceIds(subject) {
  if (subject.scope !== 'org') {
    return db.prepare('SELECT id FROM devices WHERE user_id = ? ORDER BY created_at ASC').all(subject.userId).map((r) => r.id);
  }
  return db.prepare(`SELECT d.id FROM devices d JOIN workspaces w ON w.id = d.workspace_id
                      WHERE w.organization_id = ? ORDER BY d.created_at ASC, d.id ASC`).all(subject.orgId).map((r) => r.id);
}

function subjectStorageBytes(subject) {
  if (subject.scope !== 'org') {
    return Number(db.prepare('SELECT COALESCE(SUM(file_size), 0) AS total FROM content WHERE user_id = ?').get(subject.userId).total || 0);
  }
  return Number(db.prepare(`SELECT COALESCE(SUM(c.file_size), 0) AS total FROM content c JOIN workspaces w ON w.id = c.workspace_id
                             WHERE w.organization_id = ?`).get(subject.orgId).total || 0);
}

/**
 * Bytes this user may still store, or null when the plan is unlimited.
 *
 * ⚠️ EXISTS BECAUSE checkStorageLimit CANNOT DO THIS. That middleware runs before any bytes are
 * seen and can only ask "are you already at the limit", so a workspace at 19.9GB of 20GB passes it
 * and then uploads a 500MB file, landing at 20.4GB. Nothing was lying; the size simply was not
 * knowable yet.
 *
 * A resumable upload DECLARES its size before sending anything, which is the one thing a session
 * knows that a stream does not — so the allowance can be enforced up front, before a gigabyte
 * crosses the Pacific to be refused at the end.
 *
 * Returns a possibly NEGATIVE number when someone is already over (a plan downgrade will do it),
 * so callers see the true shortfall rather than a floor of zero.
 */
function storageRoomBytes(userId, workspaceId) {
  // workspaceId: where the bytes will land. Only matters when limits are per organization.
  const subject = limitSubject(userId, workspaceId);
  const plan = subjectPlan(subject);
  if (!plan || plan.max_storage_mb === -1) return null;
  return (plan.max_storage_mb * 1024 * 1024) - subjectStorageBytes(subject);
}

/*
 * 3.0: a limit refusal names the plan that would have said yes, so the client can offer that one
 * plan ("Starter covers 8 screens") instead of a generic "upgrade". Additive fields on the same 403
 * body; nothing that read code/error before changes. Also records the hit in the funnel.
 *
 * `need` is what the request needed: { devices } | { storage_mb } | { feature }. Only plans that
 * are active, paid and above the current one are considered; null when none fits (or self-hosted,
 * where there is nothing to buy).
 */
function suggestPlan(current, need) {
  if (require('../config').selfHosted) return null;
  try {
    const plans = db.prepare('SELECT id, name, display_name, max_devices, max_storage_mb, remote_url, price_monthly, price_yearly FROM plans WHERE active = 1 AND price_monthly > 0 ORDER BY sort_order ASC, price_monthly ASC').all();
    const fits = (p) => {
      if (current && p.id === current.plan_id) return false;
      if (need.devices != null && !(p.max_devices === -1 || p.max_devices >= need.devices)) return false;
      if (need.storage_mb != null && !(p.max_storage_mb === -1 || p.max_storage_mb > need.storage_mb)) return false;
      if (need.feature === 'remote_url' && !p.remote_url) return false;
      if (current && current.price_monthly != null && p.price_monthly <= current.price_monthly) return false;
      return true;
    };
    const p = plans.find(fits);
    return p ? { id: p.id, name: p.name, display_name: p.display_name, max_devices: p.max_devices,
      max_storage_mb: p.max_storage_mb, price_monthly: p.price_monthly, price_yearly: p.price_yearly } : null;
  } catch { return null; }
}

function noteLimitHit(req, code, extra) {
  try {
    require('../lib/conversion-events').record(db, {
      userId: req.user && req.user.id, workspaceId: req.workspaceId || null, event: 'limit_hit', meta: { code, ...extra },
    });
  } catch { /* instrumentation never blocks */ }
}

// Check if user can add more devices
/*
 * QA verify-2: pairing a player INTO an imported screen waiting for one (POST /api/provision/pair
 * with replaces_device_id) adds no screen: the waiting row, which is already counted, is deleted in
 * the same transaction. Without this a plan exactly full of imported screens could pair none of them.
 * Only a waiting row this subject's count includes is netted out.
 */
function replacesCountedWaitingScreen(req, subject) {
  const id = req.body && req.body.replaces_device_id;
  if (!id || typeof id !== 'string') return false;
  const d = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
  if (!d || d.workspace_id !== req.workspaceId || !require('../lib/import-adopt').isWaitingForPlayer(d)) return false;
  if (subject.scope !== 'org') return d.user_id === subject.userId;
  const w = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(d.workspace_id);
  return !!w && w.organization_id === subject.orgId;
}

function checkDeviceLimit(req, res, next) {
  const subject = limitSubject(req.user.id, req.workspaceId);
  const plan = subjectPlan(subject);
  if (!plan) {
    /*
     * A support session has no `users` row by design, so getUserPlan finds no plan and this
     * refused it — `No plan found`, before a single byte was accepted. Reported from the field
     * on 2026-09-28: signed in through a support token to reproduce a customer's playback
     * problem, uploading content was impossible.
     *
     * Only a support session is let through, NOT every plan-less caller. getUserPlan returns null
     * for two different situations and they deserve opposite answers: a session with no billable
     * account (support), and a real user whose plan_id does not join a plans row — a data fault,
     * where silently granting unlimited storage is the wrong repair. Support sessions are consent
     * -gated, time-boxed and recorded in support_grants, so they are the narrow case.
     */
    if (isSupportSession(req.user)) return next();
    return res.status(403).json({ error: 'No plan found' });
  }

  // -1 means unlimited
  if (plan.max_devices === -1) return next();

  const deviceCount = subjectDeviceCount(subject);
  if (deviceCount - (replacesCountedWaitingScreen(req, subject) ? 1 : 0) >= plan.max_devices) {
    noteLimitHit(req, 'DEVICE_LIMIT', { limit: plan.max_devices, plan: plan.plan_name });
    return res.status(403).json({
      error: `Device limit reached (${plan.max_devices} on ${plan.plan_display_name} plan).${require('../config').selfHosted ? ' An administrator can raise it under Admin, Plans.' : ' Upgrade to add more.'}`,
      code: 'DEVICE_LIMIT',
      current: deviceCount,
      limit: plan.max_devices,
      plan: plan.plan_name,
      suggested_plan: suggestPlan(plan, { devices: deviceCount + 1 }),
    });
  }
  next();
}

/*
 * The refusal names a way out that exists. A self-hosted server has nothing to buy (suggestPlan is
 * null there), so "Upgrade for more" sent the operator looking for a billing page that is not there.
 */
function storageLimitMessage(plan) {
  const head = `Storage limit reached (${plan.max_storage_mb}MB on ${plan.plan_display_name} plan).`;
  return require('../config').selfHosted
    ? `${head} Delete files you no longer use, or an administrator can raise the limit under Admin, Plans.`
    : `${head} Upgrade for more.`;
}

/*
 * The multipart twin of the resumable path's declared-size check. checkStorageLimit runs before a
 * byte is read and can only ask "are you already over"; once multer has staged the batch, its real
 * size is known, so the whole batch is refused if it does not fit. Returns the 403 body, or null.
 */
function batchStorageRefusal(userId, workspaceId, files) {
  const room = storageRoomBytes(userId, workspaceId);
  if (room === null) return null;
  const needed = (files || []).reduce((n, f) => n + (Number(f && f.size) || 0), 0);
  if (needed <= room) return null;
  const subject = limitSubject(userId, workspaceId);
  const plan = subjectPlan(subject);
  const usedMB = Math.ceil(subjectStorageBytes(subject) / (1024 * 1024));
  return {
    error: `This upload would exceed your storage allowance (${plan ? plan.max_storage_mb : '?'}MB). Nothing in this upload was added.`
      + (require('../config').selfHosted ? '' : ' Upgrade for more.'),
    code: 'STORAGE_LIMIT',
    needed_bytes: needed,
    available_bytes: Math.max(0, room),
    current_mb: usedMB,
    limit_mb: plan ? plan.max_storage_mb : null,
    plan: plan ? plan.plan_name : null,
    suggested_plan: plan ? suggestPlan(plan, { storage_mb: usedMB + Math.ceil(needed / (1024 * 1024)) }) : null,
  };
}

// Check if user can upload more content
function checkStorageLimit(req, res, next) {
  const subject = limitSubject(req.user.id, req.workspaceId);
  const plan = subjectPlan(subject);
  if (!plan) {
    /*
     * A support session has no `users` row by design, so getUserPlan finds no plan and this
     * refused it — `No plan found`, before a single byte was accepted. Reported from the field
     * on 2026-09-28: signed in through a support token to reproduce a customer's playback
     * problem, uploading content was impossible.
     *
     * Only a support session is let through, NOT every plan-less caller. getUserPlan returns null
     * for two different situations and they deserve opposite answers: a session with no billable
     * account (support), and a real user whose plan_id does not join a plans row — a data fault,
     * where silently granting unlimited storage is the wrong repair. Support sessions are consent
     * -gated, time-boxed and recorded in support_grants, so they are the narrow case.
     */
    if (isSupportSession(req.user)) return next();
    return res.status(403).json({ error: 'No plan found' });
  }

  // -1 means unlimited
  if (plan.max_storage_mb === -1) return next();

  // Bytes against bytes (QA verify-g2). Comparing the usage rounded UP to whole MB counted anything
  // over (limit - 1) MB as full, refusing a 168-byte file with most of a megabyte still free, while
  // batchStorageRefusal (exact bytes) would have let it in. The MB figure is for display only.
  const usedBytes = subjectStorageBytes(subject);
  const usedMB = Math.ceil(usedBytes / (1024 * 1024));
  if (usedBytes >= plan.max_storage_mb * 1024 * 1024) {
    noteLimitHit(req, 'STORAGE_LIMIT', { limit_mb: plan.max_storage_mb, plan: plan.plan_name });
    return res.status(403).json({
      error: storageLimitMessage(plan),
      code: 'STORAGE_LIMIT',
      current_mb: usedMB,
      limit_mb: plan.max_storage_mb,
      plan: plan.plan_name,
      suggested_plan: suggestPlan(plan, { storage_mb: usedMB }),
    });
  }
  next();
}

// Check if user has remote control access
function checkRemoteControl(req, res, next) {
  const plan = subjectPlan(limitSubject(req.user.id, req.workspaceId));
  if (!plan || !plan.remote_control) {
    return res.status(403).json({
      error: 'Remote control requires Starter plan or above.',
      code: 'FEATURE_LOCKED',
      plan: plan?.plan_name
    });
  }
  next();
}

// Check remote URL feature access
function checkRemoteUrl(req, res, next) {
  const plan = subjectPlan(limitSubject(req.user.id, req.workspaceId));
  if (!plan || !plan.remote_url) {
    noteLimitHit(req, 'FEATURE_LOCKED', { feature: 'remote_url', plan: plan?.plan_name });
    return res.status(403).json({
      error: 'Remote URL content requires Pro plan or above.',
      code: 'FEATURE_LOCKED',
      feature: 'remote_url',
      plan: plan?.plan_name,
      suggested_plan: suggestPlan(plan, { feature: 'remote_url' }),
    });
  }
  next();
}

/*
 * ⚠️ NEVER MOUNTED, and now superseded. This was the only thing in the codebase that looked like
 * subscription enforcement, which is exactly why it was dangerous: it is exported, commented, and
 * wired to nothing, so `past_due` had no effect on anything at all. Enforcement is now the
 * dunning sweep (services/dunning.js) moving a lapsed subscriber to Free, after which the ordinary
 * plan limits apply — one mechanism, the same one an expired trial already uses. Kept only so a
 * self-hosted fork that DID mount it is not broken by its disappearance; do not add it to a route.
 */
function checkActiveSubscription(req, res, next) {
  const plan = getUserPlan(req.user.id);
  if (!plan) return res.status(403).json({ error: 'No plan found' });

  // Free plan is always active
  if (plan.plan_name === 'free') return next();

  // Self-hosted mode doesn't check expiry
  if (config.selfHosted) return next();

  // Check if subscription has expired
  if (plan.subscription_status !== 'active' && plan.subscription_ends && plan.subscription_ends < Math.floor(Date.now() / 1000)) {
    return res.status(403).json({
      error: 'Subscription expired. Please renew to continue.',
      code: 'SUBSCRIPTION_EXPIRED'
    });
  }
  next();
}

module.exports = {
  suggestPlan,
  storageRoomBytes,
  batchStorageRefusal,
  TRIAL_DAYS,
  GRACE_DAYS,
  startGrace,
  clearGrace,
  findLapsedSubscriberIds,
  downgradeLapsed,
  restorePlan,
  planIdFromPrice,
  planIdFromSubscription,
  expireTrial,
  findExpiredTrialUserIds,
  getUserPlan,
  noteLimitHit,
  getUserDeviceCount,
  getUserStorageMB,
  billingSource,
  billingTable,
  accountOwnerId,
  getOrgPlan,
  limitsScope,
  limitSubject,
  subjectPlan,
  subjectDeviceCount,
  subjectDeviceIds,
  subjectStorageBytes,
  checkDeviceLimit,
  checkStorageLimit,
  checkRemoteControl,
  checkRemoteUrl,
  checkActiveSubscription
};
