'use strict';

/*
 * #1012: the fetch slots of data-source images (lib/data-sources/fetch-slots.js), driven directly.
 *
 * The attack the issue describes, scaled down: many separate organizations keep every slot busy
 * with downloads that take the whole timeout (slow-drip servers). Round-robin by organization made
 * a victim wait one turn per attacker, past its pass budget, for as long as they kept it up. A freed
 * slot now goes to the waiting organization that has held slots the LEAST lately, so the victim
 * waits for one download at most. Plus the caps: total, per organization, per image host.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSlots, SlotTimeout } = require('../lib/data-sources/fetch-slots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMITS = () => ({ concurrency: 3, perTenant: 1, perHost: 2, windowMs: 60000 });
const far = () => Date.now() + 60000;

test('18 attacker organizations on slow hosts: a victim is served within one download, not after every attacker\'s turn', async () => {
  const slots = createSlots(LIMITS);
  const HOLD = 150;
  let stop = false;
  // Each attacker re-queues the moment its download ends, from its own host (so the host cap does
  // not help: this is about fairness between organizations).
  const attacker = async (i) => {
    while (!stop) {
      try { await slots.withSlot(`org:attacker-${i}`, `evil-${i}.example`, far(), () => sleep(HOLD)); } catch (e) { if (!(e instanceof SlotTimeout)) throw e; }
    }
  };
  const runs = Array.from({ length: 18 }, (_, i) => attacker(i));
  // Steady state: every attacker has had its turn (18 / 3 rounds). An attacker still waiting for
  // its FIRST turn has held no more than the victim, and goes first by arrival: that is fair.
  await sleep(HOLD * 7);
  assert.equal(slots.stats().active, 3);
  const t0 = Date.now();
  await slots.withSlot('org:victim', 'cms.example', Date.now() + HOLD * 20, () => null);
  const waited = Date.now() - t0;
  stop = true;
  await Promise.all(runs);
  // Round-robin would be ~18 / 3 turns x HOLD = 900 ms; least-used-first is at most one HOLD.
  assert.ok(waited <= HOLD * 2, `the victim waited ${waited} ms`);
});

test('the victim keeps winning while the attackers keep going (not a one-off)', async () => {
  const slots = createSlots(LIMITS);
  const HOLD = 100;
  let stop = false;
  const attacker = async (i) => {
    while (!stop) { try { await slots.withSlot(`org:a${i}`, `a${i}.example`, far(), () => sleep(HOLD)); } catch (_) { /* */ } }
  };
  const runs = Array.from({ length: 12 }, (_, i) => attacker(i));
  await sleep(HOLD * 5);   // every attacker has had a turn (12 / 3 rounds)
  for (let k = 0; k < 5; k++) {
    const t0 = Date.now();
    await slots.withSlot('org:victim', 'cms.example', Date.now() + HOLD * 20, () => sleep(5));
    assert.ok(Date.now() - t0 <= HOLD * 2, `round ${k}: waited ${Date.now() - t0} ms`);
  }
  stop = true;
  await Promise.all(runs);
});

test('caps: never more than `concurrency` in all, one per organization, `perHost` per image host', async () => {
  const slots = createSlots(LIMITS);
  let peak = 0;
  const perTenantPeak = new Map();
  const perHostPeak = new Map();
  const job = (tenant, host) => slots.withSlot(tenant, host, far(), async () => {
    const s = slots.stats();
    peak = Math.max(peak, s.active);
    perTenantPeak.set(tenant, Math.max(perTenantPeak.get(tenant) || 0, s.byTenant[tenant]));
    perHostPeak.set(host, Math.max(perHostPeak.get(host) || 0, s.byHost[host]));
    await sleep(20);
  });
  const jobs = [];
  for (let i = 0; i < 6; i++) jobs.push(job('org:one', 'one.example'));
  for (let i = 0; i < 6; i++) jobs.push(job(`org:cdn-${i}`, 'shared-cdn.example'));
  for (let i = 0; i < 3; i++) jobs.push(job(`org:other-${i}`, `o${i}.example`));
  await Promise.all(jobs);
  assert.equal(peak, 3);
  assert.equal(perTenantPeak.get('org:one'), 1);
  assert.equal(perHostPeak.get('shared-cdn.example'), 2, 'one host never holds every slot');
  assert.deepEqual(slots.stats(), { active: 0, waiting: 0, byTenant: {}, byHost: {} });
});

