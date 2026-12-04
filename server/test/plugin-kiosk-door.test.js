'use strict';

/*
 * #1010 review: the parts of the plugin kiosk door (lib/plugins/kiosk.js) and of the family-apps
 * store that are easiest to pin down without a server: which networks a plugin may trust, the rate
 * limiter's sender key and eviction, the ledger rollover, ticks, the orphan sweep, atomic writes and
 * a damaged key index. The door end to end is in plugin-family-apps.test.js.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

delete process.env.VIEW_TRUSTED_PROXIES;
delete process.env.LAN_FENCE;
const kiosk = require('../lib/plugins/kiosk');
const fa = require('../../plugins/family-apps')._internal;

function fakeReq(ip, headers = {}) {
  return { headers, socket: { remoteAddress: ip }, connection: { remoteAddress: ip } };
}
function fakeRes() {
  const r = { statusCode: 200, body: null, headers: {} };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}

describe('plugin trusted networks: local ranges only', () => {
  test('private, link-local and loopback ranges are accepted', () => {
    for (const e of ['private', 'lan', 'loopback', '192.168.1.0/24', '10.0.0.0/8', '10.1.2.3/32', '172.16.5.0/24', '169.254.0.0/16', '127.0.0.1/32', 'fd00::/8', 'fe80::/64', '::1/128']) {
      assert.equal(kiosk.isLocalEntry(e), true, e);
    }
  });
  test('anything that covers a public address is refused, split ranges included', () => {
    for (const e of ['0.0.0.0/1', '128.0.0.0/1', '8.8.8.8/32', '192.0.0.0/8', '172.0.0.0/8', '10.0.0.0/7', '2001:db8::/32', '::/1', '::ffff:192.168.1.0/120']) {
      assert.equal(kiosk.isLocalEntry(e), false, e);
    }
  });
  test('one public entry empties the whole list (refuse all), never widens it', () => {
    assert.deepEqual(kiosk.fallbackNetworks({ pluginId: 't1', trustedNetworks: () => '192.168.1.0/24, 203.0.113.7' }), []);
    assert.deepEqual(kiosk.fallbackNetworks({ pluginId: 't2', trustedNetworks: () => '0.0.0.0/1 128.0.0.0/1' }), []);
    assert.deepEqual(kiosk.fallbackNetworks({ pluginId: 't3', trustedNetworks: () => 'not a network' }), []);
    assert.deepEqual(kiosk.fallbackNetworks({ pluginId: 't4', trustedNetworks: () => { throw new Error('x'); } }), []);
    assert.deepEqual(kiosk.fallbackNetworks({ pluginId: 't5', trustedNetworks: () => null }), ['private']);
    assert.deepEqual(kiosk.fallbackNetworks({ pluginId: 't6' }), ['private']);
    assert.deepEqual(kiosk.fallbackNetworks({ pluginId: 't7', trustedNetworks: () => 'loopback 192.168.1.0/24' }), ['loopback', '192.168.1.0/24']);
  });
});

describe('kiosk rate limit', () => {
  const run = (limit, ip, headers) => { const res = fakeRes(); let passed = false; limit(fakeReq(ip, headers), res, () => { passed = true; }); return passed ? 200 : res.statusCode; };

  test('IPv6 senders share one bucket per /64', () => {
    const limit = kiosk.makeLimiter({ max: 3 });
    assert.equal(run(limit, '2001:db8:1:2::1'), 200);
    assert.equal(run(limit, '2001:db8:1:2::2'), 200);
    assert.equal(run(limit, '2001:db8:1:2:ffff::3'), 200);
    assert.equal(run(limit, '2001:db8:1:2::4'), 429, 'same /64');
    assert.equal(run(limit, '2001:db8:1:3::1'), 200, 'another /64');
  });

  test('keys on the address the fence resolves, not on a caller-written header', () => {
    const limit = kiosk.makeLimiter({ max: 2 });
    // No trusted proxies: X-Forwarded-For is not believed, so rotating it changes nothing.
    assert.equal(run(limit, '192.168.1.9', { 'x-forwarded-for': '10.0.0.1' }), 200);
    assert.equal(run(limit, '192.168.1.9', { 'x-forwarded-for': '10.0.0.2' }), 200);
    assert.equal(run(limit, '192.168.1.9', { 'x-forwarded-for': '10.0.0.3' }), 429);
  });

  test('a full table evicts senders under the limit, never one that is over it', () => {
    const limit = kiosk.makeLimiter({ max: 2, maxSenders: 3 });
    for (let i = 0; i < 3; i++) run(limit, '192.168.9.9');      // over the limit, oldest entry
    assert.equal(run(limit, '192.168.9.9'), 429);
    for (let i = 1; i <= 20; i++) run(limit, `192.168.1.${i}`);   // rotate many fresh senders
    assert.equal(limit._hits.has('192.168.9.9'), true, 'the over-limit counter survived');
    assert.equal(run(limit, '192.168.9.9'), 429);
  });

  test('when every entry is over the limit, a new sender is refused too', () => {
    const limit = kiosk.makeLimiter({ max: 1, maxSenders: 2 });
    run(limit, '192.168.0.1'); run(limit, '192.168.0.1');
    run(limit, '192.168.0.2'); run(limit, '192.168.0.2');
    assert.equal(run(limit, '192.168.0.3'), 429);
  });
});

describe('plugin shutdown handlers', () => {
  const registry = require('../lib/plugins/registry');
  test('run on shutdown, a throw is logged, a hang is cut off', async () => {
    registry.reset();
    let saved = false;
    registry.registerShutdown('a', async () => { await new Promise((r) => setTimeout(r, 20)); saved = true; });
    registry.registerShutdown('b', () => { throw new Error('boom'); });
    registry.registerShutdown('c', () => new Promise(() => {}));
    const t0 = Date.now();
    await registry.runShutdown(300);
    assert.equal(saved, true);
    assert.ok(Date.now() - t0 < 2000);
    registry.reset();
    await registry.runShutdown(10);   // none: resolves at once
  });
});

/* ------------------------------------------------------------------ family-apps store */

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fa-store-'));
  const logs = [];
  const store = fa.createStore(() => dir, { log: (...a) => logs.push(a.join(' ')), flushDelayMs: 5 });
  return { dir, store, logs };
}

