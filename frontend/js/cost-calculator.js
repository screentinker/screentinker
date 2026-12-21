/*
 * The digital signage cost calculator, and the pricing page's single sign-on comparison.
 *
 * Used by /guides/digital-signage-without-per-screen-fees.html (the full calculator) and /pricing
 * (the "What does single sign-on actually cost?" and "Enterprise features. Included." sections).
 * One implementation for both, so the two pages can never disagree.
 *
 * A file, not inline script: both pages are served under the dashboard's Content-Security-Policy
 * (server.js DASHBOARD_CSP: script-src 'self', script-src-attr 'none').
 *
 * Three parts:
 *   1. Pure functions (no DOM, no network): parsing, plan choice, costs in INTEGER CENTS, projections,
 *      exports. Exported as window.STCostCalc in the browser and module.exports in Node, so the tests
 *      run the arithmetic the page runs.
 *   2. HTML renderers (pure, every value escaped) for the pricing sections. Pure so the server can
 *      render the same markup for visitors without JavaScript once a plan-copy token calls them.
 *   3. Page wiring, which runs only when the page holds the matching elements.
 *
 * ⚠️ NO PLAN FACTS IN THIS FILE. Plan names, screen limits, storage, prices, quote status and which
 * plan is the lowest that fits all come from the plans table: GET /api/subscription/plans in the
 * browser (public, active rows only: server/routes/subscription.js), or the token-filled
 * #st-plan-data block on the guide when that request fails. Competitor prices come from
 * /data/competitor-pricing.json and ScreenTinker's feature availability from
 * /data/feature-matrix.json, both same-origin. The only numbers here are ASSUMPTIONS the pages show
 * and label (self-hosting estimates, hypothetical rates, input limits).
 *
 * Privacy: nothing typed into the calculator leaves the browser or is stored. The page fetches the
 * three same-origin JSON files and nothing else; it never calls a vendor's site. Inputs never go
 * into the URL. The only thing read from the URL is an allowlisted preset name (#scenario=sso-22).
 */
