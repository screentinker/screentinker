'use strict';

/*
 * #1010 family-apps plugin (plugins/family-apps) and the "kiosk" plugin capability it uses
 * (lib/plugins/kiosk.js), against REAL boots of server.js:
 *   - plugins OFF: nothing of it exists (P1).
 *   - plugins ON with family-apps enabled: workspace isolation, roles, the append-only ledger, the
 *     reward approval flow, input caps, the LAN fence on the login-free wall door, and the
 *     {{ds:...}} data source.
 *
 * The test client always connects from 127.0.0.1. The plugin's default wall networks are `private`,
 * which deliberately does not include loopback, so "outside" is the default and "inside" is a
 * setting or fence that names `loopback`.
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
const FA = '/api/plugins/family-apps';
const KIOSK = '/api/plugin-kiosk/family-apps';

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
  const env = { ...process.env, DATA_DIR: dataDir, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', JWT_SECRET: 'e2e-family-apps', ...extraEnv };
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
    const r = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  }
  async function register(name) {
    const r = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `${name}-${crypto.randomBytes(4).toString('hex')}@family.test`, password: 'Passw0rd123!x', name }) });
    const b = await r.json();
    assert.equal(r.status, 201, JSON.stringify(b));
    U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id };
    return U[name];
  }
  return { U, call, register };
}

/* ------------------------------------------------------------------ P1 */

test('plugins off: no dashboard API, no kiosk door, no wall page (P1)', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fa-off-'));
  dirs.push(dataDir);
  const { proc, base } = await bootServer(dataDir, {});
  const c = client(base);
  await c.register('off');
  assert.equal((await c.call('off', 'GET', FA + '/state')).status, 404);
  assert.equal((await c.call(null, 'GET', KIOSK + '/state', undefined, { 'X-Family-Key': 'fk_' + 'a'.repeat(43) })).status, 404);
  assert.equal((await c.call(null, 'POST', KIOSK + '/grocery', { text: 'milk' })).status, 404);
  const wall = await fetch(base + '/plugins/family-apps/wall.html');
  assert.doesNotMatch(await wall.text(), /plugin-kiosk/);
  assert.notEqual(wall.status, 200);
  // Enabled in the database but PLUGINS_ENABLED unset: still nothing.
  await stop(proc);
  const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
  db.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('family-apps', 1, strftime('%s','now'))").run();
  db.close();
  const again = await bootServer(dataDir, {});
  const c2 = client(again.base);
  await c2.register('off2');
  assert.equal((await c2.call('off2', 'GET', FA + '/state')).status, 404);
  assert.equal((await c2.call(null, 'GET', KIOSK + '/state')).status, 404);
  assert.equal(fs.existsSync(path.join(dataDir, 'plugin-data')), false, 'no storage created');
  await stop(again.proc);
});

/* ------------------------------------------------------------------ plugins on */

