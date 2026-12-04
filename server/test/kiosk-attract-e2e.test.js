'use strict';

/*
 * #1006 against a real server: the widget routes run the attract gate, and a playlist a kiosk
 * widget loops as its attract playlist cannot be deleted out from under it (the screens would keep
 * looping it from cache, and the widget's next save would fail on the dead id).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, jwt;

const J = (t, b, m = 'POST') => ({
  method: m,
  headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
  ...(b === undefined ? {} : { body: JSON.stringify(b) }),
});
const api = async (p, ...a) => { const r = await fetch(BASE + p, ...a); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const kioskConfig = (over) => ({ url: 'https://kiosk.example', interactive: true, attract_idle_min: 5, ...over });

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'attract-e2e-'));
  const logFd = fs.openSync(path.join(DATA_DIR, 'server.log'), 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot');
  const reg = await (await fetch(BASE + '/api/auth/register', J(null, {
    email: `attract${Date.now()}@example.com`, password: 'Passw0rd123', name: 'Attract',
  }))).json();
  jwt = reg.token;
});
after(() => { try { proc.kill('SIGKILL'); } catch { /* */ } });

test('creating a kiosk widget with an unknown attract playlist is refused', async () => {
  const r = await api('/api/widgets', J(jwt, { widget_type: 'webpage', name: 'Bad', config: kioskConfig({ attract_playlist_id: 'nope' }) }));
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'ATTRACT_INVALID');
});

test('the attract playlist cannot be deleted while a kiosk widget names it; it can once the widget lets go', async () => {
  const loop = (await api('/api/playlists', J(jwt, { name: 'Memories' }))).body;
  const w = await api('/api/widgets', J(jwt, { widget_type: 'webpage', name: 'Lobby kiosk', config: kioskConfig({ attract_playlist_id: loop.id }) }));
  assert.equal(w.status, 201, JSON.stringify(w.body));

  const refused = await api(`/api/playlists/${loop.id}`, J(jwt, undefined, 'DELETE'));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'ATTRACT_PLAYLIST_IN_USE');
  assert.deepEqual(refused.body.used_by, ['Lobby kiosk']);
  assert.match(refused.body.error, /attract playlist by kiosk widget "Lobby kiosk"/);
  assert.equal((await api(`/api/playlists/${loop.id}`, J(jwt, undefined, 'GET'))).status, 200, 'still there');

  // Turning the loop off but leaving the id still blocks: the widget would fail its next save.
  const off = await api(`/api/widgets/${w.body.id}`, J(jwt, { config: kioskConfig({ attract_idle_min: 0, attract_playlist_id: loop.id }) }, 'PUT'));
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((await api(`/api/playlists/${loop.id}`, J(jwt, undefined, 'DELETE'))).status, 409);

  const cleared = await api(`/api/widgets/${w.body.id}`, J(jwt, { config: kioskConfig({ attract_idle_min: 0, attract_playlist_id: '' }) }, 'PUT'));
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal((await api(`/api/playlists/${loop.id}`, J(jwt, undefined, 'DELETE'))).status, 200);
});

test('a padded attract playlist id is stored trimmed, and the delete is still refused', async () => {
  const loop = (await api('/api/playlists', J(jwt, { name: 'Padded' }))).body;
  const w = await api('/api/widgets', J(jwt, { widget_type: 'webpage', name: 'Padded kiosk', config: kioskConfig({ attract_playlist_id: `  ${loop.id} ` }) }));
  assert.equal(w.status, 201, JSON.stringify(w.body));
  const stored = (await api(`/api/widgets/${w.body.id}`, J(jwt, undefined, 'GET'))).body;
  const cfg = typeof stored.config === 'string' ? JSON.parse(stored.config) : stored.config;
  assert.equal(cfg.attract_playlist_id, loop.id);
  const refused = await api(`/api/playlists/${loop.id}`, J(jwt, undefined, 'DELETE'));
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body.used_by, ['Padded kiosk']);
});