describe('ledger rollover and ticks', () => {
  test('past the cap, old entries roll into one checkpoint per person and balances stay exact', async () => {
    const { store, dir } = tmpStore();
    const ws = 'ws-roll';
    store.mutate(ws, (s) => { s.members.push({ id: 'a', name: 'A' }, { id: 'b', name: 'B' }); });
    let expectA = 0; let expectB = 0;
    for (let i = 0; i < 1500; i++) {
      const who = i % 3 ? 'a' : 'b';
      const n = (i % 7) - 2 || 1;
      if (who === 'a') expectA += n; else expectB += n;
      store.mutate(ws, (s) => { fa.appendLedger(s, { member_id: who, amount: n, kind: 'adjust', note: 'x', by: 'parent' }); });
    }
    const s = store.load(ws);
    assert.ok(s.ledger.length <= fa.LIMITS.ledgerMax + 2, `bounded: ${s.ledger.length}`);
    const cps = s.ledger.filter((e) => e.kind === 'checkpoint');
    assert.ok(cps.length >= 1 && cps.length <= 2, JSON.stringify(cps));
    assert.equal(s.ledger[0].kind, 'checkpoint', 'checkpoints head the kept window');
    const bal = fa.balances(s);
    assert.equal(bal.a, expectA);
    assert.equal(bal.b, expectB);
    // The newest entries are untouched and still in order.
    const seqs = s.ledger.filter((e) => e.kind !== 'checkpoint').map((e) => e.seq);
    assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y));
    assert.equal(seqs[seqs.length - 1], 1500);
    await store.flush();
    assert.ok(fs.statSync(store.fileOf(ws)).size < 400 * 1024, 'the file stays small');
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no temp files left');
  });

  test('a reversal is never kept while its target rolls away (prefix roll)', () => {
    const s = fa.emptyState('w');
    s.members.push({ id: 'a', name: 'A' });
    const first = fa.appendLedger(s, { member_id: 'a', amount: 5, kind: 'adjust', by: 'parent' });
    for (let i = 0; i < fa.LIMITS.ledgerMax; i++) fa.appendLedger(s, { member_id: 'a', amount: 1, kind: 'adjust', by: 'parent' });
    fa.appendLedger(s, { member_id: 'a', amount: -5, kind: 'reversal', ref: first.id, by: 'parent' });
    fa.rollLedger(s);
    const kept = new Set(s.ledger.map((e) => e.id));
    for (const e of s.ledger) if (e.kind === 'reversal') assert.equal(kept.has(e.ref), false, 'target rolled, reversal kept is fine');
    assert.equal(fa.balances(s).a, fa.LIMITS.ledgerMax);
  });

  test('ticking and unticking today writes nothing to the ledger; tomorrow commits once', () => {
    const s = fa.emptyState('w');
    s.settings.timezone = 'UTC';
    s.members.push({ id: 'a', name: 'A' });
    s.ticks.push({ chore_id: 'c', member_id: 'a', coins: 4, title: 'Dishes', date: '2026-01-01', at: '2026-01-01T10:00:00Z', by: 'wall' });
    assert.equal(fa.commitTicks(s, new Date('2026-01-01T20:00:00Z')), false, 'same day: stays a tick');
    assert.equal(s.ledger.length, 0);
    assert.equal(fa.balances(s).a, 4, 'but it counts');
    assert.equal(fa.commitTicks(s, new Date('2026-01-02T08:00:00Z')), true);
    assert.equal(s.ticks.length, 0);
    assert.equal(s.ledger.length, 1);
    assert.equal(s.ledger[0].kind, 'chore');
    assert.equal(s.ledger[0].date, '2026-01-01');
    assert.equal(fa.balances(s).a, 4);
  });
});

