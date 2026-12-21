'use strict';
/*
 * The pricing page's four-way comparison (frontend/pricing.html, js/cost-calculator.js computeFourWay
 * and its renderers, lib/plan-copy.js {{pricing:...}} tokens): the same screens priced as Yodeck™,
 * OptiSigns™, ScreenTinker™ Cloud and ScreenTinker™ Self-hosted.
 *
 * ⚠️ ScreenTinker's side is computed from the FIXTURE PLAN ROWS below (what production's
 * GET /api/subscription/plans returns), never typed: a plan edit must move every figure. Competitor
 * figures come from frontend/data/competitor-pricing.json. The only literal money is the owner's
 * confirmed 22-screen comparison, pinned once.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const calc = require('../../frontend/js/cost-calculator.js');
const planCopy = require('../lib/plan-copy');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const PAGE = fs.readFileSync(path.join(FRONTEND, 'pricing.html'), 'utf8');
const COMP = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'data', 'competitor-pricing.json'), 'utf8'));
const MATRIX = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'data', 'feature-matrix.json'), 'utf8'));
const TODAY = COMP.reviewed;

const PROD_ROWS = Object.freeze([
  { id: 'free', name: 'free', display_name: 'Free', max_devices: 1, max_storage_mb: 500, price_monthly: 0, price_yearly: 0, remote_control: 1, remote_url: 0, priority_support: 0, active: 1, sort_order: 0 },
  { id: 'home', name: 'home', display_name: 'Home', max_devices: 2, max_storage_mb: 2048, price_monthly: 9.99, price_yearly: 99, remote_control: 1, remote_url: 0, priority_support: 0, active: 1, sort_order: 1 },
  { id: 'starter', name: 'starter', display_name: 'Starter', max_devices: 8, max_storage_mb: 5120, price_monthly: 39, price_yearly: 389, remote_control: 1, remote_url: 0, priority_support: 0, active: 1, sort_order: 2 },
  { id: 'pro', name: 'pro', display_name: 'Pro', max_devices: 22, max_storage_mb: 20480, price_monthly: 99, price_yearly: 989, remote_control: 1, remote_url: 1, priority_support: 0, active: 1, sort_order: 3 },
  { id: 'business', name: 'business', display_name: 'Business', max_devices: 50, max_storage_mb: 102400, price_monthly: 199, price_yearly: 1989, remote_control: 1, remote_url: 1, priority_support: 1, active: 1, sort_order: 4 },
  { id: 'enterprise', name: 'enterprise', display_name: 'Custom', max_devices: -1, max_storage_mb: -1, price_monthly: 0, price_yearly: 0, remote_control: 1, remote_url: 1, priority_support: 1, active: 1, sort_order: 5 },
].map(Object.freeze));
const cents = (d) => Math.round(d * 100);
const data = (rows = PROD_ROWS, comp = COMP) => ({ plans: calc.normalisePlans(rows), matrix: calc.normaliseMatrix(MATRIX), competitors: calc.normaliseCompetitors(comp) });
const D = data();
const state = (over = {}) => ({ ...calc.fourWayDefaults(), ...over });
const run = (over = {}, d = D) => calc.computeFourWay(state(over), d, TODAY);
const opt = (res, key) => res.options.find((o) => o.key === key);
const priced = PROD_ROWS.filter((r) => r.name !== 'enterprise');

/* Independent reference: the cheapest fixture row (on the billing) that fits n screens and mb of storage. */
function refCloud(n, billing = 'annual', mb = null) {
  const price = (r) => (billing === 'annual' && r.price_yearly > 0 ? r.price_yearly : r.price_monthly * 12);
  return priced.filter((r) => r.max_devices >= n && (mb == null || r.max_storage_mb >= mb))
    .sort((a, b) => price(a) - price(b) || a.max_devices - b.max_devices)[0] || null;
}
/* Independent reference for a competitor, read straight from the JSON. */
function refRival(id, n, sso, billing) {
  const p = COMP.providers.find((x) => x.id === id);
  const rate = (pl) => (billing === 'annual' ? pl.annual_per_screen_month_cents : pl.monthly_per_screen_cents);
  const ok = p.plans.filter((pl) => !pl.quote_only && Number.isInteger(rate(pl)) && (pl.max_screens == null || n <= pl.max_screens)
    && (!sso || pl.features.sso_saml === 'included') && !(billing === 'monthly' && pl.billing && pl.billing.monthly_option === false));
  const cost = (pl) => rate(pl) * Math.max(n, pl.min_screens || 1);
  return ok.sort((a, b) => cost(a) - cost(b))[0] || null;
}

