'use strict';

/*
 * #1069: ST_HIDE_MIXER, ST_HIDE_WALLS, ST_HIDE_QUEUE, ST_HIDE_CURBSIDE, ST_HIDE_KIOSK, ST_HIDE_QR_CODES
 * (lib/hidden-pages.js, frontend/js/lib/hidden-pages.js).
 *
 *   - /me lists the hidden pages by nav id, and nothing on a default install;
 *   - queue and curbside: the dashboard API and the public customer and staff API answer 404 like an
 *     unknown /api/ path, and everything comes back, data included, when the switch goes off;
 *   - kiosk: the management API is hidden, the render that screens play is NOT;
 *   - mixer: its API and the Broadcast view go too, on top of the self-hosted rule;
 *   - the real server, booted with every switch on, wires the same (and the queue/curbside pages).
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-hidden-pages-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-hidden-pages';
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
for (const k of ['ST_HIDE_MIXER', 'ST_HIDE_WALLS', 'ST_HIDE_QUEUE', 'ST_HIDE_CURBSIDE', 'ST_HIDE_KIOSK', 'ST_HIDE_QR_CODES']) delete process.env[k];

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const config = require('../config');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const hp = require('../lib/hidden-pages');

const ALL = ['mixer', 'walls', 'queue', 'curbside', 'kiosk', 'qr-codes'];
const KEYS = ['hideMixer', 'hideWalls', 'hideQueue', 'hideCurbside', 'hideKiosk', 'hideQrCodes'];
const O = 'o-hp', WS = 'ws-hp', U = 'u-hp';
let server, base;

const token = () => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(U), WS);
async function req(method, p, { body, headers = {}, auth = true } = {}) {
  const r = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${token()}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}
// Every switch off, as a default install has them.
const reset = () => { for (const k of KEYS) config[k] = false; };
async function withHidden(key, fn) {
  config[key] = true;
  try { await fn(); } finally { config[key] = false; }
}
const NOT_FOUND = { error: 'Not found' };

before(async () => {
  db.prepare("INSERT INTO users (id, email, password_hash, role, ui_mode) VALUES (?, 'hp@t.local', 'x', 'user', 'advanced')").run(U);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(O, 'Org', U);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, O, 'WS');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(WS, U);
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/auth', require('../routes/auth'));
  // Mounted as server.js mounts them: the hidden-page gate FIRST, then auth and tenancy (which is
  // where a replica forwards writes to its primary), then the router.
  const { PUBLIC_ROUTERS, JWT_ONLY_ROUTERS } = require('../config/api-surface');
  const entry = (p) => [...PUBLIC_ROUTERS, ...JWT_ONLY_ROUTERS].find((r) => r.path === p);
  const gated = (p, ...handlers) => { const g = hp.mountGate(entry(p)); assert.ok(g, `${p} has a hidden-page gate`); app.use(p, g, ...handlers); };
  gated('/api/queues', requireAuth, resolveTenancy, require('../routes/queues'));
  app.use('/api/public/queue', require('../routes/queue-public'));
  gated('/api/curbside', requireAuth, resolveTenancy, require('../routes/curbside'));
  app.use('/api/public/curbside', require('../routes/curbside-public'));
  app.get('/api/kiosk/:id/render', (rq, rs, next) => { rq._skipAuth = true; next(); });
  gated('/api/kiosk', (rq, rs, next) => (rq._skipAuth ? next() : requireAuth(rq, rs, () => resolveTenancy(rq, rs, next))), require('../routes/kiosk'));
  gated('/api/mixer', requireAuth, resolveTenancy, require('../routes/mixer'));
  assert.equal(entry('/api/stream-out').hiddenBy, 'hideMixer', 'stream outputs go with the mixer');
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { try { server.close(); } catch { /* */ } reset(); });

