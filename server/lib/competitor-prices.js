'use strict';
/*
 * Competitors' published per-screen prices, in ONE place: frontend/data/competitor-pricing.json.
 * The homepage ribbon, the comparison table, the /compare/ pages (through lib/plan-copy.js tokens)
 * and the cost calculator all read that file, so they can never disagree with each other again.
 *
 * ⚠️ EVERY FIGURE WAS READ OFF THE VENDOR'S OWN PRICING PAGE on the provider's `reviewed` date, and
 * every plan names its source. Re-read the page before changing one, update `reviewed`, and run
 * test/competitor-pricing.test.js (it warns when a review is older than `stale_after_days`).
 *
 * VENDORS keeps the shape plan-copy.js has always used, per screen per month on ANNUAL billing:
 *   low  = the vendor's cheapest paid tier     (provider.plan_copy.low_plan)
 *   high = the tier with live data / the API    (provider.plan_copy.high_plan)
 *   asOf = the provider's `reviewed` date
 * Money in the JSON is integer cents; VENDORS is in dollars.
 */
const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '..', '..', 'frontend', 'data', 'competitor-pricing.json');
const DATA = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));

// The vendors plan-copy tokens name ({{rival:<id>...}}). Others in the JSON are data only.
const TOKEN_VENDORS = ['yodeck', 'optisigns', 'screencloud'];

function annualDollars(provider, planId) {
  const plan = (provider.plans || []).find((p) => p.id === planId);
  if (!plan || !Number.isInteger(plan.annual_per_screen_month_cents)) {
    throw new Error(`competitor-pricing.json: ${provider.id} plan_copy names ${planId}, which has no annual price`);
  }
  return plan.annual_per_screen_month_cents / 100;
}

function deriveVendors(data) {
  const out = {};
  for (const id of TOKEN_VENDORS) {
    const p = (data.providers || []).find((x) => x.id === id);
    if (!p || !p.plan_copy) throw new Error(`competitor-pricing.json: no plan_copy for ${id}`);
    out[id] = Object.freeze({
      name: p.name,
      low: annualDollars(p, p.plan_copy.low_plan),
      high: annualDollars(p, p.plan_copy.high_plan),
      asOf: p.reviewed,
    });
  }
  return Object.freeze(out);
}

const VENDORS = deriveVendors(DATA);

module.exports = { VENDORS, DATA, DATA_FILE, deriveVendors };