test('the defaults: 22 screens, SAML single sign-on, annual billing', () => {
  assert.deepEqual(calc.fourWayDefaults(), {
    screens: 22, sso: true, billing: 'annual', storageGb: null, switchingCents: 0,
    quotes: { yodeck: null, optisigns: null }, addons: { yodeck: 0, optisigns: 0 }, credits: { yodeck: 0, optisigns: 0 },
    serverCents: null, hours: null, hourlyCents: null, growth: 0, years: 3,
  });
  // Reset puts the form back to exactly this: the screen count, the switch, Annual, and every other field blank.
  const afterReset = calc.readFourWay({ screens: '22', sso: true, billing: 'annual', growth: '0', years: '3', storageGb: '', switching: '', server: '', hours: '', rate: '',
    quote_yodeck: '', addons_yodeck: '', credit_yodeck: '', quote_optisigns: '', addons_optisigns: '', credit_optisigns: '' });
  assert.deepEqual(afterReset.state, calc.fourWayDefaults());
  assert.ok(Object.values(afterReset.messages).every((m) => !m), 'no warnings on the defaults');
});

test('the 22-screen comparison, annual and monthly, from the fixture rows', () => {
  const pro = refCloud(22);
  for (const billing of ['annual', 'monthly']) {
    const r = run({ billing });
    const cloud = opt(r, 'cloud');
    assert.equal(cloud.planLabel, pro.display_name);
    assert.equal(cloud.periodCents, billing === 'annual' ? cents(pro.price_yearly) : cents(pro.price_monthly), 'annual uses price_yearly as published');
    for (const id of ['yodeck', 'optisigns']) {
      const o = opt(r, id);
      const ref = refRival(id, 22, true, billing);
      assert.equal(o.plan.id, ref.id, `${id} ${billing}`);
      const want = (billing === 'annual' ? ref.annual_per_screen_month_cents * 12 : ref.monthly_per_screen_cents) * Math.max(22, ref.min_screens);
      assert.equal(o.periodCents, want);
      assert.equal(o.vsCloud.cents, want - cloud.periodCents, 'existing minus Cloud');
      assert.equal(o.perScreenCents, Math.round((billing === 'annual' ? want / 12 : want) / 22));
    }
  }
  // ⚠️ The owner's confirmed figures for this fixture (Yodeck Enterprise, OptiSigns Pro Plus).
  const a = run();
  assert.deepEqual(['yodeck', 'optisigns', 'cloud', 'self'].map((k) => opt(a, k).periodCents), [422400, 356400, 98900, 150000]);
  assert.deepEqual([opt(a, 'yodeck').vsCloud.cents, opt(a, 'yodeck').vsCloud.percent, opt(a, 'optisigns').vsCloud.cents, opt(a, 'optisigns').vsCloud.percent], [323500, 76.6, 257500, 72.3]);
  assert.deepEqual([opt(a, 'yodeck').perScreenCents, opt(a, 'optisigns').perScreenCents, opt(a, 'cloud').perScreenCents], [1600, 1350, 375]);
  const m = run({ billing: 'monthly' });
  assert.deepEqual(['yodeck', 'optisigns', 'cloud'].map((k) => opt(m, k).periodCents), [35200, 33000, 9900]);
  assert.deepEqual([opt(m, 'yodeck').vsCloud.cents, opt(m, 'yodeck').vsCloud.percent, opt(m, 'optisigns').vsCloud.cents, opt(m, 'optisigns').vsCloud.percent], [25300, 71.9, 23100, 70]);
  // Yodeck's monthly tab price conflicts with its billing doc: never a certain saving.
  assert.equal(opt(m, 'yodeck').vsCloud.certain, false);
  assert.match(opt(m, 'yodeck').terms, /may be higher at checkout/);
  assert.match(calc.renderFourWayCards(m).s, /against a monthly price that may be higher at checkout/);
  assert.equal(opt(a, 'yodeck').vsCloud.certain, true, 'the annual rate is confirmed');
});

