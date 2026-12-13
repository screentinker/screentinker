'use strict';
/*
 * Every documented operation's x-required-scope is what the RUNNING server enforces. The static
 * contract test (openapi-contract.test.js) can only compare the spec with rules written into the
 * test; this one boots the real server, calls every documented operation with a read token and a
 * write token, and reads the answer:
 *
 *   x-required-scope read   -> neither token is refused for scope
 *   x-required-scope write  -> the read token is refused for scope, the write token is not
 *   x-required-scope full   -> both are refused for scope
 *
 * "Refused for scope" is the 403 the token middleware writes ("API token scope '...'"), so a 404
 * for the placeholder ids, or a 400 for the empty body, still counts as "the scope check passed".
 * Calls use placeholder ids and empty bodies against a throwaway database.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const yaml = require('js-yaml');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const spec = yaml.load(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml'), 'utf8'));
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const SCOPE_REFUSAL = /API token scope '[^']*' (cannot perform|insufficient)/;
const AGENCY_REFUSAL = /agency token required/;
const PLACEHOLDER = '00000000-0000-4000-8000-000000000000';

let PORT, BASE, proc, db, owner;
const DATA_DIR = path.join(os.tmpdir(), 'st-scope-live-' + crypto.randomBytes(4).toString('hex'));
const LOG = DATA_DIR + '.log';

function mint(scope) {
  const secret = 'st_' + crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), crypto.createHash('sha256').update(secret).digest('hex'), secret.slice(0, 11), 'scope-live-' + scope, owner.userId, owner.ws, scope);
  return secret;
}

async function call(token, method, p) {
  const url = BASE + '/api' + p.replace(/\{[^}]+\}/g, PLACEHOLDER);
  const opts = { method: method.toUpperCase(), headers: { Authorization: 'Bearer ' + token } };
  if (method !== 'get' && method !== 'delete') { opts.headers['Content-Type'] = 'application/json'; opts.body = '{}'; }
  const res = await fetch(url, opts);
  const text = await res.text();
  return { status: res.status, scopeRefused: res.status === 403 && SCOPE_REFUSAL.test(text), text: text.slice(0, 200) };
}

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  const email = 'scope' + crypto.randomBytes(4).toString('hex') + '@x.local';
  const reg = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Passw0rd123' }) });
  assert.ok(reg.ok, await reg.text());
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  owner = { userId: user.id, ws: db.prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?').get(user.id).workspace_id };
});
after(() => { try { db && db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

test('every documented operation enforces exactly the scope the spec says', { timeout: 300000 }, async () => {
  const read = mint('read');
  const write = mint('write');
  const full = mint('full');
  const agency = mint('agency');
  const wrong = [];
  for (const [p, item] of Object.entries(spec.paths || {})) {
    for (const m of METHODS) {
      const op = item[m];
      if (!op) continue;
      if (Array.isArray(op.security) && op.security.length === 0) continue;   // public, no token involved
      const want = op['x-required-scope'];
      if (want === 'agency') {
        // Off the ladder (middleware/apiToken.js agencyGate): a full token is refused, an agency token is not.
        const f = await call(full, m, p);
        const a = await call(agency, m, p);
        const refused = (x) => x.status === 403 && AGENCY_REFUSAL.test(x.text);
        if (!refused(f) || refused(a)) wrong.push(`${m.toUpperCase()} ${p}: spec says agency, but full got ${f.status} (${f.text}) and agency got ${a.status} (${a.text})`);
        continue;
      }
      if (!['read', 'write', 'full'].includes(want)) { wrong.push(`${m.toUpperCase()} ${p}: x-required-scope is ${JSON.stringify(want)}`); continue; }
      const r = await call(read, m, p);
      const w = await call(write, m, p);
      const got = !r.scopeRefused ? 'read' : !w.scopeRefused ? 'write' : 'full';
      if (got !== want) wrong.push(`${m.toUpperCase()} ${p}: spec says ${want}, server enforces ${got} (read ${r.status}, write ${w.status}: ${w.text})`);
    }
  }
  assert.deepEqual(wrong, [], 'x-required-scope differs from what the server enforces:\n' + wrong.join('\n'));
});