(function (root, factory) {
  'use strict';
  const calcModule = factory();
  if (typeof module === 'object' && module.exports) module.exports = calcModule;
  if (root && typeof root === 'object') root.STCostCalc = calcModule;
  if (typeof document !== 'undefined' && calcModule) {
    const go = () => { calcModule.mountCalculator(document); calcModule.mountPricing(document); calcModule.mountFourWay(document); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go);
    else go();
  }
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ═════════════════════════════ assumptions (all shown on the pages) ═════════════════════════════ */

  const HYPOTHETICAL_RATES = Object.freeze([8, 12, 20]);     // $/screen/month, the guide's example table
  const DEFAULT_RATE = 10;                                    // the calculator's starting per-screen rate
  const DEFAULT_SCREENS = 10;
  const ADMIN_HOURLY = 50;
  const SSO_SCREENS = 22;                                     // the pricing page's SSO example fleet
  // Self-hosting estimate by fleet size: infrastructure $/month (server or VPS, storage, bandwidth,
  // domain), backups $/month, admin hours/month. Never zero.
  const SELF_HOST_GUIDE = Object.freeze([
    Object.freeze({ upTo: 10, infra: 10, backup: 0, hours: 1 }),
    Object.freeze({ upTo: 100, infra: 25, backup: 0, hours: 2 }),
    Object.freeze({ upTo: 500, infra: 60, backup: 0, hours: 4 }),
    Object.freeze({ upTo: Infinity, infra: 120, backup: 0, hours: 8 }),
  ]);
  const LIMITS = Object.freeze({
    screens: Object.freeze({ min: 1, max: 100000 }),
    money: Object.freeze({ min: 0, max: 100000000 }),         // dollars
    hours: Object.freeze({ min: 0, max: 10000 }),
    percent: Object.freeze({ min: 0, max: 1000 }),
    storageGb: Object.freeze({ min: 0, max: 1000000 }),
  });
  const YEARS = 5;
  // Third-party trademarks, marked on the visible label (picker, column heading) only; ids and data stay plain.
  const TRADEMARKS = Object.freeze({ yodeck: 'Yodeck\u2122', optisigns: 'OptiSigns\u2122' });
  const tmName = (provider) => (provider && TRADEMARKS[provider.id]) || (provider ? provider.name : '');
  const TM_NOTICE = 'Yodeck\u2122 and OptiSigns\u2122 are trademarks of their respective owners. Other product names are trademarks of their respective owners. ScreenTinker is not affiliated with or endorsed by them.';

  // The capability ids shared by competitor-pricing.json and feature-matrix.json. Labels here are
  // only the fallback when the data file has none.
  const FEATURES = Object.freeze([
    ['sso_saml', 'Single sign-on (SAML)'], ['sso_oidc', 'Single sign-on (OpenID Connect)'],
    ['enforce_sso', 'Enforced single sign-on'], ['rbac', 'Roles and permissions'], ['mfa', 'Multi-factor authentication'],
    ['approvals', 'Content approvals'], ['version_history', 'Version history'], ['audit_log', 'Activity log'], ['api', 'API access'],
  ].map(([id, label]) => Object.freeze({ id, label })));
  const FEATURE_IDS = FEATURES.map((f) => f.id);
  const MODES = Object.freeze({
    general: Object.freeze({ label: 'General signage', requirements: Object.freeze([]) }),
    sso: Object.freeze({ label: 'Enterprise single sign-on', requirements: Object.freeze(['sso_saml']) }),
    advanced: Object.freeze({ label: 'Advanced enterprise', requirements: Object.freeze(['sso_saml', 'enforce_sso', 'rbac', 'mfa', 'approvals', 'version_history', 'audit_log', 'api']) }),
    custom: Object.freeze({ label: 'Custom', requirements: Object.freeze([]) }),
  });
  // Preset scenarios a link may name (#scenario=<name>). Allowlisted: nothing else is read from the URL.
  const SCENARIOS = Object.freeze({
    // The owner's SSO reference: OptiSigns (its cheapest verified SSO plan for 22 screens is chosen from
    // the data). The provider id is data, not a price; the visitor can change it.
    'sso-22': Object.freeze({ screens: SSO_SCREENS, mode: 'sso', billing: 'annual', providerId: 'optisigns' }),
    'general-10': Object.freeze({ screens: 10, mode: 'general', billing: 'annual' }),
    'advanced-50': Object.freeze({ screens: 50, mode: 'advanced', billing: 'annual' }),
  });

  // What a status means for "does this option meet the requirement?"
  //   ok            meets it, at no extra cost
  //   note          meets it, with a condition the page states (beta, platform limits, your own IdP)
  //   unknown_cost  meets it for an extra fee whose amount we do not know: the total becomes unknown
  //   missing       does not meet it
  //   unresolved    not verified: shown as unresolved, never a definitive recommendation
  const ST_STATUS = Object.freeze({
    included: 'ok', configurable: 'ok', platform_limited: 'note', beta: 'note', external_subscription: 'note',
    paid: 'unknown_cost', unavailable: 'missing', tier_specific: 'unresolved', unverified: 'unresolved',
  });
  const RIVAL_STATUS = Object.freeze({ included: 'ok', addon: 'unknown_cost', not_included: 'missing', unverified: 'unresolved' });
  const STATUS_WORDS = Object.freeze({
    included: 'Included', configurable: 'Included (configure it)', platform_limited: 'Included, with platform limits',
    beta: 'Included (beta)', external_subscription: 'Included; needs your own identity or service subscription',
    paid: 'Extra fee (amount not published)', unavailable: 'Not available', tier_specific: 'Depends on the plan (unresolved)',
    unverified: 'Not verified (unresolved)', addon: 'Add-on (extra fee)', not_included: 'Not included',
  });

  /* ═════════════════════════════ money in integer cents ═════════════════════════════ */

  const isCents = (v) => Number.isInteger(v);
  const toCents = (dollars) => {
    if (dollars === null || dollars === undefined || dollars === '') return null;
    const n = Number(dollars);
    return Number.isFinite(n) ? Math.round(n * 100) : null;
  };
  /* Sum that stays unknown (null) if any part is unknown. Never substitutes zero. */
  const addC = (...xs) => { let t = 0; for (const x of xs) { if (!isCents(x)) return null; t += x; } return t; };
  const subC = (a, b) => (isCents(a) && isCents(b) ? a - b : null);
  const mulC = (a, n) => (isCents(a) && Number.isFinite(n) ? Math.round(a * n) : null);
  const divC = (a, n) => (isCents(a) && n > 0 ? Math.round(a / n) : null);

  /* "$1,234" for whole dollars, "$1,234.56" otherwise; "-$5" negative; "Unknown" for unknown. */
  function formatCents(c, unknownText = 'Unknown') {
    if (!isCents(c)) return unknownText;
    const neg = c < 0;
    const a = Math.abs(c);
    const dollars = Math.floor(a / 100);
    const cents = a % 100;
    const s = dollars.toLocaleString('en-US') + (cents ? '.' + String(cents).padStart(2, '0') : '');
    return (neg ? '-$' : '$') + s;
  }
  const formatMoney = (dollars) => formatCents(toCents(Number(dollars) || 0));

  /* Savings = existing minus proposed. Percentage = savings / existing, explicit when it cannot be. */
  function savingOf(existing, proposed) {
    const cents = subC(existing, proposed);
    let percent = null;
    let percentNote = '';
    if (!isCents(existing) || !isCents(proposed)) percentNote = 'unknown';
    else if (existing === 0) percentNote = 'not defined (current cost is $0)';
    else percent = Math.round((cents / existing) * 1000) / 10;
    return { cents, percent, percentNote, direction: !isCents(cents) ? 'unknown' : cents > 0 ? 'saves' : cents < 0 ? 'costs more' : 'same cost' };
  }
  function describeSaving(s) {
    if (!s || !isCents(s.cents)) return 'Unknown';
    const pct = s.percent == null ? (s.percentNote ? ` (percentage ${s.percentNote})` : '') : ` (${Math.abs(s.percent)}%)`;
    if (s.cents === 0) return '$0, same cost';
    return s.cents > 0 ? `Saves ${formatCents(s.cents)}${pct}` : `Costs ${formatCents(-s.cents)} more${pct}`;
  }

  /* ═════════════════════════════ parsing and validation ═════════════════════════════ */

  /* A number from what a person typed: "1,000", "$12.50", " 7 ". Blank is null, anything else NaN. */
  function parseNumber(raw) {
    if (raw == null) return null;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    const s = String(raw).trim().replace(/[$,\s%]/g, '');
    if (s === '') return null;
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  /*
   * One field -> { value, message, state }. state: 'ok' | 'blank' | 'invalid' | 'clamped'.
   * blank: { blank: 'unknown' } keeps it null (unknown); { blank: 0 } counts it as none, and says so;
   * { blank: 'required' } makes it invalid.
   */
  function readField(raw, opts) {
    const { min, max, integer, blank, label } = opts;
    const n = parseNumber(raw);
    if (n === null) {
      if (blank === 'required') return { value: null, state: 'invalid', message: `Enter ${label}.` };
      if (blank === 'unknown') return { value: null, state: 'blank', message: '' };
      return { value: blank, state: 'blank', message: '' };
    }
    if (Number.isNaN(n)) {
      if (blank === 'required') return { value: null, state: 'invalid', message: `"${String(raw).slice(0, 40)}" is not a number. Enter ${label}.` };
      return { value: blank === 'unknown' ? null : blank, state: 'invalid', message: `"${String(raw).slice(0, 40)}" is not a number, so it is ${blank === 'unknown' ? 'treated as unknown' : 'counted as none'}.` };
    }
    let v = n;
    let message = '';
    let state = 'ok';
    if (integer && !Number.isInteger(v)) { v = Math.ceil(v); message = `Rounded up to ${v.toLocaleString('en-US')}.`; state = 'clamped'; }
    if (v < min) {
      if (blank === 'required') return { value: null, state: 'invalid', message: `Enter at least ${min.toLocaleString('en-US')}.` };
      v = min; message = `Cannot be below ${min.toLocaleString('en-US')}, so counted as ${min.toLocaleString('en-US')}.`; state = 'clamped';
    } else if (v > max) {
      v = max; message = `Capped at ${max.toLocaleString('en-US')}.`; state = 'clamped';
    }
    return { value: v, state, message };
  }

  const pickEnum = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);

  /*
   * The whole form, from raw strings, to a scenario with money in cents. Returns
   * { ok, scenario, messages }. ok is false only when the screen count is unusable.
   */
  function validateScenario(raw) {
    const r = raw || {};
    const m = {};
    const money = (key, label, blank) => {
      const f = readField(r[key], { ...LIMITS.money, blank, label });
      m[key] = f.message;
      return f.value == null ? null : toCents(f.value);
    };
    const screensF = readField(r.screens, { ...LIMITS.screens, integer: true, blank: 'required', label: 'the number of screens (a whole number, 1 or more)' });
    m.screens = screensF.message;
    const futureF = readField(r.future, { ...LIMITS.screens, integer: true, blank: 'unknown', label: 'a future screen count' });
    m.future = futureF.message;
    const mode = pickEnum(r.mode, Object.keys(MODES), 'general');
    let requirements = Array.isArray(r.requirements) ? r.requirements.filter((id) => FEATURE_IDS.includes(id)) : MODES[mode].requirements.slice();
    requirements = [...new Set(requirements)];
    const storageF = readField(r.storageGb, { ...LIMITS.storageGb, blank: 'unknown', label: 'storage in GB' });
    m.storageGb = storageF.message;
    const hoursF = readField(r.adminHours, { ...LIMITS.hours, blank: 0, label: 'admin hours' });
    m.adminHours = hoursF.message;
    const growthKind = pickEnum(r.growthKind, ['none', 'target', 'add', 'percent'], futureF.value ? 'target' : 'none');
    const growthF = readField(r.growthValue, { ...(growthKind === 'percent' ? LIMITS.percent : LIMITS.screens), min: 0, integer: growthKind !== 'percent', blank: 0, label: 'growth' });
    m.growthValue = growthF.message;
    const targetYearF = readField(r.targetYear, { min: 2, max: YEARS, integer: true, blank: 3, label: 'a year' });
    m.targetYear = targetYearF.message;
    const reuseF = readField(r.reusePlayers, { min: 0, max: LIMITS.screens.max, integer: true, blank: 'unknown', label: 'players reused' });
    m.reusePlayers = reuseF.message;

    const scenario = {
      mode, requirements,
      providerId: String(r.providerId || 'unknown'),
      screens: screensF.value,
      billing: pickEnum(r.billing, ['annual', 'monthly'], 'annual'),
      growth: {
        kind: growthKind,
        target: futureF.value,
        value: growthF.value || 0,
        targetYear: targetYearF.value,
      },
      current: {
        model: pickEnum(r.currentModel, ['per_screen', 'flat'], 'per_screen'),
        amountCents: money('currentAmount', 'your current price', 'unknown'),
        period: pickEnum(r.currentPeriod, ['month', 'year'], 'month'),
        negotiated: !!r.negotiated,
        extrasMonthlyCents: money('currentExtras', 'add-on costs', 0),
        quoteAnnualCents: money('providerQuote', 'a quote', 'unknown'),
        manualCreditCents: money('manualCredit', 'a first-year adjustment', 0),
      },
      storageMb: storageF.value == null ? null : Math.round(storageF.value * 1024),
      cloud: {
        extrasMonthlyCents: money('cloudExtras', 'support or upgrades', 0),
        quoteAnnualCents: money('cloudQuote', 'a quote', 'unknown'),
      },
      selfHosted: {
        useSuggested: r.selfSuggested !== false && r.selfSuggested !== 'false',
        infraMonthlyCents: money('selfInfra', 'infrastructure', 0),
        backupMonthlyCents: money('selfBackup', 'backups', 0),
        adminHours: hoursF.value,
        hourlyCents: money('selfRate', 'an hourly rate', 0),
        supportMonthlyCents: money('selfSupport', 'support', 0),
      },
      oneTime: {
        migrationCents: money('migration', 'a migration cost', 0),
        playerCents: money('playerCost', 'a player cost', 0),
        reusePlayers: reuseF.value,              // null = all reused (the stated default)
      },
      applyIncentives: !!r.applyIncentives,
    };
    m.general = '';
    if (!scenario.selfHosted.useSuggested && addC(scenario.selfHosted.infraMonthlyCents, scenario.selfHosted.backupMonthlyCents,
      mulC(scenario.selfHosted.hourlyCents, scenario.selfHosted.adminHours), scenario.selfHosted.supportMonthlyCents) === 0) {
      m.general = 'Self-hosting is set to cost nothing. It never really does: a server, power, backups and somebody\'s time all cost something.';
    }
    return { ok: scenario.screens != null, scenario, messages: m };
  }

  /* An allowlisted preset from "#scenario=sso-22" (or "?scenario="). Anything else: null. */
  function parseScenarioHash(hash) {
    const m = /^[#?]?scenario=([a-z0-9-]{1,32})$/.exec(String(hash || ''));
    return m && Object.prototype.hasOwnProperty.call(SCENARIOS, m[1]) ? { name: m[1], ...SCENARIOS[m[1]] } : null;
  }

  /* ═════════════════════════════ data: plans, feature matrix, competitors ═════════════════════════════ */

  const num = (v) => {
    if (v === null || v === undefined || v === '') return NaN;
    if (v === 'unlimited') return -1;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };

  /*
   * Plan rows (GET /api/subscription/plans, or the guide's token block) as the calculator uses them.
   * The same rules as the pricing page (js/pricing-page.js) and lib/plan-copy.js:
   *   active = 0 is hidden: skipped. A row whose figures did not resolve (a hidden plan's tokens fill
   *   as "") is skipped. The quote slot (name 'enterprise', or unlimited with no monthly price) is
   *   never priced. max_devices / max_storage_mb of -1 mean unlimited.
   */
  function normalisePlans(rows) {
    if (!Array.isArray(rows)) return [];
    const out = [];
    for (const p of rows) {
      if (!p || typeof p !== 'object') continue;
      if (p.active === false || (p.active !== undefined && p.active !== null && p.active !== '' && Number(p.active) === 0)) continue;
      const screens = num(p.max_devices);
      const monthly = num(p.price_monthly);
      const yearly = num(p.price_yearly);
      const storage = num(p.max_storage_mb);
      const id = String(p.id || p.name || '');
      const name = String(p.name || p.id || '');
      if (!id) continue;
      const quote = name === 'enterprise' || (screens === -1 && !(monthly > 0));
      if (!quote && (!(screens === -1 || screens >= 1) || !(monthly >= 0))) continue;
      out.push({
        id, name, quote,
        label: String(p.display_name || '').trim() || (id.charAt(0).toUpperCase() + id.slice(1)),
        screens: screens === -1 ? Infinity : screens,
        storageMb: storage === -1 ? Infinity : (storage >= 0 ? storage : null),
        monthlyCents: monthly >= 0 ? toCents(monthly) : 0,
        yearlyCents: yearly >= 0 ? toCents(yearly) : 0,
        prioritySupport: Number(p.priority_support) === 1,
        flags: { remote_control: Number(p.remote_control) === 1, remote_url: Number(p.remote_url) === 1, priority_support: Number(p.priority_support) === 1 },
        sort: Number(p.sort_order) || 0,
      });
    }
    return out.sort((a, b) => a.sort - b.sort);
  }

  const asLinks = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).map((x) => (typeof x === 'string' ? { url: x, label: '' } : (x && typeof x === 'object' ? { url: String(x.url || x.href || ''), label: String(x.label || x.title || x.text || '') } : null)))
    .filter((x) => x && x.url);

  /*
   * The shared capability ids (competitor-pricing.json) and the ids feature-matrix.json uses for the
   * same thing, where they differ. A shared id the matrix names directly always wins.
   */
  const MATRIX_ALIASES = Object.freeze({ rbac: 'roles', mfa: 'mfa_totp', audit_log: 'activity_log', api: 'rest_api' });
  /* Turn a repository evidence path ("server/lib/saml.js:184") into a link to the public source. */
  const REPO = 'https://github.com/screentinker/screentinker/blob/main/';
  function evidenceLink(e) {
    const m = /^([A-Za-z0-9_./-]+?)(?::(\d+))?$/.exec(String(e || ''));
    if (!m || m[1].includes('..')) return null;
    return { url: REPO + m[1] + (m[2] ? '#L' + m[2] : ''), label: m[1] + (m[2] ? ':' + m[2] : '') };
  }

  /* feature-matrix.json -> { byId, reviewed }. A feature or tier it does not list is 'unverified'. */
  function normaliseMatrix(json) {
    const byId = new Map();
    const list = json && Array.isArray(json.features) ? json.features : [];
    for (const f of list) {
      if (!f || typeof f !== 'object' || !f.id) continue;
      const status = f.status && typeof f.status === 'object' ? f.status : (f.tiers && typeof f.tiers === 'object' ? f.tiers : {});
      byId.set(String(f.id), {
        id: String(f.id),
        label: String(f.label || f.name || (FEATURES.find((x) => x.id === f.id) || {}).label || f.id),
        status: Object.fromEntries(Object.entries(status).map(([k, v]) => [k, typeof v === 'object' && v ? String(v.status || 'unverified') : String(v)])),
        planFlag: f.plan_flag ? String(f.plan_flag) : null,
        note: String(f.note || ''),
        evidence: (Array.isArray(f.evidence) ? f.evidence : (f.evidence ? [f.evidence] : [])).map((e) => (typeof e === 'string' && !/^https?:/.test(e) ? evidenceLink(e) : asLinks(e)[0])).filter(Boolean),
        docs: asLinks(f.docs),
      });
    }
    for (const [shared, own] of Object.entries(MATRIX_ALIASES)) if (!byId.has(shared) && byId.has(own)) byId.set(shared, { ...byId.get(own), id: shared });
    return { byId, reviewed: json && json.reviewed ? String(json.reviewed) : null, present: list.length > 0 };
  }
  const featureLabel = (matrix, id) => (matrix && matrix.byId.get(id) ? matrix.byId.get(id).label : ((FEATURES.find((f) => f.id === id) || {}).label || id));
  /*
   * A ScreenTinker tier's status for a capability. 'tier_specific' is decided by the plan row's flag
   * (the matrix names it in plan_flag), so a plan edit in the Platform admin changes the answer.
   */
  const stStatus = (matrix, id, tier, plan) => {
    const f = matrix && matrix.byId.get(id);
    const s = f && f.status[tier];
    if (s === 'tier_specific' && f.planFlag && plan && plan.flags && Object.prototype.hasOwnProperty.call(plan.flags, f.planFlag)) {
      return plan.flags[f.planFlag] ? 'included' : 'unavailable';
    }
    return s && Object.prototype.hasOwnProperty.call(ST_STATUS, s) ? s : 'unverified';
  };

  const centsField = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

  /* competitor-pricing.json -> providers with integer-cent plans. Bad figures become unknown (null). */
  function normaliseCompetitors(json) {
    const providers = [];
    for (const p of (json && Array.isArray(json.providers) ? json.providers : [])) {
      if (!p || typeof p !== 'object' || !p.id) continue;
      const reviewed = p.reviewed ? String(p.reviewed) : (json && json.reviewed ? String(json.reviewed) : null);
      const sources = [...(p.pricing_url ? [{ url: String(p.pricing_url), label: 'Pricing page' }] : []), ...asLinks(p.sources)]
        .map((x) => ({ ...x, reviewed }));
      const normIncentives = (list) => (Array.isArray(list) ? list : []).filter((x) => x && x.id).map((x) => ({
        id: String(x.id), kind: pickEnum(x.kind, ['one_time_credit', 'included_hardware', 'discount'], 'unknown'),
        perScreenCents: centsField(x.amount_per_screen_cents), listValueCents: centsField(x.list_value_cents),
        percent: Number.isFinite(x.percent) ? x.percent : null,
        exclusiveWith: (Array.isArray(x.mutually_exclusive_with) ? x.mutually_exclusive_with : []).map(String),
        appliesTo: Array.isArray(x.applies_to_plans) ? x.applies_to_plans.map(String) : null,
        firstYearOnly: !!x.first_year_only, verified: x.verified === true,
        requiresAnnual: x.cadence === 'annual' || !!x.requires_annual,
        conditions: String(x.conditions || ''), source: safeHref(x.source) ? String(x.source) : null,
        label: String(x.label || x.name || ((({ included_hardware: 'Hardware offer: ', one_time_credit: 'Credit: ', discount: 'Discount: ' })[x.kind] || '') + (firstSentence(x.conditions) || x.id))),
      }));
      providers.push({
        id: String(p.id), name: String(p.name || p.id), sources,
        reviewed,
        ssoStartsAt: p.sso_saml_starts_at ? String(p.sso_saml_starts_at) : null,
        ssoNote: String(p.sso_note || ''),
        volumeNote: String(p.volume_discounts_note || ''),
        incentives: normIncentives(p.incentives),
        plans: (Array.isArray(p.plans) ? p.plans : []).filter((x) => x && x.id).map((x) => ({
          id: String(x.id), label: String(x.name || x.label || x.id),
          monthlyCents: x.monthly_price_status === 'not_published' || (x.billing && x.billing.monthly_option === false) ? null : centsField(x.monthly_per_screen_cents),
          annualMonthCents: x.billing && x.billing.annual_option === false ? null : centsField(x.annual_per_screen_month_cents),
          minScreens: Number.isInteger(x.min_screens) && x.min_screens > 0 ? x.min_screens : 1,
          // Optional volume pricing: [{ min_screens, monthly_per_screen_cents, annual_per_screen_month_cents }].
          // The break with the highest min_screens at or below the billed count sets the rate for every screen.
          volumeBreaks: (Array.isArray(x.volume_breaks) ? x.volume_breaks : []).filter((v) => v && Number.isInteger(v.min_screens) && v.min_screens > 0)
            .map((v) => ({ minScreens: v.min_screens, monthlyCents: centsField(v.monthly_per_screen_cents), annualMonthCents: centsField(v.annual_per_screen_month_cents) }))
            .sort((a, b) => a.minScreens - b.minScreens),
          annualCommitment: x.annual_commitment === true,
          terms: String(x.terms || ''),
          // published | conflicting | not_published. 'conflicting': the vendor's own pages disagree, so a
          // figure built on it is shown with that caveat and never as a certain saving.
          monthlyPriceStatus: ['published', 'conflicting', 'not_published'].includes(x.monthly_price_status) ? x.monthly_price_status : 'published',
          billing: x.billing && typeof x.billing === 'object' ? {
            monthlyOption: x.billing.monthly_option === false ? false : (x.billing.monthly_option === true ? true : null),
            annualOption: x.billing.annual_option === false ? false : (x.billing.annual_option === true ? true : null),
            upfront: x.billing.annual_billed_upfront === true,
            term: x.billing.term ? String(x.billing.term) : null,
            minimumCommitment: x.billing.minimum_commitment ? String(x.billing.minimum_commitment) : null,
            notes: String(x.billing.notes || ''),
          } : null,
          storageNote: x.storage && typeof x.storage === 'object' ? String(x.storage.notes || '') : '',
          maxScreens: Number.isInteger(x.max_screens) && x.max_screens > 0 ? x.max_screens : Infinity,
          quoteOnly: !!x.quote_only,
          verified: x.verified !== false,
          features: x.features && typeof x.features === 'object' ? x.features : {},
          incentives: normIncentives(x.incentives),
          notes: String(x.notes || x.service_notes || ''),
          sources: x.sources && typeof x.sources === 'object' && !Array.isArray(x.sources)
            ? Object.fromEntries(Object.entries(x.sources).filter(([, u]) => safeHref(u)).map(([k, u]) => [k, String(u)])) : {},
        })),
      });
    }
    return {
      providers,
      reviewed: json && json.reviewed ? String(json.reviewed) : null,
      staleAfterDays: Number.isInteger(json && json.stale_after_days) ? json.stale_after_days : null,
      present: providers.length > 0,
    };
  }
  const firstSentence = (t) => { const m = /^[^.]*\./.exec(String(t || '').trim()); return m ? m[0] : String(t || '').trim(); };
  /* The source for a competitor plan's capability (or its price): the plan's own link, else the pricing page. */
  const rivalSource = (provider, plan, key) => (plan && plan.sources && (plan.sources[key] || plan.sources.price)) || (provider && provider.sources[0] && provider.sources[0].url) || null;
  const rivalStatus = (plan, id) => {
    const s = plan.features[id];
    return Object.prototype.hasOwnProperty.call(RIVAL_STATUS, s) ? s : 'unverified';
  };

  /* Is the competitor data past its review window on `today` (YYYY-MM-DD or Date)? */
  function isStale(data, today) {
    if (!data || !data.reviewed || !Number.isInteger(data.staleAfterDays)) return true;
    const reviewed = Date.parse(data.reviewed + 'T00:00:00Z');
    const now = today instanceof Date ? today.getTime() : Date.parse(String(today) + 'T00:00:00Z');
    if (!Number.isFinite(reviewed) || !Number.isFinite(now)) return true;
    return now - reviewed > data.staleAfterDays * 86400000;
  }

  /* ═════════════════════════════ plan choice ═════════════════════════════ */

  function evalRequirements(requirements, statusOf, map) {
    const items = requirements.map((id) => { const status = statusOf(id); return { id, status, outcome: map[status] || 'unresolved' }; });
    return {
      items,
      missing: items.some((i) => i.outcome === 'missing'),
      unresolved: items.some((i) => i.outcome === 'unresolved'),
      unknownCost: items.some((i) => i.outcome === 'unknown_cost'),
    };
  }

  /*
   * Pick among candidates { plan, req, annualCents, cadenceMatch, fits }. The cheapest DEFINITE plan
   * (fits, nothing missing, nothing unresolved) wins; ties go to the smaller plan. If a plan that is
   * cheaper (or of unknown price) could qualify but has an unverified requirement, the answer is
   * 'provisional': shown, never as a definitive recommendation.
   */
  function pickCandidate(cands) {
    const eligible = cands.filter((c) => c.fits && !c.req.missing);
    const definite = eligible.filter((c) => !c.req.unresolved)
      .sort((a, b) => (b.cadenceMatch - a.cadenceMatch) || (a.annualCents - b.annualCents) || (a.limit - b.limit) || (a.sort - b.sort));
    const best = definite[0] || null;
    const unresolved = eligible.filter((c) => c.req.unresolved && (!best || !(c.annualCents >= best.annualCents)));
    return { best, unresolved };
  }

  /*
   * ScreenTinker Cloud for `screens`: the cheapest plan that fits the screens and storage and meets
   * every requirement (read from the feature matrix for that plan's id). One plan per account: the
   * billing code sells quantity 1 (routes/stripe.js), so past the largest plan the answer is a quote.
   * A requirement never forces a bigger plan when a smaller one meets it.
   */
  function chooseCloudPlan({ plans, matrix, screens, storageMb, requirements, billing }) {
    const reqs = requirements || [];
    const cands = plans.filter((p) => !p.quote).map((p) => {
      const annualByYear = billing === 'annual' && p.yearlyCents > 0;
      const annualCents = annualByYear ? p.yearlyCents : p.monthlyCents * 12;
      return {
        plan: p, annualCents, cadence: annualByYear ? 'annual' : 'monthly', cadenceMatch: annualByYear || billing === 'monthly' || p.monthlyCents === 0 ? 1 : 0,
        fits: p.screens >= screens && (storageMb == null || p.storageMb == null || p.storageMb >= storageMb),
        req: evalRequirements(reqs, (id) => stStatus(matrix, id, p.id, p), ST_STATUS), limit: p.screens, sort: p.sort,
      };
    });
    const { best, unresolved } = pickCandidate(cands);
    const quotePlan = plans.find((p) => p.quote) || null;
    if (!best) {
      if (unresolved.length) return { status: 'unresolved', plan: null, unresolved: unresolved.map((c) => c.plan), quotePlan, cands };
      const capacityBlocked = cands.some((c) => !c.fits);
      return { status: 'quote', plan: quotePlan, reason: capacityBlocked ? 'capacity' : 'requirements', quotePlan,
        req: quotePlan ? evalRequirements(reqs, (id) => stStatus(matrix, id, quotePlan.id, quotePlan), ST_STATUS) : null, cands };
    }
    const p = best.plan;
    const limit = p.screens;
    // The next threshold: the cheapest plan with a higher limit that still qualifies (or a quote).
    const bigger = cands.filter((c) => c.plan.screens > limit && !c.req.missing && !c.req.unresolved
      && (storageMb == null || c.plan.storageMb == null || c.plan.storageMb >= storageMb))
      .sort((a, b) => (a.annualCents - b.annualCents) || (a.limit - b.limit))[0];
    return {
      status: unresolved.length ? 'provisional' : 'chosen',
      plan: p, cadence: best.cadence, annualCents: best.annualCents, req: best.req,
      unresolved: unresolved.map((c) => c.plan), quotePlan,
      capacity: {
        active: screens, billed: screens, limit,
        spare: limit === Infinity ? null : limit - screens,
        utilization: limit === Infinity ? null : Math.round((screens / limit) * 1000) / 10,
        next: limit === Infinity ? null : (bigger
          ? { plan: bigger.plan, atScreens: limit + 1, annualCents: bigger.annualCents, upgradeAnnualCents: bigger.annualCents - best.annualCents, quote: false }
          : { plan: quotePlan, atScreens: limit + 1, annualCents: null, upgradeAnnualCents: null, quote: true }),
      },
      cands,
    };
  }

  /*
   * A competitor's cheapest plan for `screens`: verified plans only, priced for the cadence (a plan
   * without that cadence is used only if none has it, and says so), billed for at least min_screens,
   * within max_screens, meeting every requirement. Quote-only plans are the fallback.
   */
  /* A plan's per-screen monthly rate for a cadence at a billed count, after any volume break. */
  function rivalRate(p, billed, cadence) {
    let monthly = p.monthlyCents;
    let annual = p.annualMonthCents;
    for (const v of p.volumeBreaks || []) {
      if (v.minScreens > billed) break;
      if (isCents(v.monthlyCents)) monthly = v.monthlyCents;
      if (isCents(v.annualMonthCents)) annual = v.annualMonthCents;
    }
    return cadence === 'annual' ? annual : monthly;
  }

  /*
   * unverified: 'flag' (the calculator: an unverified cheaper plan makes the answer provisional) or
   * 'exclude' (the pricing page's four-way cards: an unverified capability counts as unavailable, so it
   * can never become a favourable default for a competitor).
   */
  function chooseRivalPlan({ provider, screens, requirements, billing, unverified = 'flag' }) {
    const reqs = requirements || [];
    const cands = [];
    for (const p of provider.plans) {
      if (p.quoteOnly || !p.verified) continue;
      const billedAt = Math.max(screens, p.minScreens);
      const cadenceCents = rivalRate(p, billedAt, billing === 'annual' ? 'annual' : 'monthly');
      const otherCents = rivalRate(p, billedAt, billing === 'annual' ? 'monthly' : 'annual');
      const perScreenMonth = isCents(cadenceCents) ? cadenceCents : otherCents;
      if (!isCents(perScreenMonth)) continue;
      const billed = Math.max(screens, p.minScreens);
      cands.push({
        plan: p, billed, perScreenMonthCents: perScreenMonth, annualCents: perScreenMonth * 12 * billed,
        cadence: isCents(cadenceCents) ? billing : (billing === 'annual' ? 'monthly' : 'annual'),
        cadenceMatch: isCents(cadenceCents) ? 1 : 0,
        fits: screens <= p.maxScreens, req: evalRequirements(reqs, (id) => rivalStatus(p, id), RIVAL_STATUS), limit: billed, sort: 0,
      });
    }
    if (unverified === 'exclude') for (const c of cands) if (c.req.unresolved) c.fits = false;
    const { best, unresolved } = pickCandidate(cands);
    const quotePlans = provider.plans.filter((p) => p.quoteOnly && screens <= p.maxScreens);
    const quotePlan = quotePlans.find((p) => !evalRequirements(reqs, (id) => rivalStatus(p, id), RIVAL_STATUS).missing) || null;
    if (!best) {
      if (unresolved.length) return { status: 'unresolved', plan: null, unresolved: unresolved.map((c) => c.plan), quotePlan };
      if (quotePlan) return { status: 'quote', plan: quotePlan, req: evalRequirements(reqs, (id) => rivalStatus(quotePlan, id), RIVAL_STATUS) };
      return { status: 'none', plan: null };
    }
    return {
      status: unresolved.length ? 'provisional' : 'chosen',
      plan: best.plan, cadence: best.cadence, annualCents: best.annualCents, perScreenMonthCents: best.perScreenMonthCents,
      req: best.req, unresolved: unresolved.map((c) => c.plan),
      capacity: { active: screens, billed: best.billed, limit: best.billed, spare: best.billed - screens, utilization: Math.round((screens / best.billed) * 1000) / 10, next: null },
    };
  }

  /*
   * Incentives a provider publishes for new customers, for one plan and cadence. Only VERIFIED ones
   * with a stated cash amount are applied, and only these kinds:
   *   one_time_credit  amount per billed screen, once, in year 1 (never more than year 1's subscription)
   *   discount         amount per billed screen per month; year 1 only when first_year_only
   * Never applied, only listed:
   *   included_hardware   a device, not cash (its list value is shown)
   *   percent discounts   eligibility-gated (nonprofit, education), so they are the visitor's call
   *   unverified offers   e.g. a pricing-page tooltip; the visitor can enter it as a manual adjustment
   * Mutually exclusive incentives: the most valuable is applied, once.
   */
  function applyIncentives(list, { planId, billed, subscriptionAnnualCents, cadence }) {
    const relevant = (list || []).filter((i) => (!i.appliesTo || i.appliesTo.includes(planId)) && (!i.requiresAnnual || cadence === 'annual'));
    const cash = relevant.filter((i) => i.verified && isCents(i.perScreenCents) && (i.kind === 'one_time_credit' || i.kind === 'discount'))
      .map((i) => ({ ...i, value: i.kind === 'discount' ? i.perScreenCents * billed * 12 : i.perScreenCents * billed }))
      .sort((a, b) => b.value - a.value);
    const chosen = [];
    for (const i of cash) {
      if (chosen.some((c) => c.exclusiveWith.includes(i.id) || i.exclusiveWith.includes(c.id))) continue;
      chosen.push(i);
    }
    let year1Cents = 0;
    let recurringAnnualCents = 0;
    for (const i of chosen) {
      if (i.kind === 'one_time_credit' || i.firstYearOnly) year1Cents += i.value;
      else recurringAnnualCents += i.value;
    }
    if (isCents(subscriptionAnnualCents)) {
      recurringAnnualCents = Math.min(recurringAnnualCents, subscriptionAnnualCents);
      year1Cents = Math.min(year1Cents, subscriptionAnnualCents - recurringAnnualCents);
    }
    const listed = relevant.filter((i) => !chosen.some((c) => c.id === i.id)).map((i) => ({
      ...i,
      why: !i.verified ? 'unverified: not applied (enter it as a manual adjustment if your provider confirms it)'
        : i.kind === 'included_hardware' ? `hardware, not cash${isCents(i.listValueCents) ? ` (list value ${formatCents(i.listValueCents)} each)` : ''}`
          : i.percent != null ? `${i.percent}% off with conditions: not applied` : 'not applied',
    }));
    return { chosen, year1Cents, recurringAnnualCents, listed, hardware: listed.filter((i) => i.kind === 'included_hardware' && i.verified) };
  }

  /* ═════════════════════════════ the three columns ═════════════════════════════ */

  function suggestSelfHosted(screens) {
    const n = Number(screens) > 0 ? Number(screens) : 1;
    const row = SELF_HOST_GUIDE.find((r) => n <= r.upTo) || SELF_HOST_GUIDE[SELF_HOST_GUIDE.length - 1];
    return { infraCents: row.infra * 100, backupCents: row.backup * 100, hours: row.hours, hourlyCents: ADMIN_HOURLY * 100, adminCents: row.hours * ADMIN_HOURLY * 100 };
  }

  function providerById(competitors, id) { return (competitors && competitors.providers.find((p) => p.id === id)) || null; }

  /* Existing provider, for `screens`. Actual (entered) prices override public prices, and say so. */
  function existingColumn(s, screens, competitors) {
    const provider = providerById(competitors, s.providerId);
    const name = provider ? provider.name : (s.providerId === 'custom' ? 'Your current provider' : 'Current provider (unknown)');
    const extras = s.current.extrasMonthlyCents * 12;
    const col = { key: 'existing', name, heading: provider ? tmName(provider) : name, provider, basis: 'unknown', annualCents: null, cadence: null, billed: screens, active: screens, choice: null, oneTimeCents: 0, incentives: null, notes: [] };
    if (isCents(s.current.amountCents)) {
      const amount = s.current.period === 'year' ? s.current.amountCents : s.current.amountCents * 12;
      col.subscriptionAnnualCents = s.current.model === 'per_screen' ? amount * screens : amount;
      col.basis = s.current.negotiated ? 'negotiated' : 'entered';
      col.cadence = s.current.period === 'year' ? 'annual' : 'monthly';
      if (s.current.model === 'flat') col.notes.push('Flat price as entered; assumed unchanged as the screen count changes.');
    } else if (provider) {
      const choice = chooseRivalPlan({ provider, screens, requirements: s.requirements, billing: s.billing });
      col.choice = choice;
      if ((choice.status === 'chosen' || choice.status === 'provisional') && !choice.req.unknownCost) {
        col.subscriptionAnnualCents = choice.annualCents; col.basis = 'public'; col.cadence = choice.cadence; col.billed = choice.capacity.billed;
      } else if (choice.status === 'quote' && isCents(s.current.quoteAnnualCents)) {
        col.subscriptionAnnualCents = s.current.quoteAnnualCents; col.basis = 'quote_entered';
      } else {
        col.subscriptionAnnualCents = null; col.basis = choice.status === 'quote' ? 'quote' : (choice.req && choice.req.unknownCost ? 'addon_unknown' : 'unknown');
      }
      if (col.basis === 'public') {
        const list = [...provider.incentives, ...(choice.plan ? choice.plan.incentives : [])];
        const inc = applyIncentives(list, { planId: choice.plan.id, billed: col.billed, subscriptionAnnualCents: col.subscriptionAnnualCents, cadence: col.cadence });
        // Listed offers always show; cash ones count only when the visitor asks for new-customer incentives.
        col.incentives = s.applyIncentives ? inc : { ...inc, chosen: [], year1Cents: 0, recurringAnnualCents: 0, listed: [...inc.chosen.map((i) => ({ ...i, why: 'not counted (new-customer incentives are off)' })), ...inc.listed] };
      }
    } else {
      col.subscriptionAnnualCents = null;
    }
    const recurringDiscount = col.incentives ? col.incentives.recurringAnnualCents : 0;
    col.recurringAnnualCents = addC(col.subscriptionAnnualCents, extras, -recurringDiscount);
    // A manual first-year adjustment the visitor entered (e.g. a credit the provider confirmed to them):
    // per billed screen, year 1 only, never more than year 1's subscription. Renewal years are unchanged.
    const manual = isCents(s.current.manualCreditCents) && s.current.manualCreditCents > 0 ? s.current.manualCreditCents * col.billed : 0;
    col.manualCreditCents = isCents(col.subscriptionAnnualCents) ? Math.min(manual, col.subscriptionAnnualCents) : (manual ? null : 0);
    col.year1CreditCents = addC(col.incentives ? col.incentives.year1Cents : 0, col.manualCreditCents);
    if (manual) col.notes.push('Year 1 includes your manual adjustment; renewal years are at the full price.');
    return col;
  }

  /*
   * The running sale (GET /api/subscription/promotion, lib/promotions.js), applied exactly as checkout
   * applies its Stripe coupon: a percentage off, only for the plans it names (none named = every paid
   * plan) and the billing it covers (monthly, yearly or both), for the first invoice ("once"), the
   * invoices in the first N months ("repeating") or every invoice ("forever"). Stripe rounds each
   * discounted invoice to the cent, and so does this. Only a sale that has not ended counts.
   */
  function normaliseSale(raw, nowSec) {
    const p = raw && typeof raw === 'object' ? raw : null;
    if (!p) return null;
    const percent = Number(p.percent_off);
    if (!Number.isInteger(percent) || percent < 1 || percent > 90) return null;
    const cycles = ['monthly', 'yearly', 'both'].includes(p.cycles) ? p.cycles : null;
    const duration = ['once', 'repeating', 'forever'].includes(p.duration) ? p.duration : null;
    if (!cycles || !duration) return null;
    const months = duration === 'repeating' ? Number(p.duration_in_months) : null;
    if (duration === 'repeating' && !(Number.isInteger(months) && months >= 1)) return null;
    const endsAt = p.ends_at == null ? null : Number(p.ends_at);
    if (endsAt != null && Number.isFinite(nowSec) && endsAt <= nowSec) return null;
    const planIds = Array.isArray(p.plan_ids) ? p.plan_ids.map(String) : [];
    return { percent, cycles, duration, months, endsAt, planIds, headline: String(p.headline || '') };
  }
  function saleCovers(sale, plan, cadence) {
    if (!sale || !plan || !(plan.monthlyCents > 0)) return false;
    const cycle = cadence === 'annual' ? 'yearly' : 'monthly';
    if (sale.cycles !== 'both' && sale.cycles !== cycle) return false;
    return !sale.planIds.length || sale.planIds.includes(plan.id);
  }
  /* Does the invoice issued `month` months after signing up get the discount? */
  function saleOnInvoice(sale, month) {
    return sale.duration === 'forever' || (sale.duration === 'once' && month === 0) || (sale.duration === 'repeating' && month < sale.months);
  }
  const saleCut = (cents, sale) => Math.round((cents * (100 - sale.percent)) / 100);
  /* What a plan bills in year `y` (0 = the first year) on this cadence, with the sale if it covers it. */
  function cloudYearCents(plan, cadence, annualCents, sale, y) {
    const on = saleCovers(sale, plan, cadence) ? sale : null;
    if (cadence === 'annual') return on && saleOnInvoice(on, 12 * y) ? saleCut(annualCents, on) : annualCents;
    let t = 0;
    for (let m = 12 * y; m < 12 * y + 12; m++) t += on && saleOnInvoice(on, m) ? saleCut(plan.monthlyCents, on) : plan.monthlyCents;
    return t;
  }
  /* "20% off your first year", "20% off your first 3 months", "20% off for as long as you subscribe". */
  function saleWords(sale, cadence) {
    const what = sale.duration === 'forever' ? 'for as long as you subscribe'
      : sale.duration === 'repeating' ? `for your first ${sale.months} month${sale.months === 1 ? '' : 's'}`
        : (cadence === 'annual' ? 'on your first year' : 'on your first month');
    return `${sale.percent}% off ${what}`;
  }

  function cloudColumn(s, screens, plans, matrix, sale = null, year = 0) {
    const choice = chooseCloudPlan({ plans, matrix, screens, storageMb: s.storageMb, requirements: s.requirements, billing: s.billing });
    const col = { key: 'cloud', name: 'ScreenTinker Cloud', choice, billed: screens, active: screens, oneTimeCents: oneTimeSwitch(s, screens), notes: [], year1CreditCents: 0 };
    if ((choice.status === 'chosen' || choice.status === 'provisional') && !choice.req.unknownCost) {
      col.subscriptionAnnualCents = choice.annualCents; col.basis = 'public'; col.cadence = choice.cadence;
      if (saleCovers(sale, choice.plan, choice.cadence)) {
        col.sale = { ...sale, words: saleWords(sale, choice.cadence) };
        col.yearSubscriptionCents = cloudYearCents(choice.plan, choice.cadence, choice.annualCents, sale, year);
      }
    } else if (choice.status === 'quote' && isCents(s.cloud.quoteAnnualCents)) {
      col.subscriptionAnnualCents = s.cloud.quoteAnnualCents; col.basis = 'quote_entered';
    } else {
      col.subscriptionAnnualCents = null; col.basis = choice.status === 'quote' ? 'quote' : (choice.status === 'unresolved' ? 'unresolved' : 'addon_unknown');
    }
    col.recurringAnnualCents = addC(col.subscriptionAnnualCents, s.cloud.extrasMonthlyCents * 12);
    return col;
  }

  function selfHostedParts(s, screens) {
    if (s.selfHosted.useSuggested) {
      const g = suggestSelfHosted(screens);
      return { infra: g.infraCents, backup: g.backupCents, admin: g.adminCents, hours: g.hours, hourly: g.hourlyCents, support: s.selfHosted.supportMonthlyCents, suggested: true };
    }
    const h = s.selfHosted;
    return { infra: h.infraMonthlyCents, backup: h.backupMonthlyCents, admin: mulC(h.hourlyCents, h.adminHours), hours: h.adminHours, hourly: h.hourlyCents, support: h.supportMonthlyCents, suggested: false };
  }
  function selfColumn(s, screens, matrix) {
    const parts = selfHostedParts(s, screens);
    const req = evalRequirements(s.requirements, (id) => stStatus(matrix, id, 'self_hosted'), ST_STATUS);
    return {
      key: 'self', name: 'ScreenTinker Self-hosted', basis: req.unresolved ? 'unresolved' : (req.missing ? 'missing' : 'estimate'),
      req, parts, billed: screens, active: screens, cadence: 'monthly', subscriptionAnnualCents: 0,
      recurringAnnualCents: req.unknownCost ? null : mulC(addC(parts.infra, parts.backup, parts.admin, parts.support), 12),
      oneTimeCents: oneTimeSwitch(s, screens), notes: [], year1CreditCents: 0,
    };
  }
  /* One-time cost of moving: migration, plus new players for the screens whose players are not reused. */
  function oneTimeSwitch(s, screens) {
    const reuse = s.oneTime.reusePlayers == null ? screens : Math.min(s.oneTime.reusePlayers, screens);
    return addC(s.oneTime.migrationCents, mulC(s.oneTime.playerCents, Math.max(0, screens - reuse)));
  }

  /* Screens in each year 1..YEARS. Counts change at the start of a year and are whole screens (rounded up). */
  function yearCounts(screens, growth) {
    const out = [];
    const g = growth || { kind: 'none' };
    for (let y = 1; y <= YEARS; y++) {
      let n = screens;
      if (g.kind === 'target' && g.target) {
        const ty = g.targetYear || 3;
        n = y >= ty ? g.target : Math.ceil(screens + ((g.target - screens) * (y - 1)) / (ty - 1));
      } else if (g.kind === 'add') n = screens + (g.value || 0) * (y - 1);
      else if (g.kind === 'percent') n = Math.ceil(screens * Math.pow(1 + (g.value || 0) / 100, y - 1) - 1e-9);
      out.push(Math.max(1, Math.min(LIMITS.screens.max, n)));
    }
    return out;
  }

  /*
   * The whole comparison. `data` = { plans (normalisePlans), matrix (normaliseMatrix),
   * competitors (normaliseCompetitors) }. Every money figure is integer cents or null (unknown).
   */
  function compute(scenario, data) {
    const s = scenario;
    if (!s || !(s.screens >= 1)) return null;
    const plans = (data && data.plans) || [];
    const matrix = (data && data.matrix) || normaliseMatrix(null);
    const competitors = (data && data.competitors) || normaliseCompetitors(null);
    const counts = yearCounts(s.screens, s.growth);
    const sale = (data && data.sale) || null;
    const build = (n, i = 0) => [existingColumn(s, n, competitors), cloudColumn(s, n, plans, matrix, sale, i), selfColumn(s, n, matrix)];
    const now = build(s.screens);

    // Projections: each year at that year's count, real plan steps, one-time costs in year 1,
    // incentives as their rules say. An unknown year makes every cumulative total from then unknown.
    const years = counts.map((n, i) => {
      const cols = i === 0 ? now : build(n, i);
      return {
        year: i + 1, screens: n,
        cost: cols.map((c) => {
          const credit = i === 0 ? c.year1CreditCents : 0;
          // A running sale lowers the years whose invoices it covers; recurring figures stay at list.
          const recurring = isCents(c.yearSubscriptionCents) ? addC(c.yearSubscriptionCents, c.recurringAnnualCents - c.subscriptionAnnualCents) : c.recurringAnnualCents;
          return addC(recurring, i === 0 ? c.oneTimeCents : 0, -credit);
        }),
        plan: cols.map((c) => (c.choice && c.choice.plan ? c.choice.plan.label : null)),
        basis: cols.map((c) => c.basis),
      };
    });
    const cumulative = [0, 1, 2].map((k) => { let t = 0; return years.map((y) => (t = addC(t, y.cost[k]))); });

    const cols = now.map((c, k) => {
      const monthlyEquivalentCents = divC(c.recurringAnnualCents, 12);
      const limit = c.choice && c.choice.capacity ? c.choice.capacity.limit : null;
      return {
        ...c,
        monthlyEquivalentCents,
        year1Cents: cumulative[k][0], year3Cents: cumulative[k][2], year5Cents: cumulative[k][4],
        perActiveMonthCents: divC(c.recurringAnnualCents, 12 * c.active),
        perIncludedMonthCents: c.key === 'cloud' && limit && limit !== Infinity ? divC(c.subscriptionAnnualCents, 12 * limit)
          : (c.key === 'existing' && c.billed ? divC(c.subscriptionAnnualCents, 12 * c.billed) : null),
      };
    });
    const [existing, cloud, self] = cols;
    const vs = (col, k) => ({
      monthly: savingOf(existing.monthlyEquivalentCents, col.monthlyEquivalentCents),
      annual: savingOf(existing.recurringAnnualCents, col.recurringAnnualCents),
      year1: savingOf(cumulative[0][0], cumulative[k][0]),
      year3: savingOf(cumulative[0][2], cumulative[k][2]),
      year5: savingOf(cumulative[0][4], cumulative[k][4]),
    });
    cloud.savings = vs(cloud, 1);
    self.savings = vs(self, 2);
    for (const [col, k] of [[cloud, 1], [self, 2]]) {
      col.breakEvenYear = breakEven(cumulative[0], cumulative[k]);
      col.paybackMonths = payback(col.oneTimeCents, existing.recurringAnnualCents, col.recurringAnnualCents);
    }
    return { scenario: s, counts, columns: cols, years, cumulative, unknowns: listUnknowns(cols, years) };
  }

  /* The first year in which the option's running total is at or below the current provider's, when it starts above. */
  function breakEven(base, option) {
    if (!isCents(base[0]) || !isCents(option[0])) return null;
    if (option[0] <= base[0]) return { year: 1, fromStart: true };
    for (let i = 1; i < base.length; i++) {
      if (!isCents(base[i]) || !isCents(option[i])) return null;
      if (option[i] <= base[i]) return { year: i + 1, fromStart: false };
    }
    return { year: null, fromStart: false };
  }
  /* Months to pay back a one-time cost, only when the recurring costs actually save money. */
  function payback(oneTimeCents, baseAnnual, optionAnnual) {
    if (!isCents(oneTimeCents) || oneTimeCents <= 0 || !isCents(baseAnnual) || !isCents(optionAnnual)) return null;
    const monthly = (baseAnnual - optionAnnual) / 12;
    if (!(monthly > 0)) return { months: null, reason: 'The recurring costs do not save money, so the one-time cost is not paid back.' };
    return { months: Math.ceil(oneTimeCents / monthly), reason: '' };
  }

  function listUnknowns(cols, years) {
    const out = [];
    for (const c of cols) {
      if (!isCents(c.recurringAnnualCents)) {
        const why = { quote: 'needs a quote (custom pricing)', unresolved: 'depends on a capability that is not verified', addon_unknown: 'needs an add-on whose price is not published', unknown: 'no price entered and no public price on file', missing: 'does not offer a required capability' }[c.basis] || 'unknown';
        out.push(`${c.name}: ${why}.`);
      }
      if (!isCents(c.oneTimeCents)) out.push(`${c.name}: one-time costs are unknown.`);
    }
    const firstUnknown = years.find((y) => y.cost.some((v) => !isCents(v)));
    if (firstUnknown && firstUnknown.year > 1) out.push(`From year ${firstUnknown.year} (${firstUnknown.screens.toLocaleString('en-US')} screens) at least one option needs a quote or an unverified capability, so later totals are unknown rather than extrapolated.`);
    return [...new Set(out)];
  }

  /* When keeping the present provider is the sensible call. */
  function keepAdvice(result) {
    const [existing, cloud, self] = result.columns;
    const out = [];
    const cheaper = (c) => isCents(c.recurringAnnualCents) && isCents(existing.recurringAnnualCents) && existing.recurringAnnualCents <= c.recurringAnnualCents;
    if (cheaper(cloud) && cheaper(self)) out.push('Your current provider costs the same or less than both ScreenTinker options for this fleet.');
    for (const c of [cloud, self]) {
      if (c.paybackMonths && c.paybackMonths.months > 60) out.push(`The one-time cost of moving to ${c.name} takes more than five years to pay back.`);
      if (c.paybackMonths && c.paybackMonths.months === null) out.push(`${c.name} does not reduce recurring costs here, so moving would not pay back.`);
      if (c.basis === 'unresolved' || (c.choice && c.choice.status === 'unresolved')) out.push(`${c.name}: a capability you need is not verified yet, so check it before deciding.`);
    }
    out.push('You are inside a contract term or have prepaid: moving early may mean paying twice.');
    out.push('Your current provider meets a requirement this calculator does not list (a certification, an integration, a hardware program).');
    return [...new Set(out)];
  }

  /* ═════════════════════════════ export (all local) ═════════════════════════════ */

  /* A spreadsheet cell that cannot run as a formula: a leading = + - @ tab or CR gets a quote first. */
  function csvCell(v) {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /* CSV money: dollars with cents and no sign or symbol (direction is its own column), or "unknown". */
  const csvMoney = (c) => (isCents(c) ? (Math.abs(c) / 100).toFixed(2) : 'unknown');

  function reportRows(result, ctx) {
    const c = ctx || {};
    const rows = [];
    const push = (section, item, ...vals) => rows.push([section, item, ...vals]);
    const s = result.scenario;
    push('Report', 'Date', c.date || '');
    push('Report', 'Scenario', `${MODES[s.mode].label}; ${s.screens} screens; ${s.billing === 'annual' ? 'billed annually' : 'billed monthly'}`);
    push('Report', 'Requirements', s.requirements.length ? s.requirements.map((id) => featureLabel(c.matrix, id)).join('; ') : 'none');
    for (const col of result.columns) {
      const plan = col.choice && col.choice.plan ? col.choice.plan.label : '';
      push(col.name, 'Plan or basis', plan || '', basisWords(col.basis));
      push(col.name, 'Screens billed / active', `${col.billed} / ${col.active}`);
      push(col.name, 'Recurring per year (USD)', csvMoney(col.recurringAnnualCents));
      push(col.name, 'Monthly equivalent (USD)', csvMoney(col.monthlyEquivalentCents));
      push(col.name, 'One-time (USD)', csvMoney(col.oneTimeCents));
      push(col.name, '1-year total (USD)', csvMoney(col.year1Cents));
      push(col.name, '3-year total (USD)', csvMoney(col.year3Cents));
      push(col.name, '5-year total (USD)', csvMoney(col.year5Cents));
      if (col.savings) {
        for (const [k, label] of [['annual', 'Per year'], ['year3', '3 years'], ['year5', '5 years']]) {
          const sv = col.savings[k];
          push(col.name, `Difference vs current, ${label} (USD)`, csvMoney(sv.cents), sv.direction, sv.percent == null ? sv.percentNote : `${Math.abs(sv.percent)}%`);
        }
      }
      if (col.choice && col.choice.capacity) {
        const cap = col.choice.capacity;
        push(col.name, 'Capacity', `limit ${cap.limit === Infinity ? 'unlimited' : cap.limit}; spare ${cap.spare == null ? 'n/a' : cap.spare}; utilization ${cap.utilization == null ? 'n/a' : cap.utilization + '%'}`);
      }
    }
    for (const y of result.years) push('Projection', `Year ${y.year} (${y.screens} screens)`, ...y.cost.map(csvMoney));
    for (const u of result.unknowns) push('Unknowns', '', u);
    for (const a of (c.assumptions || [])) push('Assumptions', '', a);
    for (const r of RESPONSIBILITIES) push('Responsibilities', r.label, r.existing, r.cloud, r.self);
    for (const l of (c.links || [])) push('Pricing sources', l.label, l.url, l.reviewed || '');
    push('Notice', '', TM_NOTICE);
    return rows;
  }
  const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  const toText = (rows) => rows.map((r) => r.filter((x) => x !== '' && x != null).join(': ')).join('\n') + '\n';

  const basisWords = (b) => ({
    public: 'Public price', entered: 'Your price (entered)', negotiated: 'Your negotiated price', quote: 'Custom pricing available (no quote entered)',
    quote_entered: 'Your quote (entered)', unknown: 'Unknown', unresolved: 'Unresolved (unverified capability)', addon_unknown: 'Add-on price not published',
    estimate: 'Estimate (your figures)', missing: 'Does not meet a requirement',
  }[b] || b || '');

  const RESPONSIBILITIES = Object.freeze([
    { label: 'Infrastructure', existing: 'The provider', cloud: 'ScreenTinker', self: 'You (your server or VPS)' },
    { label: 'Upgrades', existing: 'The provider', cloud: 'ScreenTinker', self: 'You (apply new releases)' },
    { label: 'Backups', existing: 'The provider', cloud: 'ScreenTinker', self: 'You (keep copies off the server)' },
    { label: 'Security', existing: 'Shared: the provider runs the service, you manage accounts', cloud: 'Shared: ScreenTinker runs the service, you manage accounts and sign-in', self: 'You (OS patches, TLS, firewall, accounts)' },
    { label: 'Support', existing: 'Per your plan', cloud: 'Per your plan (see the plan list)', self: 'Community (GitHub, Discord), or an enterprise agreement' },
  ]);

  /* ═════════════════════════════ HTML (escaped) ═════════════════════════════ */

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  function Raw(s) { this.s = s; }
  const raw = (s) => new Raw(s);
  /* Tagged template: every interpolation is escaped unless it is raw(...) built by this file. */
  function h(strings, ...vals) {
    let out = strings[0];
    vals.forEach((v, i) => {
      if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('');
      else out += (v instanceof Raw ? v.s : esc(v));
      out += strings[i + 1];
    });
    return raw(out);
  }
  /* Only same-site paths and https links become hrefs. */
  const safeHref = (u) => (/^(https:\/\/|\/(?!\/))/.test(String(u || '')) ? String(u) : null);
  const link = (u, text) => (safeHref(u) ? h`<a href="${safeHref(u)}" rel="${/^https:/.test(u) ? 'noopener' : ''}">${text}</a>` : h`${text}`);
  const screensWord = (n) => `${n === Infinity ? 'unlimited' : n.toLocaleString('en-US')} screen${n === 1 ? '' : 's'}`;

  /* ─────────── the pricing page: what does single sign-on actually cost? ─────────── */

  // The advanced example: the cheapest published plan that adds a VERIFIED approval workflow on top of
  // single sign-on. Chosen from the data, never by name.
  const ADVANCED_EXAMPLE_REQS = Object.freeze(['sso_saml', 'approvals']);
  const SSO_REQS = Object.freeze(['sso_saml']);

  /*
   * ScreenTinker's single sign-on plan for `screens` (the cheapest plan that fits the screens and has
   * SSO per the feature matrix) against each provider's cheapest verified SSO plan, on monthly AND on
   * annual billing, with 5-year totals at today's annual rates. Every ScreenTinker figure comes from
   * the plan rows; every competitor figure from competitor-pricing.json.
   */
  function ssoComparison({ plans, matrix, competitors, screens = SSO_SCREENS, today }) {
    const stA = chooseCloudPlan({ plans, matrix, screens, storageMb: null, requirements: SSO_REQS.slice(), billing: 'annual' });
    const stM = chooseCloudPlan({ plans, matrix, screens, storageMb: null, requirements: SSO_REQS.slice(), billing: 'monthly' });
    const known = (c) => c.status === 'chosen' && !c.req.unknownCost;
    const st = {
      choice: stA, plan: stA.plan,
      annualCents: known(stA) ? stA.annualCents : null,
      monthlyCents: known(stM) ? divC(stM.annualCents, 12) : null,
    };
    st.fiveYearCents = mulC(st.annualCents, 5);
    const hosted = plans.filter((p) => !p.quote);
    const ssoOk = (p) => ST_STATUS[stStatus(matrix, 'sso_saml', p.id, p)] === 'ok';
    const ssoEverywhere = hosted.length > 0 && hosted.every(ssoOk);
    const freePlan = hosted.find((p) => p.monthlyCents === 0 && p.yearlyCents === 0) || null;
    const lowestSso = hosted.filter(ssoOk).sort((x, y) => x.sort - y.sort)[0] || null;
    // Is the chosen plan bigger than the lowest SSO plan only because of the screen count?
    const forScreens = !!(st.plan && lowestSso && st.plan.id !== lowestSso.id && lowestSso.screens < screens);

    const rivals = [];
    const unresolved = [];
    const advanced = [];
    for (const p of competitors.providers) {
      const a = chooseRivalPlan({ provider: p, screens, requirements: SSO_REQS.slice(), billing: 'annual' });
      const m = chooseRivalPlan({ provider: p, screens, requirements: SSO_REQS.slice(), billing: 'monthly' });
      if (a.status === 'unresolved' || (a.status === 'none' && !a.plan)) { unresolved.push({ provider: p, choice: a }); continue; }
      const row = {
        provider: p, choice: a, plan: a.plan,
        annualCents: known(a) ? a.annualCents : null,
        monthlyCents: known(m) && m.plan && a.plan && m.plan.id === a.plan.id && m.cadence === 'monthly' ? divC(m.annualCents, 12) : null,
        billed: a.capacity ? a.capacity.billed : null,
        source: rivalSource(p, a.plan, 'sso_saml'), priceSource: rivalSource(p, a.plan, 'price'),
      };
      row.fiveYearCents = mulC(row.annualCents, 5);
      row.diffAnnual = savingOf(row.annualCents, st.annualCents);
      row.diffMonthly = savingOf(row.monthlyCents, st.monthlyCents);
      row.diffFive = savingOf(row.fiveYearCents, st.fiveYearCents);
      row.perActiveMonthCents = divC(row.annualCents, 12 * screens);
      row.offers = a.plan ? applyIncentives([...p.incentives, ...a.plan.incentives], { planId: a.plan.id, billed: row.billed || screens, subscriptionAnnualCents: row.annualCents, cadence: 'annual' }).listed : [];
      rivals.push(row);
      const adv = chooseRivalPlan({ provider: p, screens, requirements: ADVANCED_EXAMPLE_REQS.slice(), billing: 'annual' });
      if (adv.plan && !adv.plan.quoteOnly && (!a.plan || adv.plan.id !== a.plan.id)) {
        const advAnnual = known(adv) || adv.status === 'provisional' ? adv.annualCents : null;
        advanced.push({ provider: p, choice: adv, plan: adv.plan, annualCents: advAnnual, billed: adv.capacity ? adv.capacity.billed : null,
          diffAnnual: savingOf(advAnnual, st.annualCents), source: rivalSource(p, adv.plan, 'approvals') });
      }
    }
    const stale = isStale(competitors, today || new Date());
    const cmp = { screens, st, ssoEverywhere, freePlan, lowestSso, forScreens, rivals, unresolved, advanced, stale, reviewed: competitors.reviewed };
    cmp.claim = threeYearClaim(cmp);
    return cmp;
  }

  /*
   * "Three years of ScreenTinker <plan> costs less than one year of either of these SSO-enabled
   * alternatives." Generated from the rows: shown only when 3 x the plan's annual price (from the plan
   * row) is below EVERY compared alternative's annual price for the same screens, every price is
   * known, ScreenTinker's plan is a definite choice, and the competitor data is inside its review
   * window. Otherwise { show: false } and the page says nothing.
   */
  function threeYearClaim(cmp) {
    const st = cmp.st;
    const compared = cmp.rivals.filter((r) => isCents(r.annualCents) && r.choice.status === 'chosen').sort((x, y) => x.annualCents - y.annualCents);
    if (!isCents(st.annualCents) || !st.choice || st.choice.status !== 'chosen' || cmp.stale || compared.length === 0) return { show: false, compared };
    const threeYears = st.annualCents * 3;
    if (!compared.every((r) => threeYears < r.annualCents)) return { show: false, compared, threeYears };
    const either = compared.length === 1 ? 'this SSO-enabled alternative' : compared.length === 2 ? 'either of these SSO-enabled alternatives' : 'any of these SSO-enabled alternatives';
    return {
      show: true, compared, threeYears,
      text: `Three years of ScreenTinker ${st.plan.label} costs less than one year of ${either}.`,
      arithmetic: `3 x ${formatCents(st.annualCents)} = ${formatCents(threeYears)} vs ${compared.map((r) => `${formatCents(r.annualCents)} (${r.provider.name} ${r.plan.label})`).join(' and ')}`,
    };
  }

  const pct = (sv) => (sv.percent == null ? sv.percentNote : `${Math.abs(sv.percent).toFixed(1)}%`);
  function diffWords(sv, stName) {
    if (!sv || !isCents(sv.cents)) return 'n/a';
    if (sv.cents === 0) return 'Same';
    return sv.cents > 0 ? `${stName} costs ${formatCents(sv.cents)} less (${pct(sv)})` : `${stName} costs ${formatCents(-sv.cents)} more (${pct(sv)})`;
  }
  /* Short form for a table cell whose column heading already names the ScreenTinker plan. */
  function diffShort(sv) {
    if (!sv || !isCents(sv.cents)) return 'n/a';
    if (sv.cents === 0) return 'same';
    return sv.cents > 0 ? `${formatCents(sv.cents)} less (${pct(sv)})` : `${formatCents(-sv.cents)} more (${pct(sv)})`;
  }
  const offerLine = (o) => h`<li>${o.label} <small>(${o.why})</small>${o.source ? h` ${link(o.source, 'terms')}` : ''}</li>`;

  function renderSsoSection(cmp) {
    const st = cmp.st;
    const stName = st.plan ? `ScreenTinker ${st.plan.label}` : 'ScreenTinker';
    const n = screensWord(cmp.screens);
    let intro;
    if (cmp.ssoEverywhere) {
      intro = h`<p class="sso-intro">Single sign-on is included on every ScreenTinker plan${cmp.freePlan ? `, ${cmp.freePlan.label} included` : ''}, with no entry fee. ${st.plan
        ? (cmp.forScreens ? `At ${n} you need ${st.plan.label} for the screen count, not for single sign-on.` : `At ${n}, ${st.plan.label} is the cheapest plan that fits.`)
        : `More than ${n.replace(/^\S+ /, '')} on one plan needs a custom plan.`}</p>`;
    } else if (cmp.lowestSso) {
      intro = h`<p class="sso-intro">On ScreenTinker, single sign-on starts on the ${cmp.lowestSso.label} plan. The plan below is the cheapest that has it and fits ${n}.</p>`;
    } else {
      intro = h`<p class="sso-intro">Which ScreenTinker plans include single sign-on is not verified in our feature table, so no ScreenTinker figure is shown as definitive.</p>`;
    }
    const stTotal = st.choice.status === 'chosen' ? null : (st.choice.status === 'quote' ? 'Custom pricing available' : 'Unresolved');
    // Column labels, repeated on each cell (data-label) so narrow screens can show the rows as cards.
    const L = ['Screens', 'Billed monthly, per month', 'Billed annually, per year', 'Per active screen, per month (annual)', '5 years (annual rates)', `${stName} vs this plan`, 'Sources'];
    // One wrapper per cell, so the narrow-screen grid (label | value) keeps a cell's lines together.
    const td = (i, content) => h`<td data-label="${L[i]}"><span class="cell">${content}</span></td>`;
    const stRow = h`<tr class="sso-us"><th scope="row">${stName}</th>
      ${td(0, st.plan ? `${cmp.screens.toLocaleString('en-US')} of ${st.plan.screens === Infinity ? 'unlimited' : st.plan.screens.toLocaleString('en-US')}` : 'n/a')}
      ${td(1, stTotal || formatCents(st.monthlyCents))}${td(2, stTotal || formatCents(st.annualCents))}
      ${td(3, stTotal ? 'n/a' : formatCents(divC(st.annualCents, 12 * cmp.screens)))}${td(4, stTotal || formatCents(st.fiveYearCents))}
      ${td(5, 'Baseline')}${td(6, link('/pricing#plans', 'Our plans'))}</tr>`;
    const rows = cmp.rivals.map((r) => {
      const c = r.choice;
      const unknownWhy = c.status === 'quote' ? 'Custom pricing available' : (c.req && c.req.unknownCost ? 'SSO is a paid add-on, price not published' : 'Unknown');
      const money = (v) => (isCents(v) ? formatCents(v) : unknownWhy);
      return h`<tr><th scope="row">${r.provider.name}${r.plan ? ' ' + r.plan.label : ''}</th>
        ${td(0, r.billed == null ? 'n/a' : `${r.billed.toLocaleString('en-US')} billed for ${cmp.screens.toLocaleString('en-US')} active`)}
        ${td(1, money(r.monthlyCents))}${td(2, money(r.annualCents))}${td(3, r.perActiveMonthCents == null ? 'n/a' : formatCents(r.perActiveMonthCents))}
        ${td(4, money(r.fiveYearCents))}
        ${td(5, isCents(r.annualCents) ? h`Monthly: ${diffShort(r.diffMonthly)}<br>Annual: ${diffShort(r.diffAnnual)}<br>5 years: ${diffShort(r.diffFive)}` : 'n/a')}
        ${td(6, h`${r.priceSource ? link(r.priceSource, 'Pricing') : ''}${r.source && r.source !== r.priceSource ? h`<br>${link(r.source, 'SSO docs')}` : ''}<br><small>reviewed ${r.provider.reviewed || cmp.reviewed || 'n/a'}</small>`)}</tr>`;
    });
    // Offers that come with these plans: listed beside the table, never subtracted from the totals.
    const withOffers = cmp.rivals.filter((r) => r.offers.length);
    const offers = withOffers.length ? h`<div class="sso-offers-wrap"><p class="fine"><strong>Offers that come with these plans</strong> (not counted in the totals):</p>
      <ul class="sso-offers">${withOffers.map((r) => h`<li><strong>${r.provider.name} ${r.plan ? r.plan.label : ''}:</strong><ul>${r.offers.map(offerLine)}</ul></li>`)}</ul></div>` : '';
    const claim = cmp.claim.show ? h`<p class="sso-claim" data-sso-claim><strong>${cmp.claim.text}</strong><br>${cmp.claim.arithmetic}.
      <small>At today's annual rates, assumed unchanged; US dollars; subscription only. Excludes taxes, incentives, hardware offers and negotiated discounts.</small></p>` : '';
    const stale = cmp.stale ? h`<p class="sso-stale"><strong>Note:</strong> the competitor prices on file are past their review date${cmp.reviewed ? ` (last reviewed ${cmp.reviewed})` : ''}. Check each provider's own page; the comparison claim is withheld until they are reviewed again.</p>` : '';
    const unres = cmp.unresolved.length ? h`<p class="fine">Not compared: ${cmp.unresolved.map((u) => u.provider.name).join(', ')}. Their single sign-on availability or price is not verified on their public pages, so it stays unresolved rather than guessed.</p>` : '';
    const adv = cmp.advanced.length ? h`<h3>The advanced example</h3>
      <p>Some providers put an approval workflow and other enterprise services on a separate plan, often with a minimum number of billed screens and different service terms. It is not like for like with the plans above, so it is shown on its own.</p>
      <ul>${cmp.advanced.map((a) => h`<li><strong>${a.provider.name} ${a.plan.label}:</strong> ${a.billed ? `${a.billed.toLocaleString('en-US')} screens billed for ${cmp.screens.toLocaleString('en-US')} active, ` : ''}${isCents(a.annualCents) ? `${formatCents(a.annualCents)} a year billed annually` : 'price not published'}${isCents(a.annualCents) && isCents(st.annualCents) ? `; ${diffWords(a.diffAnnual, stName)} a year` : ''}.${a.plan.notes ? ' ' + a.plan.notes : ''} ${a.choice.status === 'provisional' ? 'Cheaper plans may include approvals too, but do not document it.' : ''} ${a.source ? link(a.source, 'Source') : ''}</li>`)}</ul>` : '';
    return h`${intro}
      <div class="table-wrap"><table class="sso-table">
        <caption>Single sign-on for ${n}: subscription only, US dollars</caption>
        <thead><tr><th scope="col">Plan</th>${L.map((x) => h`<th scope="col">${x}</th>`)}</tr></thead>
        <tbody>${stRow}${rows}</tbody></table></div>
      ${offers}${claim}${stale}${unres}
      <p class="fine">Excludes taxes, hardware, setup fees, identity-provider subscriptions and negotiated discounts. Offers are listed beside the plan they come with and are not subtracted. ${cmp.reviewed ? `Competitor prices reviewed ${cmp.reviewed}.` : ''}</p>
      ${adv}
      <p><a class="btn btn-outline" href="/guides/digital-signage-without-per-screen-fees.html#scenario=sso-22">Work out your own numbers in the calculator</a></p>`;
  }

  /* ─────────── the pricing page: Enterprise features. Included. ─────────── */

  const TABLE_FEATURES = Object.freeze(['sso_saml', 'enforce_sso', 'rbac', 'mfa', 'approvals', 'version_history', 'audit_log']);
  function featureTable({ plans, matrix }) {
    const hosted = plans.filter((p) => !p.quote);
    return TABLE_FEATURES.map((id) => {
      const f = matrix.byId.get(id);
      const lowest = hosted.find((p) => ST_STATUS[stStatus(matrix, id, p.id)] === 'ok' || ST_STATUS[stStatus(matrix, id, p.id)] === 'note') || null;
      return {
        id, label: featureLabel(matrix, id), lowest,
        tiers: plans.map((p) => ({ plan: p, status: stStatus(matrix, id, p.id) })),
        selfHosted: stStatus(matrix, id, 'self_hosted'),
        docs: f ? f.docs : [], evidence: f ? f.evidence : [],
      };
    });
  }
  function renderFeatureTable({ plans, matrix }) {
    const rows = featureTable({ plans, matrix });
    const hosted = plans.filter((p) => !p.quote);
    const changes = hosted.map((p) => `${p.label}: ${screensWord(p.screens)}, ${p.storageMb == null ? 'storage n/a' : (p.storageMb === Infinity ? 'unlimited storage' : (p.storageMb >= 1024 ? Math.round((p.storageMb / 1024) * 10) / 10 + ' GB' : p.storageMb + ' MB'))}${p.prioritySupport ? ', priority support' : ''}`);
    return h`<details class="features-included"><summary>Which plan each enterprise feature starts on</summary>
      <div class="table-wrap"><table class="sso-table">
      <caption>Enterprise features by plan (from our feature table)</caption>
      <thead><tr><th scope="col">Feature</th><th scope="col">Lowest plan that includes it</th><th scope="col">Self-hosted</th><th scope="col">Docs</th></tr></thead>
      <tbody>${rows.map((r) => h`<tr><th scope="row">${r.label}</th><td>${r.lowest ? r.lowest.label : 'Not verified yet'}</td><td>${STATUS_WORDS[r.selfHosted] || r.selfHosted}</td>
        <td>${r.docs.length ? r.docs.map((d) => link(d.url, d.label || 'Docs')) : (r.evidence.length ? link(r.evidence[0].url, r.evidence[0].label || 'Evidence') : 'n/a')}</td></tr>`)}</tbody>
      </table></div>
      <p>What changes as you move up a plan: screens, storage, support and custom terms. ${changes.join('; ')}${plans.some((p) => p.quote) ? '; custom plans add contract terms and a support agreement' : ''}.</p>
      </details>`;
  }

  /* ═════════════════════════════ the pricing page: four ways to run the same screens ═════════════════════════════ */

  /*
   * /pricing compares the same screens four ways: two per-screen services, ScreenTinker Cloud and
   * ScreenTinker Self-hosted. ONE state object goes through ONE compute (computeFourWay), and the
   * cards, bars, plan cards, fit line, forecast and CSV all read its result. The server renders the
   * default state with the same functions (lib/plan-copy.js {{pricing:...}} tokens).
   */
  // The two named services, by their data ids. Plans, prices, terms and sources come from the data.
  const FOURWAY_PROVIDERS = Object.freeze(['yodeck', 'optisigns']);
  const FOURWAY_SLIDER_MAX = 100;
  const FOURWAY_YEARS = Object.freeze([1, 3, 5]);
  const ST_TM = 'ScreenTinker™';
  const COLORS = Object.freeze({ yodeck: 'y', optisigns: 'o', cloud: 'c', self: 's' });

  function fourWayDefaults() {
    const per = (v) => Object.fromEntries(FOURWAY_PROVIDERS.map((id) => [id, v]));
    return {
      screens: SSO_SCREENS, sso: true, billing: 'annual', storageGb: null, switchingCents: 0,
      quotes: per(null), addons: per(0), credits: per(0),
      serverCents: null, hours: null, hourlyCents: null,     // null: the suggestion for the screen count
      growth: 0, years: 3,
    };
  }

  /* Raw form values -> { state, messages }. Clamped with a visible message; nothing becomes NaN. */
  function readFourWay(raw) {
    const r = raw || {};
    const st = fourWayDefaults();
    const m = {};
    const n = readField(r.screens, { ...LIMITS.screens, integer: true, blank: 'required', label: 'a whole number of screens, 1 or more' });
    st.screens = n.value == null ? 1 : n.value;
    m.screens = n.value == null ? `${n.message} Showing 1 screen.` : n.message;
    st.sso = r.sso === undefined ? true : (r.sso === true || r.sso === 'true' || r.sso === 'on');
    st.billing = pickEnum(r.billing, ['annual', 'monthly'], 'annual');
    const money = (key, blank, unknownWords) => {
      const f = readField(r[key], { ...LIMITS.money, blank, label: 'an amount' });
      m[key] = unknownWords ? f.message.replace('treated as unknown', unknownWords) : f.message;
      return f.value == null ? null : toCents(f.value);
    };
    for (const id of FOURWAY_PROVIDERS) {
      st.quotes[id] = money(`quote_${id}`, 'unknown', 'the list price is used');
      st.addons[id] = money(`addons_${id}`, 0);
      st.credits[id] = money(`credit_${id}`, 0);
    }
    const g = readField(r.storageGb, { ...LIMITS.storageGb, blank: 'unknown', label: 'storage in GB' });
    st.storageGb = g.value;
    m.storageGb = g.message.replace('treated as unknown', 'not considered');
    st.switchingCents = money('switching', 0);
    st.serverCents = money('server', 'unknown', 'the suggested figure is used');
    const hrs = readField(r.hours, { ...LIMITS.hours, blank: 'unknown', label: 'hours' });
    st.hours = hrs.value;
    m.hours = hrs.message.replace('treated as unknown', 'the suggested figure is used');
    st.hourlyCents = money('rate', 'unknown', 'the suggested figure is used');
    const gr = readField(r.growth, { min: 0, max: LIMITS.screens.max, integer: true, blank: 0, label: 'screens per year' });
    st.growth = gr.value;
    m.growth = gr.message;
    st.years = FOURWAY_YEARS.includes(Number(r.years)) ? Number(r.years) : 3;
    return { state: st, messages: m };
  }

  /* The self-hosting figures for k screens: the visitor's, or the suggestion for that fleet size. */
  function selfParts(st, k) {
    const g = suggestSelfHosted(k);
    const server = isCents(st.serverCents) ? st.serverCents : g.infraCents + g.backupCents;
    const hours = st.hours != null ? st.hours : g.hours;
    const rate = isCents(st.hourlyCents) ? st.hourlyCents : g.hourlyCents;
    const admin = Math.round(hours * rate);
    return { server, hours, rate, admin, monthly: server + admin, suggested: !isCents(st.serverCents) || st.hours == null || !isCents(st.hourlyCents) };
  }

  function rivalTerms(plan, c, k, billing) {
    const parts = [];
    parts.push(c.cadence === 'annual' ? (plan.billing && plan.billing.upfront ? 'Billed annually, paid up front' : 'Billed annually') : 'Billed monthly');
    if (c.cadence !== billing) parts.push(`not sold on ${billing} billing`);
    if (c.capacity.billed > k) parts.push(`${c.capacity.billed.toLocaleString('en-US')} screens billed for ${k.toLocaleString('en-US')} active (plan minimum)`);
    if (c.cadence === 'monthly' && plan.monthlyPriceStatus === 'conflicting') parts.push('published monthly-tab price, may be higher at checkout');
    return parts.join('; ');
  }

  /* A competitor at k screens. Unverified capabilities count as unavailable (strict mode). */
  function rivalAt(provider, id, st, k) {
    const base = { key: id, label: provider ? tmName(provider) : (TRADEMARKS[id] || id), provider };
    if (!provider) return { ...base, status: 'unavailable', planLabel: 'No data on file', terms: 'No published prices on file.' };
    const addons = st.addons[id] || 0;
    const quote = st.quotes[id];
    if (isCents(quote)) {
      return { ...base, status: 'priced', basis: 'quote', planLabel: 'Your quote', billed: k, active: k, certain: true,
        monthlyCents: quote + addons, annualCents: (quote + addons) * 12,
        terms: 'Your quote as a monthly equivalent, kept flat every year' + (st.sso ? '; check it includes SAML single sign-on' : '') };
    }
    const c = chooseRivalPlan({ provider, screens: k, requirements: st.sso ? SSO_REQS.slice() : [], billing: st.billing, unverified: 'exclude' });
    if (c.status === 'chosen' && !c.req.unknownCost) {
      const plan = c.plan;
      const free = c.annualCents === 0;
      const conflicting = c.cadence === 'monthly' && plan.monthlyPriceStatus === 'conflicting';
      return { ...base, status: 'priced', basis: 'list', choice: c, plan, free, conflicting, certain: !conflicting,
        planLabel: free ? 'Free tier' : plan.label, billed: c.capacity.billed, active: k,
        monthlyCents: c.perScreenMonthCents * c.capacity.billed + addons, annualCents: c.annualCents + addons * 12,
        terms: free && !addons ? 'Free tier, nothing billed' : rivalTerms(plan, c, k, st.billing) };
    }
    if (c.status === 'quote' || (c.status === 'chosen' && c.req.unknownCost)) {
      return { ...base, status: 'quote', choice: c, plan: c.plan, planLabel: c.plan ? c.plan.label : 'Custom',
        terms: c.req && c.req.unknownCost ? 'Single sign-on is a paid add-on without a published price' : 'Quote needed: no published price' };
    }
    return { ...base, status: 'unavailable', choice: c, planLabel: 'No verified plan',
      terms: st.sso ? 'No plan with verified SAML single sign-on on file' : 'No published plan fits this many screens' };
  }

  /* ScreenTinker Cloud at k screens: the cheapest plan that fits the screens AND the storage, SSO from the matrix. */
  function cloudAt(st, k, data, year = 0) {
    const storageMb = st.storageGb == null ? null : Math.round(st.storageGb * 1024);
    const c = chooseCloudPlan({ plans: data.plans, matrix: data.matrix, screens: k, storageMb, requirements: st.sso ? SSO_REQS.slice() : [], billing: st.billing });
    const base = { key: 'cloud', label: `${ST_TM} Cloud`, choice: c, certain: true };
    if (c.status === 'chosen' && !c.req.unknownCost) {
      const p = c.plan;
      return { ...base, status: 'priced', basis: 'list', plan: p, planLabel: p.label, billed: k, active: k,
        monthlyCents: st.billing === 'monthly' ? p.monthlyCents : divC(c.annualCents, 12),
        annualCents: st.billing === 'monthly' ? p.monthlyCents * 12 : c.annualCents,
        terms: p.monthlyCents === 0 && c.annualCents === 0 ? 'Free plan, nothing billed' : (c.cadence === 'annual' ? 'Billed annually (the published yearly price)' : 'Billed monthly, cancel any time'),
        ...(saleCovers(data.sale, p, c.cadence) ? {
          sale: { ...data.sale, words: saleWords(data.sale, c.cadence) },
          yearCents: cloudYearCents(p, c.cadence, c.annualCents, data.sale, year),
          firstMonthCents: saleOnInvoice(data.sale, 0) ? saleCut(p.monthlyCents, data.sale) : p.monthlyCents,
        } : {}) };
    }
    return { ...base, status: c.status === 'quote' ? 'quote' : 'unavailable', plan: c.quotePlan, planLabel: c.quotePlan ? c.quotePlan.label : 'Custom',
      terms: c.status === 'quote' ? (c.reason === 'capacity' ? 'More screens or storage than our largest plan: quote needed' : 'Quote needed') : 'Not verified for these requirements' };
  }

  function selfAt(st, k, data) {
    const parts = selfParts(st, k);
    const req = evalRequirements(st.sso ? SSO_REQS.slice() : [], (id) => stStatus(data.matrix, id, 'self_hosted'), ST_STATUS);
    const f = data.matrix && data.matrix.byId.get('sso_saml');
    const httpsNote = st.sso && f && /HTTPS/.test(f.note || '') ? ' SAML needs HTTPS on your server.' : '';
    return { key: 'self', label: `${ST_TM} Self-hosted`, status: req.missing ? 'unavailable' : 'priced', basis: 'estimate', parts, certain: true,
      planLabel: 'Run it yourself', softwareFeeCents: 0, billed: k, active: k, monthlyCents: parts.monthly, annualCents: parts.monthly * 12,
      terms: `Server ${formatCents(parts.server)}/month + ${parts.hours} admin hour${parts.hours === 1 ? '' : 's'} at ${formatCents(parts.rate)}: your own costs, not a ScreenTinker™ charge (editable).${httpsNote}` };
  }

  /* Every option at k screens, in page order: the two services, Cloud, Self-hosted. */
  function optionsAt(st, k, data, year = 0) {
    return [...FOURWAY_PROVIDERS.map((id) => rivalAt(providerById(data.competitors, id), id, st, k)), cloudAt(st, k, data, year), selfAt(st, k, data)];
  }

  function computeFourWay(state, data, today) {
    const st = state;
    const n = st.screens;
    const annual = st.billing === 'annual';
    const opts = optionsAt(st, n, data);
    for (const o of opts) {
      const priced = o.status === 'priced';
      o.periodCents = priced ? (annual ? o.annualCents : o.monthlyCents) : null;
      o.monthlyEqCents = priced ? (annual ? divC(o.annualCents, 12) : o.monthlyCents) : null;
      o.perScreenCents = priced ? divC(o.monthlyEqCents, n) : null;
      o.oneTimeCents = o.key === 'cloud' || o.key === 'self' ? st.switchingCents : 0;
      o.creditCents = FOURWAY_PROVIDERS.includes(o.key) ? (st.credits[o.key] || 0) : 0;
      // First-year cash: twelve months at the chosen billing, plus one-time costs, less credits.
      o.firstYearCents = priced ? Math.max(0, o.annualCents + o.oneTimeCents - o.creditCents) : null;
      if (priced && o.sale) {
        // What the sale makes you pay now: the first year (annual) or the first month (monthly).
        o.listPeriodCents = o.periodCents;
        o.periodCents = annual ? o.yearCents : o.firstMonthCents;
        o.monthlyEqCents = annual ? divC(o.yearCents, 12) : o.firstMonthCents;
        o.perScreenCents = divC(o.monthlyEqCents, n);
        o.firstYearCents = Math.max(0, o.yearCents + o.oneTimeCents);
      }
    }
    const cloud = opts.find((o) => o.key === 'cloud');
    const known = opts.filter((o) => isCents(o.periodCents));
    const max = known.length ? Math.max(...known.map((o) => o.periodCents)) : 0;
    const min = known.length ? Math.min(...known.map((o) => o.periodCents)) : null;
    for (const o of opts) {
      o.barPercent = isCents(o.periodCents) ? (max > 0 ? Math.round((o.periodCents / max) * 1000) / 10 : 0) : null;
      // Ranked only when every option has a known cost: a quote or an unavailable price could be lower.
      o.lowest = known.length === opts.length && isCents(o.periodCents) && o.periodCents === min && known.length > 1;
      // existing minus proposed: positive when Cloud costs less than this option.
      if (o !== cloud) o.vsCloud = isCents(cloud.periodCents) && isCents(o.periodCents) ? { ...savingOf(o.periodCents, cloud.periodCents), certain: o.certain !== false } : null;
    }
    const cap = cloud.choice && cloud.choice.capacity;
    if (cloud.status === 'priced' && cap) {
      cloud.capacity = {
        active: n, limit: cap.limit, spare: cap.spare,
        atCapacityPerScreenCents: cap.limit === Infinity ? null : divC(cloud.monthlyEqCents, cap.limit),
        next: cap.next ? { atScreens: cap.next.atScreens, plan: cap.next.plan, quote: cap.next.quote,
          periodCents: cap.next.quote || !cap.next.plan ? null : (annual ? cap.next.annualCents : cap.next.plan.monthlyCents) } : null,
      };
    }
    const res = { state: st, screens: n, annual, options: opts, cloud, reviewed: data.competitors.reviewed,
      stale: isStale(data.competitors, today || new Date().toISOString().slice(0, 10)) };
    res.summary = fourWaySummary(res);
    return res;
  }

  function vsWords(v, name) {
    if (!v || !isCents(v.cents)) return null;
    const p = v.percent == null ? v.percentNote : `${Math.abs(v.percent).toFixed(1)}%`;
    if (v.cents === 0) return 'Same as Cloud';
    const base = v.cents > 0 ? `Cloud costs ${formatCents(v.cents)} less than ${name} (${p})` : `Cloud costs ${formatCents(-v.cents)} more than ${name} (${p})`;
    return v.certain ? base : `${base}, against a monthly price that may be higher at checkout`;
  }

  function fourWaySummary(res) {
    const per = res.annual ? 'a year' : 'a month';
    const c = res.cloud;
    const head = `For ${screensWord(res.screens)}${res.state.sso ? ' with SAML single sign-on' : ''}, billed ${res.annual ? 'annually' : 'monthly'}: `;
    if (c.status !== 'priced') {
      return head + `${c.label} needs a quote for this many screens or this much storage. `
        + res.options.filter((o) => o !== c && isCents(o.periodCents)).map((o) => `${o.label} ${o.planLabel}: ${formatCents(o.periodCents)} ${per}.`).join(' ');
    }
    const parts = [`${c.label} ${c.planLabel} costs ${formatCents(c.periodCents)} ${per}.`];
    for (const o of res.options) {
      if (o === c) continue;
      if (o.key === 'self') { if (isCents(o.periodCents)) parts.push(`Self-hosted: $0 software fee; your operating estimate ${formatCents(o.periodCents)} ${per} (your own server and time, not a ScreenTinker™ charge).`); continue; }
      if (!isCents(o.periodCents)) parts.push(`${o.label}: ${o.status === 'quote' ? 'quote needed' : 'no verified plan'}.`);
      else parts.push(`${o.label} ${o.planLabel}: ${formatCents(o.periodCents)}; ${vsWords(o.vsCloud, o.label)}.`);
    }
    return head + parts.join(' ');
  }

  /* The results panel's heading and four cards, escaped. */
  function renderFourWayCards(res) {
    const per = res.annual ? ' / year' : ' / month';
    const card = (o) => {
      const priced = isCents(o.periodCents);
      let delta;
      if (o.key === 'cloud') {
        delta = !priced ? link('/pricing#enterprise-contact', 'Ask us for a custom plan')
          : (o.capacity && o.capacity.limit !== Infinity ? `${res.screens.toLocaleString('en-US')} of ${o.capacity.limit.toLocaleString('en-US')} screens used` : 'No screen limit on this plan');
      } else if (o.key === 'self') {
        const v = o.vsCloud;
        // vsCloud is this option minus Cloud: positive means self-hosting costs MORE than Cloud.
        delta = !priced ? 'Not available' : !v ? 'Cloud: quote needed' : v.cents === 0 ? 'Same as Cloud' : (v.cents > 0 ? `${formatCents(v.cents)} more than Cloud` : `${formatCents(-v.cents)} less than Cloud`);
      } else {
        delta = !priced ? 'No price to compare' : (!isCents(res.cloud.periodCents) ? 'Cloud: quote needed' : vsWords(o.vsCloud, o.label));
      }
      const first = priced && (o.oneTimeCents || o.creditCents)
        ? h`<p class="fw-first">First-year cash: ${formatCents(o.firstYearCents)}${o.oneTimeCents ? ` (includes ${formatCents(o.oneTimeCents)} switching)` : ''}${o.creditCents ? ` (after a ${formatCents(o.creditCents)} credit)` : ''}</p>` : '';
      return h`<article class="fw-card fw-${COLORS[o.key] || 'x'}${o.key === 'cloud' ? ' fw-cloud' : ''}" aria-label="${o.label}">
        <h4 class="fw-name"><span class="fw-dot" aria-hidden="true"></span>${o.label}</h4>
        <p class="fw-plan">${o.planLabel}${o.lowest ? h` <span class="fw-low">Lowest cost</span>` : ''}</p>
        ${o.key === 'self' ? h`<p class="fw-fee"><strong>${formatCents(o.softwareFeeCents || 0)} software fee</strong> (MIT licence)</p><p class="fw-est">Your operating estimate</p>` : ''}
        <p class="fw-price">${priced && o.sale ? h`<span class="fw-was">${formatCents(o.listPeriodCents)}</span> ` : ''}${priced ? formatCents(o.periodCents) : 'Quote needed'}${priced ? h`<span class="fw-unit">${per}</span>` : ''}</p>
        ${priced && o.sale ? h`<p class="fw-sale">Sale: ${o.sale.words}, then ${formatCents(o.listPeriodCents)}${per}${o.sale.endsAt ? ` (offer ends ${new Date(o.sale.endsAt * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})` : ''}</p>` : ''}
        <p class="fw-rate">${priced ? `${formatCents(o.monthlyEqCents)} a month, ${formatCents(o.perScreenCents)} per screen per month` : (o.status === 'unavailable' ? 'Not available' : 'Contact sales')}</p>
        <p class="fw-terms">${o.terms}</p>
        ${priced ? h`<div class="fw-track" aria-hidden="true"><span class="fw-bar" style="width:${o.barPercent}%"></span></div>` : h`<div class="fw-track fw-none" aria-hidden="true"></div>`}
        <p class="fw-delta">${delta}</p>${first}${o.key === 'self' ? h`<p class="fw-support"><a href="#enterprise-contact">Support plans available</a> if you want help running it.</p>` : ''}
      </article>`;
    };
    return h`<div class="fw-head"><h3 id="fw-title">${res.annual ? 'Annual' : 'Monthly'} recurring cost</h3>
        <span class="fw-badge">${screensWord(res.screens)}${res.state.sso ? ', SAML SSO' : ''}</span></div>
      <div class="fw-grid">${res.options.map(card)}</div>`;
  }

  /* The "Find your cloud plan" line under the plan cards. */
  function planFitText(res) {
    const c = res.cloud;
    if (c.status !== 'priced') return 'More screens or storage than our largest plan: ask us for a custom plan, or run it yourself with no device limit.';
    const cap = c.capacity;
    const per = res.annual ? 'a year' : 'a month';
    let t = `${c.planLabel} uses ${res.screens.toLocaleString('en-US')} of its ${cap.limit === Infinity ? 'unlimited' : cap.limit.toLocaleString('en-US')} screens`;
    t += cap.spare ? `, so ${cap.spare.toLocaleString('en-US')} more fit at the same price.` : '.';
    if (isCents(cap.atCapacityPerScreenCents)) t += ` At capacity that is ${formatCents(cap.atCapacityPerScreenCents)} per screen per month.`;
    if (cap.next) t += cap.next.quote ? ` From ${cap.next.atScreens.toLocaleString('en-US')} screens, a custom plan.` : ` From ${cap.next.atScreens.toLocaleString('en-US')} screens, ${cap.next.plan.label} costs ${formatCents(cap.next.periodCents)} ${per}.`;
    return t;
  }

  /* Each year at that year's screen count, real plan steps, unknown from a quote year onward (never extrapolated). */
  function forecastFourWay(state, data) {
    const st = state;
    const rows = [];
    let totals = [0, 0, 0, 0];
    for (let y = 1; y <= st.years; y++) {
      const k = Math.min(LIMITS.screens.max, st.screens + st.growth * (y - 1));
      const opts = optionsAt(st, k, data, y - 1);
      const costs = opts.map((o) => {
        if (o.status !== 'priced') return null;
        const oneTime = y === 1 && (o.key === 'cloud' || o.key === 'self') ? st.switchingCents : 0;
        const credit = y === 1 && FOURWAY_PROVIDERS.includes(o.key) ? (st.credits[o.key] || 0) : 0;
        return Math.max(0, (isCents(o.yearCents) ? o.yearCents : o.annualCents) + oneTime - credit);
      });
      totals = totals.map((t, i) => addC(t, costs[i]));
      rows.push({ year: y, screens: k, plans: opts.map((o) => (o.status === 'priced' ? o.planLabel : (o.status === 'quote' ? 'Quote needed' : 'Not available'))), costs, totals: totals.slice() });
    }
    return { rows, totals, labels: optionsAt(st, st.screens, data).map((o) => o.label), years: st.years, growth: st.growth };
  }

  function renderForecast(fc) {
    const cell = (v) => (isCents(v) ? formatCents(v) : 'Unknown');
    return h`<div class="fw-scroll"><table class="fw-table">
      <caption>Cost per year at that year's screen count${fc.growth ? `, adding ${fc.growth.toLocaleString('en-US')} a year from year 2` : ''}</caption>
      <thead><tr><th scope="col">Year</th><th scope="col">Screens</th><th scope="col">Cloud plan</th>${fc.labels.map((l) => h`<th scope="col">${l}</th>`)}</tr></thead>
      <tbody>${fc.rows.map((r) => h`<tr><th scope="row">${r.year}</th><td>${r.screens.toLocaleString('en-US')}</td><td>${r.plans[2]}</td>${r.costs.map((c) => h`<td>${cell(c)}</td>`)}</tr>`)}
      <tr class="fw-total"><th scope="row">Total</th><td></td><td></td>${fc.totals.map((t) => h`<td>${cell(t)}</td>`)}</tr></tbody></table></div>`;
  }

  const FOURWAY_ASSUMPTIONS = Object.freeze([
    'US dollars, before tax, hardware, setup fees and negotiated discounts.',
    'Annual figures use each provider\'s annual rate; ScreenTinker Cloud uses its published yearly price, not twelve monthly payments.',
    'With single sign-on required, each service uses its cheapest plan with verified SAML single sign-on; without it, its cheapest plan that fits, free tiers included.',
    'A capability or price a provider does not document counts as unavailable, never as included or free.',
    'Plan minimums are billed: a plan that bills more screens than you run shows both counts.',
    'The storage requirement filters ScreenTinker plans only; competitors\' storage terms are not comparable (unlimited fair use, or conflicting pages).',
    'Hardware offers and unverified credits are never subtracted; enter a confirmed credit as a first-year credit.',
    'Custom quotes are a monthly equivalent and stay flat in every year.',
    'Switching costs fall in year one and apply to either ScreenTinker option; credits fall in year one.',
    'Self-hosting is never free: the default is a modest server plus admin time, scaled to the screen count.',
    'In the forecast, new screens start in year two and prices stay as they are today; a year that needs a quote leaves that column unknown from then on.',
  ]);

  /* Sources and review dates, from the data (each vendor's own pages). */
  function renderSources(data) {
    const providers = FOURWAY_PROVIDERS.map((id) => providerById(data.competitors, id)).filter(Boolean);
    const statusWords = { published: 'published', conflicting: 'conflicting on the vendor\'s pages', not_published: 'not published' };
    return h`<ul class="fw-sources">
      <li><strong>${ST_TM} Cloud:</strong> our live plan list (${link('/pricing#plans', 'plans')}); features from our feature table${data.matrix && data.matrix.reviewed ? `, reviewed ${data.matrix.reviewed}` : ''} (${link('/solutions/enterprise-digital-signage.html#sso', 'single sign-on and roles')}).</li>
      ${providers.map((p) => h`<li><strong>${tmName(p)}:</strong> ${p.sources[0] ? link(p.sources[0].url, 'official pricing page') : 'no source on file'}, reviewed ${p.reviewed || data.competitors.reviewed || 'n/a'}.
        Monthly prices: ${p.plans.filter((x) => !x.quoteOnly).map((x) => `${x.label} ${statusWords[x.monthlyPriceStatus] || x.monthlyPriceStatus}`).join('; ')}.${p.ssoNote ? ' ' + p.ssoNote : ''}</li>`)}
      </ul>
      <ul class="fw-assumptions">${FOURWAY_ASSUMPTIONS.map((a) => h`<li>${a}</li>`)}</ul>`;
  }

  /* CSV/text rows of exactly what the page shows. */
  function fourWayRows(res, fc, data, date) {
    const rows = [];
    const push = (...r) => rows.push(r);
    push('Report', 'Date', date || '');
    push('Scenario', 'Screens', String(res.screens));
    push('Scenario', 'SAML single sign-on required', res.state.sso ? 'yes' : 'no');
    push('Scenario', 'Billing', res.annual ? 'annual' : 'monthly');
    if (res.state.storageGb != null) push('Scenario', 'Cloud storage required (GB)', String(res.state.storageGb));
    for (const o of res.options) {
      push(o.label, 'Plan', o.planLabel);
      if (o.key === 'self') push(o.label, 'Software fee (USD)', csvMoney(o.softwareFeeCents || 0), 'MIT licence');
      push(o.label, o.key === 'self' ? (res.annual ? 'Operating estimate per year (USD, your own costs)' : 'Operating estimate per month (USD, your own costs)') : (res.annual ? 'Per year (USD)' : 'Per month (USD)'), csvMoney(o.periodCents));
      push(o.label, 'Monthly equivalent (USD)', csvMoney(o.monthlyEqCents));
      push(o.label, 'Per screen per month (USD)', csvMoney(o.perScreenCents));
      push(o.label, 'First-year cash (USD)', csvMoney(o.firstYearCents));
      push(o.label, 'Billing terms', o.terms);
      if (o.sale) push(o.label, 'Sale applied', o.sale.words, `list ${csvMoney(o.listPeriodCents)}`);
      if (o.vsCloud && isCents(o.vsCloud.cents)) {
        push(o.label, 'Cloud difference (USD)', csvMoney(o.vsCloud.cents), o.vsCloud.cents > 0 ? 'Cloud costs less' : o.vsCloud.cents < 0 ? 'Cloud costs more' : 'same',
          o.vsCloud.percent == null ? o.vsCloud.percentNote : `${Math.abs(o.vsCloud.percent).toFixed(1)}%`, o.vsCloud.certain ? '' : 'monthly price may be higher at checkout');
      }
    }
    for (const r of fc.rows) push('Forecast', `Year ${r.year} (${r.screens} screens; Cloud ${r.plans[2]})`, ...r.costs.map(csvMoney));
    push('Forecast', 'Total', ...fc.totals.map(csvMoney));
    for (const a of FOURWAY_ASSUMPTIONS) push('Assumptions', '', a);
    for (const id of FOURWAY_PROVIDERS) {
      const p = providerById(data.competitors, id);
      if (p) push('Sources', tmName(p), p.sources[0] ? p.sources[0].url : '', `reviewed ${p.reviewed || data.competitors.reviewed || 'n/a'}`);
    }
    push('Notice', '', TM_NOTICE);
    return rows;
  }

  /*
   * The "Find your cloud plan" cards, from the plan rows (API shape, dollars). The SAME markup on the
   * server ({{pricing:plans}}) and in the page (js/pricing-page.js passes the running sale), so the page
   * never disagrees with itself as it loads. `featured` is a plan id chosen by the caller.
   */
  function renderPlanCards(rows, { cycle = 'annual', sale = null, featured = null, fitId = null } = {}) {
    const money = (n) => '$' + Number(n).toLocaleString('en-US', Number(n) % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
    const saleMoney = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const covers = (p) => !!sale && p.price_monthly > 0 && (sale.cycles === 'both' || sale.cycles === (cycle === 'annual' ? 'yearly' : 'monthly'))
      && (!sale.plan_ids || !sale.plan_ids.length || sale.plan_ids.includes(p.id));
    const cut = (n) => Math.round(Number(n) * (100 - sale.percent_off)) / 100;
    const saleNote = () => (sale.duration === 'forever' ? 'Sale price for as long as you subscribe'
      : sale.duration === 'repeating' ? `Sale price for your first ${Number(sale.duration_in_months)} months`
        : (cycle === 'annual' ? 'Sale price for your first year' : 'Sale price for your first month'));
    const perScreen = (p) => (p.max_devices > 1 && p.price_yearly > 0 ? (p.price_yearly / p.max_devices / 12).toFixed(2) : null);
    const foreverYearly = (p) => !!sale && sale.duration === 'forever' && (sale.cycles === 'both' || sale.cycles === 'yearly')
      && (!sale.plan_ids || !sale.plan_ids.length || sale.plan_ids.includes(p.id));
    const perScreenLine = (p, onSale) => {
      const ps = perScreen(p);
      if (!ps) return '';
      if (foreverYearly(p)) return h`<div class="per-screen"><strong>$${(cut(p.price_yearly) / p.max_devices / 12).toFixed(2)}</strong> per screen / month at ${p.max_devices} screens, billed annually</div>`;
      if (onSale) {
        const yearly = cycle === 'annual' && p.price_yearly > 0;
        const salePs = (yearly ? cut(p.price_yearly) / 12 : cut(p.price_monthly)) / p.max_devices;
        const period = sale.duration === 'forever' ? 'for as long as you subscribe' : sale.duration === 'repeating' ? `your first ${Number(sale.duration_in_months)} months` : (yearly ? 'your first year' : 'your first month');
        return h`<div class="per-screen"><strong>$${salePs.toFixed(2)}</strong> per screen ${yearly ? '/ month ' : ''}${period}, then <strong>$${ps}</strong> per screen / month billed annually (${p.max_devices} screens)</div>`;
      }
      return h`<div class="per-screen"><strong>$${ps}</strong> per screen / month at ${p.max_devices} screens, billed annually</div>`;
    };
    const storageText = (mb) => (mb === -1 ? 'Unlimited' : mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`);
    const card = (p) => {
      const annual = p.price_yearly > 0;
      const save = annual ? Math.round((1 - p.price_yearly / (p.price_monthly * 12)) * 100) : 0;
      const onSale = covers(p);
      let headline;
      let second;
      if (p.price_monthly > 0 && cycle === 'annual' && annual) {
        headline = onSale ? h`<span class="was">${money(p.price_yearly)}</span>${saleMoney(cut(p.price_yearly))}<span>/year</span>` : h`${money(p.price_yearly)}<span>/year</span>`;
        second = `${money(p.price_monthly)}/month billed monthly`;
      } else if (p.price_monthly > 0) {
        headline = onSale ? h`<span class="was">${money(p.price_monthly)}</span>${saleMoney(cut(p.price_monthly))}<span>/mo</span>` : h`${money(p.price_monthly)}<span>/mo</span>`;
        second = annual ? `or ${money(p.price_yearly)}/year (save ${save}%)` : raw('&nbsp;');
      } else {
        headline = raw('Free<span></span>');
        second = raw('&nbsp;');
      }
      const fit = fitId && p.id === fitId;
      const isFeatured = p.name === featured || p.id === featured;
      const ctaId = `pricing-${p.name}`; // escaped by h`` where it is used
      const n = Number(p.max_devices);
      return h`
        <div class="price-card${isFeatured ? ' featured' : ''}${fit ? ' fit' : ''}">
          ${onSale ? h`<span class="off">&minus;${Number(sale.percent_off)}%</span>` : ''}
          <h3>${p.display_name}</h3>
          <div class="price">${headline}</div>
          <div class="yearly">${second}</div>
          ${onSale ? h`<div class="sale-note">${saleNote()}</div>` : ''}
          ${perScreenLine(p, onSale)}
          <ul>
            <li>${n === -1 ? 'Unlimited' : n} device${n !== 1 ? 's' : ''}</li>
            <li>${storageText(Number(p.max_storage_mb))} storage</li>
            <li>Remote control &amp; live view</li>
            ${p.remote_url ? raw('<li>Remote URL streaming</li>') : ''}
            ${p.priority_support ? raw('<li>Priority support</li>') : ''}
          </ul>
          ${fit ? raw('<p class="fit-mark">&#10003; Your fit</p>') : (n > 0 ? h`<button type="button" class="try" data-try="${n}">Try ${n} screen${n === 1 ? '' : 's'} in the calculator</button>` : '')}
          <a href="/app#/login" data-cta="${ctaId}" class="btn ${p.price_monthly > 0 ? 'btn-primary' : 'btn-outline'}">${p.price_monthly > 0 ? 'Start Trial' : 'Get Started'}</a>
        </div>
      `;
    };
    return h`${rows.map(card)}`;
  }

  /* The included-features table: managed Cloud vs the MIT edition on your own server. */
  const INCLUDED_FEATURES = Object.freeze(['sso_saml', 'sso_oidc', 'roles', 'approvals', 'rollback', 'activity_log', 'passkeys']);
  function renderIncluded({ plans, matrix }) {
    const hosted = plans.filter((p) => !p.quote);
    const first = hosted[0] || null;
    const rowFor = (id) => {
      const f = matrix.byId.get(id);
      if (!f) return null;
      const cloudTiers = hosted.filter((p) => ['ok', 'note'].includes(ST_STATUS[stStatus(matrix, id, p.id, p)]));
      const cloudText = !cloudTiers.length ? 'Not verified' : (cloudTiers.length === hosted.length ? `Every plan${first ? `, ${first.label} included` : ''}` : `From ${cloudTiers[0].label}`);
      const self = stStatus(matrix, id, 'self_hosted');
      const selfNote = self === 'configurable' ? (/HTTPS/.test(f.note || '') ? 'Needs HTTPS on your server' : 'Needs setup on your server') : (STATUS_WORDS[self] || self);
      const limit = /kept for (\d+ days)/.exec(f.note || '');
      return h`<tr><th scope="row">${f.label}</th><td>${cloudText}${limit ? ` (kept ${limit[1]})` : ''}</td><td>${selfNote}${limit ? ` (kept ${limit[1]})` : ''}</td>
        <td>${f.docs.length ? link(f.docs[0].url, 'Docs') : 'n/a'}${f.evidence.length ? h`, ${link(f.evidence[0].url, 'source')}` : ''}</td></tr>`;
    };
    return h`<div class="fw-scroll"><table class="fw-table">
      <caption>What is included: ${ST_TM} Cloud (we run it) and the MIT-licensed edition on your own server</caption>
      <thead><tr><th scope="col">Feature</th><th scope="col">${ST_TM} Cloud</th><th scope="col">Self-hosted</th><th scope="col">Evidence</th></tr></thead>
      <tbody>${INCLUDED_FEATURES.map(rowFor).filter(Boolean)}</tbody></table></div>
      <ul class="fw-notes">
        <li>Cloud includes the servers, updates, backups and monitoring. Self-hosted, the software is free under the MIT licence and you run the server, updates, backups and security.</li>
        <li>Your identity provider (Entra ID, Okta, Google and others) may charge for its own licences; that cost is separate on every option.</li>
        <li>Having SAML single sign-on on every plan is not full enterprise parity: a support agreement, contract terms and onboarding come with an enterprise agreement.</li>
      </ul>`;
  }

  /* ═════════════════════════════ page wiring ═════════════════════════════ */

  function getJson(url) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url, { credentials: 'omit', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  function plansFromPageJson(text) {
    try {
      const d = JSON.parse(String(text || ''));
      return Array.isArray(d) ? d : (d && Array.isArray(d.plans) ? d.plans : []);
    } catch (e) { return []; }
  }
  /* Plans, matrix, competitors: the token block first (no wait), then the three same-origin files. */
  function loadData(doc) {
    const block = doc.getElementById('st-plan-data');
    const fromPage = normalisePlans(plansFromPageJson(block && block.textContent));
    return Promise.all([getJson('/api/subscription/plans'), getJson('/data/feature-matrix.json'), getJson('/data/competitor-pricing.json'),
      getJson('/api/subscription/promotion').catch(() => null)])
      .then(([rows, matrixJson, compJson, promoJson]) => {
        const live = normalisePlans(rows);
        const promo = promoJson && promoJson.promotion;
        const skew = promo && promo.server_now ? promo.server_now - Date.now() / 1000 : 0;
        return {
          sale: normaliseSale(promo, Date.now() / 1000 + skew),
          plans: live.some((p) => !p.quote) ? live : fromPage,
          planSource: live.some((p) => !p.quote) ? 'live' : (fromPage.length ? 'page' : 'none'),
          matrix: normaliseMatrix(matrixJson),
          competitors: normaliseCompetitors(compJson),
        };
      });
  }
  const setHtml = (el, frag) => {
    // security-ok(dom-html-sink): every fragment is built by h``, which escapes each interpolated value; hrefs pass safeHref.
    el.innerHTML = frag instanceof Raw ? frag.s : esc(frag);
  };

  function mountPricing(doc) {
    const sso = doc.getElementById('sso-cost');
    const feats = doc.getElementById('features-included');
    const included = doc.getElementById('fw-included');
    const sources = doc.getElementById('fw-sources');
    if (!sso && !feats && !included && !sources) return;
    loadData(doc).then((data) => {
      if (!data.plans.length) return;           // keep the static text
      if (sso && data.competitors.present && data.matrix.present) setHtml(sso, renderSsoSection(ssoComparison({ ...data, today: new Date().toISOString().slice(0, 10) })));
      if (feats && data.matrix.present) setHtml(feats, renderFeatureTable(data));
      if (included && data.matrix.present) setHtml(included, renderIncluded(data));
      if (sources && data.competitors.present) setHtml(sources, renderSources(data));
    });
  }

  /*
   * The pricing page's four-way calculator. Reads the form into ONE state (readFourWay), computes ONE
   * result (computeFourWay), and draws the cards, the note, the plan fit line, the forecast and the plan
   * cards' billing from it. Nothing typed goes to the URL, storage, analytics or logs.
   */
  function mountFourWay(doc) {
    const form = doc.getElementById('fw-form');
    if (!form || form.dataset.mounted) return;
    form.dataset.mounted = '1';
    const $ = (id) => doc.getElementById(id);
    const win = typeof window !== 'undefined' ? window : null;
    const reduceMotion = !!(win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
    let data = null;
    let last = null;
    let billing = ($('cycleMonthly') && $('cycleMonthly').getAttribute('aria-pressed') === 'true') ? 'monthly' : 'annual';
    const ACCORDION = ['fw-storage', 'fw-switching', 'fw-server', 'fw-hours', 'fw-rate',
      ...FOURWAY_PROVIDERS.flatMap((id) => [`fw-quote-${id}`, `fw-addons-${id}`, `fw-credit-${id}`])];
    const MSG = { screens: 'fw-screens', storageGb: 'fw-storage', switching: 'fw-switching', server: 'fw-server', hours: 'fw-hours', rate: 'fw-rate', growth: 'fw-growth',
      ...Object.fromEntries(FOURWAY_PROVIDERS.flatMap((id) => [[`quote_${id}`, `fw-quote-${id}`], [`addons_${id}`, `fw-addons-${id}`], [`credit_${id}`, `fw-credit-${id}`]])) };
    const val = (id) => ($(id) ? $(id).value : '');

    function readRaw() {
      const raw = {
        screens: val('fw-screens'), sso: !!($('fw-sso') && $('fw-sso').checked), billing,
        storageGb: val('fw-storage'), switching: val('fw-switching'), server: val('fw-server'), hours: val('fw-hours'), rate: val('fw-rate'),
        growth: val('fw-growth'), years: val('fw-years'),
      };
      for (const id of FOURWAY_PROVIDERS) {
        raw[`quote_${id}`] = val(`fw-quote-${id}`);
        raw[`addons_${id}`] = val(`fw-addons-${id}`);
        raw[`credit_${id}`] = val(`fw-credit-${id}`);
      }
      return raw;
    }

    function update() {
      const { state, messages } = readFourWay(readRaw());
      for (const [key, id] of Object.entries(MSG)) {
        const msg = $(`${id}-msg`);
        const input = $(id);
        const text = messages[key] || '';
        if (msg) { msg.textContent = text; msg.hidden = !text; }
        if (input) { if (text) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); }
      }
      const slider = $('fw-slider');
      if (slider) {
        slider.value = String(Math.min(state.screens, FOURWAY_SLIDER_MAX));
        slider.setAttribute('aria-valuetext', state.screens > FOURWAY_SLIDER_MAX ? `${state.screens.toLocaleString('en-US')} screens (the slider stops at ${FOURWAY_SLIDER_MAX})` : screensWord(state.screens));
      }
      for (const [which, id] of [['monthly', 'cycleMonthly'], ['annual', 'cycleAnnual']]) if ($(id)) $(id).setAttribute('aria-pressed', String(billing === which));
      const g = suggestSelfHosted(state.screens);
      if ($('fw-self-suggest')) {
        $('fw-self-suggest').textContent = `Blank fields use the suggestion for ${screensWord(state.screens)}: a ${formatCents(g.infraCents + g.backupCents)} a month server or VPS with storage and backups, and ${g.hours} hour${g.hours === 1 ? '' : 's'} of admin a month at ${formatCents(g.hourlyCents)} an hour. Self-hosting is never free.`;
      }
      if (!data) return;
      const res = computeFourWay(state, data);
      const fc = forecastFourWay(state, data);
      last = { res, fc };
      setHtml($('fw-results'), renderFourWayCards(res));
      if ($('fw-note') && $('fw-note').textContent !== res.summary) $('fw-note').textContent = res.summary;
      if ($('plan-fit')) $('plan-fit').textContent = planFitText(res);
      if ($('plans-cycle')) $('plans-cycle').textContent = res.annual ? 'Annual billing' : 'Monthly billing';
      if ($('fw-forecast')) setHtml($('fw-forecast'), renderForecast(fc));
      const fitId = res.cloud.status === 'priced' && res.cloud.plan ? res.cloud.plan.id : null;
      if (win) {
        win.__stFourWay = { fitId, billing };
        if (typeof win.__stPricingSetCycle === 'function') win.__stPricingSetCycle(billing, fitId);
      }
    }

    let timer = null;
    const soon = () => { clearTimeout(timer); timer = setTimeout(update, 120); };
    const setScreens = (n) => {
      const v = Math.max(LIMITS.screens.min, Math.min(LIMITS.screens.max, Math.round(Number(n) || 1)));
      $('fw-screens').value = String(v);
      update();
    };
    const current = () => { const n = parseNumber(val('fw-screens')); return n >= 1 ? Math.ceil(n) : 1; };
    $('fw-minus').addEventListener('click', () => setScreens(current() - 1));
    $('fw-plus').addEventListener('click', () => setScreens(current() + 1));
    $('fw-screens').addEventListener('input', soon);
    $('fw-screens').addEventListener('change', update);
    $('fw-slider').addEventListener('input', () => setScreens($('fw-slider').value));
    $('fw-sso').addEventListener('change', update);
    for (const [which, id] of [['monthly', 'cycleMonthly'], ['annual', 'cycleAnnual']]) {
      if ($(id)) $(id).addEventListener('click', () => { billing = which; update(); });
    }
    for (const id of [...ACCORDION, 'fw-growth']) if ($(id)) $(id).addEventListener('input', soon);
    if ($('fw-years')) $('fw-years').addEventListener('change', update);
    form.addEventListener('submit', (e) => { e.preventDefault(); update(); });

    // Reset: exactly the defaults, and the accordion and forecast cleared.
    $('fw-reset').addEventListener('click', () => {
      const d = fourWayDefaults();
      $('fw-screens').value = String(d.screens);
      $('fw-sso').checked = d.sso;
      billing = d.billing;
      for (const id of ACCORDION) if ($(id)) $(id).value = '';
      if ($('fw-growth')) $('fw-growth').value = String(d.growth);
      if ($('fw-years')) $('fw-years').value = String(d.years);
      if ($('fw-more')) $('fw-more').open = false;
      update();
    });

    // A plan card's "Try N screens": that plan's capacity in the calculator, then back up to it.
    doc.addEventListener('click', (e) => {
      const b = e.target && e.target.closest && e.target.closest('[data-try]');
      if (!b) return;
      setScreens(Number(b.getAttribute('data-try')));
      const target = $('calculator');
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      $('fw-screens').focus({ preventScroll: true });
    });

    // Exports: all local.
    if ($('fw-print')) $('fw-print').addEventListener('click', () => { if (win && win.print) win.print(); });
    if ($('fw-csv')) {
      $('fw-csv').addEventListener('click', () => {
        if (!last || !data) return;
        const blob = new Blob([toCsv(fourWayRows(last.res, last.fc, data, new Date().toISOString().slice(0, 10)))], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        // security-ok(url-sink): url is a blob: URL from URL.createObjectURL of the CSV built here, never input.
        a.href = url;
        a.download = 'screentinker-pricing-comparison.csv';
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        if ($('fw-export-msg')) $('fw-export-msg').textContent = 'CSV downloaded. Nothing was sent anywhere.';
      });
    }

    update();
    loadData(doc).then((d) => {
      if (!d.plans.length || !d.competitors.present) return;   // keep the server-drawn comparison
      data = d;
      update();
    });
  }

  function mountCalculator(doc) {
    const form = doc.getElementById('cost-calc');
    if (!form || form.dataset.mounted) return;
    form.dataset.mounted = '1';
    const $ = (id) => doc.getElementById(id);
    const panel = $('cost-calc-panel');
    if (panel) panel.hidden = false;
    if ($('cost-calc-nojs')) $('cost-calc-nojs').hidden = true;
    let data = { plans: normalisePlans(plansFromPageJson(($('st-plan-data') || {}).textContent)), matrix: normaliseMatrix(null), competitors: normaliseCompetitors(null), planSource: 'page' };
    let last = null;

    const val = (id) => { const e = $(id); return e ? e.value : ''; };
    const checked = (id) => { const e = $(id); return !!(e && e.checked); };
    const requirementBoxes = () => [...form.querySelectorAll('input[name="cc-req"]')];

    // Preset scenario from the URL hash (allowlisted name only). Applied on load and on a hash change.
    let preset = typeof location !== 'undefined' ? parseScenarioHash(location.hash) : null;
    let providerTouched = false;
    function applyPreset() {
      if (preset) {
        $('cc-screens').value = String(preset.screens);
        $('cc-mode').value = preset.mode;
        const b = form.querySelector(`input[name="cc-billing"][value="${preset.billing}"]`);
        if (b) b.checked = true;
        // A preset that names a provider uses its public price (blank amount); one that does not starts
        // from the same hypothetical rate as a plain visit, so the results are never all Unknown.
        if (!preset.providerId) $('cc-amount').value = String(DEFAULT_RATE);
        else $('cc-amount').value = '';
        providerTouched = false;
        selectPresetProvider();
      } else {
        $('cc-screens').value = String(DEFAULT_SCREENS);
        $('cc-amount').value = String(DEFAULT_RATE);
      }
    }
    function selectPresetProvider() {
      const sel = $('cc-provider');
      if (!preset || providerTouched) return;
      const want = preset.providerId || 'custom';
      if ([...sel.options].some((o) => o.value === want)) sel.value = want;
    }
    applyPreset();
    const syncMode = () => {
      const mode = val('cc-mode');
      if (mode === 'custom') return;
      const want = MODES[mode] ? MODES[mode].requirements : [];
      for (const box of requirementBoxes()) box.checked = want.includes(box.value);
    };
    syncMode();
    $('cc-mode').addEventListener('change', syncMode);
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', () => {
        const next = parseScenarioHash(location.hash);
        if (!next) return;
        preset = next;
        applyPreset();
        syncMode();
        update();
      });
    }
    for (const box of requirementBoxes()) box.addEventListener('change', () => { $('cc-mode').value = 'custom'; });

    // Self-hosting figures follow the suggestion for the screen count until the visitor edits one.
    let selfEdited = false;
    const selfIds = ['cc-self-infra', 'cc-self-backup', 'cc-self-hours', 'cc-self-rate'];
    function showSuggestion() {
      const n = Math.max(1, Math.min(LIMITS.screens.max, Math.ceil(parseNumber(val('cc-screens')) || DEFAULT_SCREENS)));
      const g = suggestSelfHosted(n);
      if (!selfEdited) {
        $('cc-self-infra').value = String(g.infraCents / 100);
        $('cc-self-backup').value = String(g.backupCents / 100);
        $('cc-self-hours').value = String(g.hours);
        $('cc-self-rate').value = String(g.hourlyCents / 100);
      }
      $('cc-suggest-note').textContent = `Suggested for ${screensWord(n)}: ${formatCents(g.infraCents)} a month for a server or VPS with storage and backups, and ${g.hours} hour${g.hours === 1 ? '' : 's'} of admin a month at ${formatCents(g.hourlyCents)} an hour.`
        + (selfEdited ? ' You changed these; "Use suggested figures" puts them back.' : ' They follow the screen count until you change one.');
    }
    for (const id of selfIds) $(id).addEventListener('input', () => { selfEdited = true; });
    $('cc-use-suggested').addEventListener('click', () => { selfEdited = false; showSuggestion(); update(); });

    function rawInputs() {
      return {
        mode: val('cc-mode'), providerId: val('cc-provider'), screens: val('cc-screens'), future: val('cc-future'),
        billing: (form.querySelector('input[name="cc-billing"]:checked') || {}).value,
        currentModel: val('cc-model'), currentAmount: val('cc-amount'), currentPeriod: val('cc-amount-period'), negotiated: checked('cc-negotiated'),
        currentExtras: val('cc-current-extras'), providerQuote: val('cc-provider-quote'),
        requirements: requirementBoxes().filter((b) => b.checked).map((b) => b.value),
        storageGb: val('cc-storage'), cloudExtras: val('cc-cloud-extras'), cloudQuote: val('cc-cloud-quote'),
        selfSuggested: !selfEdited, selfInfra: val('cc-self-infra'), selfBackup: val('cc-self-backup'), adminHours: val('cc-self-hours'),
        selfRate: val('cc-self-rate'), selfSupport: val('cc-self-support'),
        migration: val('cc-migration'), playerCost: val('cc-player-cost'), reusePlayers: val('cc-reuse'),
        applyIncentives: checked('cc-incentives'),
        growthKind: val('cc-growth'), growthValue: val('cc-growth-value'), targetYear: val('cc-target-year'),
      };
    }
    const MSG_IDS = { screens: 'cc-screens', future: 'cc-future', currentAmount: 'cc-amount', currentExtras: 'cc-current-extras', providerQuote: 'cc-provider-quote',
      storageGb: 'cc-storage', cloudExtras: 'cc-cloud-extras', cloudQuote: 'cc-cloud-quote', selfInfra: 'cc-self-infra', selfBackup: 'cc-self-backup',
      adminHours: 'cc-self-hours', selfRate: 'cc-self-rate', selfSupport: 'cc-self-support', migration: 'cc-migration', playerCost: 'cc-player-cost',
      reusePlayers: 'cc-reuse', growthValue: 'cc-growth-value', targetYear: 'cc-target-year' };

    function update() {
      showSuggestion();
      const checkedS = validateScenario(rawInputs());
      for (const [key, id] of Object.entries(MSG_IDS)) {
        const input = $(id);
        const msg = $(id + '-msg');
        const text = checkedS.messages[key] || '';
        if (msg) { msg.textContent = text; msg.hidden = !text; }
        if (input) {
          input.setAttribute('aria-describedby', [id + '-help', text ? id + '-msg' : ''].filter((x) => x && $(x)).join(' '));
          if (key === 'screens' && checkedS.scenario.screens == null) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
        }
      }
      const general = $('cc-general-msg');
      if (general) { general.textContent = checkedS.messages.general; general.hidden = !checkedS.messages.general; }
      const live = $('cc-live');
      const out = $('cc-results');
      if (!checkedS.ok) { last = null; out.textContent = ''; live.textContent = 'Fix the field marked with a note to see the comparison.'; return; }
      if (!data.plans.length) { last = null; out.textContent = ''; live.textContent = 'The plan list could not be loaded, so the comparison is unavailable. See the pricing page.'; return; }
      const result = compute(checkedS.scenario, data);
      last = result;
      const summary = summaryText(result);
      if (live.textContent !== summary) live.textContent = summary;
      setHtml(out, renderResults(result, data));
      refreshExamples();
    }

    function refreshExamples() {
      for (const cell of doc.querySelectorAll('[data-cc-cloud]')) {
        const n = Number(cell.getAttribute('data-cc-cloud'));
        const c = chooseCloudPlan({ plans: data.plans, matrix: data.matrix, screens: n, storageMb: null, requirements: [], billing: 'annual' });
        setHtml(cell, c.status === 'chosen' || c.status === 'provisional'
          ? h`<strong>${c.plan.label}</strong><br>${formatCents(c.annualCents)} a year<br><small>screen limit: ${c.plan.screens === Infinity ? 'unlimited' : c.plan.screens.toLocaleString('en-US')}</small>`
          : h`<strong>${c.quotePlan ? c.quotePlan.label : 'Custom'}</strong><br><a href="/pricing#enterprise-contact">Custom pricing available</a>`);
      }
    }

    function populateProviders() {
      const sel = $('cc-provider');
      const keep = sel.value;
      for (const o of [...sel.querySelectorAll('option[data-dataset]')]) o.remove();
      const first = sel.querySelector('option');
      for (const p of data.competitors.providers) {
        const o = doc.createElement('option');
        o.value = p.id; o.textContent = tmName(p); o.setAttribute('data-dataset', '1');
        sel.insertBefore(o, first);
      }
      if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
    }

    let timer = null;
    $('cc-provider').addEventListener('change', () => { providerTouched = true; });
    form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(update, 250); });
    form.addEventListener('change', () => { clearTimeout(timer); update(); });
    form.addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(timer); update(); });

    // Exports: all local. Print uses the print stylesheet; copy and CSV are built from the same rows.
    const ctx = () => ({
      date: new Date().toISOString().slice(0, 10), matrix: data.matrix,
      assumptions: assumptionsList(data),
      links: data.competitors.providers.flatMap((p) => p.sources.map((s) => ({ label: p.name, url: s.url, reviewed: s.reviewed || p.reviewed || data.competitors.reviewed }))),
    });
    $('cc-print').addEventListener('click', () => { if (typeof window !== 'undefined' && window.print) window.print(); });
    $('cc-copy').addEventListener('click', () => {
      if (!last) return;
      const text = toText(reportRows(last, ctx()));
      const done = (ok) => { $('cc-export-msg').textContent = ok ? 'Copied as plain text.' : 'Copy was blocked by the browser; the text is in the box below.'; };
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => done(true), () => { showText(text); done(false); });
      else { showText(text); done(false); }
    });
    const showText = (text) => { const ta = $('cc-export-text'); ta.hidden = false; ta.value = text; ta.focus(); ta.select(); };
    $('cc-csv').addEventListener('click', () => {
      if (!last) return;
      const blob = new Blob([toCsv(reportRows(last, ctx()))], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = doc.createElement('a');
      // security-ok(url-sink): url is a blob: URL from URL.createObjectURL of the CSV built here, never input.
      a.href = url;
      a.download = 'screentinker-cost-comparison.csv';
      doc.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $('cc-export-msg').textContent = 'CSV downloaded. Nothing was sent anywhere.';
    });

    update();
    loadData(doc).then((d) => {
      if (d.plans.length) data = d;
      else data = { ...d, plans: data.plans };
      $('cc-source').textContent = data.planSource === 'live' ? 'ScreenTinker plans: live from our current plan list.' : 'ScreenTinker plans: from this page (the live list could not be loaded).';
      populateProviders();
      selectPresetProvider();
      update();
    });
  }

  function assumptionsList(data) {
    return [
      'Each year is billed at the screen count it starts with; counts are whole screens, rounded up.',
      'Annual billing is a yearly commitment paid up front; monthly equivalents are that price divided by 12, rounded to the cent.',
      'Prices stay as they are today unless you enter your own; nothing is extrapolated past a quote boundary.',
      'One-time costs (migration, new players) fall in year 1 for the ScreenTinker options.',
      `Self-hosting defaults scale with fleet size (server, backups, ${ADMIN_HOURLY} dollars an hour of admin); change them to your own.`,
      'Unused plan capacity is shown, never counted as money saved.',
      `ScreenTinker plans: ${data.planSource === 'live' ? 'live plan list' : 'figures on this page'}. Competitor prices: ${data.competitors.reviewed ? 'reviewed ' + data.competitors.reviewed : 'not loaded'}.`,
    ];
  }

  function summaryText(r) {
    const [e, c, s] = r.columns;
    const plan = c.choice && c.choice.plan ? `${c.name} ${c.choice.plan.label}` : c.name;
    const diff = (col) => {
      if (!col.savings) return '';
      if (!isCents(col.savings.year3.cents)) return isCents(e.year3Cents) ? ' (difference unknown)' : ' (enter your current price to see the difference)';
      return ' (' + describeSaving(col.savings.year3).toLowerCase() + ')';
    };
    const part = (col, label) => `${label} ${formatCents(col.year3Cents)} over 3 years${diff(col)}`;
    return `For ${screensWord(r.scenario.screens)}: ${part(e, e.name)}; ${part(c, plan)}; ${part(s, s.name)}.`;
  }

  function statusCell(col, id, matrix) {
    if (col.key === 'existing') {
      const plan = col.choice && col.choice.plan;
      if (!plan) return h`<td>Unknown (no plan on file)</td>`;
      const st = rivalStatus(plan, id);
      const src = col.provider && col.provider.sources[0];
      return h`<td>${STATUS_WORDS[st] || st}${src ? h` (${link(src.url, 'source')})` : ''}</td>`;
    }
    const tier = col.key === 'self' ? 'self_hosted' : (col.choice && col.choice.plan ? col.choice.plan.id : null);
    if (!tier) return h`<td>Custom plan: ask us</td>`;
    const st = stStatus(matrix, id, tier);
    const f = matrix.byId.get(id);
    const doc = f && (f.docs[0] || f.evidence[0]);
    return h`<td>${STATUS_WORDS[st] || st}${doc ? h` (${link(doc.url, 'docs')})` : ''}</td>`;
  }

  function renderResults(r, data) {
    const cols = r.columns;
    const [existing, cloud, self] = cols;
    const m = (v) => formatCents(v);
    const th = h`<tr><th scope="col">Item</th>${cols.map((c) => h`<th scope="col">${c.heading || c.name}</th>`)}</tr>`;
    const row = (label, f) => h`<tr><th scope="row">${label}</th>${cols.map((c) => h`<td>${f(c)}</td>`)}</tr>`;
    const planCell = (c) => {
      if (c.key === 'self') return 'Self-hosted (no licence fee, MIT)';
      const ch = c.choice;
      if (c.key === 'existing' && !ch) return basisWords(c.basis);
      if (!ch) return 'n/a';
      if (ch.status === 'quote') return raw(h`Custom pricing available. ${link('/pricing#enterprise-contact', 'Ask for a quote')}`.s);
      if (ch.status === 'unresolved') return 'Unresolved: a required capability is not verified';
      if (ch.status === 'none') return 'No published plan meets the requirements';
      return `${ch.plan.label}${ch.status === 'provisional' ? ' (provisional: a cheaper plan may qualify, unverified)' : ''}`;
    };
    const sav = (c, k) => (c.savings ? describeSaving(c.savings[k]) : 'Baseline');
    const capacity = (c) => {
      const cap = c.choice && c.choice.capacity;
      if (c.key === 'self') return 'Limited by your server';
      if (!cap) return 'n/a';
      const next = cap.next ? (cap.next.quote ? `; from ${cap.next.atScreens.toLocaleString('en-US')} screens: custom pricing` : `; from ${cap.next.atScreens.toLocaleString('en-US')} screens: ${cap.next.plan.label}, ${formatCents(cap.next.upgradeAnnualCents)} more a year`) : '';
      return `${cap.billed.toLocaleString('en-US')} billed, ${cap.active.toLocaleString('en-US')} active, limit ${cap.limit === Infinity ? 'unlimited' : cap.limit.toLocaleString('en-US')}; ${cap.spare == null ? '' : cap.spare.toLocaleString('en-US') + ' spare at the same price, subject to other limits; '}utilization ${cap.utilization == null ? 'n/a' : cap.utilization + '%'}${next}`;
    };
    const support = (c) => (c.key === 'cloud' ? (c.choice && c.choice.plan ? (c.choice.plan.prioritySupport ? 'Priority support (in the plan)' : 'Standard support') : 'Per agreement')
      : c.key === 'self' ? 'Community, or an enterprise agreement' : 'Per your plan');
    const billedAs = (c) => (c.key === 'self' ? 'n/a' : !isCents(c.subscriptionAnnualCents) ? 'Unknown'
      : c.cadence === 'annual' ? `${m(c.subscriptionAnnualCents)} a year (annual commitment)` : `${m(divC(c.subscriptionAnnualCents, 12))} a month`);
    const main = h`<div class="table-wrap"><table class="compare-table cc-table"><caption>Costs for ${screensWord(r.scenario.screens)}</caption>
      <thead>${th}</thead><tbody>
      ${row('Plan', planCell)}
      ${row('Price basis', (c) => basisWords(c.basis))}
      ${row('Subscription as billed', billedAs)}
      ${row('Total operating cost per year', (c) => m(c.recurringAnnualCents))}
      ${row('Monthly equivalent', (c) => m(c.monthlyEquivalentCents))}
      ${row('One-time costs', (c) => (c.key === 'existing' ? '$0 (already in place)' : m(c.oneTimeCents)))}
      ${row('1-year total', (c) => m(c.year1Cents))}
      ${row('3-year total', (c) => m(c.year3Cents))}
      ${row('5-year total', (c) => m(c.year5Cents))}
      ${row('Monthly difference vs current', (c) => sav(c, 'monthly'))}
      ${row('Annual difference vs current', (c) => sav(c, 'annual'))}
      ${row('3-year difference vs current', (c) => sav(c, 'year3'))}
      ${row('5-year difference vs current', (c) => sav(c, 'year5'))}
      ${row('Cost per active screen, per month', (c) => m(c.perActiveMonthCents))}
      ${row('Cost per included screen, per month', (c) => (c.perIncludedMonthCents == null ? 'n/a' : m(c.perIncludedMonthCents)))}
      ${row('Capacity', capacity)}
      ${row('Support', support)}
      ${row('Payback of one-time costs', (c) => (c.key === 'existing' ? 'n/a' : !c.paybackMonths ? 'No one-time cost, or unknown' : c.paybackMonths.months == null ? c.paybackMonths.reason : `${c.paybackMonths.months} months`))}
      ${row('Break-even', (c) => (c.key === 'existing' ? 'n/a' : !c.breakEvenYear ? 'Unknown' : c.breakEvenYear.fromStart ? 'From the start' : c.breakEvenYear.year ? `In year ${c.breakEvenYear.year}` : 'Not within 5 years'))}
      </tbody></table></div>`;
    const incentives = existing.incentives ? h`<p class="cc-fine">Incentives applied to ${existing.name} (as a new customer): ${existing.incentives.chosen.map((i) => i.label).join('; ') || 'none verified'}.${existing.incentives.hardware.length ? ' Hardware offers are listed, not subtracted.' : ''}</p>` : '';
    const reqs = r.scenario.requirements;
    const included = reqs.length ? h`<h3 id="cc-included">What is included in your price?</h3>
      <div class="table-wrap"><table class="compare-table cc-table"><caption>Your required capabilities</caption><thead>${th}</thead><tbody>
      ${reqs.map((id) => h`<tr><th scope="row">${featureLabel(data.matrix, id)}</th>${cols.map((c) => statusCell(c, id, data.matrix))}</tr>`)}
      </tbody></table></div>` : h`<h3 id="cc-included">What is included in your price?</h3><p>No capabilities selected. Pick some under Advanced settings, or choose an enterprise mode.</p>`;
    const resp = h`<h3>Who looks after what</h3><div class="table-wrap"><table class="compare-table cc-table"><caption>Responsibilities</caption><thead>${th}</thead><tbody>
      ${RESPONSIBILITIES.map((x) => h`<tr><th scope="row">${x.label}</th><td>${x.existing}</td><td>${x.cloud}</td><td>${x.self}</td></tr>`)}</tbody></table></div>`;
    const proj = h`<h3>Projection</h3><div class="table-wrap"><table class="compare-table cc-table"><caption>Cost per year and running total, by year</caption>
      <thead><tr><th scope="col">Year</th><th scope="col">Screens</th>${cols.map((c) => h`<th scope="col">${c.name}: year</th><th scope="col">${c.name}: running total</th>`)}</tr></thead>
      <tbody>${r.years.map((y, i) => h`<tr><th scope="row">${y.year}</th><td>${y.screens.toLocaleString('en-US')}</td>${cols.map((c, k) => h`<td>${m(y.cost[k])}${y.plan[k] && k === 1 ? h`<br><small>${y.plan[k]}</small>` : ''}</td><td>${m(r.cumulative[k][i])}</td>`)}</tr>`)}</tbody></table></div>`;
    const unknowns = r.unknowns.length ? h`<h3>Unknowns</h3><ul>${r.unknowns.map((u) => h`<li>${u}</li>`)}</ul>` : '';
    const keep = h`<h3>When keeping your current provider makes sense</h3><ul>${keepAdvice(r).map((k) => h`<li>${k}</li>`)}</ul>`;
    const assumptions = h`<h3>Assumptions</h3><ul>${assumptionsList(data).map((a) => h`<li>${a}</li>`)}</ul>`;
    void self; void cloud;
    const saleNote = cloud.sale ? h`<p class="cc-sale"><strong>Sale on now:</strong> ScreenTinker Cloud is ${cloud.sale.words}${cloud.sale.endsAt ? ` if you sign up before ${new Date(cloud.sale.endsAt * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}. The 1, 3 and 5-year totals and the projection include it; the per-year and per-month rows show the list price you renew at.</p>` : '';
    return h`${saleNote}${main}${incentives}${included}${resp}${proj}${unknowns}${keep}${assumptions}`;
  }

  return {
    HYPOTHETICAL_RATES, DEFAULT_RATE, DEFAULT_SCREENS, ADMIN_HOURLY, SELF_HOST_GUIDE, LIMITS, YEARS, FEATURES, FEATURE_IDS, MODES, SCENARIOS,
    ST_STATUS, RIVAL_STATUS, SSO_SCREENS, RESPONSIBILITIES, TRADEMARKS, TM_NOTICE, tmName,
    toCents, addC, formatCents, formatMoney, savingOf, describeSaving, parseNumber, readField, validateScenario, parseScenarioHash,
    normalisePlans, normaliseMatrix, normaliseCompetitors, normaliseSale, saleCovers, saleOnInvoice, cloudYearCents, saleWords, isStale, chooseCloudPlan, chooseRivalPlan, applyIncentives,
    suggestSelfHosted, yearCounts, compute, breakEven, payback, keepAdvice,
    csvCell, reportRows, toCsv, toText, assumptionsList,
    esc, h, raw, safeHref, ssoComparison, threeYearClaim, renderSsoSection, ADVANCED_EXAMPLE_REQS, SSO_REQS, MATRIX_ALIASES, rivalSource, featureTable, renderFeatureTable, renderResults, summaryText,
    plansFromPageJson, mountCalculator, mountPricing, mountFourWay,
    FOURWAY_PROVIDERS, FOURWAY_SLIDER_MAX, FOURWAY_YEARS, FOURWAY_ASSUMPTIONS, fourWayDefaults, readFourWay, computeFourWay, forecastFourWay,
    renderFourWayCards, planFitText, renderForecast, renderSources, renderPlanCards, renderIncluded, fourWayRows, rivalRate,
  };
}));
