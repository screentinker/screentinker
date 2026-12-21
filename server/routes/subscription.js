const express = require('express');
const router = express.Router();
const { db } = require('../db/database');
const { requireAuth, requireSuperAdmin } = require('../middleware/auth');
const { getUserPlan, getUserDeviceCount, getUserStorageMB } = require('../middleware/subscription');
const config = require('../config');

// Get all plans
router.get('/plans', (req, res) => {
  const plans = db.prepare('SELECT * FROM plans WHERE active = 1 ORDER BY sort_order ASC').all();
  res.json(plans);
});

// The sale running now, if any (lib/promotions.js). Public: the pricing page shows it to visitors.
// Only the public fields — no internal name, no Stripe ids. Cached briefly at the edge.
router.get('/promotion', (req, res) => {
  const promotions = require('../lib/promotions');
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ promotion: promotions.publicCurrent() });
});

// Get current user's subscription info
/*
 * Whose plan this page is about. While limits are the person's (the default) it is the caller's
 * own, as always. Once limits are the organization's (limits_scope / billing_source = 'org') it is
 * the plan and usage of the organization the caller is working in, and `billing` says so and says
 * what this caller may do about it: anyone in the organization may buy a plan, only its owner and
 * organization admins may change or cancel one.
 */
const limits = require('../middleware/subscription');
const { resolveTenancy } = require('../lib/tenancy');
const { checkoutRefusal, purchaseChoice } = require('../lib/checkout-eligibility');
/*
 * #1095: can_pay is false exactly when POST /api/stripe/checkout would refuse this person in this
 * workspace (lib/checkout-eligibility.js), and pay_refusal says why and who to ask (display name
 * only), so the page explains instead of offering buttons that would fail. The checkout route
 * stays the real gate. Deciding that needs the workspace, so tenancy is resolved in both scopes.
 */
/*
 * What a plan bought now would cover (plan_covers), and, when the person could buy for two or more
 * organizations, which ones (organizations: id and name only, never anything else about them).
 * POST /api/stripe/checkout then needs organization_id and answers 400 CHOOSE_ORGANIZATION without
 * it. Not sent to someone who is refused.
 */
function payability(req) {
  let refusal = null;
  try { refusal = checkoutRefusal(req); } catch { refusal = null; }
  if (refusal) {
    return { can_pay: false, pay_refusal: { reason: refusal.reason, owner_name: refusal.owner_name, message: refusal.error },
      plan_covers: null, organizations: null, organizations_with_plan: null, owned_organizations: null };
  }
  let choice;
  try { choice = purchaseChoice(req); } catch { choice = { plan_covers: null, organizations: null, organizations_with_plan: null, owned_organizations: null }; }
  return { can_pay: true, pay_refusal: null, ...choice };
}
function billingContext(req, subject) {
  if (subject.scope !== 'org') return { scope: 'user', organization_id: null, organization_name: null, can_manage: true, ...payability(req) };
  let org = null, role = null;
  try {
    org = db.prepare('SELECT id, name, owner_user_id FROM organizations WHERE id = ?').get(subject.orgId);
    const m = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(subject.orgId, req.user.id);
    role = m && m.role;
  } catch { /* */ }
  const owner = org ? db.prepare('SELECT name, email FROM users WHERE id = ?').get(org.owner_user_id) : null;
  return {
    scope: 'org', organization_id: subject.orgId, organization_name: org ? org.name : null,
    // Display name only. Members may read this, and the owner's email is not theirs to see; the
    // page says "its owner" when there is no name.
    owner_name: owner && owner.name ? owner.name : null,
    ...payability(req),
    can_manage: !!org && (org.owner_user_id === req.user.id || role === 'org_owner' || role === 'org_admin'),
  };
}