test('the env vars set the config keys, with the same spellings as ST_HIDE_SPONSOR', () => {
  assert.deepEqual(hp.fromEnv({}), Object.fromEntries(KEYS.map((k) => [k, false])), 'all off by default');
  const on = hp.fromEnv({ ST_HIDE_MIXER: 'true', ST_HIDE_WALLS: '1', ST_HIDE_QUEUE: 'YES', ST_HIDE_CURBSIDE: 'true', ST_HIDE_KIOSK: 'true', ST_HIDE_QR_CODES: 'true' });
  assert.deepEqual(on, Object.fromEntries(KEYS.map((k) => [k, true])));
  assert.equal(hp.fromEnv({ ST_HIDE_WALLS: 'false' }).hideWalls, false);
  assert.equal(hp.fromEnv({ ST_HIDE_WALLS: 'no' }).hideWalls, false);
  // Unset in this process: the loaded config has every switch off.
  for (const k of KEYS) assert.equal(config[k], false, k);
});

test('/me: hidden_pages is empty by default and lists each hidden page by its nav id', async () => {
  reset();
  const me = await req('GET', '/api/auth/me');
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.hidden_pages, []);
  for (let i = 0; i < KEYS.length; i++) {
    await withHidden(KEYS[i], async () => {
      assert.deepEqual((await req('GET', '/api/auth/me')).body.hidden_pages, [ALL[i]], KEYS[i]);
    });
  }
  for (const k of KEYS) config[k] = true;
  try { assert.deepEqual((await req('GET', '/api/auth/me')).body.hidden_pages, ALL); } finally { reset(); }
});

