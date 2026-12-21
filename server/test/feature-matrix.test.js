'use strict';
/*
 * frontend/data/feature-matrix.json is the one place that says what each tier can use. The pricing
 * page, the calculator and the marketing pages read it, so a wrong cell is a wrong promise.
 *
 * What this checks:
 *   - the shape (tiers, the status vocabulary, unique ids, every tier answered for every feature);
 *   - every evidence path exists in the repository, and a cited line is inside the file;
 *   - every docs link is a page in the sitemap, and its #anchor is an id on that page;
 *   - ⚠️ NO PLAN FIGURES. Screen counts, storage sizes and prices live in the plans table and are read
 *     at runtime (GET /api/subscription/plans, {{plan:...}} tokens in pages). A number copied into
 *     the matrix goes stale the day a plan is edited, so the matrix names plan columns instead;
 *   - the enforcement facts the matrix rests on, where they are cheap to check from the source:
 *     single sign-on and SCIM are gated by organization role and never by plan, the plan-gated
 *     features name a real plans column, white-label is offered by the Enterprise plan id.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FRONTEND = path.join(ROOT, 'frontend');
const MATRIX_FILE = path.join(FRONTEND, 'data', 'feature-matrix.json');
const raw = fs.readFileSync(MATRIX_FILE, 'utf8');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const STATUSES = ['included', 'configurable', 'platform_limited', 'tier_specific', 'beta', 'paid',
  'external_subscription', 'unavailable', 'unverified'];
const TIERS = ['free', 'home', 'starter', 'pro', 'business', 'enterprise', 'self_hosted'];
const GROUPS = ['identity', 'governance', 'integrations', 'operations'];
const REQUIRED = [
  'sso_saml', 'sso_oidc', 'provider_entra', 'provider_okta', 'provider_google', 'provider_adfs', 'provider_jumpcloud',
  'provider_onelogin', 'provider_pingfederate', 'enforce_sso', 'sso_domain_verification', 'scim', 'mfa_totp',
  'mfa_recovery_codes', 'passkeys', 'ldap', 'session_controls',
  'roles', 'member_groups', 'custom_roles', 'org_workspace_boundaries', 'user_admin', 'device_admin', 'approvals',
  'publishing_restrictions', 'activity_log', 'version_history', 'version_compare', 'rollback',
  'm365_sharepoint_onedrive', 'office_documents', 'power_bi', 'google_workspace_drive', 'google_slides', 'tableau',
  'grafana', 'rest_api', 'webhooks', 'data_sources', 'slack', 'teams', 'pagerduty', 'n8n', 'zapier', 'make',
  'cap_emergency_feeds', 'alertus_informacast',
  'offline_playback', 'local_caching', 'site_cache_mesh', 'fleet_management', 'remote_monitoring', 'remote_control',
  'screenshots', 'proof_of_play', 'reports', 'offline_alerts', 'video_walls', 'zones', 'scheduling',
  'corporate_playlists', 'kiosk', 'white_label',
];

const matrix = JSON.parse(raw);
const byId = new Map(matrix.features.map((f) => [f.id, f]));

// The plans table's columns, from the schema, so plan_flag / plan_column can be checked against it.
const schema = read('server/db/schema.sql');
const planCols = new Set([...schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS plans'), schema.indexOf(');'))
  .matchAll(/^\s+([a-z_]+)\s+(?:TEXT|INTEGER|REAL)/gm)].map((m) => m[1]));

const sitemap = [...fs.readFileSync(path.join(FRONTEND, 'sitemap.xml'), 'utf8').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)]
  .map((m) => m[1].replace(/^https?:\/\/[^/]+/, ''));
function pageFile(urlPath) {
  if (urlPath === '/') return path.join(FRONTEND, 'landing.html');
  if (urlPath.endsWith('/')) return path.join(FRONTEND, urlPath, 'index.html');
  const direct = path.join(FRONTEND, urlPath);
  if (!path.extname(urlPath) && fs.existsSync(`${direct}.html`)) return `${direct}.html`;
  return direct;
}

test('the matrix parses and has the documented shape', () => {
  assert.match(matrix.reviewed, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(matrix.tiers.map((t) => t.id), TIERS, 'tiers are the hosted plan ids, then self_hosted');
  assert.deepEqual(Object.keys(matrix.statuses).sort(), [...STATUSES].sort(), 'the status vocabulary, each with a definition');
  for (const s of STATUSES) assert.ok(String(matrix.statuses[s]).length > 10, `status ${s} has a definition`);
  assert.ok(Array.isArray(matrix.features) && matrix.features.length >= REQUIRED.length);
  assert.ok(Array.isArray(matrix.services) && matrix.services.length > 0);
});

test('hosted tier ids are plan ids the code knows', () => {
  const known = new Set(['enterprise', ...Object.keys(require('../lib/plan-copy').FALLBACK_PLANS)]);
  for (const m of schema.matchAll(/\('([a-z_]+)',\s+'[a-z_]+',\s+'[^']+',\s+-?\d/g)) known.add(m[1]);
  for (const t of matrix.tiers.filter((x) => x.id !== 'self_hosted')) {
    assert.ok(known.has(t.id), `tier ${t.id} is not a plan id in schema.sql or plan-copy.js`);
    assert.equal(t.source, 'plans');
    assert.equal(Object.keys(t).length, 2, `tier ${t.id} must not copy plan data (labels, limits, prices) into the matrix`);
  }
});

test('every feature: unique id, known group, every tier answered with a known status', () => {
  const seen = new Set();
  for (const f of matrix.features) {
    assert.match(f.id, /^[a-z][a-z0-9_]*$/, `${f.id}: snake_case id`);
    assert.ok(!seen.has(f.id), `duplicate id ${f.id}`);
    seen.add(f.id);
    assert.ok(GROUPS.includes(f.group), `${f.id}: unknown group ${f.group}`);
    assert.ok(f.label && f.note, `${f.id}: label and note`);
    assert.deepEqual(Object.keys(f.status).sort(), [...TIERS].sort(), `${f.id}: a status for every tier`);
    for (const [tier, s] of Object.entries(f.status)) assert.ok(STATUSES.includes(s), `${f.id}.${tier}: unknown status ${s}`);
    assert.ok(f.third_party === null || (typeof f.third_party === 'string' && f.third_party.length > 0), `${f.id}: third_party is null or text`);
    if (f.tested !== undefined) assert.equal(typeof f.tested, 'boolean', `${f.id}: tested is a boolean`);
    for (const p of f.providers || []) assert.ok(byId.has(p) && typeof byId.get(p).tested === 'boolean', `${f.id}: provider ${p} is a feature with tested`);
  }
  for (const id of REQUIRED) assert.ok(byId.has(id), `missing feature ${id}`);
  const services = new Set();
  for (const s of matrix.services) {
    assert.ok(!services.has(s.id), `duplicate service ${s.id}`);
    services.add(s.id);
    if (s.status !== undefined) assert.ok(STATUSES.includes(s.status), `service ${s.id}: unknown status`);
  }
});

test('every evidence path exists, and a cited line is inside the file', () => {
  for (const item of [...matrix.features, ...matrix.services]) {
    assert.ok(Array.isArray(item.evidence), `${item.id}: evidence is a list`);
    if (item.status !== 'unverified') assert.ok(item.evidence.length > 0, `${item.id}: evidence, or status unverified`);
    for (const e of item.evidence) {
      const [rel, line] = e.split(':');
      const abs = path.join(ROOT, rel);
      assert.ok(fs.existsSync(abs), `${item.id}: ${rel} does not exist`);
      if (line) {
        assert.match(line, /^\d+$/, `${item.id}: ${e} line`);
        const n = fs.readFileSync(abs, 'utf8').split('\n').length;
        assert.ok(Number(line) >= 1 && Number(line) <= n, `${item.id}: ${e} is past the end of the file (${n} lines)`);
      }
    }
  }
  // An unverified cell must say why.
  for (const f of matrix.features) {
    if (Object.values(f.status).includes('unverified')) assert.ok(f.note.length > 20, `${f.id}: unverified needs a reason`);
  }
});

test('every docs link is a page in the sitemap, and its anchor is on that page', () => {
  for (const f of matrix.features) {
    assert.ok(f.docs, `${f.id}: docs`);
    const [p, anchor] = f.docs.split('#');
    assert.ok(sitemap.includes(p), `${f.id}: ${p} is not in sitemap.xml`);
    if (anchor) assert.match(fs.readFileSync(pageFile(p), 'utf8'), new RegExp(`id="${anchor}"`), `${f.id}: #${anchor} is not an id on ${p}`);
  }
});

test('⚠️ no plan figures in the matrix: plan facts are read from the plans at runtime', () => {
  const text = JSON.stringify(matrix);
  assert.doesNotMatch(text, /\$\s?\d|\d\s?(?:USD|EUR|GBP)\b/i, 'a price is typed into the matrix');
  assert.doesNotMatch(text, /\b\d[\d,.]*\s*(?:screens?|displays?|devices?|panels?)\b/i, 'a screen count is typed into the matrix');
  assert.doesNotMatch(text, /\b\d[\d,.]*\s*(?:[KMGT]B|[KMGT]iB|gigabytes?|megabytes?)\b/i, 'a storage size is typed into the matrix');
  assert.doesNotMatch(text, /\{\{plan:/, 'the matrix is data; tokens belong in pages');
  assert.doesNotMatch(raw, /[–—]/, 'no en or em dashes');
  // Anything a plan row gates names the column instead of copying per-tier values.
  for (const f of matrix.features.filter((x) => x.plan_flag)) {
    assert.ok(planCols.has(f.plan_flag), `${f.id}: plan_flag ${f.plan_flag} is not a plans column`);
    for (const t of TIERS) assert.equal(f.status[t], 'tier_specific', `${f.id}.${t}: a plan-flag feature reads the flag at runtime`);
  }
  for (const s of matrix.services.filter((x) => x.plan_column)) {
    assert.ok(planCols.has(s.plan_column), `service ${s.id}: ${s.plan_column} is not a plans column`);
  }
  // Every plans column that gates something is covered by a plan_flag or a service.
  const named = new Set([...matrix.features.map((f) => f.plan_flag), ...matrix.services.map((s) => s.plan_column)].filter(Boolean));
  for (const col of ['max_devices', 'max_storage_mb', 'remote_control', 'remote_url', 'priority_support']) {
    assert.ok(planCols.has(col), `schema.sql plans has ${col}`);
    assert.ok(named.has(col), `plans.${col} is gated by plan but the matrix does not name it`);
  }
});

/* ───────── the enforcement facts the matrix states ───────── */

