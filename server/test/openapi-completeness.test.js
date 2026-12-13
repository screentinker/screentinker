'use strict';
/*
 * The API reference is complete: every route an API token can reach is either documented in
 * docs/openapi.yaml or listed, with a reason, in docs/openapi-internal.yaml (player-facing routes,
 * dashboard helpers, routes that refuse tokens). Born from discussion #321: token pairing had
 * shipped, but nobody reading the reference could know, because the spec never said so. A new
 * route on a token-reachable router now fails this test until someone decides which of the two
 * it is.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'st-openapi-complete-'));

const ROOT = path.join(__dirname, '..', '..');
const spec = yaml.load(fs.readFileSync(path.join(ROOT, 'docs', 'openapi.yaml'), 'utf8'));
const internal = yaml.load(fs.readFileSync(path.join(ROOT, 'docs', 'openapi-internal.yaml'), 'utf8')) || [];
const { PUBLIC_ROUTERS, AGENCY_ROUTERS } = require('../config/api-surface');

// Express path -> spec path: ":id" -> "{id}", no trailing slash.
const toSpec = (p) => (p.replace(/\/+$/, '').replace(/:([A-Za-z_][A-Za-z0-9_]*)\??/g, '{$1}') || '/');
// Compare by shape only, so {id} and {deviceId} are the same path.
const shape = (p) => p.replace(/\{[^}]+\}/g, '{}');

function routesOf(stack, prefix, out, keep) {
  for (const layer of stack || []) {
    if (layer.route) {
      if (keep && !keep(layer.route)) continue;
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        if (typeof p !== 'string') continue;
        for (const m of Object.keys(layer.route.methods || {})) if (m !== '_all') out.push(`${m.toUpperCase()} ${toSpec(prefix + p)}`);
      }
    } else if (layer.handle && layer.handle.stack) {
      // A nested router mounted with router.use('/x', sub): its routes are under the mount.
      routesOf(layer.handle.stack, prefix + (typeof layer.path === 'string' ? layer.path : ''), out, keep);
    }
  }
  return out;
}

// Routes defined on the app itself in server.js under a token-reachable prefix. Some take
// bearerAuth on the route (screenshot, web player, pairing); others, registered before the router
// mount, check tokens themselves (content file and thumbnail downloads, player-facing files).
// POST /provision/pair is the one token-reachable route under the otherwise session-only
// /api/provision (server.js isTokenPairRequest).
function appLevelTokenRoutes() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const prefixes = PUBLIC_ROUTERS.map((r) => r.path.replace(/^\/api/, ''));
  const out = [];
  for (const m of src.matchAll(/^app\.(get|post|put|patch|delete)\('(\/api\/[^']+)'/gm)) {
    const p = toSpec(m[2].replace(/^\/api/, ''));
    const tokenReachable = prefixes.some((pre) => p === pre || p.startsWith(pre + '/')) || p === '/provision/pair';
    if (tokenReachable) out.push(`${m[1].toUpperCase()} ${p}`);
  }
  return out;
}

/*
 * Token doors outside PUBLIC_ROUTERS (QA pass 4, api-8): these took tokens and were in neither spec
 * file, because this test walked PUBLIC_ROUTERS only.
 *   - AGENCY_ROUTERS: bearerAuth + agencyGate, the 'agency' scope's whole surface.
 *   - /api/billing: mounted with bearerAuth in server.js; a billing:read token reaches it.
 *   - /api/embedded: takes device tokens, and an st_ token on every route that runs resolveAuth.
 */
const routerOf = (mod) => { const m = require(path.join('..', mod)); return m && m.stack ? m : (m && m.router) || m; };
const OTHER_TOKEN_DOORS = [
  ...AGENCY_ROUTERS.map((r) => ({ prefix: r.path, mod: r.mod })),
  { prefix: '/api/billing', mod: './routes/billing', mounted: /^app\.use\('\/api\/billing', bearerAuth,/m },
  { prefix: '/api/embedded', mod: './routes/embedded', keep: (route) => (route.stack || []).some((l) => l.handle && l.handle.name === 'resolveAuth') },
];

function tokenRoutes() {
  const all = [];
  for (const r of PUBLIC_ROUTERS) {
    routesOf(routerOf(r.mod).stack, r.path.replace(/^\/api/, ''), all);
  }
  for (const d of OTHER_TOKEN_DOORS) routesOf(routerOf(d.mod).stack, d.prefix.replace(/^\/api/, ''), all, d.keep);
  all.push(...appLevelTokenRoutes());
  // HEAD is answered by the GET route; documenting it separately is optional.
  return [...new Set(all)];
}

function documented() {
  const s = new Set();
  for (const [p, ops] of Object.entries(spec.paths || {})) {
    for (const m of Object.keys(ops)) if (['get', 'post', 'put', 'patch', 'delete', 'head'].includes(m)) s.add(`${m.toUpperCase()} ${shape(p)}`);
  }
  return s;
}

const internalKeys = new Set(internal.map((e) => `${String(e.method).toUpperCase()} ${shape(e.path)}`));

test('every token-reachable route is documented or listed as internal, with a reason', () => {
  const doc = documented();
  const missing = tokenRoutes().filter((k) => {
    const [m, p] = k.split(' ');
    return !doc.has(`${m} ${shape(p)}`) && !internalKeys.has(`${m} ${shape(p)}`);
  });
  assert.deepEqual(missing.sort(), [],
    'routes an API token can reach that docs/openapi.yaml does not document. Document them, or add them to docs/openapi-internal.yaml with the reason they are not part of the public API:\n' + missing.join('\n'));
});

test('every internal entry names a real route and says why', () => {
  const real = new Set(tokenRoutes().map((k) => { const [m, p] = k.split(' '); return `${m} ${shape(p)}`; }));
  for (const e of internal) {
    assert.ok(e.reason && String(e.reason).length > 10, `${e.method} ${e.path}: give a reason`);
    assert.ok(real.has(`${String(e.method).toUpperCase()} ${shape(e.path)}`), `${e.method} ${e.path} is listed as internal but no such token-reachable route exists`);
  }
});

test('the other token doors are still mounted the way this test assumes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const d of OTHER_TOKEN_DOORS) if (d.mounted) assert.match(src, d.mounted, `${d.prefix} is no longer mounted behind bearerAuth: update OTHER_TOKEN_DOORS`);
  const seen = [];
  for (const d of OTHER_TOKEN_DOORS) routesOf(routerOf(d.mod).stack, d.prefix.replace(/^\/api/, ''), seen, d.keep);
  for (const want of ['GET /agency/playlists', 'POST /agency/content', 'GET /billing/usage', 'GET /embedded/render']) {
    assert.ok(seen.includes(want), `${want} should be among the token-reachable routes outside PUBLIC_ROUTERS`);
  }
});

test('nothing is both documented and listed as internal', () => {
  const doc = documented();
  const both = [...internalKeys].filter((k) => doc.has(k));
  assert.deepEqual(both, []);
});

test('every documented operation is a real route', () => {
  const real = new Set(tokenRoutes().map((k) => { const [m, p] = k.split(' '); return `${m} ${shape(p)}`; }));
  const phantom = [...documented()].filter((k) => !real.has(k) && !k.startsWith('HEAD '));
  assert.deepEqual(phantom, [], 'documented operations with no route behind them:\n' + phantom.join('\n'));
});
