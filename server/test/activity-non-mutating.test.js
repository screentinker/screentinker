'use strict';

// Read-only POST routes (a live sign preview after every keystroke, the update check on Platform >
// System) wrote an activity row per call that the Activity page showed as "created signs/preview".
// services/activity.js NON_MUTATING_POSTS lists them explicitly; every other mutation stays audited.

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-actnonmut-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const { db } = require('../db/database');
const { activityLogger, NON_MUTATING_POSTS } = require('../services/activity');
const surface = require('../config/api-surface');
const API_SURFACE = [...surface.PUBLIC_ROUTERS, ...surface.JWT_ONLY_ROUTERS, ...surface.AGENCY_ROUTERS];

let server, base;

before(async () => {
  db.prepare("INSERT OR IGNORE INTO users (id, email) VALUES ('u1','u1@t.local')").run();
  const a = express();
  a.use(express.json());
  a.use((req, res, next) => { if (req.headers['x-user']) req.user = { id: req.headers['x-user'] }; next(); });
  a.use(activityLogger);
  const signs = express.Router();
  signs.post('/preview', (req, res) => res.json({ html: '<p>x</p>' }));
  signs.post('/boom', (req, res) => res.status(500).json({ error: 'x' }));
  signs.post('/:id', (req, res) => res.json({ ok: true }));
  a.use('/api/signs', signs);
  const admin = express.Router();
  admin.post('/check-update', (req, res) => (req.query.fail ? res.status(502) : res).json({ ok: true }));
  admin.post('/settings', (req, res) => res.json({ ok: true }));
  a.use('/api/admin', admin);
  const dataSources = express.Router();
  dataSources.post('/test', (req, res) => res.json({ ok: true }));
  a.use('/api/data-sources', dataSources);
  const templates = express.Router();
  templates.post('/installed/:catalog/:id/preview', (req, res) => res.status(req.query.missing ? 404 : 200).json({ url: '/x' }));
  a.use('/api/templates', templates);
  const content = express.Router();
  content.post('/:id/bundle-preview', (req, res) => res.json({ url: '/x' }));
  content.post('/:id/replace', (req, res) => res.json({ ok: true }));
  a.use('/api/content', content);
  server = http.createServer(a);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));
beforeEach(() => db.prepare('DELETE FROM activity_log').run());

async function post(p) {
  const res = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': 'u1' }, body: '{}' });
  await res.text();
  await new Promise((r) => setTimeout(r, 30));
  return res;
}
const actions = () => db.prepare('SELECT action FROM activity_log ORDER BY id').all().map((r) => r.action);

test('a sign preview and the update check write no activity row', async () => {
  await post('/api/signs/preview');
  await post('/api/signs/preview');
  await post('/api/admin/check-update');
  assert.deepEqual(actions(), []);
});

test('the template live preview and the HTML bundle preview write no activity row', async () => {
  await post('/api/templates/installed/c/x/preview');
  await post('/api/templates/installed/c/x/preview?missing=1');
  await post('/api/content/abc/bundle-preview');
  assert.deepEqual(actions(), []);
  await post('/api/content/abc/replace');
  assert.deepEqual(actions(), ['POST /api/content/:id/replace']);
});

test('writes next to them are still audited', async () => {
  await post('/api/signs/abc');
  await post('/api/admin/settings');
  assert.deepEqual(actions(), ['POST /api/signs/:id', 'POST /api/admin/settings']);
});

test('a test that reaches a URL the user typed is not on the list and stays audited', async () => {
  await post('/api/data-sources/test');
  assert.deepEqual(actions(), ['POST /api/data-sources/test']);
});

test('a 5xx on a listed route is still audited, and a 502 from the update check is not', async () => {
  // 502 is >= 500: the server-error rule wins, as it does for every route.
  await post('/api/admin/check-update?fail=1');
  assert.deepEqual(actions(), ['POST /api/admin/check-update']);
});

test('fresh8-4: a player asking for its audio guide QR writes no activity row; its exit beacon does', async () => {
  const { db: d } = require('../db/database');
  d.prepare("INSERT OR IGNORE INTO devices (id, name) VALUES ('dev-ag', 'Lobby')").run();
  const a = express();
  a.use(express.json());
  a.use(activityLogger);
  a.post('/api/device/audio-guide', (req, res) => res.json({ enabled: false }));
  a.post('/api/device/exit', (req, res) => res.status(204).end());
  a.post('/api/devices/:id/live/publish', (req, res) => res.status(409).json({ error: 'off' }));
  const s = http.createServer(a);
  await new Promise((r) => s.listen(0, r));
  const b = `http://127.0.0.1:${s.address().port}`;
  try {
    const send = async (p) => {
      const res = await fetch(b + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device_id: 'dev-ag', device_token: 't' }) });
      await res.text();
      await new Promise((r) => setTimeout(r, 30));
    };
    await send('/api/device/audio-guide');
    await send('/api/device/audio-guide');
    await send('/api/devices/dev-ag/live/publish');
    assert.deepEqual(actions(), []);
    await send('/api/device/exit');
    assert.deepEqual(actions(), ['POST /api/device/exit'], 'a real device write next to it is still audited');
  } finally { await new Promise((r) => s.close(r)); }
});

test('every NON_MUTATING_POSTS entry names a real POST route (no stale or misspelt keys)', () => {
  assert.ok(NON_MUTATING_POSTS.size > 0);
  for (const key of NON_MUTATING_POSTS) {
    const m = /^POST (\/api\/[a-z0-9-]+)(\/.*)$/.exec(key);
    assert.ok(m, `${key} is "POST <mount><route path>"`);
    const mount = API_SURFACE.find((e) => e.path === m[1]);
    const quoted = m[2].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const inRouter = mount && mount.mod && new RegExp(`router\\.post\\(\\s*['"]${quoted}['"]`)
      .test(fs.readFileSync(path.join(__dirname, '..', mount.mod + '.js'), 'utf8'));
    if (inRouter) continue;
    // Else an app-level route in server.js (the device-authenticated ones).
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const full = (m[1] + m[2]).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    assert.match(server, new RegExp(`app\\.post\\(\\s*['"]${full}['"]`), `${key}: a router.post in its mount or an app.post in server.js`);
  }
});
