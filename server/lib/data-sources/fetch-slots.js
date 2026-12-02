'use strict';

/*
 * #1012: the fetch slots data-source images (#940) download in, shared FAIRLY by organization.
 *
 * The slots are process-wide and a process serves many tenants (a tenant is an organization, see
 * images.js tenantOf). Three caps bound who may hold one:
 *
 *   - concurrency       slots in all;
 *   - perTenant         slots one organization may hold at once;
 *   - perHost           slots one image HOST may hold at once. POLITENESS ONLY: a busy shared CDN
 *                       is not hammered and one ordinary slow server does not take every slot.
 *                       It is NOT protection against an attacker, who can spread over wildcard
 *                       subdomains, a trailing dot or redirects (the key is the first URL's
 *                       hostname). The protection is the per-tenant ranking below.
 *
 * ⚠️ WHO GETS A FREED SLOT: THE WAITING TENANT THAT HAS HELD SLOTS THE LEAST, NOT THE NEXT IN LINE.
 * #1000 handed freed slots round-robin by organization. That is fair per TURN, not per TIME: with
 * ~18 accounts each pointing at a slow-drip server, every attacker turn held a slot for the whole
 * download timeout, a victim joining the line waited ~18 turns / 3 slots x 20 s, which is the whole
 * pass budget, gave up, and rejoined at the back on its next pass. For as long as the attackers kept
 * it up, its pictures never updated. Ranked by slot TIME held in the last `windowMs` (finished holds
 * plus the time running holds have taken so far), a tenant that has not fetched lately is served
 * the moment any slot frees: its wait is bounded by ONE download timeout, however many accounts are
 * holding slots. A slow host costs its own tenant the turns it held; equal usage falls back to the
 * order of arrival, which is round-robin among equals.
 *
 * Each waiter still gives up at its own deadline (SlotTimeout), so a pass never waits past its time
 * budget; the picture is fetched on a later pass, and the last good one stays on screen.
 *
 * Plain data and timers, no I/O: tests drive it directly (test/data-source-image-slots.test.js).
 */

class SlotTimeout extends Error {}

/**
 * `limits` is read on every decision (a getter, or an object whose fields tests may change):
 * { concurrency, perTenant, perHost, windowMs }. `now` is injectable for tests.
 */
function createSlots(limits, { now = () => Date.now() } = {}) {
  const L = typeof limits === 'function' ? limits : () => limits;
  let active = 0;
  const byTenant = new Map();   // tenant -> slots held
  const byHost = new Map();     // host -> slots held
  const running = new Map();    // tenant -> Set of its holds in progress ({ start } in ms)
  const spent = new Map();      // tenant -> [[endMs, heldMs], ...] finished holds in the window
  const waiters = [];           // { tenant, host, seq, grant, timer }
  let seq = 0;

  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const dec = (m, k) => { const n = (m.get(k) || 1) - 1; if (n > 0) m.set(k, n); else m.delete(k); };

  /** Slot milliseconds `tenant` has held within the window, running holds included. */
  function usage(tenant, at = now()) {
    const windowMs = L().windowMs;
    let ms = 0;
    const done = spent.get(tenant);
    if (done) {
      const live = done.filter(([end]) => at - end < windowMs);
      if (live.length) spent.set(tenant, live); else spent.delete(tenant);
      for (const [, held] of live) ms += held;
    }
    const run = running.get(tenant);
    if (run) for (const h of run) ms += Math.max(0, at - h.start);
    return ms;
  }

  const eligible = (w) => (byTenant.get(w.tenant) || 0) < L().perTenant && (byHost.get(w.host) || 0) < L().perHost;

  /** Hand free slots to the best eligible waiters. */
  function pump() {
    while (active < L().concurrency && waiters.length) {
      const at = now();
      const cache = new Map();
      let best = -1;
      let bestUse = Infinity;
      for (let i = 0; i < waiters.length; i++) {
        const w = waiters[i];
        if (!eligible(w)) continue;
        if (!cache.has(w.tenant)) cache.set(w.tenant, usage(w.tenant, at));
        const u = cache.get(w.tenant);
        // Strictly less: among equals the earlier arrival (waiters stay in arrival order) wins.
        if (u < bestUse) { best = i; bestUse = u; }
      }
      if (best < 0) return;
      const [w] = waiters.splice(best, 1);
      clearTimeout(w.timer);
      w.grant();
    }
  }

  function take(tenant, host) {
    active += 1;
    inc(byTenant, tenant);
    inc(byHost, host);
    const token = { start: now() };
    if (!running.has(tenant)) running.set(tenant, new Set());
    running.get(tenant).add(token);
    return token;
  }

  function release(tenant, host, token) {
    active -= 1;
    dec(byTenant, tenant);
    dec(byHost, host);
    const run = running.get(tenant);
    if (run) { run.delete(token); if (!run.size) running.delete(tenant); }
    const end = now();
    if (!spent.has(tenant)) spent.set(tenant, []);
    spent.get(tenant).push([end, Math.max(0, end - token.start)]);
    // Bounded memory: past many tenants, drop every finished hold outside the window.
    if (spent.size > 1000) for (const t of [...spent.keys()]) usage(t, end);
    pump();
  }

  /** Run fn in a slot for `tenant` fetching from `host`, waiting at most until `deadline` (epoch ms). */
  async function withSlot(tenant, host, deadline, fn) {
    host = String(host || '').toLowerCase();
    const token = await new Promise((resolve, reject) => {
      const w = { tenant, host, seq: ++seq, timer: null, grant: () => resolve(take(tenant, host)) };
      waiters.push(w);
      pump();
      if (waiters.includes(w)) {
        const wait = deadline - now();
        const giveUp = () => {
          const at = waiters.indexOf(w);
          if (at >= 0) waiters.splice(at, 1);
          reject(new SlotTimeout());
        };
        if (wait <= 0) return giveUp();
        w.timer = setTimeout(giveUp, wait);
        w.timer.unref?.();
      }
    });
    try { return await fn(); } finally { release(tenant, host, token); }
  }

  function stats() {
    return { active, waiting: waiters.length, byTenant: Object.fromEntries(byTenant), byHost: Object.fromEntries(byHost) };
  }

  function reset() {
    for (const w of waiters) clearTimeout(w.timer);
    waiters.length = 0;
    active = 0;
    byTenant.clear(); byHost.clear(); running.clear(); spent.clear();
  }

  return { withSlot, usage, stats, reset };
}

module.exports = { createSlots, SlotTimeout };