router.get('/me', requireAuth, resolveTenancy, (req, res) => {
  const subject = limits.limitSubject(req.user.id, req.workspaceId);
  const plan = limits.subjectPlan(subject);
  const deviceCount = limits.subjectDeviceCount(subject);
  const storageMB = Math.ceil(limits.subjectStorageBytes(subject) / (1024 * 1024));
  const billing = billingContext(req, subject);

  /*
   * ⚠️ getUserPlan RETURNS NULL FOR A CALLER WITH NO `users` ROW, and this route used to
   * dereference it one line later (`plan.plan_id`).
   *
   * That caller is not hypothetical: a support session authenticates as `support:<jti>` and has
   * no users row by design (the same reason dashboardSocket refuses break-glass identities), and
   * so does a session whose account was deleted mid-flight. getUserPlan's own comment states the
   * contract — null means "unrestricted", and checkDeviceAccess honours it — but this reader did
   * not, so opening Subscription threw a TypeError.
   *
   * An unhandled throw in an API route reaches Express's DEFAULT error handler, which answers
   * with an HTML error page. The dashboard's `r.json()` then dies on `Unexpected token '<',
   * "<!DOCTYPE "... is not valid JSON` and the page reads "Failed to load" — so a null
   * dereference is reported as a broken Subscription page, pointing nowhere near the cause.
   * Seen on a customer's self-hosted instance on 2026-09-28 while signed in with a support token.
   *
   * Answering with the unrestricted shape rather than 404/500 keeps the contract in one place
   * and keeps the page renderable: the view reads plan.display_name, plan.max_devices and
   * usage.devices unconditionally, so `plan: null` would only move the same crash client-side.
   */
  if (!plan) {
    return res.json({
      plan: {
        id: null, name: 'unbilled', display_name: 'Not billed',
        max_devices: -1, max_storage_mb: -1,
        remote_control: true, remote_url: true, priority_support: false,
        price_monthly: 0, price_yearly: 0,
      },
      usage: { devices: deviceCount, devices_limit: -1, storage_mb: storageMB, storage_limit_mb: -1 },
      subscription: { status: null, ends: null, stripe_customer_id: null, stripe_subscription_id: null },
      trial: { active: false, days_left: 0, end: null, plan: null, expired_at: null },
      self_hosted: config.selfHosted,
      unbilled: true,   // this session has no billable account; the page says so rather than inventing one
    });
  }

  res.json({
    plan: {
      id: plan.plan_id,
      name: plan.plan_name,
      display_name: plan.plan_display_name,
      max_devices: plan.max_devices,
      max_storage_mb: plan.max_storage_mb,
      remote_control: !!plan.remote_control,
      remote_url: !!plan.remote_url,
      priority_support: !!plan.priority_support,
      price_monthly: plan.price_monthly,
      price_yearly: plan.price_yearly,
    },
    usage: {
      devices: deviceCount,
      devices_limit: plan.max_devices,
      storage_mb: storageMB,
      storage_limit_mb: plan.max_storage_mb,
    },
    subscription: {
      status: plan.subscription_status,
      ends: plan.subscription_ends,
      stripe_customer_id: plan.stripe_customer_id,
      stripe_subscription_id: plan.stripe_subscription_id,
    },
    trial: {
      active: plan.trial_active || false,
      days_left: plan.trial_days_left || 0,
      end: plan.trial_end ? new Date(plan.trial_end * 1000).toISOString() : null,
      plan: plan.trial_plan || null,
      // Set once the trial has lapsed and the account was moved to Free (null while active or
      // for accounts that never trialed). Lets the Billing page say "ended on" instead of nothing.
      expired_at: plan.trial_expired_at ? new Date(plan.trial_expired_at * 1000).toISOString() : null,
    },
    self_hosted: config.selfHosted,
    billing,
  });
});

// 3.0: client-side funnel events (lib/conversion-events.js). Closed vocabulary, hosted only; on a
// self-hosted instance this accepts and does nothing, so the client never has to ask which it is.
router.post('/events', requireAuth, (req, res) => {
  const conversion = require('../lib/conversion-events');
  const { event, meta } = req.body || {};
  if (!conversion.CLIENT_EVENTS.has(event)) return res.status(400).json({ error: 'Unknown event' });
  if (String(req.user.id).includes(':')) return res.json({ ok: true, recorded: false }); // support/recovery
  const recorded = conversion.record(db, { userId: req.user.id, workspaceId: req.jwtWorkspaceId || null, event, meta });
  res.json({ ok: true, recorded });
});

// 3.0: the trial-to-paid funnel for platform admins (Platform > Overview).
router.get('/funnel', requireAuth, requireSuperAdmin, (req, res) => {
  const conversion = require('../lib/conversion-events');
  const days = parseInt(req.query.days, 10) || 30;
  res.json({ enabled: conversion.enabled(), ...conversion.funnel(db, { days }),
    by_source: conversion.bySource(db, { days, touch: 'first' }).rows,
    by_last_source: conversion.bySource(db, { days, touch: 'last' }).rows,
    by_journey: conversion.byJourney(db, { days }) });
});