test('screen counts around every real tier, with and without single sign-on, both billing modes', () => {
  const counts = [1, 2, 3, 8, 9, 22, 23, 50, 51, 100, 101, 250, 1000];
  for (const billing of ['annual', 'monthly']) for (const sso of [true, false]) for (const n of counts) {
    const r = run({ screens: n, sso, billing });
    const cloud = opt(r, 'cloud');
    const ref = refCloud(n, billing);
    if (!ref) {
      assert.equal(cloud.status, 'quote', `${n}: past the largest plan`);
      assert.equal(cloud.periodCents, null);
      assert.ok(r.options.every((o) => o.vsCloud == null), 'no saving depends on a quote');
      assert.equal(cloud.barPercent, null);
      assert.equal(cloud.lowest, false, 'a quote is never ranked');
    } else {
      assert.equal(cloud.plan.id, ref.id, `${n} ${billing} sso=${sso}: SSO never forces a bigger plan`);
    }
    for (const id of ['yodeck', 'optisigns']) {
      const o = opt(r, id);
      const want = refRival(id, n, sso, billing);
      if (!want) { assert.notEqual(o.status, 'priced', `${id} ${n}`); continue; }
      assert.equal(o.plan.id, want.id, `${id} ${n} ${billing} sso=${sso}`);
      assert.equal(o.billed, Math.max(n, want.min_screens || 1), 'plan minimums are billed');
      if (sso) assert.equal(want.features.sso_saml, 'included', 'only verified SAML counts');
    }
    // One shared, zero-based scale: the dearest known option is the full bar.
    const known = r.options.filter((o) => Number.isInteger(o.periodCents));
    const max = Math.max(...known.map((o) => o.periodCents));
    for (const o of known) assert.equal(o.barPercent, max > 0 ? Math.round((o.periodCents / max) * 1000) / 10 : 0);
  }
});

test('free tiers count when they fit, and plan minimums are billed', () => {
  const one = run({ screens: 1, sso: false });
  assert.equal(opt(one, 'yodeck').planLabel, 'Free tier');
  assert.equal(opt(one, 'optisigns').planLabel, 'Free tier');
  assert.equal(opt(one, 'yodeck').periodCents, 0);
  // Cloud costs more than a $0 tier: said plainly, with the percentage explicitly undefined.
  const v = opt(one, 'yodeck').vsCloud;
  assert.equal(v.cents, 0 - opt(one, 'cloud').periodCents);
  if (v.cents < 0) assert.equal(v.percentNote, 'not defined (current cost is $0)');
  if (v.cents === 0) assert.match(calc.renderFourWayCards(one).s, /Same as Cloud/);
  const optiFree = COMP.providers.find((p) => p.id === 'optisigns').plans.find((p) => p.monthly_per_screen_cents === 0);
  assert.equal(opt(run({ screens: optiFree.max_screens, sso: false }), 'optisigns').planLabel, 'Free tier');
  assert.notEqual(opt(run({ screens: optiFree.max_screens + 1, sso: false }), 'optisigns').planLabel, 'Free tier');
  // Yodeck's paid plans bill at least two screens: one active screen with SSO is billed as two.
  const y = opt(run({ screens: 1 }), 'yodeck');
  const min = refRival('yodeck', 1, true, 'annual').min_screens;
  assert.equal(y.billed, Math.max(1, min));
  if (min > 1) assert.match(y.terms, new RegExp(`${min} screens billed for 1 active`));
  // OptiSigns Enterprise's 25-screen minimum never sneaks in as the SSO plan.
  assert.notEqual(opt(run({ screens: 22 }), 'optisigns').plan.id, 'optisigns-enterprise');
});

test('storage boundaries: each plan\'s max_storage_mb fits, one megabyte over does not', () => {
  for (const r of priced) {
    const gb = r.max_storage_mb / 1024;
    const at = opt(run({ screens: 1, sso: false, storageGb: gb }), 'cloud');
    assert.equal(at.plan.id, refCloud(1, 'annual', r.max_storage_mb).id, `${r.id} at its storage`);
    const over = opt(run({ screens: 1, sso: false, storageGb: (r.max_storage_mb + 1) / 1024 }), 'cloud');
    const next = refCloud(1, 'annual', r.max_storage_mb + 1);
    if (next) assert.equal(over.plan.id, next.id, `${r.id} one MB over`);
    else assert.equal(over.status, 'quote', 'more storage than any plan is a quote');
  }
  // Storage filters ScreenTinker plans only.
  const big = run({ storageGb: 50 });
  assert.equal(opt(big, 'yodeck').periodCents, opt(run(), 'yodeck').periodCents);
});

