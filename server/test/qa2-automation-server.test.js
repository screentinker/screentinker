'use strict';

/*
 * QA pass 2, automation: the regressions that need a real server (inbound hooks, triggers, API
 * tokens, Zapier).
 *
 *   automation-1   HEAD never runs a hook, with or without "allow GET"
 *   automation-2   an empty, `{}`, column-less or malformed body never touches a table
 *   automation-10  malformed JSON on an emergency hook says so
 *   automation-9   a switched-off trigger is not "fired"
 *   automation-5   a PUT with a bad assignment changes nothing
 *   automation-8   a trigger code equal to a screen's clear-all code is refused
 *   automation-6   bad token bodies are 400s, never 500s
 *   automation-4   Zapier events carry the event type in `event`
 *   automation-12  a Zapier subscription to a refused address is a 400 with the guard's reason
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, DATA_DIR, LOG, ADMIN, PLAYLIST, DEVICE;

const dbh = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
const q = (sql, ...a) => { const r = dbh(); try { return r.prepare(sql).all(...a); } finally { r.close(); } };
const q1 = (sql, ...a) => q(sql, ...a)[0];
const run = (sql, ...a) => { const r = dbh(); try { return r.prepare(sql).run(...a); } finally { r.close(); } };

async function api(p, opts = {}) {
  const r = await fetch(BASE + p, opts);
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status, body };
}
const J = (body, method = 'POST', token = ADMIN.token) => ({
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
/** A raw call to a hook address: the body exactly as given. */
const raw = (url, body, { method = 'POST', type = 'application/json' } = {}) => fetch(url, {
  method, headers: type ? { 'Content-Type': type } : {}, ...(body === undefined ? {} : { body }),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

async function mkHook(body) {
  const r = await api('/api/automation', J(body));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function mkTable(rows = [['Tea', '2.00'], ['Cake', '3.00']]) {
  const ds = await api('/api/data-sources', J({ name: `Menu ${crypto.randomUUID().slice(0, 4)}`, type: 'table', config: { columns: ['Item', 'Price'], rows } }));
  assert.equal(ds.status, 201, JSON.stringify(ds.body));
  return ds.body.id;
}
const rowsOf = (dsId) => JSON.parse(q1('SELECT config FROM data_sources WHERE id = ?', dsId).config).rows;

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qa2-automation-'));
  LOG = path.join(DATA_DIR, 'server.log');
  const logFd = fs.openSync(LOG, 'a');
  const env = { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', APP_URL: BASE };
  delete env.OUTBOUND_ALLOW_HOSTS; delete env.OUTBOUND_ALLOW_PRIVATE;
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  const reg = await api('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.test', password: 'Passw0rd123', name: 'Owner' }) });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  ADMIN = { token: reg.body.token, id: reg.body.user.id, ws: reg.body.current_workspace_id };
  PLAYLIST = (await api('/api/playlists', J({ name: 'Alarm loop' }))).body.id;
  run('UPDATE playlists SET published_snapshot = ? WHERE id = ?',
    JSON.stringify([{ content_id: 'seed', filename: 'Evac notice', filepath: 'uploads/evac.mp4' }]), PLAYLIST);
  DEVICE = crypto.randomUUID();
  run('INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, platform, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    DEVICE, ADMIN.id, ADMIN.ws, 'Lobby', crypto.randomUUID().slice(0, 6), 'android', 'offline');
});

