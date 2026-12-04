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
    U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id, email: b.user.email };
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
    // Chunked (no Content-Length): the door parses its own body, so the cap still holds.
    const chunks = new ReadableStream({ start(ctl) { for (let i = 0; i < 40; i++) ctl.enqueue(new TextEncoder().encode('x'.repeat(1024))); ctl.close(); } });
    const chunked = await fetch(srv.base + KIOSK + '/grocery', { method: 'POST', duplex: 'half', headers: { 'Content-Type': 'application/json', 'X-Family-Key': 'fk_' + 'a'.repeat(43) }, body: chunks });
    assert.equal(chunked.status, 413);
    // Express routes ignore case, so the global parser's skip must too: a mixed-case path with a
    // 100 KB body still meets the door's own 16 KiB cap.
    const mixed = await fetch(srv.base + '/API/Plugin-Kiosk/family-apps/grocery', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Family-Key': 'fk_' + 'a'.repeat(43) }, body: JSON.stringify({ text: 'x'.repeat(100 * 1024) }) });
    assert.equal(mixed.status, 413);
    const mixedChunked = await fetch(srv.base + '/api/PLUGIN-KIOSK/family-apps/grocery', { method: 'POST', duplex: 'half', headers: { 'Content-Type': 'application/json', 'X-Family-Key': 'fk_' + 'a'.repeat(43) },
      body: new ReadableStream({ start(ctl) { for (let i = 0; i < 100; i++) ctl.enqueue(new TextEncoder().encode('x'.repeat(1024))); ctl.close(); } }) });
    assert.equal(mixedChunked.status, 413);
    // Text with markup is stored and returned as text (the pages render it with textContent).
    const r = await c.call('alice', 'POST', FA + '/notes', { text: '<img src=x onerror=alert(1)>' });
    assert.equal(r.status, 201);
    assert.ok(r.body.notes.some((n) => n.text === '<img src=x onerror=alert(1)>'));
  });

  test('ledger is append-only: no edit or delete, corrections are new entries', async () => {
    // A tick is not a ledger entry until tomorrow: undo takes it back without writing anything.
    let r = await c.call('alice', 'POST', FA + `/chores/${chore.id}/done`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.balances[member.id], 10);
    assert.equal(r.body.ledger_total, 0);
    assert.equal(r.body.ticks.length, 1);
    assert.equal((await c.call('alice', 'POST', FA + `/chores/${chore.id}/done`)).status, 409, 'once a day');
    r = await c.call('alice', 'POST', FA + `/chores/${chore.id}/undo`);
    assert.equal(r.body.balances[member.id], 0);
    assert.equal(r.body.ledger_total, 0);

    r = await c.call('alice', 'POST', FA + '/ledger', { member_id: member.id, amount: 10, note: 'Helped out' });
    assert.equal(r.status, 201);
    const credit = r.body.ledger[0];
    assert.equal(credit.kind, 'adjust');
    assert.equal(credit.by, 'parent', 'no account id is stored');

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
    // Today's tick (10) would cover the gap, but a tick can still be unticked: it does not pay yet.
    await c.call('alice', 'POST', FA + '/ledger', { member_id: member.id, amount: 20, note: 'Extra chores' });
    r = await c.call('alice', 'POST', FA + `/chores/${chore.id}/done`);
    assert.equal(r.body.balances[member.id], 45);
    assert.equal(r.body.committed[member.id], 35);
    r = await c.call('alice', 'POST', FA + `/redemptions/${req.id}/approve`);
    assert.equal(r.status, 409, 'pending coins do not count');
    assert.match(r.body.error, /from tomorrow/);
    await c.call('alice', 'POST', FA + `/chores/${chore.id}/undo`);
    await c.call('alice', 'POST', FA + '/ledger', { member_id: member.id, amount: 10, note: 'Extra chores' });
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

    // Default networks are `private`; loopback is not in it, so this client is OFF the network.
    // The fence answers first: a good key, a wrong key and no key look exactly the same (#6).
    let r = await wall('GET', '/state');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'network_not_allowed');
    for (const h of [{}, { 'X-Family-Key': 'fk_' + 'b'.repeat(43) }, { 'X-Family-Key': 'nonsense' }]) {
      const x = await c.call(null, 'GET', KIOSK + '/state', undefined, h);
      assert.deepEqual([x.status, x.body], [r.status, r.body], JSON.stringify(h));
    }
    r = await wall('POST', '/grocery', { text: 'Eggs' });
    assert.equal(r.status, 403);
    r = await wall('POST', `/chores/${chore.id}/undo`);
    assert.equal(r.status, 403);
    assert.equal((await c.call('alice', 'GET', FA + '/state')).body.grocery.some((g) => g.text === 'Eggs'), false, 'nothing written');

    // The operator names loopback as a wall network (plugin setting, applies without restart).
    setSetting({ kiosk_networks: 'loopback' });
    r = await wall('GET', '/state');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // On the network, a missing or wrong key is 401; a dashboard session is not a wall key.
    assert.equal((await c.call(null, 'GET', KIOSK + '/state')).status, 401);
    assert.equal((await c.call(null, 'GET', KIOSK + '/state', undefined, { 'X-Family-Key': 'fk_' + 'b'.repeat(43) })).status, 401);
    assert.equal((await c.call('alice', 'GET', KIOSK + '/state')).status, 401);
    // A plugin setting that reaches public addresses is refused whole: everyone is refused.
    setSetting({ kiosk_networks: 'loopback 0.0.0.0/1 128.0.0.0/1' });
    assert.equal((await wall('GET', '/state')).status, 403);
    setSetting({ kiosk_networks: 'loopback' });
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
    assert.equal(pending.requested_by, 'wall');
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
    // Flipping the same chore again at once is refused: no unbounded tick/untick churn.
    assert.equal((await c.call(null, 'POST', KIOSK + `/chores/${chore.id}/undo`, undefined, { 'X-Family-Key': key })).status, 429);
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
    await new Promise((res) => setTimeout(res, 300));   // writes are coalesced and land shortly after
    const files = fs.readdirSync(path.join(dataDir, 'plugin-data', 'family-apps'));
    assert.ok(files.filter((f) => /^ws-[0-9a-f]{40}\.json$/.test(f)).length >= 2, files.join(','));
    assert.equal(files.some((f) => f.includes(c.U.alice.ws)), false, 'workspace ids are not file names');
  });

  test('download my family data: editors only, the whole record, no key hash', async () => {
    const r = await fetch(srv.base + FA + '/export', { headers: { Authorization: `Bearer ${c.U.alice.token}`, 'X-Workspace-Id': c.U.alice.ws } });
    assert.equal(r.status, 200);
    assert.match(String(r.headers.get('content-disposition')), /attachment/);
    const body = await r.json();
    assert.equal(body.format, 'screentinker-family-apps');
    assert.equal(body.data.members[0].name, 'Kid A');
    assert.equal('kiosk' in body.data, false);
    assert.equal(JSON.stringify(body).includes('key_hash'), false);
    assert.equal((await c.call('veraInA', 'GET', FA + '/export')).status, 403);
  });

  const filesNow = () => fs.readdirSync(path.join(dataDir, 'plugin-data', 'family-apps')).filter((f) => /^ws-/.test(f)).sort();
  const keyIndex = () => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'plugin-data', 'family-apps', 'kiosk-keys.json'), 'utf8')); } catch { return {}; } };
  const settle = () => new Promise((r) => setTimeout(r, 400));
  async function familyWithKey(name) {
    const u = c.U[name] || await c.register(name);
    await c.call(name, 'POST', FA + '/members', { name: 'Kid' });
    const key = (await c.call(name, 'POST', FA + '/kiosk-key')).body.key;
    assert.equal((await c.call(null, 'GET', KIOSK + '/state', undefined, { 'X-Family-Key': key })).status, 200);
    await settle();
    return { u, key };
  }

  test('a key of a workspace that no longer exists is dead, whatever the plugin files say (#1)', async () => {
    const { u, key } = await familyWithKey('gina');
    // Removed behind the plugin's back (no hook): core's door still refuses.
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    try {
      db.pragma('foreign_keys = OFF');
      db.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(u.ws);
      db.prepare('DELETE FROM workspaces WHERE id = ?').run(u.ws);
    } finally { db.close(); }
    const r = await c.call(null, 'GET', KIOSK + '/state', undefined, { 'X-Family-Key': key });
    assert.equal(r.status, 401, JSON.stringify(r.body));
    assert.equal((await c.call(null, 'POST', KIOSK + '/grocery', { text: 'x' }, { 'X-Family-Key': key })).status, 401);
  });

  test('deleting a workspace deletes its family data and wall key (hook workspace.deleted)', async () => {
    const before = filesNow();
    const { u, key } = await familyWithKey('hana');
    const mine = filesNow().filter((f) => !before.includes(f));
    assert.equal(mine.length, 1);
    assert.ok(Object.values(keyIndex()).includes(u.ws));
    const del = await c.call('alice', 'DELETE', `/api/admin/workspaces/${u.ws}`);
    assert.equal(del.status, 200, JSON.stringify(del.body));
    await settle();
    assert.equal(filesNow().includes(mine[0]), false, 'file gone');
    assert.equal(Object.values(keyIndex()).includes(u.ws), false, 'key gone');
    assert.equal((await c.call(null, 'GET', KIOSK + '/state', undefined, { 'X-Family-Key': key })).status, 401);
  });

  test('deleting an account deletes the family data of the workspaces that go with it', async () => {
    const before = filesNow();
    // bob (registered above, so no more sign-ups for the register rate limit) owns his workspace alone.
    const { u } = await familyWithKey('bob');
    const mine = filesNow().filter((f) => !before.includes(f));
    assert.equal(mine.length, 0, 'bob already had a family file');
    const bobFile = filesNow().find((f) => !mine.includes(f) && fs.readFileSync(path.join(dataDir, 'plugin-data', 'family-apps', f), 'utf8').includes(u.ws));
    assert.ok(bobFile);
    mine.push(bobFile);
    const del = await c.call('bob', 'DELETE', '/api/auth/me', { confirm: u.email, password: 'Passw0rd123!x' });
    assert.ok(del.status === 200 || del.status === 204, JSON.stringify(del.body));
    await settle();
    assert.equal(filesNow().includes(mine[0]), false);
    assert.equal(Object.values(keyIndex()).includes(u.ws), false);
  });
});

