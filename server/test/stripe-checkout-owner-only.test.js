'use strict';

/*
 * #1095: WHILE THE PERSON PAYS, A CHECKOUT THAT WOULD COVER NO SCREENS IS REFUSED.
 *
 * In user-pays mode (app_settings.billing_source unset or 'user') a subscription lands on the
 * buyer's own user row. Whether that helps depends on whose limits apply (limitsScope):
 *
 *   limits_scope 'user' (default, prod)  limits follow the person who pairs / uploads. An editor or
 *                                        admin in a colleague's workspace who pays DOES get a plan
 *                                        for the screens they pair, so they must not be refused. A
 *                                        viewer cannot pair or upload, so their plan covers nothing.
 *   limits_scope 'org'                   limits follow the organization's OWNER. Anyone else's plan
 *                                        covers nothing in it.
 *
 * Every allowed case here is completed through the real webhook and then checked against the real
 * limit path (limitSubject + subjectPlan, what checkDeviceLimit reads) for a screen the buyer would
 * pair; every refused case is checked to be one where the buyer's plan would cover nothing. The
 * billing summary (GET /api/subscription/me) must agree with the checkout route. Org-pays mode is
 * unchanged (org-payment.test.js holds it; the last test re-checks the member case).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-owneronly-' + crypto.randomBytes(4).toString('hex'));

// --- Stripe double: records what the routes ask Stripe for.
const calls = [];
const fakeStripeFactory = () => ({
  customers: { create: async (p) => { calls.push(['customers.create', p]); return { id: 'cus_' + crypto.randomBytes(4).toString('hex') }; } },
  checkout: { sessions: { create: async (p) => { calls.push(['checkout.create', p]); return { url: 'https://stripe.test/checkout' }; } } },
  billingPortal: { sessions: { create: async (p) => { calls.push(['portal.create', p]); return { url: 'https://stripe.test/portal' }; } } },
  subscriptions: { retrieve: async () => { const e = new Error('stub'); e.statusCode = 500; throw e; } },
  webhooks: { constructEvent: (body) => (Buffer.isBuffer(body) || typeof body === 'string' ? JSON.parse(body) : body) },
});
const stripePath = require.resolve('stripe');
require.cache[stripePath] = { id: stripePath, filename: stripePath, loaded: true, exports: fakeStripeFactory };
process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_double';
process.env.STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_double';

// --- auth double: the caller is whoever the test names in a header; x-test-jwt-ws plays the JWT's
// current workspace (what decides when the browser sends no X-Workspace-Id, as the billing page does).
const realAuth = require('../middleware/auth');
const authPath = require.resolve('../middleware/auth');
let dbRef;
const asHeaderUser = (req, res, next) => {
  const u = dbRef.prepare('SELECT * FROM users WHERE id = ?').get(req.headers['x-test-user'] || '');
  if (!u) return res.status(401).json({ error: 'no test user' });
  req.user = u;
  if (req.headers['x-test-jwt-ws']) req.jwtWorkspaceId = req.headers['x-test-jwt-ws'];
  next();
};
require.cache[authPath].exports = { ...realAuth, requireAuth: asHeaderUser };

const { db } = require('../db/database');
dbRef = db;
const subs = require('../middleware/subscription');
const orgBilling = require('../lib/org-billing');
const appSettings = require('../lib/app-settings');
const tenancy = require('../lib/tenancy');
const stripeRouter = require('../routes/stripe');
const subscriptionRouter = require('../routes/subscription');

const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const scope = (v) => {
  if (v === 'org') appSettings.set('limits_scope', 'org');
  else { db.prepare("DELETE FROM app_settings WHERE key = 'limits_scope'").run(); appSettings.__reload(); }
  assert.equal(subs.limitsScope(), v);
};
let clock = 5000;

function person(name, fields = {}) {
  const id = rid(name.replace(/\s+/g, ''));
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_alerts, email_verified)
              VALUES (?, ?, ?, 'x', 'local', 'user', 'free', 1, 1)`).run(id, `${id}@t.local`, name);
  const keys = Object.keys(fields);
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), id);
  return id;
}
function organization(owner, name) {
  const o = rid('org'), w = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id, created_at) VALUES (?, ?, ?, ?)').run(o, name, owner, clock++);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(o, owner);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w, o, name + ' ws');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, 'workspace_admin', ?)").run(w, owner, clock++);
  return { o, w };
}
const joinWorkspace = (w, u, role) => db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(w, u, role, clock++);
const joinOrg = (o, u, role) => db.prepare('INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, ?)').run(o, u, role);

let server, base;
const req_ = (method, p, user, { ws, jwt, body } = {}) => fetch(base + p, { method,
  headers: { 'Content-Type': 'application/json', 'x-test-user': user, ...(ws ? { 'x-workspace-id': ws } : {}), ...(jwt ? { 'x-test-jwt-ws': jwt } : {}) },
  ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) }) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const checkout = (user, opts = {}) => req_('POST', '/api/stripe/checkout', user, { ...opts, body: { plan_id: opts.plan || 'pro', interval: 'yearly' } });
const summary = (user, opts = {}) => req_('GET', '/api/subscription/me', user, opts);
const webhook = (type, object) => fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ type, data: { object } }) }).then((r) => r.json());

/** The plan checkDeviceLimit would hold a screen to, were `user` to pair it in `ws`. */
const pairingLimit = (user, ws) => subs.subjectPlan(subs.limitSubject(user, ws)).max_devices;
/** Could `user` pair a screen or upload in `ws` at all (the rule the pair and upload routes apply)? */
function canAddScreens(user, ws) {
  const w = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(ws);
  const ctx = tenancy.accessContext(user, 'user', w);
  if (!ctx) return false;
  let denied = false;
  tenancy.denyReadOnly({ ...ctx }, { status: () => ({ json: () => { denied = true; } }) });
  return !denied;
}

