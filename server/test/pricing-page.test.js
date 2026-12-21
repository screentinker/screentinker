'use strict';

/*
 * The pricing page (/pricing: frontend/pricing.html, script in frontend/js/pricing-page.js).
 *
 * The plan cards and the sale code used to live on the homepage, and these tests came with them from
 * landing-marketing.test.js. They are mostly about what must NOT change, and about the page not
 * contradicting itself.
 *
 * ⚠️ THE FAILURE THIS GUARDS AGAINST IS A PAGE THAT DISAGREES WITH ITSELF ON PRICE. The cards are
 * drawn twice: once on the server from the plans table (the {{cards:visible}} token, lib/plan-copy.js
 * planCards), so search engines and visitors without JavaScript see them, and again by the script
 * from /api/subscription/plans, with the billing toggle and any running sale. Two renderers drift
 * silently, and a visitor who spots two different per-screen prices for the same plan has learned
 * something worse about us than any stale figure would have taught them.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const planCopy = require('../lib/plan-copy');
// The card markup lives in js/cost-calculator.js (renderPlanCards), shared with the server's
// {{pricing:plans}} token; the page's script hands it the plans, the cycle and any sale.
const calc = require('../../frontend/js/cost-calculator.js');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const PAGE = fs.readFileSync(path.join(FRONTEND, 'pricing.html'), 'utf8');
const SCRIPT = fs.readFileSync(path.join(FRONTEND, 'js', 'pricing-page.js'), 'utf8');

// Prod's rows, 2026-09-24. The card markup is generated from these by the page's own code.
const PLANS = [
  { name: 'free',       display_name: 'Free',     max_devices: 1,  max_storage_mb: 500,    price_monthly: 0,    price_yearly: 0,    remote_url: 0, priority_support: 0, active: 1 },
  { name: 'home',       display_name: 'Home',     max_devices: 2,  max_storage_mb: 2048,   price_monthly: 9.99, price_yearly: 99,   remote_url: 0, priority_support: 0, active: 1 },
  { name: 'starter',    display_name: 'Starter',  max_devices: 5,  max_storage_mb: 5120,   price_monthly: 39,   price_yearly: 389,  remote_url: 0, priority_support: 0, active: 1 },
  { name: 'pro',        display_name: 'Pro',      max_devices: 15, max_storage_mb: 20480,  price_monthly: 99,   price_yearly: 989,  remote_url: 1, priority_support: 0, active: 1 },
  { name: 'business',   display_name: 'Business', max_devices: 50, max_storage_mb: 102400, price_monthly: 199,  price_yearly: 1989, remote_url: 1, priority_support: 1, active: 1 },
  { name: 'enterprise', display_name: 'Custom',   max_devices: -1, max_storage_mb: -1,     price_monthly: 0,    price_yearly: 0,    remote_url: 1, priority_support: 1, active: 1 },
];
// The same rows as the server reads them (id -> row, with the admin's sort order), for plan-copy.
const PLAN_MAP = Object.fromEntries(PLANS.map((p, i) => [p.name, { ...p, id: p.name, sort_order: i }]));

/* Run the page's OWN renderer. Reading the source for strings would pass while the page rendered
 * something else, and the whole point is the numbers a visitor sees.
 *
 * Returns the grid, the quote card's title, plus a `click` handle on the billing toggle, so a test
 * can flip the cycle the way a visitor does rather than re-implementing what the button is supposed
 * to do. */
function render(plans) {
  const body = SCRIPT.match(
    /fetch\('\/api\/subscription\/plans'\)\.then\(r => r\.json\(\)\)\.then\(plans => \{([\s\S]*?)\n    \}\)/
  );
  assert.ok(body, 'could not find the pricing-grid renderer in js/pricing-page.js');

  const listeners = {};
  const button = (id) => ({
    id, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    addEventListener(_e, fn) { listeners[id] = fn; },
    classList: { remove() {}, add() {} },
  });
  // The quote card's heading as pricing.html writes it; the script may only rename it.
  const quoteH3 = { textContent: (PAGE.match(/<div class="price-card quote-card">\s*<h3>([^<]*)<\/h3>/) || [])[1] };
  const els = {
    pricingGrid: { innerHTML: '' },
    pricingTail: { querySelector: (sel) => (sel === '.quote-card h3' ? quoteH3 : null) },
    cycleMonthly: button('cycleMonthly'),
    cycleAnnual: button('cycleAnnual'),
  };
  // The page loads js/cost-calculator.js before this script; give the renderer the same module.
  globalThis.window = Object.assign(globalThis.window || {}, { STCostCalc: calc });
  // eslint-disable-next-line no-new-func
  new Function('plans', 'document', body[1])(plans, { getElementById: (id) => els[id] || null });
  return {
    get grid() { return els.pricingGrid.innerHTML; },
    quoteTitle: () => quoteH3.textContent,
    pressed: () => ({
      monthly: els.cycleMonthly.getAttribute('aria-pressed'),
      annual: els.cycleAnnual.getAttribute('aria-pressed'),
    }),
    click: (which) => { listeners['cycle' + which](); return els.pricingGrid.innerHTML; },
  };
}

