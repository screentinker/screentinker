'use strict';

/*
 * QA pass 4, API sweep (api-1 to api-8): the requests that answered 500 or a body that broke the
 * documented schema, replayed against the real server.js, plus the pieces that need no server
 * (both SQLite drivers' error shapes, the widget config repair).
 *   api-1  an object where a name or id goes: 400, not "Too few parameter values" as a 500
 *   api-2  null for a required column, an unknown zone_id: 400 with the field
 *   api-3  a number/boolean/array where text goes (.trim/.normalize), repeated ?q=
 *   api-4  POST /playlists/:id/items(/bulk) with a non-string id
 *   api-5  widget config: object only, the JSON string GET returns is stored once
 *   api-6  POST /devices/web-player and /devices/config-copy return the Device shape
 *   api-7  an error body never carries code: null
 *   (api-8 is test/openapi-completeness.test.js)
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { freePort } = require('./helpers/free-port');

const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'st-qa4-api-'));
const DATA_DIR = path.join(TMP, 'data');
let BASE, proc, sqlite, T, ws, userId;
const S = {};

async function api(method, p, body) {
  const headers = { Authorization: `Bearer ${T}` };
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(BASE + '/api' + p, { method, headers, body: payload });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json };
}

function device(name) {
  const id = crypto.randomUUID();
  sqlite.prepare("INSERT INTO devices (id, user_id, workspace_id, name, status, platform) VALUES (?, ?, ?, ?, 'offline', 'web')").run(id, userId, ws, name);
  return id;
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logFd = fs.openSync(path.join(TMP, 'server.log'), 'w');
  const env = { ...process.env };
  delete env.DISABLE_REGISTRATION;
  Object.assign(env, { DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', JWT_SECRET: 'qa4-' + crypto.randomBytes(8).toString('hex') });
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(path.join(TMP, 'server.log'), 'utf8').slice(-2000));
  const reg = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@qa4.local', password: 'Passw0rd123!' }) });
  const rj = await reg.json();
  assert.equal(reg.status, 201, JSON.stringify(rj));
  userId = rj.user.id; ws = rj.current_workspace_id;

  const Database = require('better-sqlite3');
  sqlite = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  sqlite.pragma('busy_timeout = 5000');
  const secret = 'st_' + crypto.randomBytes(24).toString('base64url');
  sqlite.prepare('INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), crypto.createHash('sha256').update(secret).digest('hex'), secret.slice(0, 11), 'qa4', userId, ws, 'full');
  T = secret;

  S.dev1 = device('one');
  S.dev2 = device('two');
  S.playlist = (await api('POST', '/playlists', { name: 'pl' })).json.id;
  const lay = await api('POST', '/layouts', { name: 'two zone', width: 1920, height: 1080, zones: [
    { name: 'main', x_percent: 0, y_percent: 0, width_percent: 70, height_percent: 100 },
    { name: 'side', x_percent: 70, y_percent: 0, width_percent: 30, height_percent: 100 }] });
  assert.equal(lay.status, 201, lay.text);
  S.layout = lay.json.id;
  S.zones = (lay.json.zones || (await api('GET', '/layouts/' + S.layout)).json.zones).map((z) => z.id);
  const remote = await api('POST', '/content/remote', { url: 'https://example.com/a.png', name: 'remote' });
  assert.equal(remote.status, 201, remote.text);
  S.content = remote.json.id;
  const asg = await api('POST', `/assignments/device/${S.dev1}`, { content_id: S.content });
  assert.ok(asg.status < 300, asg.text);
  S.assignment = asg.json.id;
});

after(() => {
  try { sqlite && sqlite.close(); } catch { /* */ }
  try { proc && proc.kill('SIGKILL'); } catch { /* */ }
});

const no500 = (r, what) => assert.ok(r.status < 500, `${what}: ${r.status} ${r.text}`);

