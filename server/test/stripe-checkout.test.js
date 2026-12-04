'use strict';

// Stripe checkout session shape. There was no pre-existing Stripe-SDK test/mock in the repo
// (the billing-*.test.js files cover the #146 usage-metering path, not Stripe), so this uses
// the repo's in-process router-mount convention with a minimal `stripe` stub injected via
// require.cache — capturing the exact params passed to checkout.sessions.create.
//
// Guards that the hosted-checkout promo-code field stays enabled: allow_promotion_codes:true
// is the ONLY way to render it for API-created sessions (no dashboard equivalent), so a
// silent removal would quietly break promotion codes with no other signal.

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-stripe-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy'; // makes routes/stripe build the (stubbed) client
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_dummy'; // the webhook route refuses to run without one

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

// --- stub the Stripe SDK: capture checkout.sessions.create params ---
let capturedCheckout = null;
let capturedPortal = null;
let testUser = { id: 'u-test', email: 'u@test.local', name: 'Test',
                 stripe_customer_id: 'cus_test', stripe_subscription_id: null };
const fakeStripeFactory = () => ({
  customers: { create: async () => ({ id: 'cus_test' }) },
  checkout: { sessions: { create: async (params) => { capturedCheckout = params; return { url: 'https://stripe.test/checkout' }; } } },
  billingPortal: { sessions: { create: async (params) => { capturedPortal = params; return { url: 'https://stripe.test/portal' }; } } },
  // Signature verification is Stripe's, not ours — hand the handler the event it would have built.
  webhooks: { constructEvent: (body) => (Buffer.isBuffer(body) || typeof body === 'string' ? JSON.parse(body) : body) },
});
const stripePath = require.resolve('stripe');
require.cache[stripePath] = { id: stripePath, filename: stripePath, loaded: true, exports: fakeStripeFactory };

// --- stub requireAuth so the route runs with a fixed user (no JWT plumbing needed) ---
// The rest of the module stays real: /checkout runs resolveTenancy (#1095), which needs the role
// helpers. This user belongs to no workspace, so it resolves to none and checks out as before.
const realAuth = require('../middleware/auth');
const authPath = require.resolve('../middleware/auth');
require.cache[authPath].exports = {
  ...realAuth,
  // ⚠️ routes/stripe.js destructures requireAuth at require time, so a test cannot swap this
  // function later: it closes over `testUser`, which a test mutates instead.
  requireAuth: (req, _res, next) => { req.user = { ...testUser }; next(); },
};

const { db } = require('../db/database');
// A plan with a Stripe price so the handler reaches checkout.sessions.create.
db.prepare(`INSERT OR REPLACE INTO plans (id, name, display_name, stripe_price_monthly, stripe_price_yearly)
            VALUES ('promo_test', 'promo_test', 'Promo', 'price_test_m', 'price_test_y')`).run();

const stripeRouter = require('../routes/stripe');

let server, base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/stripe', stripeRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

