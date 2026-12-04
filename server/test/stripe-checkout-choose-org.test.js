'use strict';

/*
 * WHICH ORGANIZATION IS A PLAN FOR? Asked only where the answer changes who is covered
 * (lib/checkout-eligibility.js purchaseChoice):
 *
 *   billing_source 'org'                 the plan belongs to an organization. Someone who could buy
 *                                        for two or more is shown them (GET /api/subscription/me
 *                                        billing.organizations) and POST /api/stripe/checkout needs
 *                                        organization_id: 400 CHOOSE_ORGANIZATION without it, before
 *                                        anything is asked of Stripe. The chosen organization, and
 *                                        only it, gets the plan through the real webhook.
 *   billing_source 'user', scope 'org'   the plan is the person's and covers every organization they
 *                                        own, so there is nothing to choose (plan_covers
 *                                        'owned_organizations').
 *   billing_source 'user', scope 'user'  the plan is the person's in every organization (plan_covers
 *                                        'person'). Nothing to choose; checkout unchanged.
 *
 * An organization_id the person is not in, cannot buy in, or that does not exist answers the same
 * 404 with no Stripe call, in every mode (AGENTS.md cross-tenant rule).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-chooseorg-' + crypto.randomBytes(4).toString('hex'));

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


const orgRow = (id) => db.prepare('SELECT * FROM organizations WHERE id = ?').get(id);
const checkoutFor = (user, organization_id, opts = {}) => req_('POST', '/api/stripe/checkout', user,
  { ...opts, body: { plan_id: 'pro', interval: 'yearly', ...(organization_id !== undefined ? { organization_id } : {}) } });

/** Refused before Stripe: the given status, and nothing created anywhere. */
async function assertNoStripe(promise, status) {
  calls.length = 0;
  const r = await promise;
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.equal(calls.length, 0, 'no Stripe customer, session or portal');
  return r.body;
}
/** The checkout session the last call created. */
const lastSession = () => { const c = calls.find((x) => x[0] === 'checkout.create'); assert.ok(c, 'a checkout session'); return c[1]; };
const complete = (session) => webhook('checkout.session.completed',
  { id: rid('cs'), subscription: rid('sub'), customer: session.customer, metadata: session.metadata });

test('the person pays at the start of this file', () => {
  assert.notEqual(subs.billingSource(), 'org');
});

// ---------------------------------------------------------------- user pays, limits_scope 'user' (prod)

test('user/user: no choice, a line that the plan is the buyer\'s, and checkout unchanged', async () => {
  scope('user');
  const p = person('Pat'); const A = organization(p, 'Alpha'); const B = organization(p, 'Beta');
  const other = person('Other'); const C = organization(other, 'Gamma'); joinWorkspace(C.w, p, 'workspace_editor');
  const s = await summary(p, { jwt: A.w });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.billing.can_pay, true);
  assert.equal(s.body.billing.plan_covers, 'person');
  assert.equal(s.body.billing.organizations, null, 'no list to choose from');
  calls.length = 0;
  const r = await checkoutFor(p, undefined, { jwt: A.w });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const session = lastSession();
  assert.deepEqual(Object.keys(session.metadata).sort(), ['plan_id', 'user_id'], 'no org_id: the plan is the person\'s');
  await complete(session);
  for (const ws of [A.w, B.w, C.w]) assert.equal(pairingLimit(p, ws), 5, 'covered in every organization they add screens in');
});

test('user/user: a viewer who is refused is not told what a plan would cover', async () => {
  scope('user');
  const owner = person('Owner'); const { w } = organization(owner, 'Acme');
  const viewer = person('viewer'); joinWorkspace(w, viewer, 'workspace_viewer');
  const s = await summary(viewer, { ws: w });
  assert.equal(s.body.billing.can_pay, false);
  assert.equal(s.body.billing.plan_covers, null);
  assert.equal(s.body.billing.organizations, null);
});