test('api-1: an object where a name or an id goes is a 400, on every route the sweep found', async () => {
  const cases = [
    ['POST', '/groups', { name: { a: 1 } }],
    ['POST', '/widgets', { widget_type: 'clock', name: { a: 1 } }],
    ['POST', '/layouts', { name: { a: 1 } }],
    ['PUT', `/devices/${S.dev2}`, { name: { a: 1 } }],
    ['POST', '/schedules', { device_id: { a: 1 }, playlist_id: S.playlist, timezone: 'UTC', start_time: '2026-12-21T09:00', end_time: '2026-12-21T10:00' }],
    ['POST', `/playlists/${S.playlist}/assign`, { device_id: { a: 1 } }],
    ['POST', '/pip', { device_id: { a: 1 }, type: 'web', uri: 'https://example.com' }],
  ];
  for (const [m, p, b] of cases) {
    const r = await api(m, p, b);
    assert.equal(r.status, 400, `${m} ${p}: ${r.status} ${r.text}`);
    assert.ok(r.json && typeof r.json.error === 'string', `${m} ${p}: JSON error body`);
  }
});

test('api-2: null for a required column is a 400 naming the field; an unknown zone_id is a 400', async () => {
  let r = await api('PUT', `/devices/${S.dev2}`, { name: null });
  assert.equal(r.status, 400, r.text);
  assert.equal(r.json.field, 'name');
  r = await api('PUT', `/layouts/${S.layout}/zones/${S.zones[1]}`, { name: null });
  assert.equal(r.status, 400, r.text);
  r = await api('PUT', `/assignments/${S.assignment}`, { sort_order: null });
  assert.equal(r.status, 400, r.text);
  r = await api('PUT', `/assignments/${S.assignment}`, { zone_id: 'nope' });
  assert.equal(r.status, 400, r.text);
  assert.equal(r.json.field, 'zone_id');
  r = await api('PUT', `/assignments/${S.assignment}`, { zone_id: true });
  assert.equal(r.status, 400, r.text);
  // A real zone and null still work.
  r = await api('PUT', `/assignments/${S.assignment}`, { zone_id: S.zones[0] });
  assert.equal(r.status, 200, r.text);
  r = await api('PUT', `/assignments/${S.assignment}`, { zone_id: null });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.zone_id, null);
});

test('api-3: text fields refuse objects and arrays, take numbers as text; a repeated ?q= searches', async () => {
  let r = await api('POST', '/folders', { name: 5 });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.name, '5');
  r = await api('POST', '/folders', { name: { a: 1 } });
  assert.equal(r.status, 400, r.text);
  r = await api('POST', '/playlists', { name: 5 });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.name, '5');
  r = await api('POST', '/playlists', { name: 'ok', description: false });
  assert.equal(r.status, 400, r.text);
  for (const bad of [true, [1], {}]) {
    r = await api('PUT', `/playlists/${S.playlist}`, { name: bad });
    assert.equal(r.status, 400, `name ${JSON.stringify(bad)}: ${r.text}`);
    r = await api('PUT', `/playlists/${S.playlist}`, { description: bad });
    assert.equal(r.status, 400, `description ${JSON.stringify(bad)}: ${r.text}`);
  }
  r = await api('PUT', `/playlists/${S.playlist}`, { name: null });
  assert.equal(r.status, 400, r.text);
  r = await api('PUT', `/playlists/${S.playlist}`, { description: null });
  assert.equal(r.status, 200, r.text);
  r = await api('PUT', `/content/${S.content}`, { filename: { a: 1 } });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /filename must be text/);
  r = await api('PUT', `/content/${S.content}`, { filename: 5 });
  assert.equal(r.status, 200, r.text);
  r = await api('GET', '/content?q=a&q=b');
  assert.equal(r.status, 200, r.text);
});