test('a host at its cap does not block others: the next eligible waiter gets the slot', async () => {
  const slots = createSlots(LIMITS);
  const order = [];
  const gate = [];
  const hold = (name, tenant, host) => slots.withSlot(tenant, host, far(), () => new Promise((r) => { order.push(name); gate.push(r); }));
  const a = hold('a', 'org:a', 'slow.example');
  const b = hold('b', 'org:b', 'slow.example');
  const c = hold('c', 'org:c', 'slow.example');   // host full: waits
  const d = hold('d', 'org:d', 'fine.example');   // jumps it: its host is free
  await sleep(10);
  assert.deepEqual(order, ['a', 'b', 'd']);
  gate.shift()();   // a ends: c may go now (slow.example back to 1)
  await sleep(10);
  assert.deepEqual(order, ['a', 'b', 'd', 'c']);
  for (const g of gate) g();
  await sleep(10);
  for (const g of gate) g();
  await Promise.all([a, b, c, d]);
});

test('equal usage is served in order of arrival (round-robin among equals)', async () => {
  const slots = createSlots(() => ({ concurrency: 1, perTenant: 1, perHost: 1, windowMs: 60000 }));
  const order = [];
  let release;
  const first = slots.withSlot('org:x', 'x.example', far(), () => new Promise((r) => { release = r; }));
  const later = ['p', 'q', 'r'].map((n) => slots.withSlot(`org:${n}`, `${n}.example`, far(), () => { order.push(n); }));
  await sleep(5);
  release();
  await Promise.all([first, ...later]);
  assert.deepEqual(order, ['p', 'q', 'r']);
});

test('the tenant that held slots longer waits behind the one that did not', async () => {
  let t = 1000;
  const slots = createSlots(() => ({ concurrency: 1, perTenant: 1, perHost: 5, windowMs: 60000 }), { now: () => t });
  // heavy held a slot for 30 s, light for 1 s.
  await slots.withSlot('org:heavy', 'h', t + 1e6, async () => { t += 30000; });
  await slots.withSlot('org:light', 'h', t + 1e6, async () => { t += 1000; });
  assert.equal(slots.usage('org:heavy'), 30000);
  assert.equal(slots.usage('org:light'), 1000);
  let release;
  const busy = slots.withSlot('org:busy', 'h', t + 1e6, () => new Promise((r) => { release = r; }));
  const order = [];
  const heavy = slots.withSlot('org:heavy', 'h', t + 1e6, () => { order.push('heavy'); });
  const light = slots.withSlot('org:light', 'h', t + 1e6, () => { order.push('light'); });
  await Promise.resolve();
  release();
  await Promise.all([busy, heavy, light]);
  assert.deepEqual(order, ['light', 'heavy'], 'arrived later, served first');
  // Usage ages out of the window.
  t += 61000;
  assert.equal(slots.usage('org:heavy'), 0);
});

test('a waiter gives up at its deadline and leaves no trace in the queue', async () => {
  const slots = createSlots(() => ({ concurrency: 1, perTenant: 1, perHost: 1, windowMs: 60000 }));
  // The give-up timer is unref'd (a pass never holds a process open), so keep this test's loop alive.
  const keep = setInterval(() => {}, 20);
  let release;
  const hog = slots.withSlot('org:hog', 'h.example', far(), () => new Promise((r) => { release = r; }));
  const t0 = Date.now();
  await assert.rejects(slots.withSlot('org:v', 'v.example', Date.now() + 80, () => 'never'), SlotTimeout);
  assert.ok(Date.now() - t0 < 500);
  assert.equal(slots.stats().waiting, 0);
  await assert.rejects(slots.withSlot('org:v', 'v.example', Date.now() - 1, () => 'never'), SlotTimeout, 'a spent deadline fails at once');
  release();
  await hog;
  // A failing job releases its slot too.
  await assert.rejects(slots.withSlot('org:v', 'v.example', far(), () => { throw new Error('boom'); }), /boom/);
  assert.deepEqual(slots.stats(), { active: 0, waiting: 0, byTenant: {}, byHost: {} });
  clearInterval(keep);
});