describe('family-apps enabled', () => {
  let dataDir; let srv; let c;
  const setSetting = (obj) => {
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    try { db.prepare("UPDATE plugin_state SET settings = ? WHERE id = 'family-apps'").run(JSON.stringify(obj)); } finally { db.close(); }
  };

  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fa-on-'));
    dirs.push(dataDir);
    const env = { PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins') };
    let s = await bootServer(dataDir, env);
    await stop(s.proc);
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('family-apps', 1, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = 1").run();
    db.close();
    s = await bootServer(dataDir, env);
    srv = s;
    c = client(s.base);
    await c.register('alice');
    await c.register('bob');
    await c.register('vera');
    // vera joins alice's workspace as a viewer.
    const db2 = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db2.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(c.U.alice.ws, c.U.vera.id);
    db2.close();
    c.U.veraInA = { token: c.U.vera.token, ws: c.U.alice.ws };
  });
  after(async () => { if (srv) await stop(srv.proc); });

  test('the plugin loaded and lists its four pages', async () => {
    const r = await c.call('alice', 'GET', '/api/plugin-pages');
    assert.equal(r.status, 200);
    const ids = r.body.pages.filter((p) => p.plugin_id === 'family-apps').map((p) => p.page_id || p.id).sort();
    assert.equal(ids.length, 4, JSON.stringify(r.body));
    assert.equal((await fetch(srv.base + '/plugins/family-apps/wall.html')).status, 200);
    assert.equal((await c.call(null, 'GET', FA + '/state')).status, 401, 'dashboard API needs a session');
  });

  let member; let chore; let reward;

  test('workspace isolation: each workspace sees only its own family', async () => {
    let r = await c.call('alice', 'POST', FA + '/members', { name: 'Kid A', color: 'green' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    member = r.body.members[0];
    r = await c.call('alice', 'POST', FA + '/chores', { member_id: member.id, title: 'Feed the cat', coins: 10 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    chore = r.body.chores[0];
    await c.call('alice', 'POST', FA + '/notes', { text: 'Dentist on Friday' });
    await c.call('alice', 'POST', FA + '/grocery', { text: 'Milk' });

    const b = await c.call('bob', 'GET', FA + '/state');
    assert.equal(b.status, 200);
    assert.deepEqual([b.body.members, b.body.chores, b.body.notes, b.body.grocery, b.body.ledger], [[], [], [], [], []]);
    // Bob cannot reach Alice's records by id, whatever the route.
    assert.equal((await c.call('bob', 'POST', FA + `/chores/${chore.id}/done`)).status, 404);
    assert.equal((await c.call('bob', 'DELETE', FA + `/members/${member.id}`)).status, 404);
    assert.equal((await c.call('bob', 'POST', FA + '/chores', { member_id: member.id, title: 'x', coins: 1 })).status, 404);
    // Nor by naming Alice's workspace: tenancy refuses a workspace he is not in.
    const forged = await c.call('bob', 'GET', FA + '/state', undefined, { 'X-Workspace-Id': c.U.alice.ws });
    assert.ok(forged.status === 403 || (forged.status === 200 && forged.body.members.length === 0), JSON.stringify(forged));
    // Alice's data is still hers.
    const a = await c.call('alice', 'GET', FA + '/state');
    assert.equal(a.body.members.length, 1);
    assert.equal(a.body.notes[0].text, 'Dentist on Friday');
  });

  test('a viewer reads but cannot change anything', async () => {
    const r = await c.call('veraInA', 'GET', FA + '/state');
    assert.equal(r.status, 200);
    assert.equal(r.body.members.length, 1);
    for (const [m, p, b] of [['POST', '/members', { name: 'X' }], ['POST', `/chores/${chore.id}/done`], ['POST', '/ledger', { member_id: member.id, amount: 5, note: 'x' }], ['POST', '/kiosk-key']]) {
      assert.equal((await c.call('veraInA', m, FA + p, b)).status, 403, `${m} ${p}`);
    }
  });

  test('input caps: lengths, numbers, types, counts', async () => {
    const cases = [
      ['/members', { name: 'x'.repeat(41) }],
      ['/members', { name: '' }],
      ['/members', { name: { $gt: '' } }],
      ['/members', { name: 'Ok', color: 'url(javascript:1)' }],
      ['/chores', { member_id: member.id, title: 'x'.repeat(81), coins: 1 }],
      ['/chores', { member_id: member.id, title: 'x', coins: 0 }],
      ['/chores', { member_id: member.id, title: 'x', coins: 1001 }],
      ['/chores', { member_id: member.id, title: 'x', coins: 1.5 }],
      ['/chores', { member_id: member.id, title: 'x', coins: 1, days: [7] }],
      ['/rewards', { title: 'x', cost: -1 }],
      ['/notes', { text: 'x'.repeat(281) }],
      ['/grocery', { text: 'x'.repeat(81) }],
      ['/ledger', { member_id: member.id, amount: 10001, note: 'x' }],
      ['/ledger', { member_id: member.id, amount: 0, note: 'x' }],
      ['/ledger', { member_id: member.id, amount: 5, note: 'x'.repeat(121) }],
    ];
    for (const [p, b] of cases) {
      const r = await c.call('alice', 'POST', FA + p, b);
      assert.equal(r.status, 400, `${p} ${JSON.stringify(b).slice(0, 60)} -> ${r.status} ${JSON.stringify(r.body)}`);
    }
    assert.equal((await c.call('alice', 'PUT', FA + '/dinners/2026-02-30', { text: 'x' })).status, 400);
    assert.equal((await c.call('alice', 'PUT', FA + '/dinners/1999-01-01', { text: 'x' })).status, 400);
    assert.equal((await c.call('alice', 'PUT', FA + '/settings', { timezone: 'Not/AZone' })).status, 400);
    // Count cap: at most 12 people.
    for (let i = 1; i < 12; i++) assert.equal((await c.call('bob', 'POST', FA + '/members', { name: `P${i}` })).status, 201);
    assert.equal((await c.call('bob', 'POST', FA + '/members', { name: 'P12' })).status, 201);
    assert.equal((await c.call('bob', 'POST', FA + '/members', { name: 'P13' })).status, 400);
    // The wall door caps the request size before the plugin sees it.
    const big = await fetch(srv.base + KIOSK + '/grocery', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Family-Key': 'fk_' + 'a'.repeat(43) }, body: JSON.stringify({ text: 'x'.repeat(20000) }) });
    assert.equal(big.status, 413);
    // Text with markup is stored and returned as text (the pages render it with textContent).
    const r = await c.call('alice', 'POST', FA + '/notes', { text: '<img src=x onerror=alert(1)>' });
    assert.equal(r.status, 201);
    assert.ok(r.body.notes.some((n) => n.text === '<img src=x onerror=alert(1)>'));
  });

  test('ledger is append-only: no edit or delete, corrections are new entries', async () => {
    let r = await c.call('alice', 'POST', FA + `/chores/${chore.id}/done`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.balances[member.id], 10);
    assert.equal((await c.call('alice', 'POST', FA + `/chores/${chore.id}/done`)).status, 409, 'once a day');
    const credit = r.body.ledger[0];
    assert.equal(credit.kind, 'chore');

    for (const m of ['PUT', 'PATCH', 'DELETE']) {
      const x = await c.call('alice', m, FA + `/ledger/${credit.id}`, m === 'DELETE' ? undefined : { amount: 9999 });
      assert.equal(x.status, 405, `${m} ledger entry`);
    }
    assert.equal((await c.call('alice', 'DELETE', FA + '/ledger')).status, 405);

    r = await c.call('alice', 'POST', FA + `/ledger/${credit.id}/reverse`, { note: 'Did not do it' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.ledger_total, 2);
    assert.equal(r.body.balances[member.id], 0);
    const original = r.body.ledger.find((e) => e.id === credit.id);
    assert.deepEqual(original, credit, 'the original entry is untouched');
    const reversal = r.body.ledger[0];
    assert.equal(reversal.kind, 'reversal');
    assert.equal(reversal.ref, credit.id);
    assert.equal(reversal.amount, -10);
    assert.equal((await c.call('alice', 'POST', FA + `/ledger/${credit.id}/reverse`)).status, 409, 'reversed once');
    assert.equal((await c.call('alice', 'POST', FA + `/ledger/${reversal.id}/reverse`)).status, 409, 'a reversal is not reversed');
    r = await c.call('alice', 'POST', FA + '/ledger', { member_id: member.id, amount: 15, note: 'Birthday bonus' });
    assert.equal(r.status, 201);
    assert.equal(r.body.ledger_total, 3);
    assert.equal(r.body.balances[member.id], 15);
    // Removing the person keeps their entries.
    const extra = (await c.call('alice', 'POST', FA + '/members', { name: 'Temp' })).body.members.find((m) => m.name === 'Temp');
    await c.call('alice', 'POST', FA + '/ledger', { member_id: extra.id, amount: 3, note: 'x' });
    r = await c.call('alice', 'DELETE', FA + `/members/${extra.id}`);
    assert.equal(r.body.ledger_total, 4);
  });

  test('reward approval: requested, then a parent approves; coins move only then', async () => {
    let r = await c.call('alice', 'POST', FA + '/rewards', { title: 'Movie night', cost: 40 });
    assert.equal(r.status, 201);
    reward = r.body.rewards[0];
    r = await c.call('alice', 'POST', FA + '/redemptions', { member_id: member.id, reward_id: reward.id });
    assert.equal(r.status, 201);
    let req = r.body.redemptions.find((x) => x.status === 'pending');
    assert.ok(req);
    assert.equal(r.body.balances[member.id], 15, 'asking moves no coins');
    assert.equal((await c.call('veraInA', 'POST', FA + `/redemptions/${req.id}/approve`)).status, 403, 'a viewer cannot approve');
    assert.equal((await c.call('bob', 'POST', FA + `/redemptions/${req.id}/approve`)).status, 404, 'another workspace cannot approve');
    r = await c.call('alice', 'POST', FA + `/redemptions/${req.id}/approve`);
    assert.equal(r.status, 409, 'not enough coins');
    assert.match(r.body.error, /Not enough coins/);
    await c.call('alice', 'POST', FA + '/ledger', { member_id: member.id, amount: 30, note: 'Extra chores' });
    r = await c.call('alice', 'POST', FA + `/redemptions/${req.id}/approve`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    req = r.body.redemptions.find((x) => x.id === req.id);
    assert.equal(req.status, 'approved');
    assert.equal(r.body.balances[member.id], 5);
    const debit = r.body.ledger.find((e) => e.id === req.ledger_id);
    assert.equal(debit.kind, 'reward');
    assert.equal(debit.amount, -40);
    assert.equal((await c.call('alice', 'POST', FA + `/redemptions/${req.id}/approve`)).status, 409, 'decided once');
    // Deny moves nothing.
    r = await c.call('alice', 'POST', FA + '/redemptions', { member_id: member.id, reward_id: reward.id });
    const second = r.body.redemptions.find((x) => x.status === 'pending');
    const before = r.body.ledger_total;
    r = await c.call('alice', 'POST', FA + `/redemptions/${second.id}/deny`);
    assert.equal(r.body.redemptions.find((x) => x.id === second.id).status, 'denied');
    assert.equal(r.body.ledger_total, before);
  });

  test('LAN fence on the wall door: refused off the trusted networks, accepted on them', async () => {
    const k = await c.call('alice', 'POST', FA + '/kiosk-key');
    assert.equal(k.status, 201);
    const key = k.body.key;
    assert.match(key, /^fk_[A-Za-z0-9_-]{43}$/);
    assert.equal(k.body.state.kiosk.enabled, true);
    assert.equal(JSON.stringify(k.body.state).includes(key), false, 'the key is not kept in the state');
    const wall = (m, p, b, h = {}) => c.call(null, m, KIOSK + p, b, { 'X-Family-Key': key, ...h });

    // No key, a wrong key: 401 before anything else.
    assert.equal((await c.call(null, 'GET', KIOSK + '/state')).status, 401);
    assert.equal((await c.call(null, 'GET', KIOSK + '/state', undefined, { 'X-Family-Key': 'fk_' + 'b'.repeat(43) })).status, 401);
    // A dashboard session is not a wall key.
    assert.equal((await c.call('alice', 'GET', KIOSK + '/state')).status, 401);

    // Default networks are `private`; loopback is not in it. Refused, reads and writes alike.
    let r = await wall('GET', '/state');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'network_not_allowed');
    r = await wall('POST', '/grocery', { text: 'Eggs' });
    assert.equal(r.status, 403);
    r = await wall('POST', `/chores/${chore.id}/undo`);
    assert.equal(r.status, 403);
    assert.equal((await c.call('alice', 'GET', FA + '/state')).body.grocery.some((g) => g.text === 'Eggs'), false, 'nothing written');

    // The operator names loopback as a wall network (plugin setting, applies without restart).
    setSetting({ kiosk_networks: 'loopback' });
    r = await wall('GET', '/state');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.members[0].name, 'Kid A');
    // A spoofed forwarding header from an untrusted peer is refused.
    assert.equal((await wall('GET', '/state', undefined, { 'X-Forwarded-For': '192.168.1.20' })).status, 403);
    assert.equal((await wall('GET', '/state', undefined, { 'CF-Connecting-IP': '192.168.1.20' })).status, 403);

    // Wall writes, within the workspace the key belongs to.
    r = await wall('POST', '/grocery', { text: 'Eggs' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const eggs = r.body.grocery.find((g) => g.text === 'Eggs');
    r = await wall('POST', `/grocery/${eggs.id}/toggle`);
    assert.equal(r.body.grocery.find((g) => g.id === eggs.id).done, true);
    assert.equal((await wall('POST', '/grocery', { text: 'x'.repeat(81) })).status, 400);
    r = await wall('POST', '/redemptions', { member_id: member.id, reward_id: reward.id });
    assert.equal(r.status, 201);
    const a = await c.call('alice', 'GET', FA + '/state');
    const pending = a.body.redemptions.find((x) => x.status === 'pending');
    assert.equal(pending.requested_by, 'kiosk');
    // The wall has no approve door.
    assert.equal((await wall('POST', `/redemptions/${pending.id}/approve`)).status, 404);
    assert.equal((await wall('POST', '/ledger', { member_id: member.id, amount: 1000, note: 'x' })).status, 404);
    // Bob's state is untouched by Alice's key.
    assert.equal((await c.call('bob', 'GET', FA + '/state')).body.grocery.length, 0);

    // A workspace fence that covers screens decides on its own: without loopback, refused even
    // though the plugin setting names loopback.
    let f = await c.call('alice', 'PUT', `/api/workspaces/${c.U.alice.ws}/lan-fence`, { enabled: true, cidrs: ['10.0.0.0/8'], scopes: ['screens'] });
    assert.equal(f.status, 200, JSON.stringify(f.body));
    assert.equal((await wall('GET', '/state')).status, 403);
    f = await c.call('alice', 'PUT', `/api/workspaces/${c.U.alice.ws}/lan-fence`, { enabled: true, cidrs: ['loopback'], scopes: ['screens'] });
    assert.equal(f.status, 200);
    setSetting({});
    assert.equal((await wall('GET', '/state')).status, 200, 'the workspace fence admits loopback');
    f = await c.call('alice', 'PUT', `/api/workspaces/${c.U.alice.ws}/lan-fence`, { enabled: false, cidrs: [] });
    assert.equal(f.status, 200);
    assert.equal((await wall('GET', '/state')).status, 403, 'fence off again: back to the private default');

    // Revoking the key ends the wall.
    setSetting({ kiosk_networks: 'loopback' });
    await c.call('alice', 'DELETE', FA + '/kiosk-key');
    assert.equal((await wall('GET', '/state')).status, 401);
  });

  test('wall ticks a chore, and the data source shows it with {{ds:...}} values', async () => {
    const k = await c.call('alice', 'POST', FA + '/kiosk-key');
    const key = k.body.key;
    let r = await c.call(null, 'POST', KIOSK + `/chores/${chore.id}/done`, undefined, { 'X-Family-Key': key });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.members[0].done, 1);
    const today = k.body.state.today;
    r = await c.call('alice', 'PUT', FA + `/dinners/${today}`, { text: 'Tacos' });
    assert.equal(r.status, 200);
    assert.equal(r.body.tonight_dinner, 'Tacos');

    r = await c.call('alice', 'POST', '/api/data-sources', { name: 'Family', type: 'family-apps', config: { interval_min: 1 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ds = r.body;
    r = await c.call('alice', 'POST', `/api/data-sources/${ds.id}/refresh`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.tonight_dinner, 'Tacos');
    assert.equal(r.body.data.member_1_name, 'Kid A');
    assert.equal(r.body.data.member_1_progress, '1/1');
    assert.equal(r.body.data.chores_left, 0);
    assert.equal(r.body.data.note_1, 'Dentist on Friday');
    // Bob's source of the same type sees Bob's family.
    r = await c.call('bob', 'POST', '/api/data-sources', { name: 'Family', type: 'family-apps', config: { interval_min: 1 } });
    r = await c.call('bob', 'POST', `/api/data-sources/${r.body.id}/refresh`);
    assert.equal(r.body.data.tonight_dinner, '');
    assert.equal(r.body.data.member_1_name, 'P1');
    // Storage is per workspace, under the plugin's own data dir, not in the repo.
    const files = fs.readdirSync(path.join(dataDir, 'plugin-data', 'family-apps'));
    assert.ok(files.filter((f) => /^ws-[0-9a-f]{40}\.json$/.test(f)).length >= 2, files.join(','));
    assert.equal(files.some((f) => f.includes(c.U.alice.ws)), false, 'workspace ids are not file names');
  });
});

/* ------------------------------------------------------------------ the bundled tree */

test('the bundled plugin ships no data, no secrets, no em dashes and no innerHTML', () => {
  const dir = path.join(PLUGINS, 'family-apps');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = walk(dir);
  for (const f of files) {
    const rel = path.relative(dir, f);
    assert.ok(/^(plugin\.json|index\.js|README\.md|public\/[a-z-]+\.(html|js|css))$/.test(rel), `unexpected file ${rel}`);
    const text = fs.readFileSync(f, 'utf8');
    assert.equal(text.includes('\u2014'), false, `${rel} has an em dash`);
    if (rel.endsWith('.js')) assert.doesNotMatch(text, /\.innerHTML|outerHTML|insertAdjacentHTML|document\.write/, `${rel} builds markup from strings`);
  }
});