test('api-4: the playlist items routes answer 400 for a non-string id', async () => {
  let r = await api('POST', `/playlists/${S.playlist}/items`, { content_id: true });
  assert.equal(r.status, 400, r.text);
  r = await api('POST', `/playlists/${S.playlist}/items`, { content_id: S.content, zone_id: [1] });
  assert.equal(r.status, 400, r.text);
  r = await api('POST', `/playlists/${S.playlist}/items/bulk`, { content_ids: [S.content], zone_id: true });
  assert.equal(r.status, 400, r.text);
  r = await api('POST', `/playlists/${S.playlist}/items/bulk`, { content_ids: [{ a: 1 }] });
  assert.equal(r.status, 400, r.text);
  r = await api('POST', `/playlists/${S.playlist}/items`, { content_id: S.content });
  assert.equal(r.status, 201, r.text);
});

test('api-5: widget config is an object; the string GET returns round-trips without double encoding', async () => {
  const w = await api('POST', '/widgets', { widget_type: 'text', name: 'rt', config: { html: '<p>HELLO</p>' } });
  assert.equal(w.status, 201, w.text);
  const got = await api('GET', `/widgets/${w.json.id}`);
  assert.equal(typeof got.json.config, 'string');
  const put = await api('PUT', `/widgets/${w.json.id}`, { config: got.json.config });
  assert.equal(put.status, 200, put.text);
  const row = sqlite.prepare('SELECT config FROM widgets WHERE id = ?').get(w.json.id);
  assert.deepEqual(JSON.parse(row.config), { html: '<p>HELLO</p>' });
  const render = await fetch(`${BASE}/api/widgets/${w.json.id}/render`);
  assert.match(await render.text(), /HELLO/);
  for (const bad of ['hello', [1, 2], 7, true, '[1]']) {
    const r = await api('POST', '/widgets', { widget_type: 'clock', name: 'c', config: bad });
    assert.equal(r.status, 400, `POST config ${JSON.stringify(bad)}: ${r.text}`);
    const u = await api('PUT', `/widgets/${w.json.id}`, { config: bad });
    assert.equal(u.status, 400, `PUT config ${JSON.stringify(bad)}: ${u.text}`);
  }
  const s = await api('POST', '/widgets', { widget_type: 'clock', name: 'c', config: '{"format":"24h"}' });
  assert.equal(s.status, 201, s.text);
  assert.deepEqual(JSON.parse(sqlite.prepare('SELECT config FROM widgets WHERE id = ?').get(s.json.id).config), { format: '24h' });
});

test('api-5: the repair decodes only a stored JSON string of an object', () => {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE widgets (id TEXT PRIMARY KEY, config TEXT, draft_config TEXT)');
  const once = JSON.stringify({ html: 'x' });
  const rows = {
    good: once,
    twice: JSON.stringify(once),
    thrice: JSON.stringify(JSON.stringify(once)),
    plainString: JSON.stringify('hello'),
    arrayString: JSON.stringify('[1,2]'),
    broken: '"{not json',
    empty: '{}',
  };
  for (const [id, config] of Object.entries(rows)) db.prepare('INSERT INTO widgets (id, config) VALUES (?, ?)').run(id, config);
  db.prepare('INSERT INTO widgets (id, config, draft_config) VALUES (?, ?, ?)').run('draft', once, JSON.stringify({ name: 'n', config: once }));
  db.prepare('INSERT INTO widgets (id, config, draft_config) VALUES (?, ?, ?)').run('draftOk', once, JSON.stringify({ name: 'n', config: { a: 1 } }));
  const { repairOverEncodedConfigs } = require('../lib/widget-config-input');
  assert.equal(repairOverEncodedConfigs(db), 3);
  const get = (id) => db.prepare('SELECT config, draft_config FROM widgets WHERE id = ?').get(id);
  assert.equal(get('good').config, once);
  assert.equal(get('twice').config, once);
  assert.equal(get('thrice').config, once);
  assert.equal(get('plainString').config, rows.plainString);
  assert.equal(get('arrayString').config, rows.arrayString);
  assert.equal(get('broken').config, rows.broken);
  assert.deepEqual(JSON.parse(get('draft').draft_config), { name: 'n', config: { html: 'x' } });
  assert.deepEqual(JSON.parse(get('draftOk').draft_config), { name: 'n', config: { a: 1 } });
  assert.equal(repairOverEncodedConfigs(db), 0, 'a second run changes nothing');
  db.close();
});

