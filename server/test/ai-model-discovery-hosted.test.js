'use strict';

/*
 * Settings > AI discovery and Test on a HOSTED instance: both are outbound requests to a URL a
 * tenant admin typed, so they must hit the same SSRF wall as generation (endpointAllowed, then
 * lib/ai-fetch's address vetting). A loopback stub stands in for "the host's private network"; it
 * must never receive a request.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ai-disc-h-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ai-discovery-hosted';
process.env.NODE_ENV = 'test';
delete process.env.SELF_HOSTED;
delete process.env.OUTBOUND_ALLOW_HOSTS;
delete process.env.OUTBOUND_ALLOW_PRIVATE;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const privateAi = require('../lib/private-ai');

// Assembled at run time so no literal here looks like a credential to a secret scanner. Not a key.
const FAKE_KEY = ['sk', 'x', '12345678'].join('-');
const hits = [];
const stub = http.createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"data":[{"id":"gpt-5.1"}]}'); });

const O = 'org-disc-h', WS = 'ws-disc-h', U = 'u-disc-h';
db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','a')").run(U, 'a@disc-h.local');
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', U);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_admin')").run(WS, U);

const app = express();
app.use(express.json());
app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
const server = app.listen(0, '127.0.0.1');
let PORT;

before(async () => {
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  PORT = stub.address().port;
  // A public-looking name that resolves inward: the classic rebinding shape.
  privateAi._setLookup(async (host) => {
    if (host === 'inward.example.com') return [{ address: '127.0.0.1', family: 4 }];
    throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
  });
});
after(() => {
  privateAi._setLookup(null);
  server.close(); stub.close();
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

async function call(method, pathname, body) {
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const u = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U);
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(u, WS)}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

test('discovery, Test and Save-with-check never reach a private address on a hosted instance', async () => {
  for (const base of [`http://127.0.0.1:${PORT}/v1`, `http://localhost:${PORT}/v1`, `http://[::ffff:7f00:1]:${PORT}/v1`]) {
    const m = await call('POST', '/api/ai/models', { base_url: base, api_key: FAKE_KEY });
    assert.equal(m.status, 400, base);
    const t = await call('POST', '/api/ai/test', { base_url: base, model: 'gpt-5.1', api_key: FAKE_KEY });
    assert.equal(t.status, 400, base);
    const p = await call('PUT', '/api/ai/settings', { base_url: base, model: 'gpt-5.1', check: true });
    assert.equal(p.status, 400, base);
  }
  // A name passes the string check; lib/ai-fetch refuses the address it resolves to.
  const m = await call('POST', '/api/ai/models', { base_url: `http://inward.example.com:${PORT}/v1`, api_key: FAKE_KEY });
  assert.equal(m.status, 400);
  const t = await call('POST', '/api/ai/test', { base_url: `http://inward.example.com:${PORT}/v1`, model: 'gpt-5.1' });
  assert.equal(t.json.ok, false);
  assert.deepEqual(hits, [], 'the private network was never reached');
});

test('an endpoint saved before the checks existed is refused when it is used', async () => {
  for (const base of [`http://localhost:${PORT}/v1`, `http://127.0.0.1:${PORT}/v1`]) {
    db.prepare('DELETE FROM ai_settings WHERE workspace_id = ?').run(WS);
    db.prepare("INSERT INTO ai_settings (workspace_id, base_url, model) VALUES (?, ?, 'gpt-5.1')").run(WS, base);
    const r = await call('POST', '/api/ai/generate-design', { prompt: 'a welcome sign' });
    assert.ok(r.status >= 400, `${base}: ${r.status} ${JSON.stringify(r.json)}`);
  }
  assert.deepEqual(hits, [], 'the private network was never reached');
});