test('quotes, add-ons, credits and switching costs: recurring and first-year cash are separate', () => {
  const r = run({ quotes: { yodeck: 30000, optisigns: null }, addons: { yodeck: 0, optisigns: 2500 }, credits: { yodeck: 0, optisigns: 10000 }, switchingCents: 40000 });
  const y = opt(r, 'yodeck');
  assert.equal(y.planLabel, 'Your quote');
  assert.equal(y.periodCents, 30000 * 12);
  const o = opt(r, 'optisigns');
  assert.equal(o.periodCents, opt(run(), 'optisigns').periodCents + 2500 * 12, 'add-ons are recurring');
  assert.equal(o.firstYearCents, o.periodCents - 10000, 'a credit is first-year cash only');
  assert.equal(opt(r, 'cloud').firstYearCents, opt(r, 'cloud').periodCents + 40000);
  assert.equal(opt(r, 'self').firstYearCents, opt(r, 'self').periodCents + 40000, 'switching applies to either ScreenTinker option');
  assert.equal(opt(r, 'cloud').periodCents, opt(run(), 'cloud').periodCents, 'and never to the recurring figure');
  // 0 is a valid quote; a quote equal to Cloud is a tie.
  const zero = run({ quotes: { yodeck: 0, optisigns: null } });
  assert.equal(opt(zero, 'yodeck').periodCents, 0);
  assert.equal(opt(zero, 'yodeck').vsCloud.direction, 'costs more');
  assert.match(calc.renderFourWayCards(zero).s, /Cloud costs \$[\d,]+ more than Yodeck/);
  // A tie: a monthly quote equal to Cloud's monthly price, on monthly billing.
  const tie = run({ billing: 'monthly', quotes: { yodeck: opt(run({ billing: 'monthly' }), 'cloud').periodCents, optisigns: null } });
  assert.match(calc.renderFourWayCards(tie).s, /Same as Cloud/);
});

test('zero, blank, negative and nonsense inputs: a visible message, clamped, never NaN', () => {
  const { state: s, messages: m } = calc.readFourWay({ screens: 'abc', storageGb: '-5', switching: '1e9', server: 'x', hours: '-1', rate: '', growth: '-3', years: '7', quote_yodeck: 'cheap', addons_optisigns: '-2', credit_optisigns: '' });
  assert.equal(s.screens, 1);
  assert.match(m.screens, /Showing 1 screen/);
  assert.equal(s.storageGb, 0);
  assert.match(m.storageGb, /below 0/);
  assert.equal(s.switchingCents, 0);
  assert.match(m.switching, /not a number/);
  assert.equal(s.serverCents, null);
  assert.match(m.server, /suggested figure is used/);
  assert.equal(s.hours, 0);
  assert.equal(s.growth, 0);
  assert.equal(s.years, 3);
  assert.equal(s.quotes.yodeck, null);
  assert.match(m.quote_yodeck, /list price is used/);
  assert.equal(s.addons.optisigns, 0);
  const r = calc.computeFourWay(s, D, TODAY);
  for (const o of r.options) for (const k of ['periodCents', 'monthlyEqCents', 'perScreenCents', 'firstYearCents', 'barPercent']) {
    assert.ok(o[k] === null || Number.isFinite(o[k]), `${o.key}.${k} is ${o[k]}`);
  }
  assert.doesNotMatch(calc.renderFourWayCards(r).s + r.summary, /NaN|undefined|Infinity/);
  // Huge counts are capped, not broken.
  assert.equal(calc.readFourWay({ screens: '99999999' }).state.screens, calc.LIMITS.screens.max);
  // Zero admin hours is allowed; the server still costs something by default.
  assert.ok(opt(run({ hours: 0 }), 'self').periodCents > 0, 'self-hosting is never free by default');
});

