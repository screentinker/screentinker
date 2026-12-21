'use strict';
/*
 * frontend/data/competitor-pricing.json is the ONE dataset of competitors' published prices and
 * documented security features. lib/competitor-prices.js derives the plan-copy VENDORS from it, and
 * the cost calculator and /compare/ pages read the same figures, so a figure is changed in one place.
 *
 * ⚠️ COMPETITORS ONLY. ScreenTinker's own figures come from the plans table (plan-copy tokens,
 * /api/subscription/plans). The regression cases below take ScreenTinker's side from ONE plan row
 * fixture (what production returns today), never from literals in the assertions.
 *
 * A review older than `stale_after_days` is a WARNING, not a failure: prices drift, and a red build
 * would only teach people to bump the date without re-reading the page.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { VENDORS, DATA, DATA_FILE, deriveVendors } = require('../lib/competitor-prices');
const { FALLBACK_PLANS } = require('../lib/plan-copy');

const FEATURE_VALUES = new Set(['included', 'addon', 'not_included', 'unverified']);
const INCENTIVE_KINDS = new Set(['one_time_credit', 'included_hardware', 'discount']);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function realIsoDate(s) {
  if (typeof s !== 'string' || !ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const isCents = (v) => v === null || (Number.isInteger(v) && v >= 0);
const isUrl = (v) => typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v);

test('the dataset is valid JSON with the expected top-level shape', () => {
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  assert.equal(raw.currency, 'USD');
  assert.ok(realIsoDate(raw.reviewed), 'reviewed is a real ISO date');
  assert.ok(Number.isInteger(raw.stale_after_days) && raw.stale_after_days > 0);
  assert.ok(Array.isArray(raw.feature_keys) && raw.feature_keys.length > 0);
  assert.ok(Array.isArray(raw.providers) && raw.providers.length > 0);
  // Competitors only: ScreenTinker's prices live in the plans table.
  assert.ok(!raw.providers.some((p) => /screentinker/i.test(p.id) || /screentinker/i.test(p.name)),
    'competitor-pricing.json must not hold ScreenTinker figures');
  // The top-level date is the latest provider review, never a date nobody reviewed on.
  const latest = raw.providers.map((p) => p.reviewed).sort().at(-1);
  assert.equal(raw.reviewed, latest, 'top-level reviewed equals the latest provider review');
});

test('every provider, plan and incentive passes the schema', () => {
  const ids = new Set();
  for (const p of DATA.providers) {
    assert.match(p.id, /^[a-z0-9-]+$/);
    assert.ok(p.name && isUrl(p.pricing_url), `${p.id}: name and pricing_url`);
    assert.ok(realIsoDate(p.reviewed), `${p.id}: reviewed is a real ISO date`);
    assert.ok(Array.isArray(p.plans) && p.plans.length > 0, `${p.id}: has plans`);
    const planIds = new Set();
    for (const plan of p.plans) {
      const where = `${p.id}/${plan.id}`;
      assert.ok(plan.id.startsWith(`${p.id}-`), `${where}: plan id is prefixed with the provider id`);
      assert.ok(!ids.has(plan.id), `${where}: unique id`); ids.add(plan.id); planIds.add(plan.id);
      assert.ok(plan.name, `${where}: name`);
      for (const k of ['monthly_per_screen_cents', 'annual_per_screen_month_cents']) {
        assert.ok(isCents(plan[k]), `${where}: ${k} is integer cents or null`);
      }
      assert.equal(typeof plan.quote_only, 'boolean', `${where}: quote_only`);
      assert.equal(typeof plan.annual_commitment, 'boolean', `${where}: annual_commitment`);
      if (plan.quote_only) {
        assert.equal(plan.monthly_per_screen_cents, null, `${where}: a quote-only plan has no price`);
        assert.equal(plan.annual_per_screen_month_cents, null, `${where}: a quote-only plan has no price`);
      } else {
        assert.ok(plan.monthly_per_screen_cents !== null || plan.annual_per_screen_month_cents !== null,
          `${where}: a priced plan has at least one price`);
      }
      for (const k of ['min_screens', 'max_screens']) {
        assert.ok(plan[k] === null || (Number.isInteger(plan[k]) && plan[k] > 0), `${where}: ${k}`);
      }
      if (plan.min_screens && plan.max_screens) assert.ok(plan.min_screens <= plan.max_screens, `${where}: min <= max`);
      // Every documented feature key is present, with one of the four values.
      for (const key of DATA.feature_keys) {
        assert.ok(FEATURE_VALUES.has(plan.features[key]), `${where}: features.${key} = ${plan.features[key]}`);
      }
      // Every plan names where its figures came from, and every documented (non-unverified) feature too.
      assert.ok(plan.sources && isUrl(plan.sources.price), `${where}: sources.price`);
      for (const [k, v] of Object.entries(plan.features)) {
        if (v !== 'unverified') assert.ok(isUrl(plan.sources[k]), `${where}: ${k} is ${v} but has no source`);
      }
      for (const v of Object.values(plan.sources)) assert.ok(isUrl(v), `${where}: source ${v}`);
    }
    for (const inc of p.incentives || []) {
      const where = `${p.id}/${inc.id}`;
      assert.ok(INCENTIVE_KINDS.has(inc.kind), `${where}: kind`);
      assert.ok(isCents(inc.amount_per_screen_cents), `${where}: amount is integer cents or null`);
      if (inc.list_value_cents !== undefined) assert.ok(isCents(inc.list_value_cents), `${where}: list value in cents`);
      assert.equal(typeof inc.verified, 'boolean', `${where}: verified`);
      assert.ok(isUrl(inc.source), `${where}: source`);
      assert.ok(inc.conditions, `${where}: conditions`);
      assert.ok(inc.first_year_only === null || typeof inc.first_year_only === 'boolean', `${where}: first_year_only`);
      for (const id of inc.applies_to_plans) assert.ok(planIds.has(id), `${where}: applies to unknown plan ${id}`);
      const incIds = new Set(p.incentives.map((i) => i.id));
      for (const id of inc.mutually_exclusive_with) assert.ok(incIds.has(id), `${where}: excludes unknown incentive ${id}`);
    }
  }
});

test('billing terms, storage, volume breaks and where SSO starts are recorded for every plan', () => {
  const triBool = (v) => v === null || typeof v === 'boolean';
  for (const p of DATA.providers) {
    const planIds = new Set(p.plans.map((x) => x.id));
    assert.ok(p.sso_saml_starts_at === null || planIds.has(p.sso_saml_starts_at), `${p.id}: sso_saml_starts_at names one of its plans`);
    if (p.sso_saml_starts_at) {
      // The plan named is one where SAML SSO is included, and no cheaper priced plan includes it.
      const start = p.plans.find((x) => x.id === p.sso_saml_starts_at);
      assert.equal(start.features.sso_saml, 'included', `${p.id}: SSO starts on a plan that includes it`);
      for (const x of p.plans) {
        if (x.features.sso_saml === 'included' && !x.quote_only && x.annual_per_screen_month_cents !== null) {
          assert.ok(x.annual_per_screen_month_cents >= start.annual_per_screen_month_cents, `${p.id}: ${x.id} includes SSO more cheaply than sso_saml_starts_at`);
        }
      }
    }
    assert.ok(Array.isArray(p.sso_sources) && p.sso_sources.every(isUrl), `${p.id}: sso_sources`);
    assert.ok(typeof p.volume_discounts_note === 'string' && p.volume_discounts_note, `${p.id}: volume_discounts_note`);
    assert.ok(Array.isArray(p.volume_sources) && p.volume_sources.every(isUrl), `${p.id}: volume_sources`);
    for (const plan of p.plans) {
      const where = `${p.id}/${plan.id}`;
      assert.ok(['published', 'conflicting', 'not_published'].includes(plan.monthly_price_status), `${where}: monthly_price_status`);
      if (plan.monthly_price_status === 'not_published') assert.equal(plan.monthly_per_screen_cents, null, `${where}: no monthly price when none is published`);
      const b = plan.billing;
      assert.ok(b && typeof b === 'object', `${where}: billing`);
      for (const k of ['monthly_option', 'annual_option', 'annual_billed_upfront']) assert.ok(triBool(b[k]), `${where}: billing.${k}`);
      assert.ok(b.term === null || ['month_or_year', 'year', 'contract'].includes(b.term), `${where}: billing.term`);
      assert.ok(b.minimum_commitment === null || typeof b.minimum_commitment === 'string', `${where}: billing.minimum_commitment`);
      assert.equal(typeof b.notes, 'string', `${where}: billing.notes`);
      const s = plan.storage;
      assert.ok(s && typeof s === 'object', `${where}: storage`);
      for (const k of ['limit_gb', 'per_screen_gb', 'max_file_mb']) assert.ok(s[k] === null || (typeof s[k] === 'number' && s[k] > 0), `${where}: storage.${k}`);
      assert.ok(triBool(s.unlimited), `${where}: storage.unlimited`);
      assert.ok(Array.isArray(plan.volume_breaks), `${where}: volume_breaks is an array ([] = none published)`);
      let prev = 0;
      for (const vb of plan.volume_breaks) {
        assert.ok(Number.isInteger(vb.from_screens) && vb.from_screens > prev, `${where}: volume breaks ascend by from_screens`);
        assert.ok(isCents(vb.monthly_per_screen_cents) || isCents(vb.annual_per_screen_month_cents), `${where}: a volume break has a price in cents`);
        prev = vb.from_screens;
      }
    }
  }
});

test('no review date is in the future, and stale reviews raise a warning', (t) => {
  const today = new Date().toISOString().slice(0, 10);
  const dates = [['dataset', DATA.reviewed], ...DATA.providers.map((p) => [p.id, p.reviewed])];
  for (const [who, d] of dates) assert.ok(d <= today, `${who} reviewed ${d}, which is in the future`);
  const maxAgeMs = DATA.stale_after_days * 86400000;
  for (const p of DATA.providers) {
    const age = Date.now() - Date.parse(`${p.reviewed}T00:00:00Z`);
    if (age > maxAgeMs) {
      const msg = `WARNING: ${p.name} pricing was reviewed ${p.reviewed}, more than ${DATA.stale_after_days} days ago. Re-read ${p.pricing_url}.`;
      t.diagnostic(msg);
      console.warn(msg);
    }
  }
});

test('VENDORS (plan-copy tokens) is derived from the JSON, not typed separately', () => {
  assert.deepEqual(VENDORS, deriveVendors(DATA));
  for (const [id, v] of Object.entries(VENDORS)) {
    const p = DATA.providers.find((x) => x.id === id);
    const plan = (pid) => p.plans.find((x) => x.id === pid);
    assert.equal(v.name, p.name);
    assert.equal(v.asOf, p.reviewed);
    assert.equal(v.low * 100, plan(p.plan_copy.low_plan).annual_per_screen_month_cents);
    assert.equal(v.high * 100, plan(p.plan_copy.high_plan).annual_per_screen_month_cents);
    assert.ok(v.low <= v.high, `${id}: low <= high`);
    // low is the cheapest PAID tier on annual billing.
    const paid = p.plans.filter((x) => x.annual_per_screen_month_cents > 0).map((x) => x.annual_per_screen_month_cents);
    assert.equal(v.low * 100, Math.min(...paid), `${id}: low is the cheapest paid tier`);
  }
});

/* ───────── The owner's 22-screen regression cases (all figures verified 2026-12-21) ───────── */

