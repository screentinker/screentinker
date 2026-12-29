'use strict';
/*
 * The cost calculator (frontend/js/cost-calculator.js), the guide that hosts it
 * (/guides/digital-signage-without-per-screen-fees.html) and the pricing page's single sign-on and
 * enterprise-features sections, which use the same code.
 *
 * ⚠️ EXPECTED VALUES COME FROM THE FIXTURE PLAN ROWS, not from typed figures: ScreenTinker's plan facts
 * live in the plans table, and a test that typed "$989" would pass while the page computed something
 * else after a plan edit. The only literal money here is the owner's confirmed 22-screen regression
 * (competitor figures from data/competitor-pricing.json against the production fixture), pinned once.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const calc = require('../../frontend/js/cost-calculator.js');
const planCopy = require('../lib/plan-copy');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const GUIDE = fs.readFileSync(path.join(FRONTEND, 'guides', 'digital-signage-without-per-screen-fees.html'), 'utf8');
const PRICING = fs.readFileSync(path.join(FRONTEND, 'pricing.html'), 'utf8');
const JS = fs.readFileSync(path.join(FRONTEND, 'js', 'cost-calculator.js'), 'utf8');
const COMPETITOR_JSON = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'data', 'competitor-pricing.json'), 'utf8'));
const MATRIX_JSON = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'data', 'feature-matrix.json'), 'utf8'));
const COUNTS = [1, 2, 5, 8, 10, 15, 22, 25, 50, 100, 250, 500, 1000];
const TODAY = COMPETITOR_JSON.reviewed;      // inside the review window by definition

/* What production's GET /api/subscription/plans returns (2026-12-21): ONE fixture, every expectation derives from it. */
const PROD_ROWS = Object.freeze([
  { id: 'free', name: 'free', display_name: 'Free', max_devices: 1, max_storage_mb: 500, price_monthly: 0, price_yearly: 0, remote_control: 1, remote_url: 0, priority_support: 0, active: 1, sort_order: 0 },
  { id: 'home', name: 'home', display_name: 'Home', max_devices: 2, max_storage_mb: 2048, price_monthly: 9.99, price_yearly: 99, remote_control: 1, remote_url: 0, priority_support: 0, active: 1, sort_order: 1 },
  { id: 'starter', name: 'starter', display_name: 'Starter', max_devices: 8, max_storage_mb: 5120, price_monthly: 39, price_yearly: 389, remote_control: 1, remote_url: 0, priority_support: 0, active: 1, sort_order: 2 },
  { id: 'pro', name: 'pro', display_name: 'Pro', max_devices: 22, max_storage_mb: 20480, price_monthly: 99, price_yearly: 989, remote_control: 1, remote_url: 1, priority_support: 0, active: 1, sort_order: 3 },
  { id: 'business', name: 'business', display_name: 'Business', max_devices: 50, max_storage_mb: 102400, price_monthly: 199, price_yearly: 1989, remote_control: 1, remote_url: 1, priority_support: 1, active: 1, sort_order: 4 },
  { id: 'enterprise', name: 'enterprise', display_name: 'Custom', max_devices: -1, max_storage_mb: -1, price_monthly: 0, price_yearly: 0, remote_control: 1, remote_url: 1, priority_support: 1, active: 1, sort_order: 5 },
].map(Object.freeze));
const rowsWith = (id, patch) => PROD_ROWS.map((r) => (r.id === id ? { ...r, ...patch } : r));
const row = (id) => PROD_ROWS.find((r) => r.id === id);
const cents = (dollars) => Math.round(dollars * 100);
const data = (rows = PROD_ROWS, matrixJson = MATRIX_JSON, compJson = COMPETITOR_JSON) => ({
  plans: calc.normalisePlans(rows), matrix: calc.normaliseMatrix(matrixJson), competitors: calc.normaliseCompetitors(compJson),
});
const D = data();
/* Reference answer, written independently: the cheapest self-serve row (annual billing) whose limit covers n. */
function cheapestRowFor(n, rows = PROD_ROWS) {
  const fits = rows.filter((r) => r.active && r.name !== 'enterprise' && !(r.max_devices === -1 && !(r.price_monthly > 0)) && (r.max_devices === -1 || r.max_devices >= n));
  const annual = (r) => (r.price_yearly > 0 ? r.price_yearly : r.price_monthly * 12);
  return fits.sort((a, b) => annual(a) - annual(b) || a.max_devices - b.max_devices)[0] || null;
}
const scenario = (raw) => {
  const v = calc.validateScenario({ screens: '10', providerId: 'custom', currentAmount: '10', billing: 'annual', ...raw });
  assert.ok(v.ok, JSON.stringify(v.messages));
  return v.scenario;
};
const matrixWith = (id, status) => ({ ...MATRIX_JSON, features: MATRIX_JSON.features.map((f) => (f.id === id ? { ...f, status: { ...f.status, ...status } } : f)) });

test('requiring the file in Node has no side effects and exports the engine and renderers', () => {
  for (const fn of ['compute', 'chooseCloudPlan', 'chooseRivalPlan', 'validateScenario', 'ssoComparison', 'renderSsoSection', 'renderFeatureTable', 'toCsv', 'mountCalculator', 'mountPricing']) {
    assert.equal(typeof calc[fn], 'function', fn);
  }
});

/* ─────────────────────────── money ─────────────────────────── */

test('money is integer cents, unknown stays unknown, and display rounding is consistent', () => {
  assert.equal(calc.toCents(9.99), 999);
  assert.equal(calc.toCents(0.1 + 0.2), 30);
  assert.equal(calc.addC(100, 200, 3), 303);
  assert.equal(calc.addC(100, null, 3), null, 'an unknown part makes the total unknown, never zero');
  assert.equal(calc.formatCents(98900), '$989');
  assert.equal(calc.formatCents(8242), '$82.42');
  assert.equal(calc.formatCents(-23100), '-$231');
  assert.equal(calc.formatCents(null), 'Unknown');
  assert.equal(calc.formatCents(123456789), '$1,234,567.89');
});

test('savings: existing minus proposed, percentage of existing, explicit when undefined', () => {
  assert.deepEqual(calc.savingOf(1000, 400), { cents: 600, percent: 60, percentNote: '', direction: 'saves' });
  assert.deepEqual(calc.savingOf(400, 1000), { cents: -600, percent: -150, percentNote: '', direction: 'costs more' });
  assert.deepEqual(calc.savingOf(0, 0), { cents: 0, percent: null, percentNote: 'not defined (current cost is $0)', direction: 'same cost' });
  assert.equal(calc.savingOf(0, 500).percentNote, 'not defined (current cost is $0)');
  assert.deepEqual(calc.savingOf(null, 500), { cents: null, percent: null, percentNote: 'unknown', direction: 'unknown' });
  assert.match(calc.describeSaving(calc.savingOf(400, 1000)), /^Costs \$6 more \(150%\)$/);
  assert.match(calc.describeSaving(calc.savingOf(0, 0)), /same cost/);
});

