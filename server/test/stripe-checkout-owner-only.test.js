'use strict';

/*
 * #1095: WHILE THE PERSON PAYS, only the organization's owner can start a checkout for it.
 *
 * In user-pays mode (app_settings.billing_source unset or 'user') a workspace's plan limits follow
 * the OWNER of its organization. A checkout by anyone else lands on their own user row and covers
 * no organization, so it is refused before Stripe is asked for anything. A person in their own
 * organization, or in no workspace at all, checks out exactly as before; a person who already has a
 * subscription of their own can still reach the portal to change or cancel it. Org-pays mode is
 * not changed (org-payment.test.js holds it; the last test here re-checks the member case).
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

// --- auth double: the caller is whoever the test names in a header.
const realAuth = require('../middleware/auth');
const authPath = require.resolve('../middleware/auth');
let dbRef;
const asHeaderUser = (req, res, next) => {
  const u = dbRef.prepare('SELECT * FROM users WHERE id = ?').get(req.headers['x-test-user'] || '');
  if (!u) return res.status(401).json({ error: 'no test user' });
  req.user = u; next();
};
require.cache[authPath].exports = { ...realAuth, requireAuth: asHeaderUser };

const { db } = require('../db/database');
dbRef = db;
const subs = require('../middleware/subscription');
const orgBilling = require('../lib/org-billing');
const stripeRouter = require('../routes/stripe');

const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
let clock = 5000;

function person(name, fields = {}) {
  const id = rid(name);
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
const post = (p, user, ws, body) => fetch(base + p, { method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-test-user': user, ...(ws ? { 'x-workspace-id': ws } : {}) }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const checkout = (user, ws, plan_id = 'starter') => post('/api/stripe/checkout', user, ws, { plan_id, interval: 'yearly' });
const stripeWasCalled = () => calls.length > 0;

const A = {};
before(async () => {
  for (const [id, max] of [['free', 2], ['starter', 3], ['pro', 5]]) {
    db.prepare(`INSERT INTO plans (id, name, display_name, max_devices, max_storage_mb) VALUES (?, ?, ?, ?, 100)
                ON CONFLICT(id) DO UPDATE SET max_devices = excluded.max_devices`).run(id, id, id, max);
  }
  db.prepare("UPDATE plans SET stripe_price_monthly = 'price_starter_m', stripe_price_yearly = 'price_starter_y' WHERE id = 'starter'").run();
  db.prepare("UPDATE plans SET stripe_price_monthly = 'price_pro_m', stripe_price_yearly = 'price_pro_y' WHERE id = 'pro'").run();

  A.owner = person('Olivia Owner');
  A.org = organization(A.owner, 'Acme');
  A.viewer = person('viewer'); joinWorkspace(A.org.w, A.viewer, 'workspace_viewer');
  A.editor = person('editor'); joinWorkspace(A.org.w, A.editor, 'workspace_editor');
  A.orgAdmin = person('orgadmin'); joinOrg(A.org.o, A.orgAdmin, 'org_admin');
  // Owns an organization of their own AND is a member of Acme.
  A.both = person('both'); A.bothOrg = organization(A.both, 'Own'); joinWorkspace(A.org.w, A.both, 'workspace_editor');
  A.fresh = person('fresh');                      // a brand new account: no workspace at all
  A.staff = person('staff', { role: 'platform_admin' });
  // Paid by mistake from a viewer seat: a subscription on their own row.
  A.payer = person('payer', { plan_id: 'pro', stripe_customer_id: 'cus_payer', stripe_subscription_id: 'sub_payer' });
  joinWorkspace(A.org.w, A.payer, 'workspace_viewer');

  const app = express();
  app.use(express.json());
  app.use('/api/stripe', stripeRouter);
  server = http.createServer(app);
  await new Promise((res) => server.listen(0, res));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  try { orgBilling.switchToPeople(db, { force: true }); } catch { /* */ }
  await new Promise((r) => server.close(r));
});

test('the person pays in this file', () => {
  assert.notEqual(subs.billingSource(), 'org');
});

test('a viewer in someone else\'s organization is refused, before any Stripe customer is made', async () => {
  calls.length = 0;
  const r = await checkout(A.viewer, A.org.w);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.code, 'BILLING_OWNER_ONLY');
  assert.match(r.body.error, /plan comes from its owner/);
  assert.match(r.body.error, /Olivia Owner/, 'names the owner, so the member knows who to ask');
  assert.doesNotMatch(r.body.error, /@/, 'by display name, never by email');
  assert.equal(stripeWasCalled(), false, 'no Stripe customer and no session');
  assert.equal(userRow(A.viewer).stripe_customer_id, null);
});