// Admin: assign plan to user
router.post('/assign', requireAuth, requireSuperAdmin, (req, res) => {
  const { plan_id, renewal_at, organization_id } = req.body;
  let { user_id } = req.body;
  /*
   * Once the organization pays, a plan is assigned to an ORGANIZATION: name it with
   * organization_id, or name a person and their oldest organization is the one meant (which is
   * what assigning to that person did before the switch).
   */
  const orgPays = limits.billingSource() === 'org';
  if (!plan_id || (!user_id && !(orgPays && organization_id))) {
    return res.status(400).json({ error: orgPays ? 'organization_id (or user_id) and plan_id required' : 'user_id and plan_id required' });
  }

  const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(plan_id);
  if (!plan) return res.status(404).json({ error: 'Plan not found' });

  const BT = limits.billingTable();
  if (orgPays) {
    const org = organization_id
      ? db.prepare('SELECT id FROM organizations WHERE id = ?').get(organization_id)
      : db.prepare('SELECT id FROM organizations WHERE owner_user_id = ? ORDER BY created_at ASC, id ASC LIMIT 1').get(user_id);
    if (!org) return res.status(404).json({ error: organization_id ? 'Organization not found' : 'That person owns no organization to assign a plan to' });
    user_id = org.id;                     // from here on: the paying account's id
  } else {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(user_id);
    if (!user) return res.status(404).json({ error: 'User not found' });
  }

  /*
   * Optional renewal date for a manually-billed (comped/PO) account. Accepts an epoch-seconds number
   * or an ISO date; null/'' clears it (and its sent-milestone rows). services/renewalReminder.js then
   * emails 90/60/30/7 days before, admins CC'd. Only meaningful for a non-free plan.
   */
  let renewalAt; // undefined = leave as-is
  if (renewal_at !== undefined) {
    if (renewal_at === null || renewal_at === '') {
      renewalAt = null;
    } else {
      if (plan_id === 'free') return res.status(400).json({ error: 'A renewal date does not apply to the Free plan' });
      const n = typeof renewal_at === 'number' ? renewal_at : Math.floor(new Date(renewal_at).getTime() / 1000);
      if (!Number.isFinite(n) || n <= 0) return res.status(400).json({ error: 'renewal_at must be an epoch time, an ISO date, or null' });
      renewalAt = Math.floor(n);
    }
  }

  /*
   * ⚠️ A hand-granted plan has to stop BOTH clocks that would otherwise take it away again:
   *   - the trial clock: expireTrial() drops anyone still on trial_plan with no subscription once
   *     the 14 days are up, so comping a trialing user the plan their trial granted was silently
   *     reverted to Free at day 14. trial_started = NULL ends the trial (trial_expired_at stays
   *     as it is — it records a lapse that did happen, if one did).
   *   - the dunning clock: downgradeLapsed() only asks whether past_due_since is old enough, so a
   *     past-due account moved to an agreed plan by hand fell to Free at the next sweep and got
   *     the lapse email. The email stamps go with it, as clearGrace does, so a genuine future
   *     lapse is still announced.
   */
  db.prepare(`UPDATE ${BT}
                 SET plan_id = ?, plan_comped = ?, subscription_status = 'active', trial_started = NULL,
                     past_due_since = NULL, payment_failed_email_sent_at = NULL,
                     subscription_lapsed_email_sent_at = NULL, updated_at = strftime('%s','now')
               WHERE id = ?`)
    .run(plan_id, plan_id === 'free' ? 0 : 1, user_id);

  if (renewalAt !== undefined) {
    db.prepare(`UPDATE ${BT} SET renewal_at = ? WHERE id = ?`).run(renewalAt, user_id);
    // Moving or clearing the date drops any milestones already sent so they re-arm for the new date.
    db.prepare('DELETE FROM renewal_reminders WHERE user_id = ?').run(user_id);
  }

  res.json({ success: true, plan: plan.display_name, renewal_at: renewalAt });
});

// Admin: update / create a plan. Kept for API callers; the same rules as the dashboard's
// /api/admin/plans (lib/plan-admin.js) — validated, Stripe prices checked, platform admin only.
router.put('/plans/:id', requireAuth, requireSuperAdmin, async (req, res) => {
  const planAdmin = require('../lib/plan-admin');
  try {
    const r = await planAdmin.updatePlan(db, require('../lib/stripe-client').get(), req.params.id, req.body);
    res.json(r.plan);
  } catch (e) {
    if (e instanceof planAdmin.PlanError) return res.status(e.status).json({ error: e.message, field: e.field });
    console.error('[subscription/plans]', e);
    res.status(500).json({ error: 'The plan could not be saved' });
  }
});

router.post('/plans', requireAuth, requireSuperAdmin, async (req, res) => {
  const planAdmin = require('../lib/plan-admin');
  try {
    const r = await planAdmin.createPlan(db, require('../lib/stripe-client').get(), req.body);
    res.status(201).json(r.plan);
  } catch (e) {
    if (e instanceof planAdmin.PlanError) return res.status(e.status).json({ error: e.message, field: e.field });
    console.error('[subscription/plans]', e);
    res.status(500).json({ error: 'The plan could not be saved' });
  }
});

// Stripe webhook (if configured)
router.post('/webhook/stripe', express.raw({ type: 'application/json' }), (req, res) => {
  if (!config.stripeSecretKey) return res.status(404).json({ error: 'Stripe not configured' });

  // TODO: Implement Stripe webhook handling
  // - customer.subscription.created -> activate plan
  // - customer.subscription.updated -> update plan
  // - customer.subscription.deleted -> downgrade to free
  // - invoice.payment_succeeded -> extend subscription
  // - invoice.payment_failed -> mark as past_due

  res.json({ received: true });
});

module.exports = router;