test('queue: dashboard, customer and staff APIs 404 while hidden; the queue comes back after', async () => {
  reset();
  const made = await req('POST', '/api/queues', { body: { name: 'Desk', timezone: 'Europe/Lisbon' } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const q = made.body;
  const custState = `/api/public/queue/c/${q.customer_path.split('/').pop()}/state`;
  const staffHdr = { 'X-Queue-Staff-Key': q.staff_path.split('#')[1] };
  assert.equal((await req('GET', custState, { auth: false })).status, 200);
  assert.equal((await req('GET', '/api/public/queue/s/state', { auth: false, headers: staffHdr })).status, 200);

  await withHidden('hideQueue', async () => {
    for (const [m, p, o] of [
      ['GET', '/api/queues'], ['GET', `/api/queues/${q.id}`], ['POST', '/api/queues', { body: { name: 'x', timezone: 'UTC' } }],
      ['POST', `/api/queues/${q.id}/next`], ['DELETE', `/api/queues/${q.id}`],
      ['GET', custState, { auth: false }], ['POST', `/api/public/queue/c/${q.customer_path.split('/').pop()}/ticket`, { auth: false, body: {} }],
      ['GET', '/api/public/queue/s/state', { auth: false, headers: staffHdr }],
      ['POST', '/api/public/queue/s/next', { auth: false, headers: staffHdr }],
    ]) {
      const r = await req(m, p, o);
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.deepEqual(r.body, NOT_FOUND, `${m} ${p} answers like an unknown path`);
    }
  });

  const list = await req('GET', '/api/queues');
  assert.equal(list.status, 200);
  assert.ok(JSON.stringify(list.body).includes(q.id), 'the queue is still there');
  assert.equal((await req('GET', custState, { auth: false })).status, 200);
  assert.equal((await req('GET', '/api/public/queue/s/state', { auth: false, headers: staffHdr })).status, 200);
});

test('curbside: dashboard, customer and staff APIs 404 while hidden; the location comes back after', async () => {
  reset();
  const made = await req('POST', '/api/curbside', { body: { name: 'Main St', timezone: 'America/Chicago', spots_count: 4 } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const l = made.body;
  const custState = `/api/public/curbside/c/${l.customer_path.split('/').pop().split('?')[0]}/state`;
  const staffHdr = { 'X-Curbside-Staff-Key': l.staff_path.split('#')[1] };
  assert.equal((await req('GET', custState, { auth: false })).status, 200);
  assert.equal((await req('GET', '/api/public/curbside/s/state', { auth: false, headers: staffHdr })).status, 200);

  await withHidden('hideCurbside', async () => {
    for (const [m, p, o] of [
      ['GET', '/api/curbside'], ['GET', `/api/curbside/${l.id}`], ['POST', '/api/curbside', { body: { name: 'x', timezone: 'UTC' } }],
      ['DELETE', `/api/curbside/${l.id}`],
      ['GET', custState, { auth: false }],
      ['GET', '/api/public/curbside/s/state', { auth: false, headers: staffHdr }],
    ]) {
      const r = await req(m, p, o);
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.deepEqual(r.body, NOT_FOUND, `${m} ${p} answers like an unknown path`);
    }
  });

  const list = await req('GET', '/api/curbside');
  assert.equal(list.status, 200);
  assert.ok(JSON.stringify(list.body).includes(l.id), 'the location is still there');
  assert.equal((await req('GET', custState, { auth: false })).status, 200);
  assert.equal((await req('GET', '/api/public/curbside/s/state', { auth: false, headers: staffHdr })).status, 200);
});

test('kiosk: the management API is hidden, the render screens play keeps working', async () => {
  reset();
  const made = await req('POST', '/api/kiosk', { body: { name: 'Lobby', config: { buttons: [{ label: 'Menu', action: 'none' }] } } });
  assert.ok(made.status === 200 || made.status === 201, JSON.stringify(made.body));
  const id = made.body.id;
  await withHidden('hideKiosk', async () => {
    for (const [m, p, o] of [['GET', '/api/kiosk'], ['GET', `/api/kiosk/${id}`], ['POST', '/api/kiosk', { body: { name: 'x', config: {} } }],
      ['PUT', `/api/kiosk/${id}`, { body: { name: 'y' } }], ['DELETE', `/api/kiosk/${id}`]]) {
      const r = await req(m, p, o);
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.deepEqual(r.body, NOT_FOUND);
    }
    const render = await fetch(`${base}/api/kiosk/${id}/render`);
    assert.equal(render.status, 200, 'a screen still renders the kiosk page');
    assert.match(await render.text(), /Menu/);
    assert.equal((await fetch(`${base}/api/kiosk/${id}/render`, { method: 'HEAD' })).status, 200, 'HEAD too');
  });
  assert.equal((await req('GET', `/api/kiosk/${id}`)).status, 200, 'back when the switch is off');
});

test('mixer: the API and the Broadcast view go while hidden, on top of the self-hosted rule', async () => {
  reset();
  assert.equal(config.selfHosted, true);
  assert.equal((await req('GET', '/api/mixer')).status, 200);
  assert.equal((await req('PUT', '/api/auth/me', { body: { ui_mode: 'broadcast' } })).status, 200);
  assert.equal((await req('GET', '/api/auth/me')).body.ui_mode, 'broadcast');
  await withHidden('hideMixer', async () => {
    const r = await req('GET', '/api/mixer');
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, NOT_FOUND);
    assert.equal((await req('GET', '/api/auth/me')).body.ui_mode, 'advanced', 'no Broadcast view without the mixer');
    await req('PUT', '/api/auth/me', { body: { ui_mode: 'broadcast' } });
    assert.equal(db.prepare('SELECT ui_mode FROM users WHERE id = ?').get(U).ui_mode, 'broadcast', 'the stored choice is kept, not overwritten');
    db.prepare("UPDATE users SET ui_mode = 'advanced' WHERE id = ?").run(U);
    await req('PUT', '/api/auth/me', { body: { ui_mode: 'broadcast' } });
    assert.equal(db.prepare('SELECT ui_mode FROM users WHERE id = ?').get(U).ui_mode, 'advanced', 'Broadcast cannot be chosen while hidden');
  });
  // Without SELF_HOSTED the mixer was already gone, and the switch does not bring it back.
  config.selfHosted = false;
  try {
    assert.equal((await req('GET', '/api/mixer')).status, 404);
    assert.equal(hp.mixerAvailable(), false);
  } finally { config.selfHosted = true; }
  assert.equal(hp.mixerAvailable(), true);
});

test('scale-out: on a replica, a hidden feature 404s HERE instead of being forwarded to the primary', async () => {
  reset();
  const q = (await req('POST', '/api/queues', { body: { name: 'Replica desk', timezone: 'UTC' } })).body;
  const l = (await req('POST', '/api/curbside', { body: { name: 'Replica lot', timezone: 'UTC', spots_count: 2 } })).body;
  const before = { queues: db.prepare('SELECT COUNT(*) AS n FROM queues').get().n, lots: db.prepare('SELECT COUNT(*) AS n FROM curbside_locations').get().n };
  db.prepare('UPDATE workspaces SET origin_node_id = ? WHERE id = ?').run('primary-node-uuid', WS);
  try {
    // Switch off: the write is taken by the replica proxy (no PRIMARY_URL here, so 409). Proof that
    // the proxy runs on these mounts, so a gate inside the router alone would come too late.
    const proxied = await req('POST', '/api/queues', { body: { name: 'x', timezone: 'UTC' } });
    assert.equal(proxied.status, 409);
    assert.equal(proxied.body.code, 'read_only_replica');
    for (const [key, m, p, body] of [
      ['hideQueue', 'POST', '/api/queues', { name: 'x', timezone: 'UTC' }],
      ['hideQueue', 'DELETE', `/api/queues/${q.id}`],
      ['hideCurbside', 'POST', '/api/curbside', { name: 'x', timezone: 'UTC' }],
      ['hideCurbside', 'DELETE', `/api/curbside/${l.id}`],
      ['hideKiosk', 'POST', '/api/kiosk', { name: 'x', config: {} }],
      ['hideMixer', 'POST', '/api/mixer/take', { device_ids: [], playlist_id: 'x' }],
    ]) {
      await withHidden(key, async () => {
        const r = await req(m, p, { body });
        assert.equal(r.status, 404, `${key}: ${m} ${p} answered ${r.status} ${JSON.stringify(r.body)}`);
        assert.deepEqual(r.body, NOT_FOUND);
      });
    }
  } finally {
    db.prepare('UPDATE workspaces SET origin_node_id = NULL WHERE id = ?').run(WS);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM queues').get().n, before.queues);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM curbside_locations').get().n, before.lots);
});

test('dashboard helper: nav ids, routes and the mixer rule (frontend/js/lib/hidden-pages.js)', async () => {
  const F = await import('../../frontend/js/lib/hidden-pages.js');
  const none = { self_hosted: true, hidden_pages: [] };
  const all = { self_hosted: true, hidden_pages: ALL };
  const routes = { mixer: ['#/mixer', '#/mixer/audio'], walls: ['#/walls', '#/wall/abc'], queue: ['#/queue'], curbside: ['#/curbside'], kiosk: ['#/kiosk', '#/kiosk/k1'], 'qr-codes': ['#/qr-codes'] };
  for (const [page, hashes] of Object.entries(routes)) {
    for (const h of hashes) {
      assert.equal(F.hiddenPageForHash(all, h), page, h);
      assert.equal(F.hiddenPageForHash(none, h), null, h);
      assert.equal(F.hiddenPageForHash({ self_hosted: true }, h), null, 'an older server without the field hides nothing');
    }
  }
  for (const h of ['#/', '#/screens', '#/queues', '#/qr-codes-x', '#/kiosks']) assert.equal(F.hiddenPageForHash(all, h), null, h);
  assert.equal(F.mixerAvailable(none), true);
  assert.equal(F.mixerAvailable({ self_hosted: true, hidden_pages: ['mixer'] }), false);
  assert.equal(F.mixerAvailable({ self_hosted: false, hidden_pages: [] }), false);
  assert.equal(F.mixerAvailable(null), false);
  // The widget picker reads the cached account: Queue and Curbside are not offered while hidden.
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let stored = JSON.stringify({ hidden_pages: ['queue'] });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => stored } });
  try {
    assert.equal(F.widgetTypeHiddenNow('queue'), true);
    assert.equal(F.widgetTypeHiddenNow('curbside'), false);
    assert.equal(F.widgetTypeHiddenNow('clock'), false);
    stored = JSON.stringify({ hidden_pages: ['curbside', 'kiosk'] });
    assert.equal(F.widgetTypeHiddenNow('curbside'), true);
    assert.equal(F.isPageHiddenNow('kiosk'), true);
    stored = '{not json';
    assert.equal(F.widgetTypeHiddenNow('queue'), false, 'a broken cache hides nothing');
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage;
  }
});