after(() => { if (proc) proc.kill('SIGKILL'); if (process.env.KEEP) return; try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

/* ============================== automation-1 ============================== */

test('automation-1: HEAD never runs a hook, with GET off or on', async () => {
  const ds = await mkTable();
  const before = rowsOf(ds);
  const off = await mkHook({ name: 'Menu replace', kind: 'data', config: { data_source_id: ds, mode: 'replace' } });
  const on = await mkHook({ name: 'Menu replace GET', kind: 'data', allow_get: true, config: { data_source_id: ds, mode: 'replace', allow_get: true } });
  for (const h of [off, on]) {
    const r = await fetch(h.url, { method: 'HEAD' });
    assert.equal(r.status, 404, `HEAD ${h.name}`);
    assert.deepEqual(rowsOf(ds), before, `HEAD on ${h.name} left the table alone`);
    assert.equal(q('SELECT * FROM automation_hook_calls WHERE hook_id = ?', h.id).length, 0, 'and recorded no call');
  }
  // GET is still refused when off.
  assert.equal((await fetch(off.url)).status, 404);
  // A wrong secret answers HEAD the same way.
  assert.equal((await fetch(off.url.replace(/[^/]+$/, 'x'.repeat(43)), { method: 'HEAD' })).status, 404);
});

/* ============================== automation-2 ============================== */

test('automation-2: an empty, {}, column-less or malformed body never touches a table', async () => {
  const ds = await mkTable();
  const before = rowsOf(ds);
  const replace = await mkHook({ name: 'Replace', kind: 'data', config: { data_source_id: ds, mode: 'replace' } });
  const append = await mkHook({ name: 'Append', kind: 'data', config: { data_source_id: ds, mode: 'append' } });
  for (const h of [replace, append]) {
    const cases = [
      ['truncated JSON', '[{"Item":"Mocha"', 'application/json', /not valid JSON/],
      ['empty, JSON type', '', 'application/json', /empty/],
      ['empty, no type', undefined, null, /empty/],
      ['{}', '{}', 'application/json', /No rows/],
      ['no column named', '{"foo":"bar"}', 'application/json', /No rows/],
      ['rows naming no column', '[{"foo":"bar"}]', 'application/json', /No row in the body has a value/],
    ];
    for (const [what, body, type, re] of cases) {
      const r = await raw(h.url, body, { type });
      assert.equal(r.status, 400, `${h.name}: ${what} -> ${JSON.stringify(r.body)}`);
      assert.match(r.body.result, re, `${h.name}: ${what}`);
      assert.deepEqual(rowsOf(ds), before, `${h.name}: ${what} left the table alone`);
    }
  }
  // An object that names a column is still one row, and a real list still replaces.
  assert.equal((await raw(append.url, '{"item":"Latte","price":"3.50"}')).status, 200);
  assert.deepEqual(rowsOf(ds), [...before, ['Latte', '3.50']]);
  // The body parser is skipped whatever the case of the path, so the raw body reaches the hook.
  const upper = replace.url.replace('/api/hooks/in/', '/API/Hooks/In/');
  const r = await raw(upper, '[{"Item":"Mocha","Price":"4.00"}]');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(rowsOf(ds), [['Mocha', '4.00']]);
});

/* ============================== automation-10 ============================== */

test('automation-10: malformed JSON on an emergency hook is "not valid JSON"', async () => {
  const h = await mkHook({ name: 'Fire panel', kind: 'emergency', config: { scopes: [{ scope_kind: 'workspace' }] } });
  const r = await raw(h.url, '{"headline": "Fire"');
  assert.equal(r.status, 400);
  assert.equal(r.body.result, 'The body is not valid JSON.');
  // An empty POST to a clear hook still clears (it needs no body).
  const clear = await mkHook({ name: 'Panel clear', kind: 'emergency', config: { op: 'clear', scopes: [{ scope_kind: 'workspace' }] } });
  assert.equal((await raw(clear.url, '')).status, 200);
});

/* ============================== automation-5, 8, 9 ============================== */

let _n = 0;
const trig = (over = {}) => ({ name: 'Orig', match_token: `GO${++_n}`, clear_token: `STOP${_n}`, mode: 'until_cleared', target_kind: 'playlist',
  target_ref: PLAYLIST, assignments: [{ target_type: 'device', target_id: DEVICE }], ...over });

test('automation-5: a PUT with a bad assignment answers 400 and changes nothing', async () => {
  const c = await api('/api/triggers', J(trig()));
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const id = c.body.id;
  const before = q1('SELECT * FROM triggers WHERE id = ?', id);
  const beforeA = q('SELECT * FROM trigger_assignments WHERE trigger_id = ?', id);
  const bad = await api(`/api/triggers/${id}`, J(trig({ name: 'Changed', match_token: 'CHANGED', assignments: [{ target_type: 'group', target_id: 'nope' }] }), 'PUT'));
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /group nope not found/);
  assert.deepEqual(q1('SELECT * FROM triggers WHERE id = ?', id), before, 'the trigger is unchanged');
  assert.deepEqual(q('SELECT * FROM trigger_assignments WHERE trigger_id = ?', id), beforeA, 'and so are its assignments');
  // A bad assignment on create leaves no trigger behind.
  const n = q1('SELECT COUNT(*) AS n FROM triggers').n;
  assert.equal((await api('/api/triggers', J(trig({ assignments: [{ target_type: 'device', target_id: 'nope' }] })))).status, 400);
  assert.equal(q1('SELECT COUNT(*) AS n FROM triggers').n, n);
  // A good PUT still saves both.
  const ok = await api(`/api/triggers/${id}`, J(trig({ name: 'Changed', match_token: 'CHANGED', clear_token: 'CHANGED_CLR', assignments: [] }), 'PUT'));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(q1('SELECT name FROM triggers WHERE id = ?', id).name, 'Changed');
  assert.equal(q('SELECT * FROM trigger_assignments WHERE trigger_id = ?', id).length, 0);
});

test('automation-8: a trigger code equal to a screen\'s clear-all code is refused, both ways', async () => {
  const cfg = await api(`/api/devices/${DEVICE}/trigger-config`, J({ clear_all_token: 'RESET' }));
  assert.equal(cfg.status, 200, JSON.stringify(cfg.body));
  for (const over of [{ match_token: 'RESET' }, { clear_token: 'RESET' }]) {
    const r = await api('/api/triggers', J(trig({ name: 'Shadow', ...over })));
    assert.equal(r.status, 400, JSON.stringify(over));
    assert.match(r.body.error, /clear-all code of the screen "Lobby"/);
  }
  const t = await api('/api/triggers', J(trig()));
  assert.equal(t.status, 200);
  assert.equal((await api(`/api/triggers/${t.body.id}`, J(trig({ match_token: 'RESET' }), 'PUT'))).status, 400);
  // The other way round was already refused.
  assert.equal((await api(`/api/devices/${DEVICE}/trigger-config`, J({ clear_all_token: t.body.match_token }))).status, 400);
});

test('automation-9: a switched-off trigger answers 409, from a hook and from Zapier', async () => {
  const c = await api('/api/triggers', J(trig({ name: 'Doorbell' })));
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const h = await mkHook({ name: 'Ring', kind: 'trigger', config: { trigger_id: c.body.id } });
  assert.equal((await raw(h.url, '{}')).status, 200, 'fires while on');
  assert.equal((await api(`/api/triggers/${c.body.id}`, J(trig({ name: 'Doorbell', match_token: c.body.match_token, clear_token: c.body.clear_token, enabled: false }), 'PUT'))).status, 200);
  assert.equal(q1('SELECT enabled FROM triggers WHERE id = ?', c.body.id).enabled, 0);
  const r = await raw(h.url, '{}');
  assert.equal(r.status, 409);
  assert.equal(r.body.result, 'That trigger is switched off.');
  const full = (await api('/api/tokens', J({ name: 'zap-full-9', scope: 'full' }))).body.token;
  const z = await api('/api/zapier/actions/trigger', J({ trigger_id: c.body.id }, 'POST', full));
  assert.equal(z.status, 409, JSON.stringify(z.body));
  assert.match(z.body.error, /switched off/);
});

/* ============================== automation-6 ============================== */

test('automation-6: bad token bodies are 400 with the field named, never 500', async () => {
  const cases = [
    [{ name: 'dup', scope: 'agency', target_playlist_ids: [PLAYLIST, PLAYLIST] }, 201],
    [{ name: 'obj', scope: 'agency', target_playlist_ids: [{ a: 1 }] }, 400, /target_playlist_ids/],
    [{ name: 'num', scope: 'agency', target_playlist_ids: [5] }, 400, /target_playlist_ids/],
    [{ name: 5, scope: 'read' }, 400, /name/],
    [{ name: { x: 1 }, scope: 'read' }, 400, /name/],
    [{ name: 'folder', scope: 'agency', target_playlist_ids: [PLAYLIST], upload_folder_id: { x: 1 } }, 400, /upload_folder_id/],
  ];
  let agency = null;
  for (const [body, status, re] of cases) {
    const r = await api('/api/tokens', J(body));
    assert.equal(r.status, status, `${JSON.stringify(body)} -> ${JSON.stringify(r.body)}`);
    if (re) assert.match(r.body.error, re);
    if (status === 201) { agency = r.body; assert.deepEqual(r.body.target_playlist_ids, [PLAYLIST], 'a repeated id is kept once'); }
  }
  for (const [body, status, re] of [
    [{ target_playlist_ids: [{ x: 1 }] }, 400, /target_playlist_ids/],
    [{ target_playlist_ids: [PLAYLIST, PLAYLIST] }, 200],
  ]) {
    const r = await api(`/api/tokens/${agency.id}/targets`, J(body, 'PUT'));
    assert.equal(r.status, status, JSON.stringify(r.body));
    if (re) assert.match(r.body.error, re);
  }
  const f = await api(`/api/tokens/${agency.id}/upload-folder`, J({ upload_folder_id: ['x'] }, 'PUT'));
  assert.equal(f.status, 400);
  assert.match(f.body.error, /upload_folder_id/);
});

/* ============================== automation-4 + automation-12 ============================== */

test('automation-4: Zapier emergency events say emergency_raised / emergency_cleared in `event`', async () => {
  const full = (await api('/api/tokens', J({ name: 'zap-full-4', scope: 'full' }))).body.token;
  assert.match((await api('/api/zapier/actions/emergency', J({ headline: 'Fire', alert_id: 'a1', event: 'Fire alarm' }, 'POST', full))).body.result, /raised 1/);
  assert.match((await api('/api/zapier/actions/emergency', J({ op: 'clear', alert_id: 'a1' }, 'POST', full))).body.result, /cleared 1/);
  for (const type of ['emergency_raised', 'emergency_cleared']) {
    const list = (await api(`/api/zapier/events?event=${type}&sample=0`, J(undefined, 'GET', full))).body;
    assert.ok(list.length >= 1, type);
    assert.equal(list[0].event, type);
    assert.equal(list[0].alert_event, 'Fire alarm');
    assert.equal(list[0].alert_id, 'a1');
  }
});

test('automation-12: a Zapier subscription to a loopback, private or metadata address is a 400', async () => {
  const write = (await api('/api/tokens', J({ name: 'zap-write-12', scope: 'write' }))).body.token;
  for (const url of ['https://169.254.169.254/latest', 'https://127.0.0.1:8443/x', 'https://[::1]/x', 'https://10.0.0.5/x', 'https://localhost/x']) {
    const r = await api('/api/zapier/subscriptions', J({ event: 'emergency_raised', target_url: url }, 'POST', write));
    assert.equal(r.status, 400, `${url} -> ${JSON.stringify(r.body)}`);
    assert.match(r.body.error, /not allowed \(blocked-ip:/, url);
    assert.match(r.body.error, /OUTBOUND_ALLOW_HOSTS/, 'self-hosted: says how to allow it');
  }
  assert.equal(q1('SELECT COUNT(*) AS n FROM automation_subscriptions').n, 0);
});
