'use strict';
/*
 * Competitors' published per-screen prices, in ONE place. The homepage ribbon, the comparison table
 * and the /compare/ pages all compute from these through lib/plan-copy.js tokens, so they can never
 * disagree with each other again.
 *
 * ⚠️ EVERY FIGURE WAS READ OFF THE VENDOR'S OWN PRICING PAGE on the date in `asOf`. Re-read the page
 * before changing one, update `asOf`, and keep `low` = their cheapest paid tier and `high` = the tier
 * with live data and integrations, both per screen per month on annual billing where offered.
 *   Yodeck      $8 (Standard) / $12 (Premium: data dashboards, API) / $16
 *   OptiSigns   $9 annual / $10 monthly (Standard); $13.50 annual / $15 monthly (Pro Plus: data, API)
 *   ScreenCloud $20 (Core) / $30 (Pro: dashboards), billed annually
 */
const VENDORS = Object.freeze({
  yodeck: Object.freeze({ name: 'Yodeck', low: 8, high: 12, asOf: '2026-09-24' }),
  optisigns: Object.freeze({ name: 'OptiSigns', low: 9, high: 13.5, asOf: '2026-09-24' }),
  screencloud: Object.freeze({ name: 'ScreenCloud', low: 20, high: 30, asOf: '2026-09-24' }),
});

module.exports = { VENDORS };