test('forecast: tiers recomputed each year, quote years unknown from then on, one-time items in year 1 only', () => {
  const pro = refCloud(22);
  const fc = calc.forecastFourWay(state({ growth: 15, years: 5, switchingCents: 50000, credits: { yodeck: 0, optisigns: 7000 } }), D);
  assert.deepEqual(fc.rows.map((r) => r.screens), [22, 37, 52, 67, 82]);
  assert.equal(fc.rows[0].plans[2], pro.display_name);
  assert.equal(fc.rows[1].plans[2], refCloud(37).display_name, 'a real tier step');
  assert.equal(fc.rows[0].costs[2], cents(pro.price_yearly) + 50000, 'switching in year 1');
  assert.equal(fc.rows[1].costs[2], cents(refCloud(37).price_yearly), 'and not again');
  assert.equal(fc.rows[0].costs[1], opt(run(), 'optisigns').periodCents - 7000, 'a credit in year 1');
  assert.equal(fc.rows[1].costs[1], opt(run({ screens: 37 }), 'optisigns').periodCents);
  const quoteYear = fc.rows.findIndex((r) => !refCloud(r.screens));
  assert.ok(quoteYear > 0);
  for (let i = quoteYear; i < fc.rows.length; i++) {
    assert.equal(fc.rows[i].costs[2], null, `year ${i + 1} needs a quote`);
    assert.equal(fc.rows[i].totals[2], null, 'and the running total is unknown from then on');
  }
  assert.equal(fc.totals[2], null);
  assert.ok(Number.isInteger(fc.totals[0]), 'other columns carry on');
  // Quotes stay flat as the fleet grows.
  const flat = calc.forecastFourWay(state({ growth: 10, years: 3, quotes: { yodeck: 20000, optisigns: null } }), D);
  assert.deepEqual(flat.rows.map((r) => r.costs[0]), [240000, 240000, 240000]);
  assert.match(calc.renderForecast(fc).s, /Unknown/);
});

test('a plan edit moves every figure: Pro dearer, Pro bigger', () => {
  const dearer = data(PROD_ROWS.map((r) => (r.id === 'pro' ? { ...r, price_yearly: 1500 } : r)));
  assert.equal(opt(run({}, dearer), 'cloud').periodCents, 150000);
  const bigger = data(PROD_ROWS.map((r) => (r.id === 'pro' ? { ...r, max_devices: 30 } : r)));
  assert.equal(opt(run({ screens: 25 }, bigger), 'cloud').planLabel, 'Pro');
  assert.equal(opt(run({ screens: 25 }), 'cloud').planLabel, refCloud(25).display_name);
});

test('volume breaks in the data set the rate for every billed screen', () => {
  const comp = { reviewed: TODAY, stale_after_days: 90, providers: [{ id: 'yodeck', name: 'Yodeck', plans: [{ id: 'v', name: 'V', monthly_per_screen_cents: 1000, annual_per_screen_month_cents: 900,
    min_screens: 1, features: { sso_saml: 'included' }, volume_breaks: [{ min_screens: 10, monthly_per_screen_cents: 800, annual_per_screen_month_cents: 700 }] }] }] };
  const d = data(PROD_ROWS, comp);
  assert.equal(opt(run({ screens: 9 }, d), 'yodeck').periodCents, 900 * 12 * 9);
  assert.equal(opt(run({ screens: 10 }, d), 'yodeck').periodCents, 700 * 12 * 10);
  assert.equal(opt(run({ screens: 10 }, d), 'optisigns').status, 'unavailable', 'no data is unavailable, never free');
});