test('user/user: an organization_id the person is not in, or cannot buy in, answers like one that does not exist', async () => {
  scope('user');
  const p = person('Pat'); const A = organization(p, 'Alpha');
  const stranger = person('Stranger'); const S = organization(stranger, 'Strange');
  const owner = person('Owner'); const V = organization(owner, 'Viewed'); joinWorkspace(V.w, p, 'workspace_viewer');
  const missing = await assertNoStripe(checkoutFor(p, 'org-does-not-exist', { jwt: A.w }), 404);
  assert.deepEqual(await assertNoStripe(checkoutFor(p, S.o, { jwt: A.w }), 404), missing, 'not theirs: same answer');
  assert.deepEqual(await assertNoStripe(checkoutFor(p, V.o, { jwt: A.w }), 404), missing, 'refused there (viewer): same answer');
  assert.deepEqual(await assertNoStripe(checkoutFor(p, { id: A.o }, { jwt: A.w }), 404), missing, 'not a string');
  // Their own organization is accepted and changes nothing about who pays.
  calls.length = 0;
  const r = await checkoutFor(p, A.o, { jwt: V.w });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(lastSession().metadata.user_id, p);
  assert.equal(lastSession().metadata.org_id, undefined);
});

// ---------------------------------------------------------------- user pays, limits_scope 'org'

test('user/org: one plan covers every organization the owner owns, so there is nothing to choose', async () => {
  scope('org');
  const p = person('Pat'); const A = organization(p, 'Alpha'); const B = organization(p, 'Beta');
  const s = await summary(p, { jwt: B.w });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.billing.can_pay, true);
  assert.equal(s.body.billing.plan_covers, 'owned_organizations');
  assert.equal(s.body.billing.owned_organizations, 2);
  assert.equal(s.body.billing.organizations, null);
  calls.length = 0;
  const r = await checkoutFor(p, undefined, { jwt: B.w });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const session = lastSession();
  assert.equal(session.metadata.org_id, undefined);
  await complete(session);
  const editor = person('editor'); joinWorkspace(A.w, editor, 'workspace_editor'); joinWorkspace(B.w, editor, 'workspace_editor');
  assert.equal(pairingLimit(editor, A.w), 5, 'the oldest organization is covered');
  assert.equal(pairingLimit(editor, B.w), 5, 'and so is the other one: limits follow the owner');
  assert.equal(orgRow(A.o).plan_id, 'pro', 'the mirror agrees (primary)');
  assert.equal(orgRow(B.o).plan_id, 'pro', 'the mirror agrees (billing_follows_org)');
});

