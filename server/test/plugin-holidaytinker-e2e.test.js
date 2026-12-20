'use strict';

/*
 * HolidayTinker (plugins/holidaytinker) against REAL boots of server.js:
 *   - plugins OFF: nothing of it exists (P1).
 *   - plugins ON with holidaytinker enabled: the dashboard page, roles, workspace isolation (404),
 *     the LAN fence on the kiosk door, display versus participation codes, the guest message flow
 *     through moderation, a widget rendered by core's own render route, photos (re-encoded, served
 *     only when approved), persistence across a restart, and cleanup when a workspace is deleted.
 *
 * The test client connects from 127.0.0.1. The plugin's default networks are `private`, which does
 * not include loopback, so "outside the fence" is the default and the setting names loopback to
 * let the client in.
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Database } = require('../db/sqlite-driver');
const { freePort } = require('./helpers/free-port');

const ROOT = path.join(__dirname, '..');
const PLUGINS = path.join(ROOT, '..', 'plugins');
const HT = '/api/plugins/holidaytinker';
const KIOSK = '/api/plugin-kiosk/holidaytinker';

const procs = [];
const dirs = [];
after(() => {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* */ } }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
});

async function bootServer(dataDir, extraEnv) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const logFd = fs.openSync(path.join(dataDir, 'boot.log'), 'a');
  const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-holidaytinker', ...extraEnv };
  for (const k of ['VIEW_TRUSTED_PROXIES', 'LAN_FENCE', 'LAN_FENCE_SCOPES', 'PLUGIN_DATA_DIR']) if (!(k in extraEnv)) delete env[k];
  if (!extraEnv.PLUGINS_ENABLED) delete env.PLUGINS_ENABLED;
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd] });
  procs.push(proc);
  for (let i = 0; i < 160; i++) {
    try { if ((await fetch(base + '/api/status')).ok) return { proc, base }; } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not boot: ' + fs.readFileSync(path.join(dataDir, 'boot.log'), 'utf8').slice(-2000));
}
async function stop(proc) {
  await new Promise((r) => { proc.once('exit', r); proc.kill('SIGTERM'); setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* */ } }, 5000); });
}

