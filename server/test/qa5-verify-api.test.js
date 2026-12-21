'use strict';

/*
 * QA pass 5, verify agent (verify5-2 to verify5-4), against the real server.js plus the pieces that
 * need no server:
 *   verify5-2  a widget revision saved while its config was double-encoded restores and publishes
 *              as the object it stands for; the one-time repair decodes widget revision states and
 *              moves a bound submission's hash with them
 *   verify5-3  layout width/height are whole pixels in range; names and the kiosk config refuse the
 *              wrong type with a 400 naming the field; the generic "wrong type" 400 names the field
 *              when exactly one body member is an object
 *   verify5-4  an emergency raise/end, a data source create and a playlist publish are one Activity
 *              row each (the named event), and every named event the server writes has a label
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { freePort } = require('./helpers/free-port');

const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'st-qa5v-'));
const DATA_DIR = path.join(TMP, 'data');
let BASE, proc, sqlite, T, ws, userId, dev;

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

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logFd = fs.openSync(path.join(TMP, 'server.log'), 'w');
  const env = { ...process.env };
  delete env.DISABLE_REGISTRATION;
  Object.assign(env, { DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', JWT_SECRET: 'qa5-' + crypto.randomBytes(8).toString('hex') });
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(path.join(TMP, 'server.log'), 'utf8').slice(-2000));
  const reg = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@qa5.local', password: 'Passw0rd123!' }) });
  const rj = await reg.json();
  assert.equal(reg.status, 201, JSON.stringify(rj));
  userId = rj.user.id; ws = rj.current_workspace_id; T = rj.token;
  const Database = require('better-sqlite3');
  sqlite = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  sqlite.pragma('busy_timeout = 5000');
  dev = crypto.randomUUID();
  sqlite.prepare("INSERT INTO devices (id, user_id, workspace_id, name, status, platform) VALUES (?, ?, ?, 'one', 'offline', 'web')").run(dev, userId, ws);
});

after(() => {
  try { sqlite && sqlite.close(); } catch { /* */ }
  try { proc && proc.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
});

// ─── verify5-2 ───────────────────────────────────────────────────────────────────────────────

test('verify5-2: a double-encoded widget revision restores and publishes as an object', async () => {
  const w = await api('POST', '/widgets', { widget_type: 'text', name: 'hello', config: { html: '<p>HELLO</p>' } });
  assert.equal(w.status, 201, w.text);
  const id = w.json.id;
  // A revision as one saved before #1225 holds it: the config is a JSON string of the object.
  const revs = sqlite.prepare("SELECT * FROM revisions WHERE resource_type = 'widget' AND resource_id = ? ORDER BY rev_no DESC").all(id);
  assert.ok(revs.length >= 1, 'the create recorded a revision');
  const st = JSON.parse(revs[0].state);
  st.config = JSON.stringify(st.config);
  sqlite.prepare('UPDATE revisions SET state = ? WHERE id = ?').run(JSON.stringify(st), revs[0].id);

  let r = await api('POST', `/revisions/widget/${id}/${revs[0].id}/restore`, {});
  assert.equal(r.status, 200, r.text);
  const draft = JSON.parse(sqlite.prepare('SELECT draft_config FROM widgets WHERE id = ?').get(id).draft_config);
  assert.deepEqual(draft.config, { html: '<p>HELLO</p>' }, 'the draft holds the object');
  r = await api('POST', `/revisions/widget/${id}/publish-draft`, {});
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(JSON.parse(sqlite.prepare('SELECT config FROM widgets WHERE id = ?').get(id).config), { html: '<p>HELLO</p>'},
    'published once-encoded');
  const html = await (await fetch(`${BASE}/api/widgets/${id}/render?token=${encodeURIComponent(T)}`, { headers: { Authorization: 'Bearer ' + T } })).text();
  assert.match(html, /HELLO/, 'the widget renders its content');

  // A draft whose config is a string (a draft written by an older release) publishes as the object too.
  sqlite.prepare('UPDATE widgets SET draft_config = ? WHERE id = ?').run(JSON.stringify({ name: 'hello', config: JSON.stringify({ html: '<p>AGAIN</p>' }) }), id);
  r = await api('POST', `/revisions/widget/${id}/publish-draft`, {});
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(JSON.parse(sqlite.prepare('SELECT config FROM widgets WHERE id = ?').get(id).config), { html: '<p>AGAIN</p>' });
});