/** Refused: 403 BILLING_OWNER_ONLY, nothing asked of Stripe, nothing stored, and /me agrees. */
async function assertRefused(user, opts, reason) {
  calls.length = 0;
  const before_ = userRow(user).stripe_customer_id;
  const r = await checkout(user, opts);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'BILLING_OWNER_ONLY');
  assert.equal(r.body.reason, reason);
  assert.doesNotMatch(r.body.error, /@/, 'the owner is named by display name, never by email');
  assert.equal(calls.length, 0, 'no Stripe customer and no session');
  assert.equal(userRow(user).stripe_customer_id, before_);
  const s = await summary(user, opts);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.billing.can_pay, false, 'the billing page is told the same thing');
  assert.equal(s.body.billing.pay_refusal.reason, reason);
  return r.body;
}
/** Allowed: the checkout is created, completed through the real webhook, and lands on `user`. */
async function buyAndComplete(user, opts = {}) {
  const s = await summary(user, opts);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.billing.can_pay, true, 'the billing page offers the buttons');
  assert.equal(s.body.billing.pay_refusal, null);
  calls.length = 0;
  const r = await checkout(user, opts);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.type, 'checkout');
  const session = calls.find((c) => c[0] === 'checkout.create')[1];
  assert.equal(session.metadata.user_id, user, 'user-pays metadata names the buyer, as before');
  await webhook('checkout.session.completed', { id: rid('cs'), subscription: rid('sub'), customer: session.customer, metadata: session.metadata });
  assert.equal(userRow(user).plan_id, opts.plan || 'pro');
}

before(async () => {
  for (const [id, max] of [['free', 2], ['starter', 3], ['pro', 5]]) {
    db.prepare(`INSERT INTO plans (id, name, display_name, max_devices, max_storage_mb) VALUES (?, ?, ?, ?, 100)
                ON CONFLICT(id) DO UPDATE SET max_devices = excluded.max_devices`).run(id, id, id, max);
  }
  db.prepare("UPDATE plans SET stripe_price_monthly = 'price_starter_m', stripe_price_yearly = 'price_starter_y' WHERE id = 'starter'").run();
  db.prepare("UPDATE plans SET stripe_price_monthly = 'price_pro_m', stripe_price_yearly = 'price_pro_y' WHERE id = 'pro'").run();

  const app = express();
  app.use(express.json());
  app.use('/api/stripe', stripeRouter);
  app.use('/api/subscription', subscriptionRouter);
  server = http.createServer(app);
  await new Promise((res) => server.listen(0, res));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  try { scope('user'); } catch { /* */ }
  try { orgBilling.switchToPeople(db, { force: true }); } catch { /* */ }
  await new Promise((r) => server.close(r));
});

test('the person pays in this file', () => {
  assert.notEqual(subs.billingSource(), 'org');
});

// ---------------------------------------------------------------- limits_scope 'user' (default)