/* ─────────────────────────── inputs ─────────────────────────── */

test('invalid inputs: screens are required, money blanks are none or unknown as stated, nothing crashes', () => {
  for (const bad of ['', '0', '-5', 'ten', 'Infinity', '1e400', null]) {
    const v = calc.validateScenario({ screens: bad });
    assert.equal(v.ok, false, `screens ${JSON.stringify(bad)}`);
    assert.ok(v.messages.screens, 'and says why');
    assert.equal(calc.compute(v.scenario, D), null);
  }
  const v = calc.validateScenario({ screens: '2.2', currentAmount: '', currentExtras: '', cloudExtras: '-5', selfInfra: 'abc', migration: '999999999999' });
  assert.equal(v.scenario.screens, 3);
  assert.equal(v.scenario.current.amountCents, null, 'a blank current price is unknown, not zero');
  assert.equal(v.scenario.current.extrasMonthlyCents, 0, 'a blank optional extra is none');
  assert.equal(v.scenario.cloud.extrasMonthlyCents, 0);
  assert.match(v.messages.cloudExtras, /below 0/);
  assert.match(v.messages.selfInfra, /not a number/);
  assert.equal(v.scenario.oneTime.migrationCents, calc.LIMITS.money.max * 100);
  assert.match(v.messages.migration, /Capped/);
  // A valid zero is a zero, with no warning.
  const z = calc.validateScenario({ screens: '5', currentAmount: '0' });
  assert.equal(z.scenario.current.amountCents, 0);
  assert.equal(z.messages.currentAmount, '');
  // Self-hosting set to nothing is allowed, and called out.
  assert.match(calc.validateScenario({ screens: '5', selfSuggested: false, selfInfra: '0', selfBackup: '', adminHours: '0', selfRate: '0' }).messages.general, /never really does/);
});