test('so are an editor and an organization admin who is not the owner', async () => {
  for (const who of [A.editor, A.orgAdmin]) {
    calls.length = 0;
    const r = await checkout(who, A.org.w);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.code, 'BILLING_OWNER_ONLY');
    assert.equal(stripeWasCalled(), false);
  }
});

test('with no workspace header, a member whose only workspace is someone else\'s resolves to it and is refused', async () => {
  calls.length = 0;
  const r = await checkout(A.viewer, null);
  assert.equal(r.status, 403); assert.equal(r.body.code, 'BILLING_OWNER_ONLY');
  assert.equal(stripeWasCalled(), false);
});

test('the owner checks out as before, on their own account', async () => {
  calls.length = 0;
  const r = await checkout(A.owner, A.org.w);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.type, 'checkout');
  const session = calls.find((c) => c[0] === 'checkout.create')[1];
  assert.deepEqual(session.subscription_data.metadata, { user_id: A.owner, plan_id: 'starter' }, 'user-pays metadata is unchanged');
  assert.equal(userRow(A.owner).stripe_customer_id, session.customer);
});

test('someone who owns an organization and is a member of another: allowed in their own, refused in the other', async () => {
  calls.length = 0;
  const own = await checkout(A.both, A.bothOrg.w);
  assert.equal(own.status, 200, JSON.stringify(own.body));
  calls.length = 0;
  const other = await checkout(A.both, A.org.w);
  assert.equal(other.status, 403); assert.equal(other.body.code, 'BILLING_OWNER_ONLY');
  assert.equal(stripeWasCalled(), false);
});

test('a brand new account with no workspace checks out as before, also with a stale or bogus header', async () => {
  for (const ws of [null, 'ws-does-not-exist', A.org.w /* not theirs: discarded by the resolver */]) {
    calls.length = 0;
    const r = await checkout(A.fresh, ws);
    assert.equal(r.status, 200, `${ws}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.type, 'checkout');
  }
});

test('an owner sending a stale header falls back to their own workspace and is not refused', async () => {
  calls.length = 0;
  const r = await checkout(A.owner, 'ws-gone');
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

test('a platform admin with no memberships of their own is not refused (the resolver picks any workspace for them)', async () => {
  calls.length = 0;
  const r = await checkout(A.staff, null);
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

test('someone who already has their own subscription still reaches the portal to change or cancel it', async () => {
  calls.length = 0;
  const viaCheckout = await checkout(A.payer, A.org.w, 'pro');
  assert.equal(viaCheckout.status, 200, JSON.stringify(viaCheckout.body));
  assert.equal(viaCheckout.body.type, 'portal');
  assert.equal(calls.find((c) => c[0] === 'portal.create')[1].customer, 'cus_payer');
  assert.ok(!calls.some((c) => c[0] === 'customers.create' || c[0] === 'checkout.create'));
  calls.length = 0;
  const portal = await post('/api/stripe/portal', A.payer, A.org.w);
  assert.equal(portal.status, 200, JSON.stringify(portal.body));
  assert.equal(calls.find((c) => c[0] === 'portal.create')[1].customer, 'cus_payer');
});

test('an owner with no display name: the message still reads, and still shows no email', async () => {
  const anon = person('x'); db.prepare("UPDATE users SET name = '' WHERE id = ?").run(anon);
  const org = organization(anon, 'Nameless');
  const m = person('m'); joinWorkspace(org.w, m, 'workspace_viewer');
  calls.length = 0;
  const r = await checkout(m, org.w);
  assert.equal(r.status, 403); assert.equal(r.body.code, 'BILLING_OWNER_ONLY');
  assert.match(r.body.error, /Ask its owner to upgrade/);
  assert.doesNotMatch(r.body.error, /@/);
  assert.equal(stripeWasCalled(), false);
});

test('org-pays mode is unchanged: a member may buy a plan for the organization', async () => {
  // The switch refuses while a subscription sits on a person who owns no organization (the very
  // shape #1095 produced), so the mistaken one above is moved off first, as an operator would.
  db.prepare('UPDATE users SET stripe_subscription_id = NULL, stripe_customer_id = NULL, plan_id = ? WHERE id = ?').run('free', A.payer);
  const r0 = orgBilling.switchToOrganizations(db);
  assert.equal(r0.ok, true, JSON.stringify(r0));
  assert.equal(subs.billingSource(), 'org');
  calls.length = 0;
  const r = await checkout(A.editor, A.org.w);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(calls.find((c) => c[0] === 'checkout.create')[1].metadata.org_id, A.org.o);
});