test('user scope: an editor in a colleague\'s workspace may buy, and the plan covers the screens they pair', async () => {
  scope('user');
  const owner = person('Olivia Owner'); const { w } = organization(owner, 'Acme');
  const editor = person('editor'); joinWorkspace(w, editor, 'workspace_editor');
  assert.equal(canAddScreens(editor, w), true);
  assert.equal(pairingLimit(editor, w), 2, 'Free before');
  await buyAndComplete(editor, { ws: w });
  assert.equal(pairingLimit(editor, w), 5, 'Pro after: the screens this editor pairs here are covered');
  assert.equal(pairingLimit(owner, w), 2, 'the owner\'s own limit is theirs, untouched');
});

test('user scope: a workspace admin and an org admin acting-as are allowed too', async () => {
  scope('user');
  const owner = person('owner'); const { o, w } = organization(owner, 'Acme');
  const wsAdmin = person('wsadmin'); joinWorkspace(w, wsAdmin, 'workspace_admin');
  const orgAdmin = person('orgadmin'); joinOrg(o, orgAdmin, 'org_admin');
  for (const who of [wsAdmin, orgAdmin]) {
    assert.equal(canAddScreens(who, w), true);
    await buyAndComplete(who, { ws: w });
    assert.equal(pairingLimit(who, w), 5);
  }
});

test('user scope: a viewer is refused (they cannot add screens, so their plan would cover none)', async () => {
  scope('user');
  const owner = person('Olivia Owner'); const { w } = organization(owner, 'Acme');
  const viewer = person('viewer'); joinWorkspace(w, viewer, 'workspace_viewer');
  assert.equal(canAddScreens(viewer, w), false, 'the pair and upload routes refuse this person here');
  const body = await assertRefused(viewer, { ws: w }, 'cannot_add_screens');
  assert.match(body.error, /Plans follow the person who adds the screens/);
  assert.match(body.error, /Olivia Owner/);
  // And with no header, the JWT's workspace (or the first membership) decides the same way.
  await assertRefused(viewer, { jwt: w }, 'cannot_add_screens');
  await assertRefused(viewer, {}, 'cannot_add_screens');
});

test('user scope: someone who owns one organization and is an editor in another is allowed in both, the JWT deciding', async () => {
  scope('user');
  const other = person('other'); const A = organization(other, 'Acme');
  const both = person('both'); const B = organization(both, 'Own'); joinWorkspace(A.w, both, 'workspace_editor');
  calls.length = 0;
  const inA = await checkout(both, { jwt: A.w });
  assert.equal(inA.status, 200, JSON.stringify(inA.body));
  await buyAndComplete(both, { jwt: B.w });
  assert.equal(pairingLimit(both, A.w), 5, 'the plan follows them into the workspace where they are an editor');
  assert.equal(pairingLimit(both, B.w), 5);
});

// ---------------------------------------------------------------- limits_scope 'org'

test('org scope: the owner buys, and every screen paired in the organization is held to that plan', async () => {
  scope('org');
  const owner = person('owner'); const { w } = organization(owner, 'Acme');
  const editor = person('editor'); joinWorkspace(w, editor, 'workspace_editor');
  assert.equal(pairingLimit(editor, w), 2);
  await buyAndComplete(owner, { ws: w });
  assert.equal(pairingLimit(owner, w), 5);
  assert.equal(pairingLimit(editor, w), 5, 'an editor pairing here is held to the OWNER\'s plan');
});

test('org scope: an editor, a viewer and an org admin who are not the owner are refused, and their plan would cover nothing', async () => {
  scope('org');
  const owner = person('Olivia Owner'); const { o, w } = organization(owner, 'Acme');
  const editor = person('editor'); joinWorkspace(w, editor, 'workspace_editor');
  const viewer = person('viewer'); joinWorkspace(w, viewer, 'workspace_viewer');
  const orgAdmin = person('orgadmin'); joinOrg(o, orgAdmin, 'org_admin');
  for (const who of [editor, viewer, orgAdmin]) {
    const body = await assertRefused(who, { ws: w }, 'owner_only');
    assert.match(body.error, /plan comes from Olivia Owner/);
    // What the refusal protects: a plan on their own row does not move this workspace's limit.
    db.prepare("UPDATE users SET plan_id = 'pro' WHERE id = ?").run(who);
    assert.equal(pairingLimit(who, w), 2, 'still the owner\'s Free');
    db.prepare("UPDATE users SET plan_id = 'free' WHERE id = ?").run(who);
  }
});

