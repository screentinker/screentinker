'use strict';
/*
 * Plan figures on the marketing pages, filled from the plans table when a page is sent.
 *
 * The pages used to type "up to 15 screens", "$989" and "$1,440-2,160" by hand in about fifty
 * places. A plan edited in the Platform admin (Pro went to 22 screens) left every one of them wrong,
 * and the comparison rows did their arithmetic on the stale number. Now a page writes a token and
 * this module answers it from the same `plans` rows that /api/subscription/plans returns, so a plan
 * edit is a page edit, with no copy to chase.
 *
 * Tokens (in the HTML, including JSON-LD):
 *   {{plan:<id>.screens}}        max_devices                      22
 *   {{plan:<id>.screens_noun}}   the same with its noun           22 screens (1 screen)
 *   {{plan:<id>.monthly}}        price_monthly                    $99
 *   {{plan:<id>.yearly}}         price_yearly                     $989
 *   {{plan:<id>.storage}}        max_storage_mb as GB or MB       20 GB
 *   {{plan:<id>.per_screen}}     yearly / screens / 12            $3.75
 *   {{plan:<id>.yearly_number}}  price_yearly, bare (for JSON-LD) 989
 *   {{plan:<id>.monthly_number}} price_monthly, bare              99
 *   {{rival:<vendor>.year@<n>}}  that vendor's range for n screens for a year     $1,760-2,640
 *   {{rival:<vendor>.month@<n>}} the same for one month                           $176-264
 *   {{rival:<vendor>.rate}}      the per-screen monthly range                     $8-12
 *   {{rival:<vendor>.top_year@<n>}} the upper rate only, for a year (the live-data tier)  $2,640
 *   {{pricing:sso}} / {{pricing:features}}  the pricing page's SSO-cost and included-features sections (HTML)
 *   {{pricing:fourway}} {{pricing:fourway-note}} {{pricing:plans}} {{pricing:fit}} {{pricing:forecast}}
 *   {{pricing:sources}} {{pricing:included}}  the four-way comparison in its default state (22 screens,
 *                                SAML SSO, annual), rendered with the page's own code (HTML)
 *   {{crossover:<vendor>}}       the screen count from which the vendor's cheapest rate costs more
 *                                than the Pro plan each month                    13
 * <n> is a plan id (its screen count) or a whole number.
 *
 * ⚠️ TITLES AND META DESCRIPTIONS STAY LITERAL. The SEO tests measure them from the files, and a
 * token there would be measured as written. Nothing in <head> but JSON-LD uses a token.
 *
 * A token that cannot be answered (a plan deleted, a typo) becomes an empty string and is logged once:
 * a page with a gap is better than a page that shows "{{plan:...}}". test/plan-copy.test.js checks
 * that every token in every page resolves against the default plans, so a typo fails CI first.
 */

const rivals = require('./competitor-prices');

/*
 * Used ONLY for a plan the table does not have. A fresh self-hosted install seeds free, starter, pro
 * and enterprise (db/schema.sql) but no business, and the comparison rows name business; without
 * this they would read "Price ( screens/yr)". A plan that exists in the table always wins, so on the
 * hosted service every figure is the live one. (screentinker.com's plans on 2026-12-07.)
 */
const FALLBACK_PLANS = Object.freeze({
  free: { id: 'free', max_devices: 1, max_storage_mb: 500, price_monthly: 0, price_yearly: 0 },
  home: { id: 'home', max_devices: 2, max_storage_mb: 2048, price_monthly: 9.99, price_yearly: 99 },
  starter: { id: 'starter', max_devices: 8, max_storage_mb: 5120, price_monthly: 39, price_yearly: 389 },
  pro: { id: 'pro', max_devices: 22, max_storage_mb: 20480, price_monthly: 99, price_yearly: 989 },
  business: { id: 'business', max_devices: 50, max_storage_mb: 102400, price_monthly: 199, price_yearly: 1989 },
});
/*
 * The fallback fills in a plan the table does not have AT ALL. A plan that is in the table but
 * hidden (active = 0, how the Platform admin keeps a plan off the pricing page) is not missing: it
 * must not show, so its tokens answer nothing and it never falls back to the built-in figures.
 */