// ScreenTinker's side: ONE plan row, matching what production returns today (GET /api/subscription/plans).
const ST_PRO = { ...FALLBACK_PLANS.pro };
const plan = (id) => DATA.providers.flatMap((p) => p.plans).find((x) => x.id === id);
const SCREENS = ST_PRO.max_devices;
const pct = (saved, of) => Math.round((saved / of) * 1000) / 10;   // one decimal place
// Competitor costs in cents, for `screens` billed screens.
const monthlyCents = (p, screens) => p.monthly_per_screen_cents * screens;
const yearlyCents = (p, screens) => p.annual_per_screen_month_cents * screens * 12;
const billed = (p, active) => Math.max(active, p.min_screens || 0);
const stMonthCents = Math.round(ST_PRO.price_monthly * 100);
const stYearCents = Math.round(ST_PRO.price_yearly * 100);

test('the ScreenTinker fixture is the production Pro plan', () => {
  assert.deepEqual(
    { screens: ST_PRO.max_devices, monthly: ST_PRO.price_monthly, yearly: ST_PRO.price_yearly },
    { screens: 22, monthly: 99, yearly: 989 });
});

test('22 screens: OptiSigns Pro Plus vs ScreenTinker Pro', () => {
  const p = plan('optisigns-pro-plus');
  assert.equal(monthlyCents(p, SCREENS), 33000);             // 22 x $15
  assert.equal(yearlyCents(p, SCREENS), 356400);             // 22 x $13.50 x 12
  const saveMonth = monthlyCents(p, SCREENS) - stMonthCents;
  const saveYear = yearlyCents(p, SCREENS) - stYearCents;
  assert.equal(saveMonth, 23100);
  assert.equal(pct(saveMonth, monthlyCents(p, SCREENS)), 70.0);
  assert.equal(saveYear, 257500);
  assert.equal(pct(saveYear, yearlyCents(p, SCREENS)), 72.3);
});

