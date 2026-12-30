'use strict';

/*
 * Every POST, PUT, PATCH and DELETE handler of the server with its full path, read from the source
 * (scripts/scope-inventory.js) and the mount lists (config/api-surface.js). Used by
 * test/handler-classes.test.js, which classifies them and then asks a running server.
 */
const fs = require('node:fs');
const path = require('node:path');
const inventory = require('../../scripts/scope-inventory');
const surface = require('../../config/api-surface');

const ROOT = path.join(__dirname, '..', '..');
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE', 'ALL']);
/* Route files mounted from another router, or given the app itself. */
const NESTED = Object.freeze({
  'routes/admin-plugins.js': '/api/admin/plugins',
  'routes/corporate-emergency.js': '/api/corporate',
  'routes/corporate-slots.js': '/api/corporate',
  'routes/passkeys.js': '/api/auth/passkeys',
  'routes/mcp.js': '/mcp',
  'routes/mesh.js': '/api/mesh',
  'routes/mesh-enroll.js': '/api/mesh',
  'routes/stripe.js': '/api/stripe',
  'routes/unsubscribe.js': '/unsubscribe',
  'server.js': '',
});

function mounts() {
  const out = new Map(Object.entries(NESTED));
  for (const r of [...surface.PUBLIC_ROUTERS, ...surface.JWT_ONLY_ROUTERS, ...surface.AGENCY_ROUTERS]) out.set(r.mod.slice(2) + '.js', r.path);
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  for (const m of src.matchAll(/app\.use\(\s*'([^']+)'[^\n]*?require\('\.\/(routes\/[a-z0-9-]+)'\)/g)) if (!out.has(m[2] + '.js')) out.set(m[2] + '.js', m[1]);
  return out;
}

function writeHandlers() {
  const at = mounts();
  const files = fs.readdirSync(path.join(ROOT, 'routes')).filter((n) => n.endsWith('.js')).sort().map((n) => 'routes/' + n).concat('server.js');
  const out = [], unmounted = [], unread = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    // A path the inventory cannot read (an array, a variable, router.route) would be a handler nobody checks.
    for (const m of text.matchAll(/^\s*(?:router|app|r)\.(?:(?:post|put|patch|delete|all)\(\s*(?!['"`])\S.*|route\(.*)$/gm)) unread.push(`${file}: ${m[0].trim().slice(0, 100)}`);
    for (const h of inventory.allHandlers(path.join(ROOT, file))) {
      if (!WRITES.has(h.method)) continue;
      if (!at.has(file)) { unmounted.push(`${file}:${h.line}`); continue; }
      const own = h.route.startsWith('/api/') ? '' : at.get(file);   // stream-out's guest routes carry their full path
      out.push({ file, line: h.line, method: h.method, path: own + (h.route === '/' ? '' : h.route) });
    }
  }
  return { handlers: out, unmounted, unread };
}

module.exports = { writeHandlers };