const cardsOf = (html) => html.split('<div class="price-card').slice(1);
const priceOf = (card) => textOf((card.match(/class="price">(.*?)<\/div>/) || [])[1] || '');
const perScreenOf = (card) => textOf((card.match(/class="per-screen">(.*?)<\/div>/) || [])[1] || '');
const textOf = (s) => s.replace(/<[^>]+>/g, '');
// The grid as the server sends it, tokens filled from the same rows (what a visitor without JavaScript sees).
function servedGrid() {
  const filled = planCopy.fill(PAGE, PLAN_MAP);
  return filled.slice(filled.indexOf('id="pricingGrid"'), filled.indexOf('id="pricingTail"'));
}
const named = (cards, name) => cards.find((c) => new RegExp(`<h3>${name}</h3>`).test(c));

test('the headline price on every card follows the page\'s billing control, which starts on ANNUAL', () => {
  // ⚠️ CHANGED ON PURPOSE (2026-12-21). This used to pin the MONTHLY figure as the first price a
  // visitor reads. The owner's four-way pricing brief sets the page's defaults to 22 screens, SAML
  // single sign-on and ANNUAL billing, and the plan cards follow that one Monthly / Annual control:
  // two controls showing two cycles would be the page disagreeing with itself. Monthly stays one
  // click away (the next test).
  const prices = cardsOf(render(PLANS).grid).map(priceOf);
  // The quote card is not in the grid: it is the static card in the tail band beside the self-host panel.
  assert.deepEqual(prices, PLANS.filter((p) => p.name !== 'enterprise')
    .map((p) => (p.price_monthly > 0 ? `$${p.price_yearly.toLocaleString('en-US')}/year` : 'Free')));
  // And the server-drawn cards, which is what a visitor sees before the script runs (or without it),
  // lead with the same figures. A page that changes its prices as it loads is disagreeing with itself.
  assert.deepEqual(cardsOf(servedGrid()).map(priceOf), prices);
});

test('the per-screen figure is computed, and agrees everywhere the page states it', () => {
  const cards = cardsOf(render(PLANS).grid);
  const cardFigure = perScreenOf(named(cards, 'Business')).match(/\$([0-9.]+)/)[1];
  // $1,989 / 50 devices / 12 months.
  assert.equal(cardFigure, (1989 / 50 / 12).toFixed(2));

  // The hand-written comparison table this used to be checked against is gone; the figure is now
  // stated by the server-drawn card and by the per_screen token as well. Those living in different
  // places is exactly how they drift, so all three must say the same number.
  const served = perScreenOf(named(cardsOf(servedGrid()), 'Business')).match(/\$([0-9.]+)/)[1];
  assert.equal(served, cardFigure, `the server card says $${served} per screen, the script says $${cardFigure}`);
  assert.equal(planCopy.resolve('plan', 'business.per_screen', PLAN_MAP), `$${cardFigure}`);
});

test('no per-screen figure where dividing would mislead', () => {
  const out = render(PLANS);
  assert.ok(!/per-screen/.test(named(cardsOf(out.grid), 'Free')), 'Free must not claim a per-screen price');
  assert.ok(!named(cardsOf(out.grid), 'Custom'), 'the quote-only plan is not a grid card');
  const quote = PAGE.slice(PAGE.indexOf('<div class="price-card quote-card">'), PAGE.indexOf('<div class="selfhost-card">'));
  assert.ok(quote.length > 0, 'the quote card is in the tail band');
  assert.ok(!/per-screen/.test(quote), 'a quote-only plan has no per-screen price to claim');
});