describe('family-apps sweep of workspaces deleted while the plugin was off', () => {
  test('a restart finds the orphan file and removes it', { timeout: 120000 }, async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fa-sweep-'));
    dirs.push(dataDir);
    // The plugin's file for a workspace id that does not exist (deleted while the plugin was off).
    const store = require('../../plugins/family-apps')._internal.createStore(() => {
      const d = path.join(dataDir, 'plugin-data', 'family-apps'); fs.mkdirSync(d, { recursive: true }); return d;
    }, { log: () => {}, flushDelayMs: 1 });
    store.mutate('ws-that-was-deleted', (s) => { s.notes.push({ id: 'n', text: 'old' }); });
    await store.flush();
    const orphan = store.fileOf('ws-that-was-deleted');
    assert.ok(fs.existsSync(orphan));
    const env = { PLUGINS_ENABLED: 'true', BUNDLED_PLUGINS_DIR: PLUGINS, PLUGINS_DIR: path.join(dataDir, 'plugins'), FAMILY_APPS_SWEEP_MS: '200' };
    let s = await bootServer(dataDir, env);
    await stop(s.proc);
    const db = new Database(path.join(dataDir, 'db', 'remote_display.db'));
    db.prepare("INSERT INTO plugin_state (id, enabled, updated_at) VALUES ('family-apps', 1, strftime('%s','now')) ON CONFLICT(id) DO UPDATE SET enabled = 1").run();
    db.close();
    s = await bootServer(dataDir, env);
    const c2 = client(s.base);
    await c2.register('keeper');
    await c2.call('keeper', 'POST', FA + '/notes', { text: 'stays' });
    for (let i = 0; i < 40 && fs.existsSync(orphan); i++) await new Promise((r) => setTimeout(r, 250));
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(fs.existsSync(orphan), false, 'orphan removed');
    const left = fs.readdirSync(path.join(dataDir, 'plugin-data', 'family-apps')).filter((f) => /^ws-/.test(f));
    assert.equal(left.length, 1, 'the live workspace keeps its file');
    await stop(s.proc);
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