/*
 * The real server, every switch on: server.js's wiring (config from the environment, the page routes,
 * the router gates) as an operator runs it.
 */
describe('the real server with every ST_HIDE_* switch on', () => {
  let srv;
  before(async () => {
    const { startServer } = require('./helpers/web-player-e2e');
    srv = await startServer('hidden-pages', {
      ST_HIDE_MIXER: 'true', ST_HIDE_WALLS: 'true', ST_HIDE_QUEUE: 'true', ST_HIDE_CURBSIDE: 'true', ST_HIDE_KIOSK: 'true', ST_HIDE_QR_CODES: 'true',
    });
  });
  after(() => { if (srv) srv.stop(); });

  test('/me lists all six, and the hidden APIs answer 404', async () => {
    const me = await srv.api('GET', '/auth/me');
    assert.deepEqual(me.hidden_pages, ALL);
    assert.notEqual(me.ui_mode, 'broadcast');
    for (const p of ['/api/public/queue/s/state', '/api/public/curbside/s/state', '/api/public/queue/c/nope/state', '/api/public/curbside/c/nope/state']) {
      const r = await fetch(srv.base + p);
      assert.equal(r.status, 404, p);
      assert.deepEqual(await r.json(), NOT_FOUND, p);
    }
    await assert.rejects(srv.api('GET', '/queues'), /-> 404/);
    await assert.rejects(srv.api('GET', '/curbside'), /-> 404/);
    await assert.rejects(srv.api('GET', '/kiosk'), /-> 404/);
    await assert.rejects(srv.api('GET', '/mixer'), /-> 404/);
    await assert.rejects(srv.api('GET', '/stream-out'), /-> 404/);
    // Walls and QR codes hide the page only: other pages and screens still use their APIs.
    assert.ok(Array.isArray(await srv.api('GET', '/walls')));
    assert.ok(await srv.api('GET', '/qr-links'));
  });

  test('a replica 404s a hidden feature\'s write itself, through server.js\'s mounts', async () => {
    const me = await srv.api('GET', '/auth/me');
    const Database = require('better-sqlite3');
    const sdb = new Database(path.join(srv.dataDir, 'db', 'remote_display.db'));
    try {
      sdb.pragma('busy_timeout = 5000');
      sdb.prepare('UPDATE workspaces SET origin_node_id = ? WHERE id = ?').run('primary-node-uuid', me.current_workspace_id);
      for (const p of ['/api/queues', '/api/curbside', '/api/kiosk', '/api/stream-out']) {
        const r = await fetch(srv.base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + srv.token }, body: '{"name":"x"}' });
        assert.equal(r.status, 404, p);
        assert.deepEqual(await r.json(), NOT_FOUND, p);
      }
    } finally {
      sdb.prepare('UPDATE workspaces SET origin_node_id = NULL WHERE id = ?').run(me.current_workspace_id);
      sdb.close();
    }
  });

  test('the kiosk render route still reaches its handler (screens are not cut off)', async () => {
    const r = await fetch(srv.base + '/api/kiosk/no-such-page/render');
    assert.equal(r.status, 404);
    assert.equal(await r.text(), 'Page not found', 'the render handler answered, not the hidden-page gate');
    assert.equal((await fetch(srv.base + '/api/kiosk/no-such-page/render', { method: 'HEAD' })).status, 404);
    assert.equal((await fetch(srv.base + '/api/kiosk/no-such-page/render', { method: 'HEAD' })).headers.get('content-type')?.startsWith('application/json'), false, 'HEAD reaches the handler too');
  });

  test('the customer and staff pages are not served', async () => {
    const staffPage = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'queue-staff.html'), 'utf8');
    const curbStaffPage = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'curbside-staff.html'), 'utf8');
    for (const [p, page] of [['/queue-staff', staffPage], ['/queue/sometoken', fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'queue.html'), 'utf8')],
      ['/curbside-staff', curbStaffPage], ['/curbside/sometoken', fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'curbside.html'), 'utf8')]]) {
      const r = await fetch(srv.base + p);
      assert.notEqual(await r.text(), page, `${p} is not the feature's page`);
      assert.notEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow', `${p} did not go through the page route`);
    }
  });
});
