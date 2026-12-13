'use strict';

// Values that end up in dashboard or server-rendered HTML are checked where they come in.
//
// Runs the real server.js. What is pinned:
//  - a schedule's colour is a hex colour (#rgb / #rrggbb) on POST and PUT, anything else is a 400;
//  - the embedded heartbeat stores the client address the server trusts (never a raw
//    X-Forwarded-For), only when it is a valid IP, and only when the panel itself authenticated;
//  - /webos and /tizen print the request's Host escaped;
//  - the dashboard CSP sent on the pages it covers has script-src-attr 'none'.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

const { freePort } = require('./helpers/free-port');
let PORT, BASE, proc, db, owner;
const DATA_DIR = path.join(os.tmpdir(), 'st-sinks-' + crypto.randomBytes(4).toString('hex'));
const LOG = path.join(os.tmpdir(), 'st-sinks-' + crypto.randomBytes(4).toString('hex') + '.log');
const PAYLOAD = '<img src=x onerror=alert(1)>';

const jfetch = async (p, opts = {}) => {
  const res = await fetch(BASE + p, opts);
  let body = null; try { body = await res.json(); } catch { /* */ }
  return { status: res.status, body };
};
const send = (method, tok, obj, extra = {}) => ({
  method,
  headers: { ...(tok ? { Authorization: 'Bearer ' + tok } : {}), 'Content-Type': 'application/json', ...extra },
  body: obj === undefined ? undefined : JSON.stringify(obj),
});

// fetch() will not send a forged Host header, so this one uses node:http.
function rawGet(p, headers) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'GET', headers }, (res) => {
      let body = ''; res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    r.on('error', reject); r.end();
  });
}

function seedDevice(ws, userId) {
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(24).toString('hex');
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO devices (id, name, user_id, workspace_id, device_token, status, app_version, ip_address, created_at, last_heartbeat)
              VALUES (?, 'Lobby', ?, ?, ?, 'online', '1.0.0-embedded', '192.0.2.1', ?, ?)`).run(id, userId, ws, token, now, now);
  return { id, token };
}

function mint(o, scope) {
  const secret = 'st_' + crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), crypto.createHash('sha256').update(secret).digest('hex'), secret.slice(0, 11), 'integration', o.userId, o.ws, scope);
  return secret;
}

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  const env = { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' };
  delete env.APP_URL;
  proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await new Promise(r => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  const email = 'u' + crypto.randomBytes(5).toString('hex') + '@x.local';
  const reg = await jfetch('/api/auth/register', send('POST', null, { email, password: 'Passw0rd123' }));
  assert.ok(reg.body && reg.body.token, 'registered: ' + JSON.stringify(reg.body));
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  const ws = db.prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?').get(user.id).workspace_id;
  owner = { jwt: reg.body.token, userId: user.id, ws };
});
after(() => {
  try { db && db.close(); } catch { /* */ }
  try { proc.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

// Wall-clock stamps in the screen's own time, with the zone given (no offset in the stamp).
const window1 = () => {
  const d = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  return { start_time: d + 'T09:00', end_time: d + 'T10:00', timezone: 'UTC' };
};

test('a schedule colour that is not a hex colour is refused on create and on edit', async () => {
  const dev = seedDevice(owner.ws, owner.userId);
  const bad = 'red;position:fixed;inset:0" onmouseover="alert(1)';
  const r1 = await jfetch('/api/schedules', send('POST', owner.jwt, { device_id: dev.id, ...window1(), color: bad }));
  assert.equal(r1.status, 400, JSON.stringify(r1.body));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM schedules WHERE device_id = ?').get(dev.id).n, 0);

  for (const ok of ['#3B82F6', '#abc', '#a1b2c3']) {
    const r = await jfetch('/api/schedules', send('POST', owner.jwt, { device_id: dev.id, ...window1(), color: ok }));
    assert.equal(r.status, 201, ok + ': ' + JSON.stringify(r.body));
  }
  const none = await jfetch('/api/schedules', send('POST', owner.jwt, { device_id: dev.id, ...window1() }));
  assert.equal(none.status, 201, JSON.stringify(none.body));
  const id = none.body.id;
  assert.equal(db.prepare('SELECT color FROM schedules WHERE id = ?').get(id).color, '#3B82F6', 'no colour keeps the default');

  for (const b of [bad, 'blue', '#12345', '#1234567', 42, { a: 1 }]) {
    const r = await jfetch('/api/schedules/' + id, send('PUT', owner.jwt, { color: b }));
    assert.equal(r.status, 400, JSON.stringify(b) + ': ' + JSON.stringify(r.body));
  }
  assert.equal(db.prepare('SELECT color FROM schedules WHERE id = ?').get(id).color, '#3B82F6');
  const good = await jfetch('/api/schedules/' + id, send('PUT', owner.jwt, { color: '#10b981', title: 'Lunch' }));
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.equal(db.prepare('SELECT color FROM schedules WHERE id = ?').get(id).color, '#10b981');
});

test('the embedded heartbeat never stores a forged X-Forwarded-For as the screen address', async () => {
  const dev = seedDevice(owner.ws, owner.userId);
  const ipOf = () => db.prepare('SELECT ip_address FROM devices WHERE id = ?').get(dev.id).ip_address;
  const asDevice = (xff) => jfetch('/api/embedded/info?device_id=' + dev.id,
    { headers: { Authorization: 'Bearer ' + dev.token, 'X-ST-Device-Id': dev.id, 'X-Forwarded-For': xff } });

  let r = await asDevice(PAYLOAD);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(ipOf(), '192.0.2.1', 'a non-IP value is not stored');

  // Arriving from a trusted proxy (loopback), the hop the proxy names is the client.
  r = await asDevice(PAYLOAD + ', 203.0.113.9');
  assert.equal(r.status, 200);
  assert.equal(ipOf(), '203.0.113.9');

  // An API token reading the device is not the panel: its address is not the screen's.
  const tok = mint(owner, 'read');
  r = await jfetch('/api/embedded/info?device_id=' + dev.id, { headers: { Authorization: 'Bearer ' + tok, 'X-Forwarded-For': '198.51.100.20' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(ipOf(), '203.0.113.9');
});

test('/webos and /tizen print the Host header escaped', async () => {
  const host = 'evil"><script>alert(1)</script>';
  for (const p of ['/webos', '/tizen']) {
    const r = await rawGet(p, { Host: host });
    assert.equal(r.status, 200, p);
    assert.ok(!r.body.includes('<script>alert(1)'), p + ' reflected the Host header raw');
    assert.ok(r.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), p + ' still prints the address');
  }
});

test('pages under the dashboard CSP refuse inline event handlers; the landing page keeps its own', async () => {
  for (const p of ['/pricing.html', '/guides/', '/app']) {
    const r = await fetch(BASE + p);
    const csp = r.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src-attr 'none'/, p + ': ' + csp);
  }
  // This server is self-hosted, whose homepage goes to the app; the landing page's own exemption
  // is checked on a hosted server in cdn-cache-poisoning.test.js.
  const landing = await fetch(BASE + '/', { redirect: 'manual' });
  assert.equal(landing.status, 302);
});
