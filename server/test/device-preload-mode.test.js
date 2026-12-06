'use strict';

/*
 * "Preload the next item" (lib/preload-mode.js, docs/player-preload.md): a per-display setting with
 * the stages off / images / all, and NULL for "Standard", the player's behaviour from before the
 * setting existed.
 *
 * The rule this file guards: an existing configuration never changes. The migration fills nothing
 * in, a screen left on Standard gets a byte-identical payload, a save that does not name the field
 * leaves it alone, and an unknown value is refused instead of being stored as "off".
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-preload-' + crypto.randomBytes(4).toString('hex'));
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const { PRELOAD_MODES, parsePreloadMode } = require('../lib/preload-mode');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const DEV = 'dev-preload';
let build;

before(() => {
  setupDeviceSocket(new Server(http.createServer()));
  build = setupDeviceSocket.buildPlaylistPayloadUnchecked;
  db.prepare("INSERT INTO users (id, email, name, role) VALUES ('u', 'u@x.test', 'u', 'user')").run();
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('o', 'O', 'u')").run();
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('w', 'o', 'W')").run();
  db.prepare("INSERT INTO devices (id, user_id, workspace_id, name, pairing_code) VALUES (?, 'u', 'w', 'lobby', 'pc-preload')").run(DEV);
});
after(() => { try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

const modeOf = () => db.prepare('SELECT preload_mode FROM devices WHERE id = ?').get(DEV).preload_mode;
const setMode = (v) => db.prepare('UPDATE devices SET preload_mode = ? WHERE id = ?').run(v, DEV);

test('parsePreloadMode: the three stages, Standard for empty, undefined (refuse) for anything else', () => {
  assert.deepEqual([...PRELOAD_MODES], ['off', 'images', 'all']);
  for (const m of PRELOAD_MODES) assert.equal(parsePreloadMode(m), m);
  for (const v of [null, undefined, '']) assert.equal(parsePreloadMode(v), null);
  for (const v of ['OFF', 'video', 'true', 1, 0, true, false, {}, ['all']]) assert.equal(parsePreloadMode(v), undefined, JSON.stringify(v));
});

test('the migration adds the column and fills nothing in: every existing screen is on Standard', () => {
  const col = db.prepare('PRAGMA table_info(devices)').all().find((c) => c.name === 'preload_mode');
  assert.ok(col, 'devices.preload_mode exists');
  assert.equal(col.dflt_value, null, 'no default: NULL is Standard');
  assert.equal(col.notnull, 0);
  assert.equal(modeOf(), null);
  const src = read('db', 'database.js');
  const step = src.match(/migrationStep\('preload next item per display', \(\) => \{([\s\S]*?)\n\}\);/);
  assert.ok(step, 'the migration step is there');
  assert.ok(!/UPDATE\s+devices/i.test(step[1]), 'and it never writes a value into existing rows');
});

test('a screen on Standard gets the previous release\'s payload: no preload_mode key at all', () => {
  setMode(null);
  const p = build(DEV);
  assert.ok(p, 'payload built');
  assert.ok(!Object.prototype.hasOwnProperty.call(p, 'preload_mode'));
});

test('a chosen stage travels top-level in the payload', () => {
  for (const m of PRELOAD_MODES) {
    setMode(m);
    assert.equal(build(DEV).preload_mode, m);
  }
  setMode(null);
});

test('a value in the database that is not a stage is sent as Standard, never as something else', () => {
  setMode('bogus');
  assert.ok(!Object.prototype.hasOwnProperty.call(build(DEV), 'preload_mode'));
  setMode(null);
});

test('offline schedule states do not carry it, so a replay cannot be read as a change', () => {
  const ds = read('ws', 'deviceSocket.js');
  const allowed = ds.match(/function offlineStatePayload\(payload\) \{\s*const allowed = \[([^\]]*)\]/);
  assert.ok(allowed, 'offlineStatePayload found');
  assert.ok(!/preload_mode/.test(allowed[1]));
});

test('the route: refuses an unknown value, takes null and \'\' as Standard, and pushes a change at once', () => {
  const src = read('routes', 'devices.js');
  assert.match(src, /native_video,[^}]*\bpreload_mode \} = req\.body;/);
  assert.match(src, /if \(preload_mode !== undefined\) \{\s*const mode = require\('\.\.\/lib\/preload-mode'\)\.parsePreloadMode\(preload_mode\);\s*if \(mode === undefined\) return res\.status\(400\)/);
  const fields = src.match(/const payloadFields = \[([^\]]*)\]/);
  assert.ok(fields && /\bpreload_mode\b/.test(fields[1]), 'a change triggers a payload push, like orientation');
});

test('copying settings to another screen carries it as it is, Standard included', () => {
  assert.match(read('lib', 'device-config-copy.js'), /\bpreload_mode: 'preload'/);
});

test('it is configuration, not a secret: replicated like the other display settings', () => {
  const { BLOCKLIST } = require('../lib/mesh/replication');
  assert.ok(!(BLOCKLIST.devices || []).includes('preload_mode'));
});

/*
 * The same through the real route, on a server of its own: what the dashboard and API clients see.
 */