function client(base) {
  const U = {};
  async function call(who, method, p, body, headers = {}) {
    const h = {};
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (who) { h.Authorization = `Bearer ${U[who].token}`; h['X-Workspace-Id'] = U[who].ws; }
    Object.assign(h, headers);
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const buf = Buffer.from(await r.arrayBuffer());
    let json; try { json = JSON.parse(buf.toString('utf8')); } catch { json = buf.toString('utf8'); }
    return { status: r.status, body: json, raw: buf, type: r.headers.get('content-type') || '' };
  }
  async function register(name) {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${name}-${crypto.randomBytes(4).toString('hex')}@holiday.test`, password: 'Passw0rd123!x', name }) });
    const b = await r.json();
    assert.equal(r.status, 201, JSON.stringify(b));
    U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id };
    return U[name];
  }
  return { U, call, register };
}
const key = (code) => ({ 'X-HolidayTinker-Key': code });
const SID = 'g_e2eGuestSession0000001';

/* ------------------------------------------------------------------ P1 */

test('plugins off: no dashboard API, no kiosk door, no pages, no storage (P1)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ht-off-'));
  dirs.push(dataDir);
  const { proc, base } = await bootServer(dataDir, {});
  const c = client(base);
  await c.register('off');
  assert.equal((await c.call('off', 'GET', HT + '/state')).status, 404);
  assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key('htd_' + 'a'.repeat(32) + '_' + 'b'.repeat(24)))).status, 404);
  assert.notEqual((await fetch(base + '/plugins/holidaytinker/join.html')).status, 200);
  await stop(proc);
  const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
  db.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('holidaytinker', 1, strftime('%s','now'))").run();
  db.close();
  const again = await bootServer(dataDir, {});
  const c2 = client(again.base);
  await c2.register('off2');
  assert.equal((await c2.call('off2', 'GET', HT + '/state')).status, 404, 'enabled in the database but PLUGINS_ENABLED unset');
  assert.equal(fs.existsSync(path.join(dataDir, 'plugin-data', 'holidaytinker')), false);
  await stop(again.proc);
});

/* ------------------------------------------------------------------ plugins on */

describe('holidaytinker enabled', () => {
  let dataDir; let srv; let c; let exp;
  const env = () => ({ PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins'), HOLIDAYTINKER_SWEEP_MS: '400' });
  const setSetting = (obj) => {
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    try { db.prepare("UPDATE plugin_state SET settings = ? WHERE id = 'holidaytinker'").run(JSON.stringify(obj)); } finally { db.close(); }
  };

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ht-on-'));
    dirs.push(dataDir);
    let s = await bootServer(dataDir, env());
    await stop(s.proc);
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('holidaytinker', 1, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = 1").run();
    db.close();
    s = await bootServer(dataDir, env());
    srv = s;
    c = client(s.base);
    await c.register('alice');
    await c.register('bob');
    await c.register('vera');
    const db2 = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db2.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(c.U.alice.ws, c.U.vera.id);
    db2.close();
    c.U.veraInA = { token: c.U.vera.token, ws: c.U.alice.ws };
  });
  after(async () => { if (srv) await stop(srv.proc); });

  test('it loaded: one dashboard page, the static pages, sessions required', async () => {
    const r = await c.call('alice', 'GET', '/api/plugin-pages');
    assert.equal(r.status, 200);
    assert.equal(r.body.pages.filter((p) => p.plugin_id === 'holidaytinker').length, 1, JSON.stringify(r.body));
    for (const f of ['admin.html', 'join.html', 'join.js', 'admin.js']) assert.equal((await fetch(srv.base + '/plugins/holidaytinker/' + f)).status, 200, f);
    assert.equal((await c.call(null, 'GET', HT + '/state')).status, 401);
  });

  test('first-run setup creates a private-by-default experience', async () => {
    const r = await c.call('alice', 'POST', HT + '/setup', { name: 'Christmas 2026', household: 'The Test Family', timezone: 'America/Chicago', theme: 'cozy', base_url: srv.base });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    exp = r.body.state.experiences[0];
    assert.equal(r.body.state.settings.setup_done, true);
    assert.equal(exp.theme, 'cozy');
    assert.equal(exp.guests.enabled, false);
    assert.equal(exp.personalization.enabled, false);
    assert.match(exp.display_code, /^htd_/);
    assert.match(exp.join_url, /\/plugins\/holidaytinker\/join\.html#htp_/);
  });

  test('roles: a viewer reads, cannot change, sees no codes', async () => {
    const r = await c.call('veraInA', 'GET', HT + '/state');
    assert.equal(r.status, 200);
    assert.equal(r.body.experiences[0].display_code, undefined);
    for (const [m, p, b] of [['PATCH', `/experiences/${exp.id}`, { name: 'x' }], ['POST', '/experiences', {}], ['POST', `/experiences/${exp.id}/override`, { scene: 'tree' }],
      ['POST', '/moderation', { action: 'approve', ids: [exp.id] }], ['DELETE', '/data'], ['GET', '/export']]) {
      assert.equal((await c.call('veraInA', m, HT + p, b)).status, 403, `${m} ${p}`);
    }
  });

  test('another workspace gets 404 for this experience, never 403', async () => {
    for (const [m, p, b] of [['PATCH', `/experiences/${exp.id}`, { name: 'stolen' }], ['DELETE', `/experiences/${exp.id}`], ['POST', `/experiences/${exp.id}/preview`, {}], ['GET', `/experiences/${exp.id}/export`]]) {
      assert.equal((await c.call('bob', m, HT + p, b)).status, 404, `${m} ${p}`);
    }
    assert.equal((await c.call('bob', 'GET', HT + '/state')).body.experiences.length, 0);
  });

  test('the kiosk door is fenced: outside the trusted networks every code gets the same 403', async () => {
    for (const k of [exp.display_code, 'htd_' + 'a'.repeat(32) + '_' + 'b'.repeat(24), '']) {
      const r = await c.call(null, 'GET', KIOSK + '/display', undefined, key(k));
      assert.equal(r.status, 403, k);
      assert.equal(r.body.code, 'network_not_allowed');
    }
    setSetting({ kiosk_networks: 'loopback' });
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code))).status, 200);
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key('htd_' + 'a'.repeat(32) + '_' + 'b'.repeat(24)))).status, 401);
  });

  test('display codes reach screen routes only; participation codes phone routes only', async () => {
    assert.equal((await c.call(null, 'GET', KIOSK + '/join', undefined, key(exp.display_code))).status, 403);
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.join_code))).status, 403);
    const d = await c.call(null, 'GET', `${KIOSK}/display?k=${encodeURIComponent(exp.display_code)}`);
    assert.equal(d.status, 200);
    assert.equal(d.body.exp.name, 'Christmas 2026');
    assert.equal(d.body.offset_min === -360 || d.body.offset_min === -300, true);
  });

  test('guests: off by default, then the whole message journey through moderation', async () => {
    const send = (b) => c.call(null, 'POST', KIOSK + '/join/message', { sid: SID, consent: true, ...b }, key(exp.join_code));
    assert.equal((await send({ text: 'too early' })).status, 403, 'guest participation is off');
    assert.equal((await c.call('alice', 'PATCH', `${HT}/experiences/${exp.id}`, { guests: { enabled: true } })).status, 200);
    assert.equal((await send({ text: 'no consent', consent: false })).status, 400);
    assert.equal((await send({ text: 'x'.repeat(281) })).status, 400);
    assert.equal((await c.call(null, 'POST', KIOSK + '/join/message', 'x'.repeat(20000), { ...key(exp.join_code), 'Content-Type': 'application/json' })).status, 413, 'the 16 KiB door limit');
    const r = await send({ text: 'Merry Christmas from Bram <img src=x onerror=alert(1)>', nick: 'Bram', show_name: true });   // named only by explicit choice
    assert.equal(r.status, 201);
    let d = await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code));
    assert.equal(d.body.messages.length, 0, 'pending never reaches a screen');
    const st = await c.call('alice', 'GET', HT + '/state');
    const m = st.body.messages.find((x) => x.status === 'pending');
    assert.equal((await c.call('bob', 'POST', HT + '/moderation', { action: 'approve', ids: [m.id] })).status, 404, 'cross-workspace moderation');
    assert.equal((await c.call('alice', 'POST', HT + '/moderation', { action: 'approve', ids: [m.id] })).status, 200);
    d = await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code));
    assert.equal(d.body.messages[0].text, 'Merry Christmas from Bram <img src=x onerror=alert(1)>', 'stored as text; screens draw it with textContent');
    assert.equal(d.body.messages[0].nick, 'Bram');
    await c.call('alice', 'POST', HT + '/moderation', { action: 'hide', ids: [m.id] });
    d = await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code));
    assert.equal(d.body.messages.length, 0, 'hidden is gone at the next poll');
  });

  test('a widget renders through core\'s render route, follows the code, and never bakes guest text', async () => {
    const w = await c.call('alice', 'POST', '/api/widgets', { widget_type: 'holidaytinker-countdown', name: 'Countdown', config: { display_code: exp.display_code } });
    assert.equal(w.status, 201, JSON.stringify(w.body));
    const id = w.body.id || (w.body.widget && w.body.widget.id);
    const r = await fetch(`${srv.base}/api/widgets/${id}/render`);
    const html = await r.text();
    assert.equal(r.status, 200);
    assert.match(html, /var HT_CFG=/);
    assert.ok(!html.includes('Merry Christmas from Bram'));
    assert.ok(!html.includes(exp.join_code));
    // Bob pasting Alice's display code into his own widget gets the quiet "not configured" page.
    const wb = await c.call('bob', 'POST', '/api/widgets', { widget_type: 'holidaytinker-countdown', name: 'Stolen', config: { display_code: exp.display_code } });
    const idb = wb.body.id || (wb.body.widget && wb.body.widget.id);
    const hb = await (await fetch(`${srv.base}/api/widgets/${idb}/render`)).text();
    assert.doesNotMatch(hb, /var HT_CFG=/);
  });

  test('rotation revokes: a rotated display code is refused by the door', async () => {
    const old = exp.display_code;
    const r = await c.call('alice', 'POST', `${HT}/experiences/${exp.id}/rotate`, { which: 'display' });
    exp = r.body.experiences[0];
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key(old))).status, 401);
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code))).status, 200);
  });

  test('photos: uploaded by an editor, re-encoded, served to screens only while approved', async () => {
    const { Jimp } = require('jimp');
    const img = new Jimp({ width: 640, height: 480, color: 0x8c1c2bff });
    const data = 'data:image/png;base64,' + (await img.getBuffer('image/png')).toString('base64');
    assert.equal((await c.call('alice', 'POST', `${HT}/experiences/${exp.id}/photos`, { data: Buffer.from('<svg/>').toString('base64') })).status, 400);
    const r = await c.call('alice', 'POST', `${HT}/experiences/${exp.id}/photos`, { data, caption: 'Tree night' });
    assert.equal(r.status, 201, JSON.stringify(r.body).slice(0, 300));
    const ph = r.body.photos[0];
    assert.equal(ph.width, 640);
    const got = await c.call(null, 'GET', `${KIOSK}/photo/${ph.id}?v=thumb&k=${encodeURIComponent(exp.display_code)}`);
    assert.equal(got.status, 200);
    assert.equal(got.type, 'image/jpeg');
    assert.equal(got.raw[0], 0xff); assert.equal(got.raw[1], 0xd8);
    await c.call('alice', 'PATCH', `${HT}/photos/${ph.id}`, { status: 'hidden' });
    assert.equal((await c.call(null, 'GET', `${KIOSK}/photo/${ph.id}?k=${encodeURIComponent(exp.display_code)}`)).status, 404);
    assert.equal((await c.call('bob', 'GET', `${HT}/photos/${ph.id}/thumb`)).status, 404);
  });

  test('games over the door: trivia answers, poll votes, Secret Santa claims', async () => {
    let r = await c.call('alice', 'POST', `${HT}/experiences/${exp.id}/trivia`, { action: 'start', count: 3, seconds: 60 });
    assert.equal(r.status, 200);
    let j = await c.call(null, 'GET', KIOSK + '/join', undefined, key(exp.join_code));
    assert.equal(j.body.trivia.state, 'question');
    assert.equal(j.body.trivia.answer, null);
    r = await c.call(null, 'POST', KIOSK + '/join/trivia', { sid: SID, qi: 0, choice: 1, nick: 'Bram' }, key(exp.join_code));
    assert.equal(r.status, 200);
    assert.equal((await c.call(null, 'POST', KIOSK + '/join/trivia', { sid: 'nope', qi: 0, choice: 1 }, key(exp.join_code))).status, 400);
    const poll = (await c.call('alice', 'GET', HT + '/state')).body.experiences[0].polls[0];
    await c.call('alice', 'PATCH', `${HT}/experiences/${exp.id}/polls/${poll.id}`, { open: true });
    for (const o of [0, 2]) assert.equal((await c.call(null, 'POST', KIOSK + '/join/poll', { sid: SID, poll_id: poll.id, option: o }, key(exp.join_code))).status, 200);
    const d = await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code));
    assert.deepEqual(d.body.poll.counts, [0, 0, 1, 0]);
    await c.call('alice', 'PUT', `${HT}/experiences/${exp.id}/santa`, { names: ['Ann', 'Ben', 'Cat'] });
    assert.equal((await c.call('veraInA', 'POST', `${HT}/experiences/${exp.id}/santa/draw`)).status, 403);
    const drawn = await c.call('alice', 'POST', `${HT}/experiences/${exp.id}/santa/draw`);
    assert.equal(drawn.status, 201);
    const claim = await c.call(null, 'POST', KIOSK + '/join/santa', { code: drawn.body.codes[0].code }, key(exp.join_code));
    assert.equal(claim.status, 200);
    assert.equal(claim.body.you, drawn.body.codes[0].name);
    const all = JSON.stringify((await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code))).body) + JSON.stringify((await c.call('alice', 'GET', HT + '/state')).body);
    assert.ok(!all.includes('assignments') && !all.includes('claim_hash'), 'the draw is never in a screen feed or the dashboard state');
    for (const x of drawn.body.codes) assert.ok(!all.includes(x.code), 'claim codes are shown once, at the draw');
  });

  test('restart: everything persists, the demo picks up on the same clock', async () => {
    await c.call('alice', 'POST', `${HT}/experiences/${exp.id}/demo`, { action: 'start' });
    await stop(srv.proc);
    srv = await bootServer(dataDir, env());
    const c2 = client(srv.base);
    c2.U.alice = c.U.alice;
    c2.U.bob = c.U.bob;
    const s = await c2.call('alice', 'GET', HT + '/state');
    assert.equal(s.status, 200);
    assert.equal(s.body.experiences[0].demo.state, 'running');
    assert.equal(s.body.experiences[0].now.scene, 'demo');
    assert.equal(s.body.photos.length, 1);
    const d = await c2.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code));
    assert.equal(d.status, 200);
    c = c2;
  });

  const outer = { get U() { return c.U; } };
  test('roles over real routes: editors cannot replace everything; viewers see approved items without unchosen nicknames', async () => {
    const c = client(srv.base);            // the server restarted in an earlier test: talk to the current one
    Object.assign(c.U, outer.U);
    await c.register('eddie');
    await c.register('vicky');
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(c.U.alice.ws, c.U.eddie.id);
    db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(c.U.alice.ws, c.U.vicky.id);
    db.close();
    c.U.eddieInA = { token: c.U.eddie.token, ws: c.U.alice.ws };
    c.U.vickyInA = { token: c.U.vicky.token, ws: c.U.alice.ws };
    const backup = (await c.call('alice', 'GET', HT + '/export')).body;
    assert.equal((await c.call('eddieInA', 'POST', HT + '/import', { backup, replace: true })).status, 403, 'replace everything is admin-only');
    // Guest messages: one approved without a chosen nickname, one still pending.
    const send = (b) => c.call(null, 'POST', KIOSK + '/join/message', { sid: 'g_e2eGuestSessionRoles01', consent: true, ...b }, key(exp.join_code));
    assert.equal((await send({ text: 'ROLES-NAMELESS approved', nick: 'Secret Nick' })).status, 201);
    assert.equal((await send({ text: 'ROLES-PENDING waiting', nick: 'Secret Nick' })).status, 201);
    const all = (await c.call('alice', 'GET', HT + '/state')).body.messages;
    const nameless = all.find((m) => m.text === 'ROLES-NAMELESS approved');
    assert.equal((await c.call('eddieInA', 'POST', HT + '/moderation', { action: 'approve', ids: [nameless.id] })).status, 200);
    const seen = (await c.call('vickyInA', 'GET', HT + '/state')).body.messages;
    assert.ok(seen.every((m) => m.status === 'approved'), 'viewers see approved messages only');
    assert.ok(!seen.some((m) => m.text === 'ROLES-PENDING waiting'));
    assert.equal(seen.find((m) => m.text === 'ROLES-NAMELESS approved').nick, '', 'no nickname the guest did not choose to show');
    assert.ok((await c.call('eddieInA', 'GET', HT + '/state')).body.messages.some((m) => m.text === 'ROLES-PENDING waiting'), 'editors see the moderation queue');
  });

  test('deleting a workspace deletes its HolidayTinker data (hook workspace.deleted)', async () => {
    const dir = path.join(dataDir, 'plugin-data', 'holidaytinker');
    const files = () => fs.readdirSync(dir).filter((f) => /^ws-.*\.json$/.test(f));
    const before = files();
    const r = await c.call('bob', 'POST', HT + '/setup', { name: 'Bob Christmas', base_url: srv.base });
    assert.equal(r.status, 201);
    const bobExp = r.body.state.experiences[0];
    for (let i = 0; i < 20 && files().length === before.length; i++) await new Promise((x) => setTimeout(x, 100));
    const mine = files().filter((f) => !before.includes(f));
    assert.equal(mine.length, 1);
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key(bobExp.display_code))).status, 200);
    const del = await c.call('alice', 'DELETE', `/api/admin/workspaces/${c.U.bob.ws}`);
    assert.equal(del.status, 200, JSON.stringify(del.body));
    for (let i = 0; i < 40 && files().includes(mine[0]); i++) await new Promise((x) => setTimeout(x, 100));
    assert.equal(files().includes(mine[0]), false, 'file gone');
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key(bobExp.display_code))).status, 401, 'its codes are dead');
    assert.equal((await c.call(null, 'GET', KIOSK + '/display', undefined, key(exp.display_code))).status, 200, 'other workspaces untouched');
  });
});