test('"Most Popular" is on a named plan, not a positional index', () => {
  // It was `i === 2`, correct when there were four plans. Two were added, index 2 became Starter, and
  // the badge moved off Pro with nothing to notice it.
  assert.match(SCRIPT, /const FEATURED_PLAN = '[a-z]+';/);
  assert.ok(!/price-card \$\{i === \d/.test(SCRIPT), 'the featured card must not be chosen by index');
  // The badge text itself is drawn by CSS on the featured card.
  assert.match(PAGE, /\.price-card\.featured::before \{ content: 'Most popular'/i);

  const cards = cardsOf(render(PLANS).grid);
  const featured = cards.filter((c) => c.startsWith(' featured'));
  assert.equal(featured.length, 1, 'exactly one card carries the badge');
  // And it is on the plan that was chosen, not wherever the list happens to put it. Pinned because
  // the last time this moved, it moved by itself.
  assert.match(featured[0], /<h3>Pro<\/h3>/, 'the badge belongs on Pro');
});

test('the billing control switches the headline and starts on annual', () => {
  const out = render(PLANS);
  // Annual by default (the owner's four-way brief; see the first test).
  assert.deepEqual(out.pressed(), { monthly: 'false', annual: 'true' });
  // The page's own markup agrees, so the control does not flicker from one state to the other on load.
  assert.match(PAGE, /id="cycleMonthly" aria-pressed="false"/);
  assert.match(PAGE, /id="cycleAnnual" aria-pressed="true"/);
  const pro = named(cardsOf(out.grid), 'Pro');
  assert.equal(priceOf(pro), '$989/year', 'the annual view leads with the yearly price');
  assert.match(pro, /\$99\/month billed monthly/, 'and names the monthly alternative');

  assert.equal(priceOf(named(cardsOf(out.click('Monthly')), 'Pro')), '$99/mo');
  assert.deepEqual(out.pressed(), { monthly: 'true', annual: 'false' });
  // And back, because a toggle that only goes one way is a trap.
  assert.equal(priceOf(named(cardsOf(out.click('Annual')), 'Pro')), '$989/year');
  assert.deepEqual(out.pressed(), { monthly: 'false', annual: 'true' });
});

test('the calculator drives the cards: its billing and the plan that fits its screens', () => {
  const plans = PLANS.map((p) => ({ ...p, id: p.name }));
  globalThis.window = {};
  try {
    const out = render(plans);
    assert.equal(typeof globalThis.window.__stPricingSetCycle, 'function');
    globalThis.window.__stPricingSetCycle('monthly', 'pro');
    const pro = named(cardsOf(out.grid), 'Pro');
    assert.equal(priceOf(pro), '$99/mo');
    assert.match(pro, /class="fit-mark"/, 'the fitted plan is marked');
    assert.ok(!/data-try=/.test(pro), 'and has no "try" button of its own');
    assert.match(named(cardsOf(out.grid), 'Business'), /data-try="50"/, 'other plans offer their capacity');
    assert.ok(cardsOf(out.grid).every((c) => /href="\/app#\/login"/.test(c)), 'every card keeps a real signup link');
  } finally {
    delete globalThis.window;
  }
});

test('the per-screen figure does not move when the cycle does', () => {
  // It is derived from the ANNUAL price in both views: the plan costs that over a year either way, and
  // a number that jumped on a toggle click would read as one of the two being wrong.
  const out = render(PLANS);
  const ps = (html) => perScreenOf(named(cardsOf(html), 'Pro'));
  const before = ps(out.grid);
  assert.match(before, /\$5\.49 per screen/);
  assert.equal(ps(out.click('Monthly')), before);
});

test('prices in the cards carry thousands separators', () => {
  // "$1989/year" beside "$1,989" elsewhere is the page disagreeing with itself in a way a reader
  // notices before they notice anything else.
  // Compare the RENDERED TEXT: the unit sits in a <span>, so "$1,989/year" never appears as a literal
  // in the markup. Measuring the markup instead is how a passing test can describe a page nobody sees.
  const prices = cardsOf(render(PLANS).click('Annual')).map(priceOf);
  assert.ok(prices.includes('$1,989/year'), `expected a separated price, got ${prices.join(', ')}`);
  assert.ok(!prices.some((p) => /\$\d{4,}/.test(p)), 'no unseparated four-digit price');
});

test('the tail band holds the quote card and the self-host answer, with both routes out', () => {
  const tail = PAGE.slice(PAGE.indexOf('id="pricingTail"'), PAGE.indexOf('</section>', PAGE.indexOf('id="pricingTail"')));
  assert.match(tail, /class="price-card quote-card"/);
  assert.match(tail, /data-contact="open"/, 'the enterprise contact route');
  assert.match(tail, /run it yourself, free/i);
  assert.match(tail, /href="\/guides\/self-hosted-digital-signage\.html"/);
  assert.ok(fs.existsSync(path.join(FRONTEND, 'guides', 'self-hosted-digital-signage.html')));
  assert.match(tail, /href="\/download\/?"/, 'the downloads page, which is where self-hosting starts');
  // And the title follows the plans row (pricing-grid-quote-plan.test.js covers the edge cases).
  assert.equal(render(PLANS).quoteTitle(), 'Custom');
});

/* ─────────────── sales (lib/promotions.js): the page shows what checkout charges ─────────────── */

test('a running sale strikes through the covered plans only, in the covered cycle only', () => {
  const plans = PLANS.map((p) => ({ ...p, id: p.name }));
  globalThis.window = { __stSale: { headline: 'Launch sale', percent_off: 30, cycles: 'yearly', duration: 'once', plan_ids: ['pro'], ends_at: null } };
  try {
    const out = render(plans);
    // Monthly view: the sale is yearly-only, so nothing is discounted.
    assert.ok(!/class="off"/.test(out.click('Monthly')), 'no sale badge on the monthly view of a yearly sale');
    const annual = out.click('Annual');
    const proA = named(cardsOf(annual), 'Pro');
    assert.match(proA, /class="off">&minus;30%/);
    assert.equal(priceOf(proA), '$989$692.30/year', 'was + now, to the cent');
    assert.match(proA, /Sale price for your first year/);
    assert.ok(!/class="off"/.test(named(cardsOf(annual), 'Starter')), 'a plan outside the sale is full price');
  } finally {
    delete globalThis.window;
  }
});

test('the sale arrives through a hook, so it can land after the plans have rendered, and leave again', () => {
  const plans = PLANS.map((p) => ({ ...p, id: p.name }));
  globalThis.window = {};
  try {
    const out = render(plans);
    assert.ok(!/class="off"/.test(out.grid));
    assert.equal(typeof globalThis.window.__stPricingSetSale, 'function');
    globalThis.window.__stPricingSetSale({ headline: 'x', percent_off: 10, cycles: 'both', duration: 'forever', plan_ids: [], ends_at: null });
    const onSale = out.click('Annual');
    assert.equal((onSale.match(/class="off"/g) || []).length, 4, 'every paid plan when plan_ids is empty');
    assert.match(onSale, /for as long as you subscribe/);
    globalThis.window.__stPricingSetSale(null); // the countdown hit zero
    assert.ok(!/class="off"/.test(out.click('Monthly')), 'an ended sale leaves no trace');
  } finally {
    delete globalThis.window;
  }
});

test('the banner countdown runs on the server clock and ends the sale at zero', () => {
  assert.match(SCRIPT, /fetch\('\/api\/subscription\/promotion'\)/);
  assert.match(SCRIPT, /promo\.server_now \* 1000 - Date\.now\(\)/, 'skew-corrected against the server clock');
  assert.match(SCRIPT, /window\.__stPricingSetSale\(null\)/, 'prices revert when the countdown ends');
  // The banner the script fills is on the page, hidden until a sale is running.
  assert.match(PAGE, /<a class="sale-bar" id="saleBar" [^>]*hidden>/);
  for (const id of ['saleTag', 'saleHead', 'saleClock']) assert.match(PAGE, new RegExp(`id="${id}"`));
});

test('every trial length on the pricing page is the one the server grants', () => {
  // The trial is the primary call to action, so the number in it must be the real one. It comes from
  // lib/trial-days.js (what middleware/subscription.js grants), not from whoever last edited the copy.
  const days = require('../lib/trial-days').TRIAL_DAYS;
  const claims = [...PAGE.matchAll(/(\d+)-day|(\d+) days of/g)].map((m) => Number(m[1] || m[2]));
  assert.ok(claims.length >= 2, 'the page states the trial length');
  for (const n of claims) assert.equal(n, days, `the pricing page says ${n} days, the server grants ${days}`);
});