test('org scope: someone who owns another organization is told to switch to it; the JWT\'s workspace decides', async () => {
  scope('org');
  const other = person('Olivia Owner'); const A = organization(other, 'Acme');
  const both = person('both'); const B = organization(both, 'Own'); joinWorkspace(A.w, both, 'workspace_editor');
  const body = await assertRefused(both, { jwt: A.w }, 'own_other_org');
  assert.match(body.error, /switch to one of its workspaces/);
  await buyAndComplete(both, { jwt: B.w });
  assert.equal(pairingLimit(both, B.w), 5, 'their own organization is covered');
  assert.equal(pairingLimit(both, A.w), 2, 'the other one is not, which is why it was refused there');
});

test('org scope: an owner with no display name is "its owner", never an email', async () => {
  scope('org');
  const anon = person('x'); db.prepare("UPDATE users SET name = '' WHERE id = ?").run(anon);
  const { w } = organization(anon, 'Nameless');
  const m = person('m'); joinWorkspace(w, m, 'workspace_editor');
  const body = await assertRefused(m, { ws: w }, 'owner_only');
  assert.match(body.error, /comes from its owner\. .* Ask its owner to upgrade\./);
});

// ---------------------------------------------------------------- both scopes

for (const sc of ['user', 'org']) {
  test(`${sc} scope: a brand new account with no workspace checks out as before, also with a stale or unreachable header`, async () => {
    scope(sc);
    const someone = person('someone'); const { w } = organization(someone, 'Not theirs');
    for (const ws of [null, 'ws-does-not-exist', w]) {
      const fresh = person('fresh');
      calls.length = 0;
      const r = await checkout(fresh, { ws });
      assert.equal(r.status, 200, `${ws}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.type, 'checkout');
      assert.equal((await summary(fresh, { ws })).body.billing.can_pay, true);
    }
  });

  test(`${sc} scope: an owner with a stale header falls back to their own workspace`, async () => {
    scope(sc);
    const owner = person('owner'); organization(owner, 'Mine');
    calls.length = 0;
    const r = await checkout(owner, { ws: 'ws-gone' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  test(`${sc} scope: a platform admin with no memberships is not refused (the resolver picks any workspace for them)`, async () => {
    scope(sc);
    const staff = person('staff', { role: 'platform_admin' });
    calls.length = 0;
    const r = await checkout(staff);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  test(`${sc} scope: someone who already has their own subscription still reaches the portal to change or cancel it`, async () => {
    scope(sc);
    const owner = person('owner'); const { w } = organization(owner, 'Acme');
    const payer = person('payer', { plan_id: 'pro', stripe_customer_id: 'cus_payer_' + sc, stripe_subscription_id: 'sub_payer_' + sc });
    joinWorkspace(w, payer, 'workspace_viewer');
    calls.length = 0;
    const viaCheckout = await checkout(payer, { ws: w });
    assert.equal(viaCheckout.status, 200, JSON.stringify(viaCheckout.body));
    assert.equal(viaCheckout.body.type, 'portal');
    assert.ok(!calls.some((c) => c[0] === 'customers.create' || c[0] === 'checkout.create'));
    calls.length = 0;
    const portal = await req_('POST', '/api/stripe/portal', payer, { ws: w });
    assert.equal(portal.status, 200, JSON.stringify(portal.body));
    assert.equal(calls.find((c) => c[0] === 'portal.create')[1].customer, 'cus_payer_' + sc);
    // Undo, so the switch to org-pays below is not refused over a stranded subscription.
    db.prepare("UPDATE users SET stripe_subscription_id = NULL, stripe_customer_id = NULL, plan_id = 'free' WHERE id = ?").run(payer);
  });
}

test('org-pays mode is unchanged: a member (even a viewer) may buy a plan for the organization', async () => {
  scope('user');
  // The switch refuses while a subscription sits on a person who owns no organization (the very
  // shape #1095 produced), so any left by the cases above are moved off first, as an operator would.
  db.prepare(`UPDATE users SET stripe_subscription_id = NULL WHERE stripe_subscription_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM organizations o WHERE o.owner_user_id = users.id)`).run();
  const owner = person('owner'); const { o, w } = organization(owner, 'Acme');
  const viewer = person('viewer'); joinWorkspace(w, viewer, 'workspace_viewer');
  const r0 = orgBilling.switchToOrganizations(db);
  assert.equal(r0.ok, true, JSON.stringify(r0));
  assert.equal(subs.billingSource(), 'org');
  calls.length = 0;
  const r = await checkout(viewer, { ws: w });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(calls.find((c) => c[0] === 'checkout.create')[1].metadata.org_id, o);
  assert.equal((await summary(viewer, { ws: w })).body.billing.can_pay, true);
});