test('user/org: choosing an organization the person does not own is refused like a nonexistent one', async () => {
  scope('org');
  const p = person('Pat'); const A = organization(p, 'Alpha');
  const owner = person('Owner'); const X = organization(owner, 'Theirs'); joinWorkspace(X.w, p, 'workspace_admin');
  const missing = await assertNoStripe(checkoutFor(p, 'org-does-not-exist', { jwt: A.w }), 404);
  assert.deepEqual(await assertNoStripe(checkoutFor(p, X.o, { jwt: A.w }), 404), missing, 'owner_only there: same answer');
  // Their own organization is accepted from inside the other one's workspace.
  calls.length = 0;
  const r = await checkoutFor(p, A.o, { jwt: X.w });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

test('user/org: someone who owns one organization sees no line about several', async () => {
  scope('org');
  const p = person('Pat'); const A = organization(p, 'Alpha');
  const s = await summary(p, { jwt: A.w });
  assert.equal(s.body.billing.plan_covers, 'owned_organizations');
  assert.equal(s.body.billing.owned_organizations, 1);
});

// ---------------------------------------------------------------- the organization pays

let orgPaysOn = false;
function orgPays() {
  if (orgPaysOn) return;
  scope('user');
  // The switch refuses while a subscription sits on a person who owns no organization; none should,
  // but clear any the cases above left, as an operator would.
  db.prepare(`UPDATE users SET stripe_subscription_id = NULL WHERE stripe_subscription_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM organizations o WHERE o.owner_user_id = users.id)`).run();
  const r = orgBilling.switchToOrganizations(db);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(subs.billingSource(), 'org');
  orgPaysOn = true;
}
/**
 * Pat owns Alpha, is an org admin of Beta (no workspace membership) and an editor in Delta, which
 * already pays. Stranger's organization has nothing to do with Pat.
 */
function orgPaysWorld() {
  orgPays();
  const p = person('Pat');
  const A = organization(p, 'Alpha');
  const bOwner = person('Bea'); const B = organization(bOwner, 'Beta'); joinOrg(B.o, p, 'org_admin');
  const dOwner = person('Dee'); const D = organization(dOwner, 'Delta'); joinWorkspace(D.w, p, 'workspace_editor');
  db.prepare("UPDATE organizations SET stripe_customer_id = ?, stripe_subscription_id = ?, plan_id = 'pro' WHERE id = ?").run(rid('cus'), rid('sub'), D.o);
  const sOwner = person('Stranger'); const S = organization(sOwner, 'Strange');
  return { p, A, B, D, S };
}

test('org pays: two organizations to buy for are listed (id and name only), the paying one apart', async () => {
  const { p, A, B, D } = orgPaysWorld();
  const s = await summary(p, { jwt: D.w });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.billing.plan_covers, 'organization');
  assert.deepEqual(s.body.billing.organizations, [{ id: A.o, name: 'Alpha' }, { id: B.o, name: 'Beta' }]);
  assert.deepEqual(s.body.billing.organizations_with_plan, [{ id: D.o, name: 'Delta' }]);
  assert.doesNotMatch(JSON.stringify(s.body.billing), /@/, 'no email of anyone');
});

test('org pays: checkout with no choice is 400 CHOOSE_ORGANIZATION before anything is asked of Stripe', async () => {
  const { p, A, B } = orgPaysWorld();
  for (const opts of [{ jwt: A.w }, { ws: A.w }, {}]) {
    const body = await assertNoStripe(checkoutFor(p, undefined, opts), 400);
    assert.equal(body.code, 'CHOOSE_ORGANIZATION');
    assert.deepEqual(body.organizations.map((o) => o.id), [A.o, B.o]);
  }
  assert.equal(orgRow(A.o).stripe_customer_id, null, 'no customer stored');
  assert.equal(orgRow(B.o).stripe_customer_id, null);
});

for (const pick of ['A', 'B']) {
  test(`org pays: choosing ${pick === 'A' ? 'the organization they own' : 'the one they are an org admin of'} buys for it, and only it`, async () => {
    const w = orgPaysWorld();
    const chosen = w[pick], other = w[pick === 'A' ? 'B' : 'A'];
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM workspace_members wm JOIN workspaces x ON x.id = wm.workspace_id WHERE x.organization_id = ? AND wm.user_id = ?').get(w.B.o, w.p).n, 0,
      'Beta is reached only as an org admin, through no workspace membership');
    calls.length = 0;
    // The current workspace is the OTHER organization's: the choice, not the workspace, decides.
    const r = await checkoutFor(w.p, chosen.o, { jwt: other.w });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.type, 'checkout');
    const session = lastSession();
    assert.equal(session.metadata.org_id, chosen.o);
    assert.equal(session.subscription_data.metadata.org_id, chosen.o);
    assert.equal(session.metadata.user_id, w.p);
    assert.equal(orgRow(chosen.o).stripe_customer_id, session.customer);
    assert.equal(orgRow(other.o).stripe_customer_id, null);
    await complete(session);
    assert.equal(orgRow(chosen.o).plan_id, 'pro', 'the chosen organization has the plan');
    assert.notEqual(orgRow(other.o).plan_id, 'pro', 'the other one does not');
    const editor = person('editor'); joinWorkspace(chosen.w, editor, 'workspace_editor'); joinWorkspace(other.w, editor, 'workspace_editor');
    assert.equal(pairingLimit(editor, chosen.w), 5);
    assert.equal(pairingLimit(editor, other.w), 2);
    // With one organization left to buy for there is no choice any more.
    const s = await summary(w.p, { jwt: other.w });
    assert.equal(s.body.billing.organizations, null);
  });
}

test('org pays: an organization they are not in, that does not exist, or that already pays is refused with no Stripe call', async () => {
  const { p, A, D, S } = orgPaysWorld();
  const missing = await assertNoStripe(checkoutFor(p, 'org-does-not-exist', { jwt: A.w }), 404);
  assert.deepEqual(missing, { error: 'Organization not found' });
  assert.deepEqual(await assertNoStripe(checkoutFor(p, S.o, { jwt: A.w }), 404), missing, 'another tenant: same answer');
  // Even with that tenant's workspace in the header: the resolver would drop it, the choice still fails.
  assert.deepEqual(await assertNoStripe(checkoutFor(p, S.o, { ws: S.w }), 404), missing);
  const has = await assertNoStripe(checkoutFor(p, D.o, { jwt: A.w }), 409);
  assert.equal(has.code, 'ORGANIZATION_HAS_PLAN');
});