const PLAN_GATE = /subscription|subjectPlan|getUserPlan|plan_id|checkRemote|checkDevice|checkStorage|max_devices|requirePlan/;

test('single sign-on, SCIM and domain verification are gated by organization role, never by plan', () => {
  for (const id of ['sso_saml', 'sso_oidc', 'enforce_sso', 'sso_domain_verification', 'scim']) {
    assert.equal(byId.get(id).status.free, 'included', `${id} is included on Free`);
  }
  for (const rel of ['server/routes/org-sso.js', 'server/routes/org-scim.js', 'server/lib/saml.js', 'server/lib/oidc.js', 'server/lib/domain-verify.js']) {
    assert.doesNotMatch(read(rel), PLAN_GATE, `${rel} must not consult the plan`);
  }
  const sso = read('server/routes/org-sso.js');
  assert.match(sso, /router\.use\(requireAuth, resolveTenancy\);/);
  const routes = [...sso.matchAll(/^router\.(?:get|post|put|delete)\('\/:orgId\/sso[^']*',\s*([^(]+?)\s*(?:,\s*asyncRoute)?\(/gm)];
  assert.ok(routes.length >= 10, `found the organization SSO routes (${routes.length})`);
  for (const m of routes) {
    assert.match(m[1], /^requireOrgAdmin(?:, requireVerifiedAdmin)?,?$/, `an org SSO route carries something other than the role gates: ${m[1]}`);
  }
  // Mounted with a rate limit only.
  const server = read('server/server.js');
  assert.match(server, /app\.use\('\/api\/organizations', rateLimit\(60000, 60\), require\('\.\/routes\/org-sso'\)\);/);
  assert.match(server, /app\.use\('\/api\/organizations', require\('\.\/routes\/org-scim'\)\);/);
  // The sign-in side: the OIDC, SAML and LDAP handlers in auth.js consult no plan.
  const auth = read('server/routes/auth.js');
  const signIn = auth.slice(auth.indexOf("router.post('/sso/app-exchange'"), auth.indexOf("router.post('/oidc/unlink'"));
  assert.ok(signIn.length > 1000, 'found the SSO sign-in handlers');
  assert.doesNotMatch(signIn, PLAN_GATE, 'the SSO sign-in handlers must not consult the plan');
  // The dashboard shows the SSO card by organization role alone.
  assert.match(read('frontend/js/views/settings.js'), /const canManageSso = orgId && \['org_owner', 'org_admin'\]\.includes\(user\.current_org_role\);/);
});

test('governance features are gated by role, not plan', () => {
  for (const rel of ['server/routes/approvals.js', 'server/routes/revisions.js', 'server/routes/activity.js', 'server/routes/member-groups.js', 'server/routes/passkeys.js']) {
    assert.doesNotMatch(read(rel).replace(/selfHosted/g, ''), /subjectPlan|getUserPlan|plan_id|checkRemote|checkDevice|checkStorage|requirePlan/, `${rel} must not consult the plan`);
  }
  for (const id of ['roles', 'approvals', 'version_history', 'activity_log', 'mfa_totp', 'passkeys', 'member_groups']) {
    assert.equal(byId.get(id).status.free, 'included', `${id} is included on Free`);
  }
});

test('the plan-gated facts match the code', () => {
  // remote_url: the route refuses without the plan flag.
  assert.match(read('server/routes/content.js'), /router\.post\('\/remote', checkRemoteUrl,/);
  assert.equal(byId.get('remote_url_content').plan_flag, 'remote_url');
  // Device and storage limits are the plan columns.
  assert.match(read('server/middleware/subscription.js'), /if \(plan\.max_devices === -1\) return next\(\);/);
  assert.match(read('server/middleware/subscription.js'), /if \(plan\.max_storage_mb === -1\) return next\(\);/);
  // White-label: the dashboard offers it to the Enterprise plan id (and platform admins).
  assert.match(read('frontend/js/views/settings.js'), /const enterprise = user\.plan_id === 'enterprise' \|\| user\.current_organization\?\.owner_plan_id === 'enterprise';/);
  const wl = byId.get('white_label').status;
  assert.equal(wl.enterprise, 'included');
  for (const t of ['free', 'home', 'starter', 'pro', 'business']) assert.equal(wl[t], 'unavailable');
  // Self-hosted accounts get the enterprise plan by default, so self_hosted mirrors Enterprise there.
  assert.match(read('server/config.js'), /SELF_HOSTED_SIGNUP_PLAN \|\| 'enterprise'/);
  assert.equal(wl.self_hosted, 'included');
  // The trial length is a number the server grants; the matrix only names where it comes from.
  assert.equal(typeof require('../lib/trial-days').TRIAL_DAYS, 'number');
});