test('POST /checkout passes allow_promotion_codes:true to Stripe', async () => {
  capturedCheckout = null;
  const res = await fetch(`${base}/api/stripe/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan_id: 'promo_test', interval: 'monthly' }),
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.type, 'checkout', 'took the checkout branch, not the portal branch');

  assert.ok(capturedCheckout, 'checkout.sessions.create was called');
  assert.equal(capturedCheckout.allow_promotion_codes, true,
    'allow_promotion_codes:true must be present so the promo-code field renders on hosted checkout');
  // sanity: it is still a subscription checkout for the requested price
  assert.equal(capturedCheckout.mode, 'subscription');
  assert.equal(capturedCheckout.line_items[0].price, 'price_test_m');
});

/*
 * Where Stripe sends a paying customer back. Every assertion here is a bug that actually shipped:
 * the URL had no `/app`, so `/` served the marketing page and the hash was ignored; it pointed at
 * `#/settings`, which never reads `payment=success`; and the query inside the hash only survives
 * because the router matches that route by prefix.
 */
test('checkout returns the customer to the dashboard billing view, not the marketing homepage', async () => {
  capturedCheckout = null;
  const res = await fetch(`${base}/api/stripe/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://signage.example.com' },
    body: JSON.stringify({ plan_id: 'promo_test', interval: 'monthly' }),
  });
  assert.equal(res.status, 200);

  for (const [label, url] of [['success_url', capturedCheckout.success_url], ['cancel_url', capturedCheckout.cancel_url]]) {
    assert.ok(url.startsWith('https://signage.example.com/app#/billing'),
      `${label} must land on the dashboard's billing view on the CALLER's origin, got: ${url}`);
    assert.doesNotMatch(url, /^https:\/\/[^/]+\/#/,
      `${label} must not drop the customer at / — that is the marketing page, which ignores the hash`);
  }
  assert.match(capturedCheckout.success_url, /#\/billing\?payment=success$/);
  assert.match(capturedCheckout.cancel_url, /#\/billing\?payment=cancelled$/);
});

test('the SPA routes the returned URL to billing rather than the default view', () => {
  // The query rides INSIDE the hash, so an exact-equality match would drop it on the floor.
  const appJs = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', '..', 'frontend', 'js', 'app.js'), 'utf8');
  assert.match(appJs, /\} else if \(hash\.startsWith\('#\/billing'\)\) \{/,
    "#/billing must match by prefix or `#/billing?payment=success` falls through to the dashboard");
  const billingJs = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', '..', 'frontend', 'js', 'views', 'billing.js'), 'utf8');
  assert.match(billingJs, /payment=success/,
    'the view we redirect to is the one that reads the flag');
});

test('the billing portal returns to the same place', async () => {
  capturedPortal = null;
  const prev = testUser;
  testUser = { ...prev, stripe_subscription_id: 'sub_existing' };  // an existing subscriber
  try {
    const res = await fetch(`${base}/api/stripe/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://signage.example.com' },
      body: JSON.stringify({ plan_id: 'promo_test', interval: 'monthly' }),
    });
    const body = await res.json();
    assert.equal(body.type, 'portal', 'an existing subscriber is sent to the portal');
    assert.equal(capturedPortal.return_url, 'https://signage.example.com/app#/billing');
  } finally {
    testUser = prev;
  }
});

test('a trailing slash on the base never produces the unroutable //app', async () => {
  // `APP_URL=https://host/` built `https://host//app#/...`, and Express does not serve `//app` —
  // the customer would land on a 404 instead of the dashboard, which is the same class of failure
  // this whole change exists to remove. Sent as an Origin because `appUrl` is bound at module load
  // and cannot be varied from a test; both values go through the same normalisation.
  capturedCheckout = null;
  const res = await fetch(`${base}/api/stripe/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://configured.example.com/' },
    body: JSON.stringify({ plan_id: 'promo_test', interval: 'monthly' }),
  });
  assert.equal(res.status, 200);
  const u = new URL(capturedCheckout.success_url);
  assert.equal(u.pathname, '/app', `got ${u.pathname} — a doubled slash is not routed`);
  assert.equal(u.hash, '#/billing?payment=success');
});

test('with no Origin and no APP_URL the URL is still ABSOLUTE, because Stripe refuses a relative one', async () => {
  // APP_URL is unset in this test process, so this exercises the last-resort branch. Before it
  // existed the value was `/app#/billing?...`, which Stripe rejects outright — a 500 at checkout
  // rather than a wrong landing page.
  capturedCheckout = null;
  const res = await fetch(`${base}/api/stripe/checkout`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan_id: 'promo_test', interval: 'monthly' }),
  });
  assert.equal(res.status, 200);
  assert.equal(process.env.APP_URL, undefined, 'the fallback under test is the request-derived one');
  const u = new URL(capturedCheckout.success_url);   // throws if relative
  assert.match(u.protocol, /^https?:$/);
  assert.equal(u.pathname, '/app');
});

/*
 * The webhook side. Both live subscribers had subscription_ends NULL, for two reasons that each
 * fail silently: a subscription that is created and then simply runs emits `created`, never
 * `updated`; and `current_period_end` moved from the subscription to the ITEM in Stripe's
 * 2025-03+ API, so reading only the subscription level wrote NULL without erroring.
 */
const WEBHOOK_USER = 'u-webhook-test';
db.prepare(`INSERT OR REPLACE INTO users (id, email, password_hash, role, plan_id)
            VALUES (?, 'webhook@test.local', 'x', 'user', 'free')`).run(WEBHOOK_USER);

async function postWebhook(event) {
  return fetch(`${base}/api/stripe/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'stripe-signature': 'sig_test' },
    body: JSON.stringify(event),
  });
}
const subEvent = (type, extra) => ({
  type,
  data: { object: { id: 'sub_test', status: 'active', metadata: { user_id: WEBHOOK_USER, plan_id: 'promo_test' }, ...extra } },
});

test('customer.subscription.created is handled, not only .updated', async () => {
  db.prepare('UPDATE users SET subscription_ends = NULL, plan_id = ? WHERE id = ?').run('free', WEBHOOK_USER);
  const res = await postWebhook(subEvent('customer.subscription.created', {
    items: { data: [{ current_period_end: 1792658673, price: { id: 'price_test_m' } }] },
  }));
  assert.equal(res.status, 200);
  const row = db.prepare('SELECT plan_id, subscription_status, subscription_ends FROM users WHERE id = ?').get(WEBHOOK_USER);
  assert.equal(row.subscription_ends, 1792658673, 'a created subscription must record when the period ends');
  assert.equal(row.subscription_status, 'active');
});

test('current_period_end is read from the item when the subscription level does not carry it', async () => {
  // Stripe 2025-03+ shape: nothing at the subscription level at all.
  db.prepare('UPDATE users SET subscription_ends = NULL WHERE id = ?').run(WEBHOOK_USER);
  await postWebhook(subEvent('customer.subscription.updated', {
    items: { data: [{ current_period_end: 1819216882, price: { id: 'price_test_m' } }] },
  }));
  assert.equal(db.prepare('SELECT subscription_ends FROM users WHERE id = ?').get(WEBHOOK_USER).subscription_ends,
    1819216882, 'item-level period end must be picked up');

  // Older shape, still delivered by an endpoint pinned to an earlier API version.
  db.prepare('UPDATE users SET subscription_ends = NULL WHERE id = ?').run(WEBHOOK_USER);
  await postWebhook(subEvent('customer.subscription.updated', {
    current_period_end: 1700000000,
    items: { data: [{ price: { id: 'price_test_m' } }] },
  }));
  assert.equal(db.prepare('SELECT subscription_ends FROM users WHERE id = ?').get(WEBHOOK_USER).subscription_ends,
    1700000000, 'subscription-level period end must still work');
});

/*
 * The same defect appeared in three unrelated places — Stripe's return URL, the trial emails'
 * "Choose a plan" link, and the mesh deep links — because `/#/thing` LOOKS like a dashboard
 * address. It is not: `/` is the marketing page and the hash never reaches the app. This guard is
 * cheap and catches the fourth one.
 */
test('no server-side link sends anyone to /#/ instead of /app#/', () => {
  const fs2 = require('node:fs'), path2 = require('node:path');
  const roots = ['routes', 'services', 'lib'].map((d) => path2.join(__dirname, '..', d));
  const offenders = [];
  const walk = (dir) => {
    for (const e of fs2.readdirSync(dir, { withFileTypes: true })) {
      const full = path2.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!e.name.endsWith('.js')) continue;
      const src = fs2.readFileSync(full, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*$/gm, '');
      for (const m of src.matchAll(/["'`][^"'`\n]*?(?<!\/app)\/#\/[a-z]/gi)) {
        offenders.push(`${path2.relative(path2.join(__dirname, '..'), full)}: ${m[0].slice(0, 60)}`);
      }
    }
  };
  roots.forEach(walk);
  assert.deepEqual(offenders, [],
    `these link to the marketing page and drop the hash:\n  ${offenders.join('\n  ')}`);
});

/*
 * AI credit packs are granted by the VERIFIED webhook and nothing else — and only once Stripe says
 * the session is paid. A redelivery must not grant twice, and a pack session must never be read as
 * a plan change (it has no subscription, and its metadata names no plan).
 */
test('webhook: a paid ai_credits session grants its pack once; an unpaid one grants nothing', async () => {
  db.prepare("INSERT OR IGNORE INTO organizations (id, name, owner_user_id) VALUES ('org-pack-wh', 'Pack', ?)").run(WEBHOOK_USER);
  const credits = require('../lib/ai-credits');
  const session = (id, payment_status) => ({
    type: 'checkout.session.completed',
    data: { object: { id, mode: 'payment', payment_status,
      metadata: { kind: 'ai_credits', org_id: 'org-pack-wh', pack_id: 'pack_25', user_id: WEBHOOK_USER } } },
  });
  const planBefore = db.prepare('SELECT plan_id FROM users WHERE id = ?').get(WEBHOOK_USER).plan_id;
  for (let i = 0; i < 2; i++) assert.equal((await postWebhook(session('cs_pack_paid', 'paid'))).status, 200);
  assert.equal(credits.balance('org-pack-wh').purchased, 2500, 'granted exactly once across a redelivery');
  await postWebhook(session('cs_pack_unpaid', 'unpaid'));
  assert.equal(credits.balance('org-pack-wh').purchased, 2500, 'an unpaid session grants nothing');
  assert.equal(db.prepare('SELECT plan_id FROM users WHERE id = ?').get(WEBHOOK_USER).plan_id, planBefore,
    'a credit pack must not touch the subscription plan');
});