test('org pays: a platform admin chooses only among organizations they belong to', async () => {
  orgPays();
  const staff = person('staff', { role: 'platform_admin' });
  const mine = organization(staff, 'StaffOrg');
  const { S } = orgPaysWorld();
  const missing = await assertNoStripe(checkoutFor(staff, 'org-does-not-exist', { jwt: mine.w }), 404);
  assert.deepEqual(await assertNoStripe(checkoutFor(staff, S.o, { jwt: mine.w }), 404), missing, 'act-as reach is not membership');
});

test('org pays: with one organization to buy for there is no list and checkout is as before', async () => {
  orgPays();
  const p = person('Solo'); const A = organization(p, 'Only');
  const s = await summary(p, { jwt: A.w });
  assert.equal(s.body.billing.organizations, null);
  calls.length = 0;
  const r = await checkoutFor(p, undefined, { jwt: A.w });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(lastSession().metadata.org_id, A.o);
  await complete(lastSession());
  assert.equal(orgRow(A.o).plan_id, 'pro');
});

test('org pays: a member who cannot manage the paying current organization must still choose', async () => {
  const { p, A, B, D } = orgPaysWorld();
  const body = await assertNoStripe(checkoutFor(p, undefined, { jwt: D.w }), 400);
  assert.equal(body.code, 'CHOOSE_ORGANIZATION', 'Pat is only an editor in Delta, so its plan is not theirs to change');
  assert.deepEqual(body.organizations.map((o) => o.id), [A.o, B.o]);
});

test('org pays: the owner of the paying current organization still reaches its portal with no choice, and can buy for another', async () => {
  orgPays();
  const p = person('Pat');
  const A = organization(p, 'Alpha');
  const custA = rid('cus');
  db.prepare("UPDATE organizations SET stripe_customer_id = ?, stripe_subscription_id = ?, plan_id = 'pro' WHERE id = ?").run(custA, rid('sub'), A.o);
  const B = organization(person('Bea'), 'Beta'); joinOrg(B.o, p, 'org_admin');
  const C = organization(person('Cy'), 'Gamma'); joinWorkspace(C.w, p, 'workspace_editor');
  const s = await summary(p, { jwt: A.w });
  assert.deepEqual(s.body.billing.organizations.map((o) => o.id), [B.o, C.o], 'the page still offers the others');
  assert.deepEqual(s.body.billing.organizations_with_plan.map((o) => o.id), [A.o]);
  calls.length = 0;
  const portal = await checkoutFor(p, undefined, { jwt: A.w });
  assert.equal(portal.status, 200, JSON.stringify(portal.body));
  assert.equal(portal.body.type, 'portal');
  assert.equal(calls.find((c) => c[0] === 'portal.create')[1].customer, custA, 'Alpha\'s own portal');
  assert.ok(!calls.some((c) => c[0] === 'checkout.create' || c[0] === 'customers.create'));
  calls.length = 0;
  const r = await checkoutFor(p, C.o, { jwt: A.w });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(lastSession().metadata.org_id, C.o);
  // Choosing the paying organization itself is still the 409, not a second subscription.
  assert.equal((await assertNoStripe(checkoutFor(p, A.o, { jwt: A.w }), 409)).code, 'ORGANIZATION_HAS_PLAN');
});

for (const owned of [1, 2]) {
  test(`org pays: platform staff acting-as in a customer organization buy for it, as before (${owned} organization${owned > 1 ? 's' : ''} of their own)`, async () => {
    orgPays();
    const staff = person('staff', { role: 'platform_admin' });
    const own = [];
    for (let i = 0; i < owned; i++) own.push(organization(staff, 'StaffOrg' + i));
    const X = organization(person('Customer'), 'CustomerCo');
    const s = await summary(staff, { ws: X.w });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.billing.organizations, null, 'no choice while acting-as');
    calls.length = 0;
    const r = await checkoutFor(staff, undefined, { ws: X.w });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(lastSession().metadata.org_id, X.o, 'for the organization they are acting in');
    // Naming one of their own still goes through the membership check, and works.
    calls.length = 0;
    const mine = await checkoutFor(staff, own[0].o, { ws: X.w });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(lastSession().metadata.org_id, own[0].o);
  });
}