test('verify5-2: the revision repair decodes widget states, moves a bound submission, and runs once', () => {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE revisions (id TEXT PRIMARY KEY, resource_type TEXT, resource_id TEXT, state TEXT, state_hash TEXT);
           CREATE TABLE submissions (id TEXT PRIMARY KEY, revision_id TEXT, state_hash TEXT);`);
  const { repairOverEncodedRevisionConfigs } = require('../lib/widget-config-input');
  const hashState = (s) => crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex');
  const obj = { html: 'x' };
  const rows = {
    once: { name: 'a', config: JSON.stringify(obj) },
    twice: { name: 'b', config: JSON.stringify(JSON.stringify(obj)) },
    good: { name: 'c', config: obj },
    plain: { name: 'd', config: 'hello' },
    array: { name: 'e', config: '[1,2]' },
  };
  for (const [id, st] of Object.entries(rows)) {
    db.prepare("INSERT INTO revisions VALUES (?, 'widget', 'w', ?, ?)").run(id, JSON.stringify(st), hashState(st));
  }
  db.prepare("INSERT INTO revisions VALUES ('pl', 'playlist', 'p', ?, 'h')").run(JSON.stringify({ config: JSON.stringify(obj) }));
  db.prepare("INSERT INTO submissions VALUES ('s1', 'once', ?)").run(hashState(rows.once));
  db.prepare("INSERT INTO submissions VALUES ('s2', 'once', 'some other hash')").run();

  assert.equal(repairOverEncodedRevisionConfigs(db, hashState), 2);
  const get = (id) => db.prepare('SELECT * FROM revisions WHERE id = ?').get(id);
  for (const id of ['once', 'twice']) {
    const st = JSON.parse(get(id).state);
    assert.deepEqual(st.config, obj, id);
    assert.equal(get(id).state_hash, hashState(st), `${id}: the hash matches the new state`);
  }
  assert.equal(get('good').state, JSON.stringify(rows.good));
  assert.equal(get('plain').state, JSON.stringify(rows.plain), 'a plain string is left as it is');
  assert.equal(get('array').state, JSON.stringify(rows.array), 'a string of an array is left as it is');
  assert.equal(get('pl').state, JSON.stringify({ config: JSON.stringify(obj) }), 'only widget revisions');
  assert.equal(db.prepare("SELECT state_hash FROM submissions WHERE id = 's1'").get().state_hash, get('once').state_hash, 'the bound submission moves with it');
  assert.equal(db.prepare("SELECT state_hash FROM submissions WHERE id = 's2'").get().state_hash, 'some other hash', 'another hash is not touched');
  assert.equal(repairOverEncodedRevisionConfigs(db, hashState), 0, 'a second run changes nothing');
  db.close();
});

test('verify5-2: the migration ran on boot and is recorded', () => {
  assert.ok(sqlite.prepare("SELECT 1 FROM schema_migrations WHERE id = 'widget_config_double_encoding_revisions_v1'").get());
});

// ─── verify5-3 ───────────────────────────────────────────────────────────────────────────────

test('verify5-3: layout width and height are whole pixels from 16 to 16384', async () => {
  for (const [w, h, field] of [['wide', 1080, 'width'], [1920, -5, 'height'], [0.5, 1080, 'width'], [1920, 99999, 'height'], [{ a: 1 }, 1080, 'width'], [1920, [1], 'height']]) {
    const r = await api('POST', '/layouts', { name: 'geo', width: w, height: h });
    assert.equal(r.status, 400, `${JSON.stringify([w, h])}: ${r.text}`);
    assert.equal(r.json.field, field, r.text);
  }
  const ok = await api('POST', '/layouts', { name: 'geo', width: '1280', height: 720 });
  assert.equal(ok.status, 201, ok.text);
  assert.equal(ok.json.width, 1280, 'a string of digits is taken as the number');
  const dflt = await api('POST', '/layouts', { name: 'default' });
  assert.equal(dflt.status, 201, dflt.text);
  assert.deepEqual([dflt.json.width, dflt.json.height], [1920, 1080], 'absent keeps the default');
  for (const body of [{ width: { a: 1 } }, { height: -1 }, { width: 'wide' }]) {
    const r = await api('PUT', `/layouts/${ok.json.id}`, body);
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${r.text}`);
    assert.ok(['width', 'height'].includes(r.json.field), r.text);
  }
  const g = await api('GET', `/layouts/${ok.json.id}`);
  assert.deepEqual([g.json.width, g.json.height], [1280, 720], 'nothing was stored');
  assert.equal((await api('PUT', `/layouts/${ok.json.id}`, { width: 1920 })).status, 200);
});