test('22 screens: Yodeck Enterprise vs ScreenTinker Pro', () => {
  const p = plan('yodeck-enterprise');
  // ⚠️ The monthly figure is the pricing page's monthly-tab price. A Yodeck doc says the base rate applies only when
  // paying annually upfront, so a month-to-month checkout price may be higher (monthly_price_status 'conflicting').
  // The annual figures below are not affected.
  assert.equal(p.monthly_price_status, 'conflicting');
  assert.equal(monthlyCents(p, SCREENS), 35200);             // 22 x $16
  assert.equal(yearlyCents(p, SCREENS), 422400);             // same $16 on annual billing
  const saveMonth = monthlyCents(p, SCREENS) - stMonthCents;
  const saveYear = yearlyCents(p, SCREENS) - stYearCents;
  assert.equal(saveMonth, 25300);
  assert.equal(pct(saveMonth, monthlyCents(p, SCREENS)), 71.9);
  assert.equal(saveYear, 323500);
  assert.equal(pct(saveYear, yearlyCents(p, SCREENS)), 76.6);
});

test('22 screens over 5 years at unchanged annual rates', () => {
  const years = 5;
  const st = stYearCents * years;
  const opti = yearlyCents(plan('optisigns-pro-plus'), SCREENS) * years;
  const yodeck = yearlyCents(plan('yodeck-enterprise'), SCREENS) * years;
  assert.equal(st, 494500);
  assert.equal(opti, 1782000);
  assert.equal(yodeck, 2112000);
  assert.equal(opti - st, 1287500);
  assert.equal(yodeck - st, 1617500);
});

test('22 active screens on OptiSigns Enterprise are billed at its 25-screen minimum', () => {
  const p = plan('optisigns-enterprise');
  assert.equal(p.min_screens, 25);
  const year = yearlyCents(p, billed(p, SCREENS));
  assert.equal(year, 1215000);                               // 25 x $40.50 x 12
  assert.equal(year - stYearCents, 1116100);
  assert.equal(pct(year - stYearCents, year), 91.9);
});