test('preset scenarios come from an allowlisted name in the hash, and nothing else is read from the URL', () => {
  const p = calc.parseScenarioHash('#scenario=sso-22');
  assert.deepEqual(p, { name: 'sso-22', screens: calc.SSO_SCREENS, mode: 'sso', billing: 'annual', providerId: 'optisigns' });
  // The preset lands on real figures: the provider's cheapest verified SSO plan, annual, for those screens.
  const opti = D.competitors.providers.find((x) => x.id === p.providerId);
  const ref = calc.chooseRivalPlan({ provider: opti, screens: p.screens, requirements: calc.MODES[p.mode].requirements.slice(), billing: p.billing });
  const landed = calc.compute(calc.validateScenario({ screens: String(p.screens), mode: p.mode, billing: p.billing, providerId: p.providerId, currentAmount: '' }).scenario, D);
  assert.equal(ref.status, 'chosen');
  assert.equal(landed.columns[0].basis, 'public');
  assert.equal(landed.columns[0].choice.plan.id, ref.plan.id);
  assert.equal(landed.columns[0].recurringAnnualCents, ref.annualCents);
  assert.ok(landed.columns.every((c) => Number.isInteger(c.year3Cents)), 'no Unknown totals on arrival');
  assert.ok(Number.isInteger(landed.columns[1].savings.year3.cents));
  // The other presets name no provider; the page starts them from the hypothetical rate instead.
  for (const name of ['general-10', 'advanced-50']) assert.equal(calc.parseScenarioHash(`#scenario=${name}`).providerId, undefined);
  assert.match(JS, /if \(!preset\.providerId\) \$\('cc-amount'\)\.value = String\(DEFAULT_RATE\)/);
  assert.match(JS, /addEventListener\('hashchange'/, 'a preset link followed on the same page applies too');
  for (const bad of ['#scenario=sso-23', '#scenario=sso-22&screens=5', '#screens=5', '#scenario=__proto__', '#scenario=constructor', '', null]) {
    assert.equal(calc.parseScenarioHash(bad), null, String(bad));
  }
  // The script never writes the URL, never stores anything, and reads only the hash.
  assert.doesNotMatch(JS, /history\.(push|replace)State|location\.(search|href)\s*=|localStorage|sessionStorage|document\.cookie|indexedDB/);
  assert.match(JS, /parseScenarioHash\(location\.hash\)/);
});

/* ─────────────────────────── ScreenTinker plan choice ─────────────────────────── */

test('the cloud plan is the cheapest row that fits, at every listed count and around every real tier', () => {
  const tierLimits = PROD_ROWS.filter((r) => r.max_devices > 0).map((r) => r.max_devices);
  const counts = [...new Set([...COUNTS, ...tierLimits.flatMap((n) => [n, n + 1])])].sort((a, b) => a - b);
  for (const billing of ['annual', 'monthly']) {
    for (const n of counts) {
      const c = calc.chooseCloudPlan({ plans: D.plans, matrix: D.matrix, screens: n, storageMb: null, requirements: [], billing });
      const want = cheapestRowFor(n);
      if (!want) {
        assert.equal(c.status, 'quote', `${n} screens: past the largest plan is custom pricing, never extrapolated`);
        assert.equal(c.plan.label, row('enterprise').display_name);
        continue;
      }
      assert.equal(c.status, 'chosen', `${n} screens`);
      assert.equal(c.plan.id, want.id, `${n} screens (${billing})`);
      const price = billing === 'annual' && want.price_yearly > 0 ? cents(want.price_yearly) : cents(want.price_monthly) * 12;
      assert.equal(c.annualCents, price);
      if (want.max_devices > 0) {
        assert.equal(c.capacity.spare, want.max_devices - n, 'spare screens at the same price');
        assert.equal(c.capacity.next.atScreens, want.max_devices + 1, 'the next threshold is one past the limit');
        const next = cheapestRowFor(want.max_devices + 1);
        if (next) assert.equal(c.capacity.next.upgradeAnnualCents, (billing === 'annual' ? cents(next.price_yearly) : cents(next.price_monthly) * 12) - price);
        else assert.equal(c.capacity.next.quote, true);
      }
    }
  }
});

test('one plan per account: no combination of plans, and a hidden plan is never offered', () => {
  const hidden = data(rowsWith('starter', { active: 0 }));
  const c = calc.chooseCloudPlan({ plans: hidden.plans, matrix: hidden.matrix, screens: 5, requirements: [], billing: 'annual' });
  assert.equal(c.plan.id, cheapestRowFor(5, rowsWith('starter', { active: 0 })).id);
  assert.notEqual(c.plan.id, 'starter');
  // A hidden plan's tokens fill as "" in the guide's fallback block: skipped.
  assert.deepEqual(calc.normalisePlans([{ id: 'x', name: 'x', max_devices: '', price_monthly: '', price_yearly: '' }]), []);
  // The seeded schema's PRICED enterprise row is still the quote slot.
  assert.equal(calc.normalisePlans([{ id: 'enterprise', name: 'enterprise', max_devices: -1, price_monthly: 49.99, price_yearly: 499, active: 1 }])[0].quote, true);
});

test('single sign-on on Free: SSO alone never forces a bigger plan', () => {
  const free = row('free');
  const c = calc.chooseCloudPlan({ plans: D.plans, matrix: D.matrix, screens: free.max_devices, requirements: ['sso_saml'], billing: 'annual' });
  assert.equal(c.plan.id, 'free', 'the matrix includes SAML on Free, so Free qualifies for its own screen count');
  assert.equal(c.annualCents, 0);
  // At 22 screens the plan is the one the SCREEN COUNT needs, with or without SSO.
  const withSso = calc.chooseCloudPlan({ plans: D.plans, matrix: D.matrix, screens: calc.SSO_SCREENS, requirements: ['sso_saml'], billing: 'annual' });
  const without = calc.chooseCloudPlan({ plans: D.plans, matrix: D.matrix, screens: calc.SSO_SCREENS, requirements: [], billing: 'annual' });
  assert.equal(withSso.plan.id, without.plan.id);
  assert.equal(withSso.plan.id, cheapestRowFor(calc.SSO_SCREENS).id);
  // If the matrix ever put SSO only on a bigger plan, that plan would be needed: it is read, not assumed.
  const gated = data(PROD_ROWS, matrixWith('sso_saml', { free: 'unavailable', home: 'unavailable', starter: 'unavailable' }));
  assert.equal(calc.chooseCloudPlan({ plans: gated.plans, matrix: gated.matrix, screens: 1, requirements: ['sso_saml'], billing: 'annual' }).plan.id, 'pro');
});

test('storage and feature restrictions move the choice up, and say why', () => {
  const starter = row('starter');
  const c = calc.chooseCloudPlan({ plans: D.plans, matrix: D.matrix, screens: 5, storageMb: starter.max_storage_mb + 1, requirements: [], billing: 'annual' });
  assert.ok(c.plan.storageMb > starter.max_storage_mb && c.plan.screens >= 5, 'a plan with enough storage');
  const noApprovals = data(PROD_ROWS, matrixWith('approvals', { free: 'unavailable', home: 'unavailable' }));
  assert.equal(calc.chooseCloudPlan({ plans: noApprovals.plans, matrix: noApprovals.matrix, screens: 1, requirements: ['approvals'], billing: 'annual' }).plan.id, 'starter');
  // A plan-flag capability is read from the ROW (remote_url), so a plan edit changes it.
  const remote = { ...MATRIX_JSON, features: [...MATRIX_JSON.features] };
  const m = calc.normaliseMatrix(remote);
  const plans = calc.normalisePlans(PROD_ROWS);
  const byFlag = (r) => calc.chooseCloudPlan({ plans, matrix: { ...m, byId: new Map([...m.byId, ['remote_url', { ...m.byId.get('remote_url_content'), id: 'remote_url' }]]) }, screens: 1, requirements: [r], billing: 'annual' });
  assert.equal(byFlag('remote_url').plan.id, PROD_ROWS.find((r) => r.remote_url === 1).id);
});

test('an unverified requirement is unresolved, never a definitive recommendation', () => {
  const unv = data(PROD_ROWS, matrixWith('approvals', { free: 'unverified', home: 'unverified', starter: 'unverified', pro: 'unverified', business: 'unverified' }));
  const c = calc.chooseCloudPlan({ plans: unv.plans, matrix: unv.matrix, screens: 5, requirements: ['approvals'], billing: 'annual' });
  assert.equal(c.status, 'unresolved');
  assert.equal(c.plan, null);
  // Missing from the matrix entirely is the same as unverified.
  const none = calc.normaliseMatrix({ features: [] });
  assert.equal(calc.chooseCloudPlan({ plans: D.plans, matrix: none, screens: 5, requirements: ['sso_saml'], billing: 'annual' }).status, 'unresolved');
  // A competitor whose cheaper plan leaves SSO unverified: the verified plan is only provisional in the
  // calculator, and in the pricing page's strict mode the unverified plan is simply unavailable.
  const v = calc.normaliseCompetitors({ providers: [{ id: 'v', name: 'V', plans: [
    { id: 'v-cheap', monthly_per_screen_cents: 100, annual_per_screen_month_cents: 100, features: { sso_saml: 'unverified' } },
    { id: 'v-sso', monthly_per_screen_cents: 900, annual_per_screen_month_cents: 900, features: { sso_saml: 'included' } }] }] }).providers[0];
  const y = calc.chooseRivalPlan({ provider: v, screens: 1, requirements: ['sso_saml'], billing: 'annual' });
  assert.equal(y.status, 'provisional');
  assert.ok(y.unresolved.some((p) => p.id === 'v-cheap'));
  const strict = calc.chooseRivalPlan({ provider: v, screens: 1, requirements: ['sso_saml'], billing: 'annual', unverified: 'exclude' });
  assert.equal(strict.status, 'chosen');
  assert.equal(strict.plan.id, 'v-sso');
});

/* ─────────────────────────── competitors ─────────────────────────── */

test('competitor plans: verified, cadence, min_screens billed vs active, quote-only and unpriced add-ons', () => {
  const opti = D.competitors.providers.find((p) => p.id === 'optisigns');
  const ent = opti.plans.find((p) => p.id === 'optisigns-enterprise');
  const c = calc.chooseRivalPlan({ provider: opti, screens: 22, requirements: ['sso_saml', 'approvals'], billing: 'annual' });
  assert.equal(c.plan.id, ent.id);
  assert.equal(c.capacity.billed, ent.minScreens, 'billed for the minimum');
  assert.equal(c.capacity.active, 22);
  assert.equal(c.annualCents, ent.annualMonthCents * 12 * ent.minScreens);
  // ScreenCloud's SAML is a paid add-on below Enterprise with no published price: the cost is unknown, not guessed.
  const sc = D.competitors.providers.find((p) => p.id === 'screencloud');
  const s = calc.chooseRivalPlan({ provider: sc, screens: 22, requirements: ['sso_saml'], billing: 'annual' });
  assert.equal(s.req.unknownCost, true);
  const col = calc.compute(scenario({ providerId: 'screencloud', currentAmount: '', mode: 'sso', screens: '22' }), D).columns[0];
  assert.equal(col.recurringAnnualCents, null);
  assert.equal(col.basis, 'addon_unknown');
  // Xibo and Screenly do not document SSO: unresolved.
  for (const id of ['xibo', 'screenly']) {
    assert.equal(calc.chooseRivalPlan({ provider: D.competitors.providers.find((p) => p.id === id), screens: 22, requirements: ['sso_saml'], billing: 'annual' }).status, 'unresolved', id);
  }
  // A cadence the plan does not offer falls back, and says so.
  const only = calc.normaliseCompetitors({ providers: [{ id: 'm', name: 'M', plans: [{ id: 'm1', monthly_per_screen_cents: 500, annual_per_screen_month_cents: null, min_screens: 1, features: {} }] }] }).providers[0];
  assert.equal(calc.chooseRivalPlan({ provider: only, screens: 2, requirements: [], billing: 'annual' }).cadence, 'monthly');
  // Quote-only is the fallback when no priced plan qualifies.
  const q = calc.normaliseCompetitors({ providers: [{ id: 'q', name: 'Q', plans: [{ id: 'q1', quote_only: true, features: { sso_saml: 'included' } }, { id: 'q2', monthly_per_screen_cents: 100, annual_per_screen_month_cents: 100, features: { sso_saml: 'not_included' } }] }] }).providers[0];
  assert.equal(calc.chooseRivalPlan({ provider: q, screens: 5, requirements: ['sso_saml'], billing: 'annual' }).status, 'quote');
});

test('stale competitor data is flagged, and withholds the comparison claim', () => {
  const reviewed = Date.parse(COMPETITOR_JSON.reviewed + 'T00:00:00Z');
  const day = (n) => new Date(reviewed + n * 86400000).toISOString().slice(0, 10);
  assert.equal(calc.isStale(D.competitors, day(COMPETITOR_JSON.stale_after_days)), false);
  assert.equal(calc.isStale(D.competitors, day(COMPETITOR_JSON.stale_after_days + 1)), true);
  assert.equal(calc.isStale(calc.normaliseCompetitors({ providers: [] }), TODAY), true, 'no review date is stale');
  const cmp = calc.ssoComparison({ ...D, today: day(COMPETITOR_JSON.stale_after_days + 1) });
  assert.equal(cmp.claim.show, false);
  assert.match(calc.renderSsoSection(cmp).s, /past their review date/);
});

/* ─────────────────────────── the 22-screen SSO comparison ─────────────────────────── */

test('22 screens with SSO: the figures computed from the plan rows and the competitor data', () => {
  const cmp = calc.ssoComparison({ ...D, today: TODAY });
  const pro = cheapestRowFor(calc.SSO_SCREENS);
  assert.equal(cmp.st.plan.id, pro.id, 'the plan the screen count needs');
  assert.equal(cmp.st.annualCents, cents(pro.price_yearly));
  assert.equal(cmp.st.monthlyCents, cents(pro.price_monthly));
  assert.equal(cmp.ssoEverywhere, true, 'the matrix has SSO on every hosted plan');
  assert.equal(cmp.forScreens, true, 'so the bigger plan is for the screens, not for SSO');
  const by = (id) => cmp.rivals.find((r) => r.provider.id === id);
  const opti = by('optisigns');
  const yodeck = by('yodeck');
  const optiPlan = D.competitors.providers.find((p) => p.id === 'optisigns').plans.find((p) => p.id === opti.plan.id);
  assert.equal(opti.annualCents, optiPlan.annualMonthCents * 12 * 22);
  assert.equal(opti.monthlyCents, optiPlan.monthlyCents * 22);
  assert.equal(opti.diffAnnual.cents, opti.annualCents - cents(pro.price_yearly));
  assert.equal(opti.diffMonthly.cents, opti.monthlyCents - cents(pro.price_monthly));
  assert.equal(yodeck.diffFive.cents, yodeck.annualCents * 5 - cents(pro.price_yearly) * 5);

  // ⚠️ The owner's confirmed figures for the production fixture (OptiSigns Pro Plus, Yodeck Enterprise,
  // OptiSigns Enterprise as the advanced example). If the dataset or the fixture changes, these move.
  assert.equal(opti.plan.id, 'optisigns-pro-plus');
  assert.deepEqual([opti.monthlyCents, opti.annualCents], [33000, 356400]);
  assert.deepEqual([opti.diffMonthly.cents, opti.diffMonthly.percent, opti.diffAnnual.cents, opti.diffAnnual.percent], [23100, 70, 257500, 72.3]);
  assert.equal(yodeck.plan.id, 'yodeck-enterprise');
  assert.deepEqual([yodeck.monthlyCents, yodeck.annualCents], [35200, 422400]);
  assert.deepEqual([yodeck.diffMonthly.cents, yodeck.diffMonthly.percent, yodeck.diffAnnual.cents, yodeck.diffAnnual.percent], [25300, 71.9, 323500, 76.6]);
  assert.equal(cmp.st.fiveYearCents, 494500);
  assert.deepEqual([opti.fiveYearCents, yodeck.fiveYearCents], [1782000, 2112000]);
  assert.deepEqual([opti.diffFive.cents, yodeck.diffFive.cents], [1287500, 1617500]);
  const adv = cmp.advanced.find((a) => a.provider.id === 'optisigns');
  assert.equal(adv.plan.id, 'optisigns-enterprise');
  assert.deepEqual([adv.billed, adv.annualCents, adv.diffAnnual.cents, adv.diffAnnual.percent], [25, 1215000, 1116100, 91.9]);
  assert.ok(!cmp.rivals.some((r) => r.plan && r.plan.id === 'optisigns-enterprise'), 'the advanced example is kept separate');

  // Offers sit beside the totals and are never subtracted.
  assert.ok(yodeck.offers.some((o) => o.kind === 'included_hardware' && /hardware, not cash/.test(o.why)));
  assert.ok(yodeck.offers.some((o) => !o.verified && /not applied/.test(o.why)));
  // ScreenCloud's SSO price is unknown, so it is shown and not compared; undocumented providers are listed apart.
  assert.equal(by('screencloud').annualCents, null);
  assert.deepEqual(cmp.unresolved.map((u) => u.provider.id).sort(), ['screenly', 'xibo']);

  const html = calc.renderSsoSection(cmp).s;
  assert.match(html, new RegExp(`Single sign-on is included on every ScreenTinker plan, ${row('free').display_name} included, with no entry fee\\. At ${calc.SSO_SCREENS} screens you need ${pro.display_name} for the screen count, not for single sign-on\\.`));
  assert.match(html, /SSO is a paid add-on, price not published/);
  // Every body cell carries its column label, so narrow screens can stack the rows as cards.
  const tbody = /<tbody>([\s\S]*?)<\/tbody>/.exec(html)[1];
  assert.equal((tbody.match(/<td\b/g) || []).length, (tbody.match(/<td data-label="[^"]+"><span class="cell">/g) || []).length);
  assert.match(html, /Annual: \$3,235 less \(76\.6%\)/);
  assert.match(html, /class="sso-offers-wrap"/, 'offers sit under the table, not in a cell');
  assert.match(PRICING, /@media \(max-width: 640px\)[\s\S]*?td::before \{ content: attr\(data-label\)/);
  assert.match(html, /reviewed 2026-12-21/);
  assert.match(html, /href="https:\/\/www\.optisigns\.com\/pricing"/);
  assert.match(html, /#scenario=sso-22/);
});

test('the three-year claim is generated from the rows and switches itself off when it stops being true', () => {
  const cmp = calc.ssoComparison({ ...D, today: TODAY });
  const pro = cheapestRowFor(calc.SSO_SCREENS);
  assert.equal(cmp.claim.show, true);
  assert.equal(cmp.claim.text, `Three years of ScreenTinker ${pro.display_name} costs less than one year of either of these SSO-enabled alternatives.`);
  assert.equal(cmp.claim.threeYears, 3 * cents(pro.price_yearly));
  assert.match(cmp.claim.arithmetic, /^3 x \$989 = \$2,967 vs \$3,564 \(OptiSigns Pro Plus\) and \$4,224 \(Yodeck Enterprise\)$/);
  const html = calc.renderSsoSection(cmp).s;
  assert.match(html, /data-sso-claim/);
  assert.match(html, /unchanged; US dollars; subscription only\. Excludes taxes, incentives, hardware offers and negotiated discounts/);

  // A plan edit in the Platform admin: Pro at $1,500 a year makes 3 x $1,500 = $4,500 > $3,564.
  const pricier = data(rowsWith(pro.id, { price_yearly: 1500 }));
  const off = calc.ssoComparison({ ...pricier, today: TODAY });
  assert.equal(off.claim.show, false);
  assert.doesNotMatch(calc.renderSsoSection(off).s, /Three years of|data-sso-claim/);
  // A competitor price cut does the same.
  const cut = JSON.parse(JSON.stringify(COMPETITOR_JSON));
  cut.providers.find((p) => p.id === 'optisigns').plans.find((p) => p.id === 'optisigns-pro-plus').annual_per_screen_month_cents = 1000;
  assert.equal(calc.ssoComparison({ ...data(PROD_ROWS, MATRIX_JSON, cut), today: TODAY }).claim.show, false);
  // More screens than Pro holds: the screen count needs Business, and the claim is re-evaluated for it.
  const at23 = calc.ssoComparison({ ...D, screens: calc.SSO_SCREENS + 1, today: TODAY });
  assert.equal(at23.st.plan.id, cheapestRowFor(calc.SSO_SCREENS + 1).id);
});

test('the server-rendered pricing page states the claim exactly when the plan rows make it true', () => {
  // lib/plan-copy.js {{pricing:sso}} renders this section on the server with the same code, from the rows.
  const section = (rows) => {
    planCopy.resetCache();
    const filled = planCopy.fill(PRICING, Object.fromEntries(rows.map((r) => [r.id, r])));
    return filled.slice(filled.indexOf('id="sso"'), filled.indexOf('id="enterprise-features"'));
  };
  const today = new Date().toISOString().slice(0, 10);
  const truth = (rows) => calc.ssoComparison({ ...data(rows, MATRIX_JSON, COMPETITOR_JSON), today }).claim.show;
  const prod = section(PROD_ROWS);
  assert.ok(prod.length > 100, 'the section is on the page');
  assert.equal(/data-sso-claim/.test(prod), truth(PROD_ROWS), 'the claim is shown exactly when the computation says so');
  // Every price in the section is one the computation produced from the rows, never typed.
  assert.doesNotMatch(PRICING.slice(PRICING.indexOf('id="sso"'), PRICING.indexOf('id="enterprise-features"')), /\$\s?\d/, 'no price typed into the page');
  // A plan edit that breaks the claim takes it off the served page.
  const dearer = PROD_ROWS.map((r) => (r.id === 'pro' ? { ...r, price_yearly: 1500 } : r));
  assert.equal(truth(dearer), false);
  assert.doesNotMatch(section(dearer), /data-sso-claim|Three years of/, 'a dearer Pro removes the claim from the served page');
  assert.match(PRICING, new RegExp(`A fleet of ${calc.SSO_SCREENS} screens`), 'the heading names the fleet the code computes');
  // The calculator link comes with the rendered section (the server fills it), not typed into the page.
  assert.match(prod, /href="\/guides\/digital-signage-without-per-screen-fees\.html#scenario=sso-22"/);
  assert.ok(calc.parseScenarioHash('#scenario=sso-22'));
  assert.match(PRICING, /<script src="\/js\/cost-calculator\.js" defer><\/script>/);
  // The four-way page (2026-12-21) keeps the SSO section and replaces "Enterprise features. Included."
  // with "What's included" (Cloud vs self-hosted, from the same feature table).
  assert.match(PRICING, /<h2 class="title" id="included-title">What's included<\/h2>/);
  assert.match(PRICING, /<div class="box" id="sso-cost">\{\{pricing:sso\}\}<\/div>/);
  assert.match(PRICING, /<div class="box" id="fw-included">\{\{pricing:included\}\}<\/div>/);
});

test('enterprise features table: lowest plan from the matrix and the rows, Free included when verified', () => {
  const rows = calc.featureTable(D);
  const lowest = Object.fromEntries(rows.map((r) => [r.id, r.lowest && r.lowest.id]));
  const free = row('free').id;
  for (const id of ['sso_saml', 'enforce_sso', 'rbac', 'mfa', 'approvals', 'version_history', 'audit_log']) assert.equal(lowest[id], free, id);
  const html = calc.renderFeatureTable(D).s;
  assert.match(html, /<details class="features-included">/);
  assert.match(html, /href="\/guides\/digital-signage-users-roles\.html#roles"/);
  for (const r of PROD_ROWS.filter((x) => x.name !== 'enterprise')) assert.ok(html.includes(`${r.display_name}: `), `what changes on ${r.display_name}`);
  // Moved by the matrix, not by the code.
  const later = calc.featureTable(data(PROD_ROWS, matrixWith('approvals', { free: 'unavailable', home: 'unavailable' })));
  assert.equal(later.find((r) => r.id === 'approvals').lowest.id, 'starter');
});

/* ─────────────────────────── the calculator ─────────────────────────── */

test('three columns: entered prices override public ones, flat prices, cents everywhere', () => {
  const s = scenario({ screens: '15', providerId: 'optisigns', currentAmount: '11.5', currentPeriod: 'month', negotiated: true });
  const r = calc.compute(s, D);
  const [e, c, self] = r.columns;
  assert.equal(e.basis, 'negotiated');
  assert.equal(e.recurringAnnualCents, 1150 * 12 * 15);
  assert.equal(c.choice.plan.id, cheapestRowFor(15).id);
  assert.equal(c.recurringAnnualCents, cents(cheapestRowFor(15).price_yearly));
  assert.equal(c.monthlyEquivalentCents, Math.round(cents(cheapestRowFor(15).price_yearly) / 12));
  assert.equal(c.perIncludedMonthCents, Math.round(cents(cheapestRowFor(15).price_yearly) / (12 * cheapestRowFor(15).max_devices)));
  assert.equal(c.choice.capacity.spare, cheapestRowFor(15).max_devices - 15, 'spare capacity is shown, not counted as cash');
  assert.ok(Number.isInteger(self.recurringAnnualCents));
  const flat = calc.compute(scenario({ screens: '40', currentModel: 'flat', currentAmount: '3000', currentPeriod: 'year' }), D).columns[0];
  assert.equal(flat.recurringAnnualCents, 300000);
  // Public price when nothing is entered, and labelled so.
  const pub = calc.compute(scenario({ providerId: 'yodeck', currentAmount: '', screens: '5' }), D).columns[0];
  assert.equal(pub.basis, 'public');
  assert.equal(pub.choice.plan.id, 'yodeck-basic');
});

test('zero and negative savings are reported honestly', () => {
  const cheapNow = calc.compute(scenario({ screens: '10', currentAmount: '1' }), D).columns[1];
  assert.ok(cheapNow.savings.annual.cents < 0);
  assert.equal(cheapNow.savings.annual.direction, 'costs more');
  const zero = calc.compute(scenario({ screens: '10', currentAmount: '0' }), D).columns[1];
  assert.equal(zero.savings.annual.percent, null);
  assert.equal(zero.savings.annual.percentNote, 'not defined (current cost is $0)');
  const free = calc.compute(scenario({ screens: String(row('free').max_devices), currentAmount: '0' }), D).columns[1];
  assert.equal(free.savings.annual.cents, 0);
  assert.equal(free.savings.annual.direction, 'same cost');
});

test('unknown amounts stay unknown through every total, the savings and the export', () => {
  const r = calc.compute(scenario({ providerId: 'unknown', currentAmount: '' }), D);
  const e = r.columns[0];
  for (const k of ['recurringAnnualCents', 'monthlyEquivalentCents', 'year1Cents', 'year3Cents', 'year5Cents']) assert.equal(e[k], null, k);
  assert.equal(r.columns[1].savings.year3.cents, null);
  assert.ok(r.unknowns.some((u) => /no price entered/.test(u)));
  const csv = calc.toCsv(calc.reportRows(r, { date: TODAY }));
  assert.match(csv, /Current provider \(unknown\),Recurring per year \(USD\),unknown/);
  assert.doesNotMatch(csv, /Current provider \(unknown\),Recurring per year \(USD\),0\.00/);
});

test('projections: real tier steps, quote boundaries stop the totals, nothing extrapolated', () => {
  const pro = row('pro');
  const s = scenario({ screens: String(pro.max_devices - 2), future: String(pro.max_devices + 5), growthKind: 'target', targetYear: '3' });
  const r = calc.compute(s, D);
  assert.deepEqual(r.counts.slice(0, 3), [pro.max_devices - 2, Math.ceil(pro.max_devices - 2 + 7 / 2), pro.max_devices + 5]);
  assert.equal(r.years[0].plan[1], pro.display_name);
  assert.equal(r.years[2].plan[1], cheapestRowFor(pro.max_devices + 5).display_name, 'the tier step is real');
  assert.equal(r.years[2].cost[1], cents(cheapestRowFor(pro.max_devices + 5).price_yearly));
  // Past the largest plan: unknown from that year, and every running total after it.
  const biggest = Math.max(...PROD_ROWS.map((x) => x.max_devices));
  const g = calc.compute(scenario({ screens: String(biggest - 1), growthKind: 'add', growthValue: '5' }), D);
  assert.notEqual(g.years[0].cost[1], null);
  assert.equal(g.years[1].cost[1], null);
  assert.deepEqual(g.cumulative[1].slice(1), [null, null, null, null]);
  assert.ok(g.unknowns.some((u) => /From year 2/.test(u)));
  // Percentage growth rounds up to whole screens.
  assert.deepEqual(calc.yearCounts(10, { kind: 'percent', value: 15 }), [10, 12, 14, 16, 18]);
  assert.deepEqual(calc.yearCounts(10, { kind: 'none' }), [10, 10, 10, 10, 10]);
});

test('no double counting: one-time costs and credits fall in year 1 only; renewals are full price', () => {
  const s = scenario({ screens: '10', currentAmount: '12', migration: '500', reusePlayers: '6', playerCost: '100', manualCredit: '20' });
  const r = calc.compute(s, D);
  const [e, c, self] = r.columns;
  assert.equal(c.oneTimeCents, 50000 + 4 * 10000);
  assert.equal(self.oneTimeCents, c.oneTimeCents);
  assert.equal(r.years[0].cost[1], c.recurringAnnualCents + c.oneTimeCents);
  assert.equal(r.years[1].cost[1], c.recurringAnnualCents, 'year 2 has no one-time cost');
  assert.equal(e.manualCreditCents, 2000 * 10);
  assert.equal(r.years[0].cost[0], e.recurringAnnualCents - 2000 * 10, 'the manual credit in year 1');
  assert.equal(r.years[1].cost[0], e.recurringAnnualCents, 'renewal at the full price');
  assert.equal(r.cumulative[0][4], e.recurringAnnualCents * 5 - 2000 * 10);
});

test('incentives: verified cash only, one-time vs recurring, mutually exclusive applied once, hardware never subtracted', () => {
  const list = calc.normaliseCompetitors({ providers: [{ id: 'v', name: 'V', incentives: [
    { id: 'credit', kind: 'one_time_credit', amount_per_screen_cents: 3000, verified: true, mutually_exclusive_with: ['hw'], applies_to_plans: ['p1'] },
    { id: 'hw', kind: 'included_hardware', amount_per_screen_cents: null, list_value_cents: 8500, verified: true, mutually_exclusive_with: ['credit'], applies_to_plans: ['p1'] },
    { id: 'disc', kind: 'discount', amount_per_screen_cents: 100, verified: true, first_year_only: false, applies_to_plans: ['p1'] },
    { id: 'disc1', kind: 'discount', amount_per_screen_cents: 50, verified: true, first_year_only: true, mutually_exclusive_with: ['disc'], applies_to_plans: ['p1'] },
    { id: 'tooltip', kind: 'one_time_credit', amount_per_screen_cents: 7000, verified: false, applies_to_plans: ['p1'] },
    { id: 'npo', kind: 'discount', amount_per_screen_cents: null, percent: 10, verified: true, applies_to_plans: ['p1'] },
    { id: 'annual-only', kind: 'one_time_credit', amount_per_screen_cents: 999, verified: true, cadence: 'annual', applies_to_plans: ['p1'] },
    { id: 'other-plan', kind: 'one_time_credit', amount_per_screen_cents: 999, verified: true, applies_to_plans: ['p2'] },
  ] }] }).providers[0].incentives;
  const r = calc.applyIncentives(list, { planId: 'p1', billed: 10, subscriptionAnnualCents: 100000, cadence: 'monthly' });
  assert.deepEqual(r.chosen.map((i) => i.id).sort(), ['credit', 'disc']);
  assert.equal(r.year1Cents, 3000 * 10, 'the one-time credit, once');
  assert.equal(r.recurringAnnualCents, 100 * 10 * 12, 'the recurring discount, every year');
  const listed = Object.fromEntries(r.listed.map((i) => [i.id, i.why]));
  assert.match(listed.tooltip, /unverified/);
  assert.match(listed.npo, /10% off with conditions/);
  assert.match(listed.hw, /hardware, not cash \(list value \$85 each\)/);
  assert.ok(!('annual-only' in listed) && !r.chosen.some((i) => i.id === 'annual-only'), 'an annual-only offer does not apply to monthly billing');
  assert.ok(!r.listed.some((i) => i.id === 'other-plan'));
  // Never more than the subscription.
  assert.equal(calc.applyIncentives(list, { planId: 'p1', billed: 10, subscriptionAnnualCents: 5000, cadence: 'annual' }).recurringAnnualCents, 5000);
  // In the calculator: off by default (listed only), on when asked.
  const yodeck = calc.compute(scenario({ providerId: 'yodeck', currentAmount: '', screens: '22', mode: 'sso' }), D).columns[0];
  assert.equal(yodeck.incentives.year1Cents, 0);
  assert.ok(yodeck.incentives.listed.some((i) => i.id === 'yodeck-free-player-plus'));
  assert.equal(yodeck.recurringAnnualCents, yodeck.subscriptionAnnualCents, 'the free player is not cash');
});

test('break-even and payback only when the cash flows support it', () => {
  assert.deepEqual(calc.breakEven([100, 200, 300], [150, 200, 250]), { year: 2, fromStart: false });
  assert.deepEqual(calc.breakEven([100, 200], [90, 180]), { year: 1, fromStart: true });
  assert.deepEqual(calc.breakEven([100, 200], [150, 300]), { year: null, fromStart: false });
  assert.equal(calc.breakEven([null], [1]), null);
  assert.deepEqual(calc.payback(1200, 2400, 1200), { months: 12, reason: '' });
  assert.equal(calc.payback(1200, 1200, 2400).months, null, 'no payback when the option costs more');
  assert.equal(calc.payback(0, 2400, 1200), null);
});

/* ─────────────────────────── export ─────────────────────────── */

test('CSV cells cannot run as formulas, money has no sign, and the export carries the notice', () => {
  for (const [v, want] of [['=1+1', "'=1+1"], ['+1', "'+1"], ['-1', "'-1"], ['@SUM(A1)', "'@SUM(A1)"], ['\tx', "'\tx"], ['\rx', `"'\rx"`], ['a,b', '"a,b"'], ['say "hi"', '"say ""hi"""'], ['plain', 'plain'], [12.5, '12.5']]) {
    assert.equal(calc.csvCell(v), want, JSON.stringify(v));
  }
  const r = calc.compute(scenario({ screens: '10', currentAmount: '1' }), D);
  const rows = calc.reportRows(r, { date: TODAY, assumptions: calc.assumptionsList(D), links: [{ label: 'X', url: 'https://example.com/=x', reviewed: TODAY }] });
  for (const cell of rows.flat()) {
    const out = calc.csvCell(cell);
    assert.doesNotMatch(out.replace(/^"/, ''), /^[=+\-@\t\r]/, `cell ${JSON.stringify(cell)}`);
  }
  const csv = calc.toCsv(rows);
  assert.match(csv, /costs more/, 'the direction is its own column, so money never starts with a minus');
  assert.match(csv, new RegExp(calc.TM_NOTICE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const text = calc.toText(rows);
  assert.ok(text.includes(TODAY) && text.includes(calc.TM_NOTICE) && /Responsibilities/.test(text) && /Assumptions/.test(text));
});

/* ─────────────────────────── the files ─────────────────────────── */

test('the script talks only to this site, and holds no plan facts', () => {
  const urls = [...JS.matchAll(/getJson\('([^']+)'\)|fetch\('([^']+)'/g)].map((m) => m[1] || m[2]);
  // The plans, the running sale (the same public endpoint the banner reads) and the two data files: all this site.
  assert.deepEqual([...new Set(urls)].sort(), ['/api/subscription/plans', '/api/subscription/promotion', '/data/competitor-pricing.json', '/data/feature-matrix.json']);
  assert.doesNotMatch(JS, /fetch\(\s*['"`]https?:/);
  assert.doesNotMatch(JS, /XMLHttpRequest|sendBeacon|new WebSocket|new Image\(/);
  // Comments and HTML entities ('&#39;' in the escaper) are not figures.
  const code = JS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/&#\d+;/g, '');
  for (const id of ['free', 'home', 'starter', 'pro', 'business']) assert.doesNotMatch(code, new RegExp(`['"\`]${id}['"\`]`), `the script names the '${id}' plan`);
  for (const r of PROD_ROWS) for (const v of [r.price_monthly, r.price_yearly]) {
    if (v > 0) assert.doesNotMatch(code, new RegExp(`(?<![\\w.])${String(v).replace('.', '\\.')}(?![\\w.])`), `the script holds ${v}`);
  }
  assert.doesNotMatch(code, /Yodeck(?!\\u2122)|OptiSigns(?!\\u2122)/, 'provider names come from the data (only the trademark labels name them)');
});

test('the renderers escape everything they are given', () => {
  const evil = calc.normalisePlans(rowsWith('pro', { display_name: '<img src=x onerror=alert(1)>' }));
  const html = calc.renderSsoSection(calc.ssoComparison({ ...D, plans: evil, today: TODAY })).s;
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal(calc.safeHref('javascript:alert(1)'), null);
  assert.equal(calc.safeHref('//evil.example/x'), null);
  assert.equal(calc.safeHref('/pricing#plans'), '/pricing#plans');
});

test('the guide: static tables for every listed count, assumptions match the code, no plan typed', () => {
  const rows = [...GUIDE.matchAll(/<tr>\s*<th scope="row">([\d,]+)<\/th>([\s\S]*?)<\/tr>/g)];
  assert.deepEqual(rows.map((m) => Number(m[1].replace(/,/g, ''))), [1, 5, 10, 22, 50, 100, 250, 500, 1000]);
  for (const [, nRaw, cells] of rows) {
    const n = Number(nRaw.replace(/,/g, ''));
    const tds = [...cells.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)];
    calc.HYPOTHETICAL_RATES.forEach((rate, i) => assert.equal(tds[i][2], calc.formatCents(rate * n * 12 * 100)));
    assert.match(tds[3][1], new RegExp(`data-cc-cloud="${n}"`));
    assert.doesNotMatch(tds[3][2], /\$|\{\{plan:/, 'the cloud column names no plan or price until the rows choose one');
    for (const r of PROD_ROWS) assert.doesNotMatch(tds[3][2], new RegExp(`\\b${r.display_name}\\b`));
    const g = calc.suggestSelfHosted(n);
    assert.ok(tds[4][2].startsWith(`${calc.formatCents((g.infraCents + g.backupCents + g.adminCents) * 12)} a year`));
  }
  assert.match(GUIDE, /\{\{cards:visible\}\}/, 'without JavaScript the real plans come from the plans table');
  const block = /<script type="application\/json" id="st-plan-data">([\s\S]*?)<\/script>/.exec(GUIDE)[1];
  for (const p of JSON.parse(block).plans) {
    assert.equal(p.display_name, undefined, 'no plan name typed in the fallback block');
    for (const k of ['max_devices', 'price_monthly', 'price_yearly']) assert.match(p[k], /^\{\{plan:[a-z]+\.[a-z_]+\}\}$/);
  }
  // Every token resolves, and the filled block feeds the calculator.
  const filled = planCopy.fill(GUIDE, Object.fromEntries(PROD_ROWS.map((r) => [r.id, r])));
  assert.doesNotMatch(filled, /\{\{/);
  const fromPage = calc.normalisePlans(calc.plansFromPageJson(/id="st-plan-data">([\s\S]*?)<\/script>/.exec(filled)[1]));
  assert.ok(fromPage.length >= 4);
  assert.equal(fromPage.find((p) => p.id === 'pro').screens, row('pro').max_devices);
});

test('the guide: template rules, accessibility and calls to action', () => {
  const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  const head = GUIDE.split('</head>')[0];
  assert.ok(decode(/<title>([\s\S]*?)<\/title>/.exec(head)[1]).length < 70);
  assert.ok(decode(/<meta name="description" content="([^"]*)"/.exec(head)[1]).length <= 160);
  assert.equal((GUIDE.match(/<h1\b/g) || []).length, 1);
  assert.doesNotMatch(GUIDE + PRICING + JS, /[\u2013\u2014]/, 'no en or em dashes');
  for (const m of GUIDE.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/src="\/js\/[a-z-]+\.js"/.test(m[1])) { assert.equal(m[2].trim(), '', 'a same-origin file, nothing inline'); continue; }
    assert.match(m[1], /type="application\/(ld\+)?json"/, 'no inline script under the guides CSP');
  }
  const blocks = [...GUIDE.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const faq = blocks.find((b) => b['@type'] === 'FAQPage');
  for (const q of faq.mainEntity) {
    const i = GUIDE.indexOf(`>${q.name}</h3>`);
    assert.ok(i > 0, q.name);
    const p = /<p>([\s\S]*?)<\/p>/.exec(GUIDE.slice(i))[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    assert.equal(p, q.acceptedAnswer.text);
  }
  // Every form control has a label; groups have legends; results are announced; advanced is collapsed.
  const form = GUIDE.slice(GUIDE.indexOf('<form id="cost-calc"'), GUIDE.indexOf('</form>'));
  for (const m of form.matchAll(/<(input|select|textarea)\b[^>]*\bid="([^"]+)"/g)) assert.match(GUIDE, new RegExp(`<label[^>]*for="${m[2]}"`), `${m[2]} has a label`);
  assert.equal((form.match(/<fieldset>/g) || []).length, (form.match(/<legend>/g) || []).length);
  assert.match(GUIDE, /<details class="cc-advanced">\s*<summary>Advanced settings<\/summary>/);
  assert.match(GUIDE, /id="cc-live"[^>]*aria-live="polite"/);
  for (const id of calc.FEATURE_IDS) assert.match(form, new RegExp(`name="cc-req" value="${id}"`));
  assert.match(GUIDE, /@media print/);
  assert.match(GUIDE, /prefers-reduced-motion/);
  assert.match(GUIDE, /:focus-visible/);
  for (const id of ['cc-print', 'cc-copy', 'cc-csv']) assert.match(GUIDE, new RegExp(`id="${id}"`));
  assert.match(GUIDE, /<a href="\/app#\/login" class="btn btn-primary"[^>]*>Start your free trial<\/a>/);
  assert.match(GUIDE, /href="\/pricing#enterprise-contact"/);
  assert.match(GUIDE, /href="\/guides\/self-hosted-digital-signage\.html"/);
});

test('trademarks: the first visible mention is marked, the notice is on both pages and in the exports', () => {
  const NOTICE = '<p class="tm-notice">Yodeck™ and OptiSigns™ are trademarks of their respective owners. Other product names are trademarks of their respective owners. ScreenTinker is not affiliated with or endorsed by them.</p>';
  for (const [name, page] of [['guide', GUIDE], ['pricing', PRICING]]) {
    assert.ok(page.includes(NOTICE), `${name}: the notice`);
    const main = page.slice(page.indexOf('<main'), page.indexOf(NOTICE));
    const visible = main.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<h[1-6][\s\S]*?<\/h[1-6]>/g, '').replace(/<[^>]+>/g, ' ');
    for (const tm of ['Yodeck', 'OptiSigns']) {
      const i = visible.indexOf(tm);
      if (i === -1) continue;
      assert.equal(visible.slice(i, i + tm.length + 1), tm + '™', `${name}: the first ${tm} is marked`);
    }
    const head = page.split('</head>')[0];
    assert.doesNotMatch(head, /™/, `${name}: no mark in the title or meta`);
  }
  assert.equal(calc.TM_NOTICE, NOTICE.replace(/<[^>]+>/g, ''));
  const yodeck = D.competitors.providers.find((p) => p.id === 'yodeck');
  assert.equal(calc.tmName(yodeck), 'Yodeck™');
  assert.equal(yodeck.id, 'yodeck', 'ids stay plain');
});