test('the export: CSV of what is shown, guarded against formulas, with sources and the notice', () => {
  const s = state({ growth: 5, years: 3 });
  const res = calc.computeFourWay(s, D, TODAY);
  const fc = calc.forecastFourWay(s, D);
  const rows = calc.fourWayRows(res, fc, D, TODAY);
  const csv = calc.toCsv(rows);
  for (const want of ['Scenario,Screens,22', 'SAML single sign-on required,yes', 'Billing,annual', 'Yodeck™,Plan,Enterprise', 'OptiSigns™,Plan,Pro Plus',
    'ScreenTinker™ Cloud,Per year (USD),989.00', 'Cloud difference (USD),3235.00,Cloud costs less,76.6%', 'Forecast,Year 1', 'Forecast,Total',
    'Sources,Yodeck™,https://www.yodeck.com/pricing/', `reviewed ${TODAY}`, 'Assumptions']) {
    assert.ok(csv.includes(want), `CSV has ${want}`);
  }
  assert.ok(csv.includes(calc.TM_NOTICE));
  for (const cell of rows.flat()) assert.doesNotMatch(calc.csvCell(cell).replace(/^"/, ''), /^[=+\-@\t\r]/, JSON.stringify(cell));
  assert.equal(calc.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
});

test('the page: four cards first after the controls, no picker, print keeps all four', () => {
  const filled = planCopy.fill(PAGE, Object.fromEntries(PROD_ROWS.map((r) => [r.id, r])));
  assert.doesNotMatch(filled, /\{\{/, 'every token filled');
  const calcSection = filled.slice(filled.indexOf('id="calculator"'), filled.indexOf('id="plans"'));
  assert.equal((calcSection.match(/<article class="fw-card/g) || []).length, 4, 'four cards, server-rendered');
  const order = [...calcSection.matchAll(/<article class="fw-card [^"]*" aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['Yodeck™', 'OptiSigns™', 'ScreenTinker™ Cloud', 'ScreenTinker™ Self-hosted']);
  assert.ok(calcSection.indexOf('id="fw-form"') < calcSection.indexOf('fw-card'), 'controls, then the cards');
  assert.doesNotMatch(calcSection, /role="tab|carousel|<select[^>]*provider|id="cc-provider"/, 'no vendor picker, tabs or carousel');
  assert.doesNotMatch(filled, /\u00ae|&reg;/, 'never the registered mark');
  // Print: the controls go, the four cards stay four across.
  const print = /@media print \{([\s\S]*?)\n    \}/.exec(PAGE)[1];
  assert.match(print, /\.fw-grid \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\) !important; \}/);
  assert.doesNotMatch(print.split('{')[0], /fw-card|fw-panel|fw-grid/, 'the cards are not hidden in print');
  // Narrow: 2 x 2, and one column only below 360 px.
  assert.match(PAGE, /@media \(max-width: 1000px\) \{[\s\S]*?\.fw-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(PAGE, /@media \(max-width: 359px\) \{\s*\.fw-grid, \.pricing-grid \{ grid-template-columns: 1fr; \}/);
  // Reduced motion: the bars never animate.
  assert.doesNotMatch(PAGE, /\.fw-bar[^{]*\{[^}]*transition/);
  // The old "N screens for a year" ribbon is retired: the four cards supersede it.
  assert.doesNotMatch(PAGE, /screens for a year|\{\{rival:/);
  // Controls are labelled and keyboard reachable.
  for (const id of ['fw-screens', 'fw-sso', 'fw-growth', 'fw-years', 'fw-storage', 'fw-switching', 'fw-server', 'fw-hours', 'fw-rate', 'fw-quote-yodeck', 'fw-addons-optisigns', 'fw-credit-yodeck']) {
    assert.match(PAGE, new RegExp(`<label[^>]*for="${id}"`), `${id} has a label`);
  }
  assert.match(PAGE, /id="fw-slider"[^>]*aria-label="Screens"/);
  assert.match(PAGE, /<button type="button" id="fw-minus" aria-label="One screen fewer">/);
  assert.match(PAGE, /role="switch" id="fw-sso" checked/);
  assert.match(PAGE, /id="cycleAnnual" aria-pressed="true"/);
  assert.match(PAGE, /id="fw-note" role="status" aria-live="polite"/);
  assert.match(PAGE, /<details class="fw-more" id="fw-more">\s*<summary>Adjust quotes, storage &amp; running costs<\/summary>/);
  // A real signup CTA stays reachable, from the plan cards and the page.
  assert.ok((filled.match(/href="\/app#\/login"/g) || []).length >= 4);
  // The default state the server drew is the one the script computes.
  const res = calc.computeFourWay(calc.fourWayDefaults(), data(), new Date().toISOString().slice(0, 10));
  assert.ok(filled.includes(calc.esc(res.summary)), 'the note is the computed summary');
  assert.ok(filled.includes(calc.esc(calc.planFitText(res))));
});

test('the server falls back to plain text, with no claims, when the data is missing', () => {
  const html = planCopy.resolve('pricing', 'fourway', {});
  assert.match(html, /could not be prepared/);
  assert.doesNotMatch(html, /\$\d|less than|Three years/);
  for (const body of ['fourway', 'fourway-note', 'plans', 'fit', 'forecast', 'sources', 'included']) {
    assert.notEqual(planCopy.resolve('pricing', body, Object.fromEntries(PROD_ROWS.map((r) => [r.id, r]))), null, body);
  }
});

test('the guide calculator still works on the shared selection functions', () => {
  const v = calc.validateScenario({ screens: '22', mode: 'sso', providerId: 'optisigns', currentAmount: '', billing: 'annual' });
  const r = calc.compute(v.scenario, D);
  assert.equal(r.columns[0].choice.plan.id, refRival('optisigns', 22, true, 'annual').id);
  assert.equal(r.columns[1].choice.plan.id, refCloud(22).id);
  assert.ok(Number.isInteger(r.columns[1].savings.year3.cents));
});

test('no "lowest cost" ranking while any option is a quote; free plans are not "billed"', () => {
  const run = (raw) => calc.computeFourWay(calc.readFourWay(raw).state, D, TODAY);
  // 51 screens with SSO: Cloud needs a quote, so nothing may be ranked lowest (the quote could be lower).
  const q = run({ screens: 51, sso: true, billing: 'annual' });
  const opts = q.options || Object.values(q).find(Array.isArray);
  assert.ok(Array.isArray(opts), 'computeFourWay exposes its options');
  assert.equal(opts.find((o) => o.key === 'cloud').status, 'quote');
  assert.ok(opts.every((o) => !o.lowest), 'a ranking was shown next to an unknown Cloud price');
  // 1 screen, no SSO: the free plans say they bill nothing, whatever the billing toggle says.
  const f = run({ screens: 1, sso: false, billing: 'annual' });
  const fo = f.options || Object.values(f).find(Array.isArray);
  for (const o of fo.filter((x) => x.periodCents === 0)) assert.match(o.terms, /nothing billed/, `${o.key}: ${o.terms}`);
  // 22 screens with SSO: every price known, Cloud is the lowest and is the only one marked.
  const d = run({ screens: 22, sso: true, billing: 'annual' });
  const dopts = d.options || Object.values(d).find(Array.isArray);
  assert.deepEqual(dopts.filter((o) => o.lowest).map((o) => o.key), ['cloud']);
});

test('self-hosted shows a $0 software fee apart from the operating estimate, on the card, in the CSV and the summary', () => {
  const res = calc.computeFourWay(calc.readFourWay({ screens: 22, sso: true, billing: 'annual' }).state, D, TODAY);
  const self = res.options.find((o) => o.key === 'self');
  assert.equal(self.softwareFeeCents, 0);
  assert.match(self.terms, /not a ScreenTinker™ charge/);
  const html = String(calc.renderFourWayCards(res).s || calc.renderFourWayCards(res));
  const card = html.slice(html.indexOf('fw-s'), html.indexOf('</article>', html.indexOf('fw-s')));
  assert.match(card, /\$0 software fee<\/strong> \(MIT licence\)/);
  assert.match(card, /Your operating estimate/);
  assert.ok(card.indexOf('software fee') < card.indexOf('fw-price'), 'the fee is stated before the estimate');
  const rows = calc.fourWayRows(res, calc.forecastFourWay(res.state, D, TODAY), D, TODAY).map((r) => r.join(' | '));
  assert.ok(rows.some((r) => /Self-hosted \| Software fee \(USD\) \| 0\.00/.test(r)), 'CSV has the software fee row');
  assert.ok(rows.some((r) => /Operating estimate per year \(USD, your own costs\)/.test(r)), 'CSV labels the estimate as the buyer\'s own costs');
});

test('the pricing page tells self-hosters that support plans are available, without pricing them', () => {
  const card = PAGE.slice(PAGE.indexOf('class="selfhost-card"'), PAGE.indexOf('</div>\n      </div>', PAGE.indexOf('class="selfhost-card"')));
  assert.match(card, /Support plans are available for self-hosted servers/);
  assert.match(card, /data-contact="open">Ask about support</);
  assert.match(PAGE, /<summary>Can I get support if I host it myself\?<\/summary>/);
  const res = calc.computeFourWay(calc.readFourWay({ screens: 22, sso: true, billing: 'annual' }).state, D, TODAY);
  const html = String(calc.renderFourWayCards(res).s || calc.renderFourWayCards(res));
  assert.match(html, /href="#enterprise-contact">Support plans available</);
  assert.doesNotMatch(card + PAGE.slice(PAGE.indexOf('Can I get support')), /support[^.<]{0,40}\$\d/i, 'no support price is typed');
});

test('a running sale is charged the way checkout charges it, in both calculators', () => {
  const NOW = 1_800_000_000;
  const promo = (o) => calc.normaliseSale({ percent_off: 20, cycles: 'both', duration: 'once', plan_ids: [], ends_at: NOW + 86400, ...o }, NOW);
  const pro = D.plans.find((p) => p.id === 'pro');
  // Pro: $989 a year, $99 a month (fixture rows = production).
  assert.equal(calc.cloudYearCents(pro, 'annual', 98900, promo(), 0), 79120, 'once, annual: the first year 20% off');
  assert.equal(calc.cloudYearCents(pro, 'annual', 98900, promo(), 1), 98900, 'once, annual: renews at list');
  assert.equal(calc.cloudYearCents(pro, 'monthly', 118800, promo(), 0), 7920 + 11 * 9900, 'once, monthly: only the first month');
  assert.equal(calc.cloudYearCents(pro, 'monthly', 118800, promo({ duration: 'repeating', duration_in_months: 3 }), 0), 3 * 7920 + 9 * 9900);
  assert.equal(calc.cloudYearCents(pro, 'annual', 98900, promo({ duration: 'repeating', duration_in_months: 12 }), 1), 98900, 'repeating 12 months: the month-12 renewal is outside it');
  assert.equal(calc.cloudYearCents(pro, 'annual', 98900, promo({ duration: 'forever' }), 4), 79120, 'forever: every year');
  assert.equal(calc.cloudYearCents(pro, 'annual', 98900, promo({ cycles: 'monthly' }), 0), 98900, 'a monthly-only sale does not touch yearly billing');
  assert.equal(calc.cloudYearCents(pro, 'annual', 98900, promo({ plan_ids: ['starter'] }), 0), 98900, 'a sale on other plans does not touch Pro');
  assert.equal(calc.normaliseSale({ percent_off: 20, cycles: 'both', duration: 'once', plan_ids: [], ends_at: NOW - 1 }, NOW), null, 'an ended sale is ignored');
  assert.equal(calc.normaliseSale({ percent_off: 0, cycles: 'both', duration: 'once' }, NOW), null, 'a malformed sale is ignored');

  // Four-way: the Cloud card shows what you pay now and what you renew at; the forecast follows the invoices.
  const DS = { ...D, sale: promo() };
  const st = calc.readFourWay({ screens: 22, sso: true, billing: 'annual' }).state;
  const res = calc.computeFourWay(st, DS, TODAY);
  const cloud = res.options.find((o) => o.key === 'cloud');
  assert.equal(cloud.periodCents, 79120);
  assert.equal(cloud.listPeriodCents, 98900);
  assert.equal(cloud.firstYearCents, 79120);
  const html = String(calc.renderFourWayCards(res).s || calc.renderFourWayCards(res));
  assert.match(html, /Sale: 20% off on your first year, then \$989/);
  const fc = calc.forecastFourWay({ ...st, years: 3 }, DS);
  assert.deepEqual(fc.rows.map((r) => r.costs[2]), [79120, 98900, 98900]);
  const plain = calc.computeFourWay(st, D, TODAY).options.find((o) => o.key === 'cloud');
  assert.equal(plain.periodCents, 98900, 'no sale: list price, unchanged');
  assert.equal(plain.sale, undefined);
  const rows = calc.fourWayRows(res, fc, DS, TODAY).map((r) => r.join(' | '));
  assert.ok(rows.some((r) => /Sale applied \| 20% off on your first year/.test(r)), 'the CSV states the sale');
});

test('the guide calculator counts a running sale in year one and renews at list', () => {
  const sc = calc.validateScenario({ screens: '22', billing: 'annual', mode: 'sso' });
  const scenario = sc.scenario || sc;
  const sale = calc.normaliseSale({ percent_off: 20, cycles: 'both', duration: 'once', plan_ids: [], ends_at: 2e9 }, 1.8e9);
  const r = calc.compute(scenario, { ...D, sale });
  assert.deepEqual(r.years.map((y) => y.cost[1]).slice(0, 3), [79120, 98900, 98900]);
  assert.equal(r.columns[1].recurringAnnualCents, 98900, 'the renewal price stays the list price');
  assert.match(String(calc.renderResults(r, { ...D, sale }).s), /Sale on now:/);
  const plain = calc.compute(scenario, D);
  assert.deepEqual(plain.years.map((y) => y.cost[1]).slice(0, 3), [98900, 98900, 98900], 'no sale: unchanged');
});