const withFallback = (plans) => ({ ...FALLBACK_PLANS, ...(plans || {}) });
const isHidden = (p) => !!p && p.active !== undefined && Number(p.active) === 0;

const TOKEN = /\{\{(plan|rival|crossover|cards|pricing):([a-z0-9_.@-]+)\}\}/g;

function money(v) {
  const n = Number(v) || 0;
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return '$' + (whole
    ? Math.round(n).toLocaleString('en-US')
    : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}
const range = (lo, hi) => (Math.abs(lo - hi) < 0.005 ? money(lo) : `${money(lo)}–${money(hi).slice(1)}`);

function storage(mb) {
  const n = Number(mb) || 0;
  if (n < 0) return 'unlimited';
  return n >= 1024 ? `${Math.round((n / 1024) * 10) / 10} GB` : `${n} MB`;
}

/** The answer to one token's body, or null. `plans` maps id -> row. */
function resolve(kind, body, plansIn) {
  const plans = withFallback(plansIn);
  if (kind === 'plan') {
    const m = /^([a-z0-9_-]+)\.([a-z_]+)$/.exec(body);
    const p = m && plans[m[1]];
    if (!p || isHidden(p)) return null;
    const screens = Number(p.max_devices);
    switch (m[2]) {
      case 'screens': return screens < 0 ? 'unlimited' : String(screens);
      // The count with its noun, so a sentence reads right for 1 or many: "1 screen", "2 screens".
      case 'screens_noun': return screens < 0 ? 'unlimited screens' : `${screens} ${screens === 1 ? 'screen' : 'screens'}`;
      case 'monthly': return money(p.price_monthly);
      case 'yearly': return money(p.price_yearly);
      case 'monthly_number': return String(Number(p.price_monthly) || 0);
      case 'yearly_number': return String(Number(p.price_yearly) || 0);
      case 'storage': return storage(p.max_storage_mb);
      // toFixed(2), exactly as the pricing card in landing.html computes it, so the two always agree.
      case 'per_screen': return screens > 0 ? `$${(Number(p.price_yearly) / screens / 12).toFixed(2)}` : null;
      default: return null;
    }
  }
  if (kind === 'rival') {
    const m = /^([a-z0-9-]+)\.([a-z_]+)(?:@([a-z0-9_-]+))?$/.exec(body);
    const r = m && rivals.VENDORS[m[1]];
    if (!r) return null;
    if (m[2] === 'rate') return range(r.low, r.high);
    let n = null;
    if (m[3] != null) n = /^\d+$/.test(m[3]) ? Number(m[3]) : (plans[m[3]] && !isHidden(plans[m[3]]) ? Number(plans[m[3]].max_devices) : null);
    if (!(n > 0)) return null;
    if (m[2] === 'year') return range(r.low * n * 12, r.high * n * 12);
    if (m[2] === 'month') return range(r.low * n, r.high * n);
    if (m[2] === 'top_year') return money(r.high * n * 12);
    return null;
  }
  if (kind === 'cards' && body === 'visible') return planCards(plansIn || {});
  if (kind === 'pricing' && PRICING_SECTIONS.includes(body)) return pricingSection(body, plansIn || {});
  if (kind === 'crossover') {
    const r = rivals.VENDORS[body];
    const pro = plans.pro;
    if (!r || !pro || isHidden(pro) || !(r.low > 0)) return null;
    return String(Math.floor(Number(pro.price_monthly) / r.low) + 1);
  }
  return null;
}

const escapeHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/*
 * The pricing page's cards, rendered on the server from the VISIBLE plans only (active = 1, in the
 * admin's sort order), so search engines and visitors without JavaScript see the real plan list.
 * The page's script draws the same cards again from /api/subscription/plans, with the billing toggle
 * and any running sale. Keep the two in step: same classes, same order, same rules.
 * Only rows read from the table count here; the built-in fallback never adds a card.
 */
const isQuoteSlot = (p) => p.name === 'enterprise' || (Number(p.max_devices) === -1 && !(Number(p.price_monthly) > 0));
function planCards(plans) {
  const rows = Object.values(plans || {})
    .filter((p) => p && !isHidden(p) && p.active !== undefined && !isQuoteSlot(p))
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  return rows.map((p) => {
    const paid = Number(p.price_monthly) > 0;
    const screens = Number(p.max_devices);
    const yearly = Number(p.price_yearly) > 0;
    const save = paid && yearly ? Math.round((1 - p.price_yearly / (p.price_monthly * 12)) * 100) : 0;
    const per = screens > 1 && yearly ? `<div class="per-screen"><strong>$${(p.price_yearly / screens / 12).toFixed(2)}</strong> per screen / month at ${screens} screens, billed annually</div>` : '';
    return `<div class="price-card${p.name === 'pro' ? ' featured' : ''}">
          <h3>${escapeHtml(p.display_name)}</h3>
          <div class="price">${paid ? `${money(p.price_monthly)}<span>/mo</span>` : 'Free<span></span>'}</div>
          <div class="yearly">${paid && yearly ? `or ${money(p.price_yearly)}/year (save ${save}%)` : '&nbsp;'}</div>
          ${per}
          <ul>
            <li>${screens === -1 ? 'Unlimited' : screens} device${screens !== 1 ? 's' : ''}</li>
            <li>${Number(p.max_storage_mb) === -1 ? 'Unlimited' : storage(p.max_storage_mb)} storage</li>
            <li>Remote control &amp; live view</li>
            ${p.remote_url ? '<li>Remote URL streaming</li>' : ''}
            ${p.priority_support ? '<li>Priority support</li>' : ''}
          </ul>
          <a href="/app#/login" class="btn ${paid ? 'btn-primary' : 'btn-outline'}">${paid ? 'Start Trial' : 'Get Started'}</a>
        </div>`;
  }).join('\n        ');
}

/*
 * The pricing page's "What does single sign-on actually cost?" and "Enterprise features. Included."
 * sections, rendered on the server with the SAME code the page's script runs
 * (frontend/js/cost-calculator.js), from the plan rows, data/feature-matrix.json and
 * data/competitor-pricing.json. Visitors without JavaScript and search engines get the real
 * comparison, and the three-year line appears only when these rows make it true. Hidden plans never
 * count. Anything missing or failing gives a plain link instead (no comparison, no claim), and the
 * page's script still draws the full section in the browser.
 */
let pricingData = null;
let pricingDataAt = 0;
function pricingInputs() {
  if (pricingData && Date.now() - pricingDataAt < 60000) return pricingData;
  const path = require('path');
  const fs = require('fs');
  let dir;
  try { dir = require('../config').frontendDir; } catch (e) { dir = null; }
  dir = dir || path.join(__dirname, '..', '..', 'frontend');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  // The calculator ships beside the server in every layout (server/ and frontend/ are siblings, as config.frontendDir assumes).
  pricingData = { calc: require('../../frontend/js/cost-calculator.js'), matrix: read('data/feature-matrix.json'), competitors: read('data/competitor-pricing.json') };
  pricingDataAt = Date.now();
  return pricingData;
}
const PRICING_SECTIONS = ['sso', 'features', 'fourway', 'fourway-note', 'plans', 'fit', 'forecast', 'sources', 'included'];
// The pricing page's "Most popular" plan, as js/pricing-page.js and planCards() above name it.
const FEATURED_PLAN = 'pro';
/*
 * The four-way comparison and its companions are the DEFAULT STATE of the page's calculator
 * (calc.fourWayDefaults(): 22 screens, SAML SSO, annual billing), so a visitor without JavaScript and a
 * search engine read exactly what the script would draw before anyone touches a control.
 */
function pricingSection(which, plans) {
  try {
    const rows = Object.values(plans).filter((p) => p && !isHidden(p) && (p.active === undefined || Number(p.active) === 1))
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
    if (!rows.length) throw new Error('no plans');
    const { calc, matrix, competitors } = pricingInputs();
    const d = { plans: calc.normalisePlans(rows), matrix: calc.normaliseMatrix(matrix), competitors: calc.normaliseCompetitors(competitors) };
    const today = new Date().toISOString().slice(0, 10);
    let out;
    if (which === 'sso') out = calc.renderSsoSection(calc.ssoComparison({ ...d, today }));
    else if (which === 'features') out = calc.renderFeatureTable(d);
    else if (which === 'included') out = calc.renderIncluded(d);
    else if (which === 'sources') out = calc.renderSources(d);
    else {
      const state = calc.fourWayDefaults();
      const res = calc.computeFourWay(state, d, today);
      if (which === 'fourway') out = calc.renderFourWayCards(res);
      else if (which === 'fourway-note') out = calc.esc(res.summary);
      else if (which === 'fit') out = calc.esc(calc.planFitText(res));
      else if (which === 'forecast') out = calc.renderForecast(calc.forecastFourWay(state, d));
      else if (which === 'plans') {
        const visible = rows.filter((p) => !isQuoteSlot(p) && calc.normalisePlans([p]).length);
        out = calc.renderPlanCards(visible, { cycle: state.billing, featured: FEATURED_PLAN, fitId: res.cloud.plan && res.cloud.status === 'priced' ? res.cloud.plan.id : null });
      }
    }
    const html = typeof out === 'string' ? out : out && out.s;
    if (typeof html === 'string' && html) return html;
  } catch (e) { /* fall through to the plain fallback */ }
  // Data missing or unreadable: no comparison and no claim, but a way forward.
  const FALLBACK = {
    sso: '<p><a class="btn btn-outline" href="/guides/digital-signage-without-per-screen-fees.html#scenario=sso-22">Work out the cost in the calculator</a></p>',
    features: '<p>See the <a href="/solutions/enterprise-digital-signage.html#security-by-plan">security controls on every plan</a>.</p>',
    included: '<p>See the <a href="/solutions/enterprise-digital-signage.html#security-by-plan">security controls on every plan</a>.</p>',
    fourway: '<p class="fw-fallback">The comparison could not be prepared just now. Our plans are listed below, and the calculator works it out in your browser.</p>',
    'fourway-note': '',
    plans: '<p>Our plans could not be listed just now. <a href="/app#/login">Start a free trial</a> or <a href="#enterprise-contact">talk to us</a>.</p>',
    fit: '',
    forecast: '<p>The forecast is worked out in your browser.</p>',
    sources: '<p>Sources and review dates are listed in the calculator.</p>',
  };
  return FALLBACK[which] || '';
}

const warned = new Set();
/** Replace every token in `html` from `plans` (id -> row). */
function fill(html, plans) {
  if (typeof html !== 'string' || html.indexOf('{{') === -1) return html;
  return html.replace(TOKEN, (all, kind, body) => {
    const v = resolve(kind, body, plans || {});
    if (v == null) {
      if (!warned.has(all)) { warned.add(all); console.warn(`[plan-copy] no value for ${all}`); }
      return '';
    }
    return v;
  });
}

/** Every token in `html`, as written. */
function tokens(html) {
  return [...String(html).matchAll(TOKEN)].map((m) => m[0]);
}

/*
 * The plans, read at most once a minute. A plan edit reaches the pages within a minute (and then the
 * edge cache's own lifetime), which is plenty for a price change.
 */
let cache = null;
let cachedAt = 0;
const TTL_MS = Number.isFinite(Number(process.env.PLAN_COPY_TTL_MS)) && process.env.PLAN_COPY_TTL_MS !== ''
  ? Number(process.env.PLAN_COPY_TTL_MS) : 60000;
function currentPlans(db, now = Date.now()) {
  if (cache && now - cachedAt < TTL_MS) return cache;
  const out = {};
  try {
    for (const p of db.prepare('SELECT id, name, display_name, active, sort_order, max_devices, max_storage_mb, price_monthly, price_yearly, remote_control, remote_url, priority_support FROM plans').all()) out[p.id] = p;
    cache = out;
    cachedAt = now;
  } catch (e) {
    if (cache) return cache;
  }
  return out;
}
function resetCache() { cache = null; cachedAt = 0; }

module.exports = { fill, tokens, resolve, currentPlans, resetCache, money, TOKEN, FALLBACK_PLANS, planCards, isQuoteSlot };