test('verify5-3: names and the kiosk config refuse the wrong type, naming the field', async () => {
  const pl = (await api('POST', '/playlists', { name: 'P' })).json;
  const qr = (await api('POST', '/qr-links', { name: 'qr', target_url: 'https://example.com/' })).json;
  const kiosk = (await api('POST', '/kiosk', { name: 'k' })).json;
  const cases = [
    ['POST', '/qr-links', { name: { a: 1 }, target_url: 'https://example.com/' }, 'name'],
    ['PUT', `/qr-links/${qr.id}`, { name: { a: 1 } }, 'name'],
    ['POST', '/mixer/scenes', { name: { a: 1 }, playlist_id: pl.id }, 'name'],
    ['POST', '/data-sources', { name: ['x', 'y'], type: 'table', config: { columns: ['a'], rows: [] } }, 'name'],
    ['PUT', `/kiosk/${kiosk.id}`, { config: 12345 }, 'config'],
    ['PUT', `/kiosk/${kiosk.id}`, { config: [1] }, 'config'],
    ['PUT', `/kiosk/${kiosk.id}`, { name: { a: 1 } }, 'name'],
    ['POST', '/kiosk', { name: ['k'] }, 'name'],
    ['POST', '/layouts', { name: { a: 1 } }, 'name'],
  ];
  for (const [m, p, b, field] of cases) {
    const r = await api(m, p, b);
    assert.equal(r.status, 400, `${m} ${p} ${JSON.stringify(b)}: ${r.status} ${r.text}`);
    assert.equal(r.json.field, field, `${m} ${p}: ${r.text}`);
  }
  assert.equal((await api('GET', `/qr-links/${qr.id}`)).json.name, 'qr', 'nothing was stored');
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM mixer_scenes WHERE name = '[object Object]'").get().n, 0);
  // A number is still taken as text where a name goes (a store number).
  const n = await api('POST', '/qr-links', { name: 42, target_url: 'https://example.com/' });
  assert.equal(n.status, 201, n.text);
  assert.equal(n.json.name, '42');
});

test('verify5-3: the generic wrong-type 400 names the field when one body member is an object', async () => {
  const cases = [
    ['POST', '/groups', { name: { a: 1 } }, 'name'],
    ['PUT', `/devices/${dev}`, { name: { a: 1 } }, 'name'],
  ];
  for (const [m, p, b, field] of cases) {
    const r = await api(m, p, b);
    assert.equal(r.status, 400, `${m} ${p}: ${r.text}`);
    assert.equal(r.json.field, field, `${m} ${p}: ${r.text}`);
  }
  const { shapeErrorField } = require('../lib/api-errors');
  assert.equal(shapeErrorField({ body: { name: { a: 1 }, color: 'red' } }), 'name');
  assert.equal(shapeErrorField({ body: { name: { a: 1 }, zones: [] } }), null, 'two candidates: no guess');
  assert.equal(shapeErrorField({ body: {}, query: { q: ['a', 'b'] } }), 'q');
  assert.equal(shapeErrorField({ body: { name: 'x' } }), null);
});

// ─── verify5-4 ───────────────────────────────────────────────────────────────────────────────