test('PUT /api/devices/:id: sets each stage, null and \'\' go back to Standard, junk is a 400 that changes nothing, other saves leave it alone', async (t) => {
  const { spawn } = require('node:child_process');
  const { freePort } = require('./helpers/free-port');
  const Database = require('better-sqlite3');
  const dataDir = path.join(os.tmpdir(), 'st-preload-api-' + crypto.randomBytes(4).toString('hex'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['server.js'], {
    cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test' }, stdio: 'ignore',
  });
  let sdb;
  t.after(() => {
    try { sdb && sdb.close(); } catch { /* */ }
    try { proc.kill('SIGKILL'); } catch { /* */ }
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* */ }
  });
  let up = false;
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/api/status')).ok) { up = true; break; } } catch { /* */ } await new Promise((r) => setTimeout(r, 250)); }
  assert.ok(up, 'server booted');
  sdb = new Database(path.join(dataDir, 'db', 'remote_display.db'));
  const email = 'pl' + crypto.randomBytes(4).toString('hex') + '@x.local';
  const jwt = (await (await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Passw0rd123' }) })).json()).token;
  const ws = sdb.prepare('SELECT id FROM workspaces LIMIT 1').get();
  const id = crypto.randomUUID();
  sdb.prepare("INSERT INTO devices (id, name, workspace_id, status) VALUES (?, 'lobby', ?, 'online')").run(id, ws.id);
  const put = (o) => fetch(base + '/api/devices/' + id, { method: 'PUT', headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
  const stored = () => sdb.prepare('SELECT preload_mode FROM devices WHERE id = ?').get(id).preload_mode;

  assert.equal(stored(), null, 'a new screen starts on Standard');
  for (const m of PRELOAD_MODES) {
    const r = await put({ preload_mode: m });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).preload_mode, m, 'echoed back so the dashboard shows what was saved');
    assert.equal(stored(), m);
  }
  for (const junk of ['video', 'OFF', 1, true]) {
    const r = await put({ preload_mode: junk, name: 'not saved' });
    assert.equal(r.status, 400, JSON.stringify(junk));
    assert.equal(stored(), 'all', 'a refused value leaves the stored one alone');
  }
  assert.equal(sdb.prepare('SELECT name FROM devices WHERE id = ?').get(id).name, 'lobby', 'and nothing else in that save was written');
  await put({ name: 'renamed' });
  assert.equal(stored(), 'all', 'a save that does not name the field leaves it alone');
  assert.equal((await put({ preload_mode: null })).status, 200);
  assert.equal(stored(), null, 'null is Standard');
  await put({ preload_mode: 'off' });
  await put({ preload_mode: '' });
  assert.equal(stored(), null, "'' is Standard too");

  // What the player reported doing is what the screen does, whatever was chosen. The players send it
  // only when it changes, so a save must keep it: a low-memory screen moved to a new stage still
  // reports 'off' and never sends it again.
  const effective = () => sdb.prepare('SELECT preload_effective FROM devices WHERE id = ?').get(id).preload_effective;
  await put({ preload_mode: 'all' });
  sdb.prepare("UPDATE devices SET preload_effective = 'off' WHERE id = ?").run(id);
  await put({ preload_mode: 'all', name: 'same stage' });
  assert.equal(effective(), 'off', 'saving the same stage keeps the report');
  await put({ name: 'no stage named' });
  assert.equal(effective(), 'off', 'and so does a save that does not name it');
  await put({ preload_mode: 'images' });
  assert.equal(effective(), 'off', 'and so does a new stage: the player will not report an unchanged value again');
  await put({ preload_mode: null });
  assert.equal(effective(), 'off', 'and Standard');
});

test('device_info.preload_effective is stored as one of the stages, anything else (or absent) as NULL', () => {
  const apply = setupDeviceSocket.__applyDeviceInfo;
  assert.equal(typeof apply, 'function', 'deviceSocket exports it for tests');
  const eff = () => db.prepare('SELECT preload_effective FROM devices WHERE id = ?').get(DEV).preload_effective;
  for (const m of PRELOAD_MODES) { apply(DEV, { preload_effective: m }); assert.equal(eff(), m); }
  for (const v of [undefined, null, '', 'video', 1, true]) {
    apply(DEV, { preload_effective: 'all' });
    apply(DEV, v === undefined ? {} : { preload_effective: v });
    assert.equal(eff(), null, JSON.stringify(v));
  }
});

test('the dashboard: a select on Android, web-player and native players, Standard named per player, sent only when shown', () => {
  const view = read('..', 'frontend', 'js', 'views', 'device-detail.js');
  assert.match(view, /function preloadSupported\(device\) \{\s*return isAndroidDevice\(device\) \|\| runsWebPlayer\(device\) \|\| isNativeDevice\(device\);/);
  assert.match(view, /function runsWebPlayer\(device\) \{\s*if \(!device\) return false;\s*return isWebDevice\(device\) \|\| isBrightSignDevice\(device\) \|\| String\(device\.platform \|\| ''\)\.toLowerCase\(\)\.includes\('vega'\);/,
    'BrightSign and Vega run the web player too, so they get the select and the web Standard');
  assert.match(view, /\(isAndroidDevice\(device\) \|\| isNativeDevice\(device\)\) \? 'off' : runsWebPlayer\(device\) \? 'images'/,
    'Standard reads "Off" where that is what the player always did');
  assert.match(view, /function preloadEffectiveNote\(device\)/, 'and a note when the screen reports doing less');
  assert.match(view, /\$\{preloadSupported\(device\) \? `[\s\S]{0,200}id="preloadModeSelect"/);
  assert.match(view, /<option value="" \$\{PRELOAD_STAGES\.includes\(device\.preload_mode\) \? '' : 'selected'\}>\$\{esc\(preloadStandardLabel\(device\)\)\}<\/option>/,
    'Standard is selected for every screen without a stage');
  assert.match(view, /document\.getElementById\('preloadModeSelect'\)\s*\?\s*\{ preload_mode: document\.getElementById\('preloadModeSelect'\)\.value \|\| null \}/,
    'only sent when the select rendered, and Standard goes as null');
  // A screen that never reported its player gets the plain "as before", never a guess.
  assert.match(view, /const known = !!\(device && \(device\.platform \|\| device\.client_type\)\);/);
});

test('every string is translatable: en has all keys (other languages fall back), no literal text in the markup', () => {
  const keys = ['label', 'standard', 'standard_is', 'off', 'images', 'all', 'hint', 'effective'].map((k) => `device.preload.${k}`).concat('config_copy.field.preload_mode');
  const en = read('..', 'frontend', 'js', 'i18n', 'en.js');
  for (const k of keys) assert.match(en, new RegExp(`'${k.replace(/\./g, '\.')}':`), `en: ${k}`);
  assert.match(en, /'device\.preload\.standard_is': "[^"]*\{mode\}[^"]*"/, 'the mode is a placeholder, so word order stays the translator\'s');
  assert.match(en, /'device\.preload\.effective': "[^"]*\{mode\}[^"]*"/);
  const dialog = read('..', 'frontend', 'js', 'components', 'device-config-copy-dialog.js');
  assert.match(dialog, /if \(kind === 'preload'\) return esc\(t\(/, 'the copy preview shows the stage translated, not "images"');
  assert.match(read('lib', 'device-config-copy.js'), /\bpreload_mode: 'preload'/);
});