test('api-6: web-player and config-copy return the Device shape (tags and capabilities arrays)', async () => {
  const wp = await api('POST', '/devices/web-player', { name: 'wp' });
  assert.equal(wp.status, 201, wp.text);
  assert.ok(Array.isArray(wp.json.device.tags), 'tags');
  assert.ok(Array.isArray(wp.json.device.capabilities), 'capabilities');
  assert.equal(wp.json.device.device_token, undefined);
  const detail = await api('GET', `/devices/${wp.json.device.id}`);
  assert.deepEqual(wp.json.device.capabilities, detail.json.capabilities);
  const cc = await api('POST', '/devices/config-copy', { from_device_id: S.dev1, to_device_id: S.dev2, mode: 'copy' });
  assert.equal(cc.status, 200, cc.text);
  for (const side of ['from', 'to']) {
    assert.ok(Array.isArray(cc.json[side].tags), `${side}.tags`);
    assert.ok(Array.isArray(cc.json[side].capabilities), `${side}.capabilities`);
  }
});

test('api-7: an error body leaves code out rather than sending null', async () => {
  const r = await api('POST', `/revisions/playlist/${S.playlist}/discard-draft`);
  assert.equal(r.status, 400, r.text);
  assert.equal('code' in r.json, false, r.text);
});

test('the error handler classifies both drivers\' refusals', () => {
  const { isParameterShapeError, constraintError } = require('../lib/api-errors');
  const drivers = [['better-sqlite3', require('better-sqlite3')]];
  try { drivers.push(['node:sqlite', require('../db/sqlite-compat')]); } catch { /* Node without node:sqlite */ }
  for (const [name, D] of drivers) {
    const db = new D(':memory:');
    db.exec('PRAGMA foreign_keys = ON; CREATE TABLE p (id TEXT PRIMARY KEY); CREATE TABLE t (id TEXT, name TEXT NOT NULL, p TEXT REFERENCES p(id))');
    const thrown = (fn) => { try { fn(); } catch (e) { return e; } assert.fail(`${name}: expected a throw`); return null; };
    const ins = db.prepare('INSERT INTO t (id, name) VALUES (?, ?)');
    for (const v of [{ a: 1 }, {}]) {
      const e = thrown(() => ins.run('a', v));
      assert.ok(isParameterShapeError(e), `${name} ${JSON.stringify(v)}: ${e.message}`);
    }
    // A boolean: some drivers bind it (node:sqlite on Node 24 stores 1), others refuse it. Either is
    // fine for the API (stored, or a 400); what must never happen is a refusal the handler misreads.
    let boolErr = null;
    try { ins.run('b', true); } catch (e) { boolErr = e; }
    if (boolErr) assert.ok(isParameterShapeError(boolErr), `${name} true: ${boolErr.message}`);
    // An object as the ONLY value: better-sqlite3 refuses it; node:sqlite reads a lone object as named
    // parameters, binds nothing and finds no row (a 404 for the route, not a 500). Either is safe.
    let onlyErr = null;
    try { db.prepare('SELECT * FROM t WHERE id = ?').get({ a: 1 }); } catch (e) { onlyErr = e; }
    if (onlyErr) assert.ok(isParameterShapeError(onlyErr), `${name}: object as the only value: ${onlyErr.message}`);
    const nn = constraintError(thrown(() => ins.run('a', null)));
    assert.ok(nn, `${name}: NOT NULL`);
    assert.equal(nn.field, 'name');
    assert.ok(constraintError(thrown(() => db.prepare('INSERT INTO t (id, name, p) VALUES (?, ?, ?)').run('a', 'n', 'zz'))), `${name}: FOREIGN KEY`);
    assert.equal(constraintError(new TypeError('x.trim is not a function')), null);
    db.close();
  }
});