const rowsSince = (since) => sqlite.prepare('SELECT action, status_code FROM activity_log WHERE id > ? ORDER BY id').all(since).map((r) => r.action);
const lastId = () => sqlite.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM activity_log').get().n;
// A request's row is written on the response's 'finish', a moment after the client has the response,
// so the row of the request BEFORE a step can land after a bare lastId() and read as part of the
// step (seen on CI's node:sqlite runners, at more than one step). Take the starting point only once
// the log has stopped moving.
async function settledId() {
  let id = lastId(), still = 0;
  for (let i = 0; i < 150 && still < 150; i++) {
    await new Promise((r) => setTimeout(r, 20));
    const n = lastId();
    if (n === id) still += 20; else { id = n; still = 0; }
  }
  return id;
}
// The request logger writes on 'finish', a moment after the reply.
const settle = () => new Promise((r) => setTimeout(r, 300));

test('verify5-4: one Activity row each for an emergency raise and end, a data source create, a playlist publish', async () => {
  let since = await settledId();
  let r = await api('POST', '/automation/emergency/raise', { headline: 'Fire drill', message: 'Use the stairs' });
  assert.equal(r.status, 200, r.text);
  await settle();
  assert.deepEqual(rowsSince(since), ['automation:emergency_raised']);

  since = await settledId();
  r = await api('POST', '/automation/emergency/end', {});
  assert.equal(r.status, 200, r.text);
  await settle();
  assert.deepEqual(rowsSince(since), ['automation:emergency_ended']);

  since = await settledId();
  r = await api('POST', '/data-sources', { name: 'Prices', type: 'table', config: { columns: ['a'], rows: [] } });
  assert.equal(r.status, 201, r.text);
  await settle();
  assert.deepEqual(rowsSince(since).filter((a) => !/^revision/.test(a)), ['data_source.create']);

  const beforeCreate = lastId();
  const pl = (await api('POST', '/playlists', { name: 'To publish' })).json;
  // The create's own row is written on the response's 'finish', a moment after the client has the
  // response: wait for it, or it lands after `since` and reads as part of the publish (seen on the
  // node:sqlite driver, where the write is slightly slower).
  for (let i = 0; i < 50 && rowsSince(beforeCreate).length === 0; i++) await new Promise((r) => setTimeout(r, 20));
  since = await settledId();
  r = await api('POST', `/playlists/${pl.id}/publish`, {});
  assert.equal(r.status, 200, r.text);
  await settle();
  assert.deepEqual(rowsSince(since), ['release:playlist']);

  // A refusal still leaves its request row (with the status): every write is audited.
  since = await settledId();
  r = await api('POST', '/data-sources', { name: 'x', type: 'nope', config: {} });
  assert.equal(r.status, 400);
  await settle();
  assert.deepEqual(rowsSince(since), ['POST /api/data-sources/']);
});

test('verify5-4: every named event the server writes has an Activity label in all locales', async () => {
  const root = path.join(__dirname, '..', '..');
  const FE = path.join(root, 'frontend', 'js');
  const { formatEvent } = await import(pathToFileURL(path.join(FE, 'components', 'activity-format.js')).href);
  const locales = fs.readdirSync(path.join(FE, 'i18n')).filter((f) => /^[a-z]{2}\.js$/.test(f)).map((f) => f.slice(0, 2));
  assert.equal(locales.length, require('../lib/account-prefs').LANGUAGES.length);
  const files = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', 'test', 'scripts'].includes(f.name)) continue;
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p);
    }
  };
  walk(path.join(root, 'server'));
  const patterns = [/logActivity\(\s*[^,]+,\s*'([^']+)'/g, /\baudit\(\s*'([^']+)'/g, /auditFromReq\(\s*[^,]+,\s*'([^']+)'/g];
  const actions = new Set();
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    for (const re of patterns) for (const m of s.matchAll(re)) if (!/^(POST|PUT|PATCH|DELETE|GET) /.test(m[1])) actions.add(m[1]);
  }
  assert.ok(actions.size > 150, `found the named events (${actions.size})`);
  for (const lang of locales) {
    const dict = (await import(pathToFileURL(path.join(FE, 'i18n', `${lang}.js`)).href)).default;
    // Every word of the phrase must come from the locale: a key the dictionary resolves becomes a
    // marker, so anything left over is an English fallback word.
    const mark = (k) => (typeof dict[k] === 'string' && dict[k].trim() ? '\u0001' : k);
    const raw = [...actions].filter((a) => formatEvent(a, mark).replace(/\u0001/g, '').trim() !== '');
    assert.deepEqual(raw, [], `${lang}: named events that would show raw words`);
  }
});