describe('store lifecycle and robustness', () => {
  test('deleteWorkspace removes the file and the wall key', async () => {
    const { store, dir } = tmpStore();
    store.mutate('ws-x', (s) => { s.notes.push({ id: '1', text: 'hi' }); });
    const h = store.setKey('ws-x', 'fk_' + 'a'.repeat(43));
    store.mutate('ws-x', (s) => { s.kiosk = { key_hash: h, created_at: 'now' }; });
    await store.flush();
    assert.equal(store.workspaceForKey('fk_' + 'a'.repeat(43)), 'ws-x');
    assert.ok(fs.existsSync(store.fileOf('ws-x')));
    store.deleteWorkspace('ws-x');
    await store.flush();
    assert.equal(fs.existsSync(store.fileOf('ws-x')), false);
    assert.equal(store.workspaceForKey('fk_' + 'a'.repeat(43)), null);
    const idx = JSON.parse(fs.readFileSync(path.join(dir, 'kiosk-keys.json'), 'utf8'));
    assert.equal(Object.values(idx).includes('ws-x'), false);
  });

  test('a read between delete and flush cannot bring the file back; writes are refused', async () => {
    const { store } = tmpStore();
    store.mutate('ws-t', (s) => { s.notes.push({ id: '1', text: 'x' }); });
    await store.flush();
    store.deleteWorkspace('ws-t');
    assert.deepEqual(store.load('ws-t').notes, [], 'reads see an empty, unsaved state');
    assert.throws(() => store.mutate('ws-t', (s) => { s.notes.push({ id: '2', text: 'y' }); }), /not found/);
    await store.flush();
    assert.equal(fs.existsSync(store.fileOf('ws-t')), false);
    store.load('ws-t');
    await store.flush();
    assert.equal(fs.existsSync(store.fileOf('ws-t')), false, 'still gone after another read and flush');
  });

  test('committed balance leaves out ticks that can still be unticked', () => {
    const s = fa.emptyState('w');
    s.members.push({ id: 'a', name: 'A' });
    fa.appendLedger(s, { member_id: 'a', amount: 7, kind: 'adjust', by: 'parent' });
    s.ticks.push({ chore_id: 'c', member_id: 'a', coins: 5, title: 't', date: '2099-01-01', at: 'x', by: 'wall' });
    assert.equal(fa.balances(s).a, 12);
    assert.equal(fa.committedBalances(s).a, 7);
  });

  test('the sweep removes only workspaces that definitely no longer exist', async () => {
    const { store } = tmpStore();
    for (const ws of ['gone', 'alive', 'unknown']) store.mutate(ws, (s) => { s.notes.push({ id: '1', text: ws }); });
    await store.flush();
    const n = store.sweep((id) => (id === 'gone' ? false : id === 'alive' ? true : null));
    assert.equal(n, 1);
    await store.flush();
    assert.equal(fs.existsSync(store.fileOf('gone')), false);
    assert.equal(fs.existsSync(store.fileOf('alive')), true);
    assert.equal(fs.existsSync(store.fileOf('unknown')), true, 'in doubt, kept');
  });

  test('a damaged kiosk-keys.json is set aside and rebuilt; walls keep working, nothing crashes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fa-keys-'));
    const key = 'fk_' + 'b'.repeat(43);
    let store = fa.createStore(() => dir, { log: () => {}, flushDelayMs: 5 });
    const h = store.setKey('ws-k', key);
    store.mutate('ws-k', (s) => { s.kiosk = { key_hash: h, created_at: 'now' }; });
    await store.flush();
    fs.writeFileSync(path.join(dir, 'kiosk-keys.json'), '{not json');
    fs.rmSync(path.join(dir, 'kiosk-keys.json.bak'), { force: true });
    const logs = [];
    store = fa.createStore(() => dir, { log: (...a) => logs.push(a.join(' ')), flushDelayMs: 5 });
    assert.equal(store.workspaceForKey(key), 'ws-k', 'rebuilt from the workspace files');
    assert.equal(store.workspaceForKey('fk_' + 'c'.repeat(43)), null);
    assert.ok(logs.some((l) => /damaged/.test(l)), 'logged');
    assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('kiosk-keys.json.damaged-')), 'damaged copy kept aside');
    await store.flush();
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(dir, 'kiosk-keys.json'), 'utf8')));
  });

  test('a restored old index cannot bring back a rotated key', async () => {
    const { store, dir } = tmpStore();
    const oldKey = 'fk_' + 'd'.repeat(43);
    let h = store.setKey('ws-r', oldKey);
    store.mutate('ws-r', (s) => { s.kiosk = { key_hash: h, created_at: 'now' }; });
    await store.flush();
    const oldIndex = fs.readFileSync(path.join(dir, 'kiosk-keys.json'), 'utf8');
    h = store.setKey('ws-r', 'fk_' + 'e'.repeat(43));
    store.mutate('ws-r', (s) => { s.kiosk = { key_hash: h, created_at: 'now' }; });
    await store.flush();
    fs.writeFileSync(path.join(dir, 'kiosk-keys.json'), oldIndex);
    const fresh = fa.createStore(() => dir, { log: () => {}, flushDelayMs: 5 });
    assert.equal(fresh.workspaceForKey(oldKey), null);
  });

  test('writes are coalesced: a burst is one file write', async () => {
    const { store } = tmpStore();
    const renames = [];
    const orig = fs.promises.rename;
    fs.promises.rename = async (a, b) => { renames.push(b); return orig(a, b); };
    try {
      for (let i = 0; i < 50; i++) store.mutate('ws-c', (s) => { s.grocery.push({ id: String(i), text: 'x', done: false }); });
      await store.flush();
    } finally { fs.promises.rename = orig; }
    assert.equal(renames.filter((f) => f === store.fileOf('ws-c')).length, 1);
  });
});
