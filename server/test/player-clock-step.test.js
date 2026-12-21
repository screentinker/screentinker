'use strict';

/*
 * The web player's clock discipline (ingestClockSample) when the box's OWN clock steps: NTP, or a
 * board without an RTC setting the time after boot. Group sync, wall followers and zone timelines on
 * a wall all read syncedNow(), so while the offset is wrong by the step, the screen shows the wrong
 * position.
 *
 * Wall sync v2 (#1268) keeps the lowest-RTT sample of the last 8 and snaps only when THAT sample is
 * more than 1 s from the offset. After a step the window still holds samples from the old clock, and
 * one with a lower RTT kept the old offset for up to 8 heartbeats (15 s each): about 2 minutes on the
 * wrong position, where v3.4.0's filter recovered at the next heartbeat. Runs the REAL function from
 * player/index.html in a vm on a fake clock.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
const BLOCK = (() => {
  const a = SRC.indexOf('    let clockOffsetMs = 0;');
  const b = SRC.indexOf("try { localStorage.setItem('st_clock_offset'", a);
  assert.ok(a > 0 && b > a, 'the clock discipline block must exist');
  const end = SRC.indexOf('}', SRC.indexOf('\n', b)) + 1;
  // let/const at the top level of a vm script are not properties of the context; var is.
  return SRC.slice(a, end).replace(/\b(let|const) /g, 'var ');
})();

const HEARTBEAT_MS = 15000;

/** A player on a fake clock. skewMs: how far the box's clock is from the server's. */
function rig(seed, skewMs = 250) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const st = { server: 1.7e12, skew: skewMs };
  const ctx = { Date: { now: () => st.server + st.skew }, localStorage: { getItem: () => null, setItem() {} }, Math, isFinite, Number, String };
  vm.createContext(ctx);
  vm.runInContext(BLOCK, ctx);
  /** One heartbeat round trip (RTT 20..200 ms) and its ack; returns syncedNow()'s error after it. */
  function beat(rtt = 20 + Math.floor(rnd() * 180)) {
    const t1 = st.server + st.skew;
    st.server += rtt / 2; const srv = st.server; st.server += rtt / 2;
    ctx.ingestClockSample(srv, t1);
    const err = ctx.syncedNow() - st.server;
    st.server += HEARTBEAT_MS;
    return err;
  }
  return { st, beat, ctx };
}

test('a clock step over 1 s is absorbed at the first heartbeat after it, either direction', () => {
  for (const step of [2000, -5000, 3 * 3600 * 1000]) {
    for (let seed = 1; seed <= 50; seed++) {
      const r = rig(seed);
      for (let i = 0; i < 10; i++) r.beat();
      r.st.skew += step;
      const err = r.beat();
      assert.ok(Math.abs(err) < 100, `step ${step} ms, seed ${seed}: still ${Math.round(err)} ms off after the next heartbeat`);
    }
  }
});

test('ordinary jitter is still slewed, never snapped: the offset moves at most 20 ms a heartbeat', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = rig(seed);
    r.beat(); r.beat();
    for (let i = 0; i < 40; i++) {
      const before = r.ctx.clockOffsetMs;
      r.beat();
      assert.ok(Math.abs(r.ctx.clockOffsetMs - before) <= 20, `seed ${seed}: offset moved ${r.ctx.clockOffsetMs - before} ms in one heartbeat`);
    }
  }
});

test('one slow round trip whose own uncertainty explains the gap does not snap the offset', () => {
  const r = rig(3);
  for (let i = 0; i < 10; i++) r.beat(40);
  const settled = r.ctx.clockOffsetMs;
  // A 4.8 s round trip whose reply came back almost at once: the sample is ~2.4 s off, but rtt/2
  // says it may be. The clock did not step, so the offset must not jump.
  const t1 = r.st.server + r.st.skew;
  r.st.server += 10; const srv = r.st.server; r.st.server += 4790;
  r.ctx.ingestClockSample(srv, t1);
  assert.ok(Math.abs(r.ctx.clockOffsetMs - settled) <= 20, `offset jumped ${r.ctx.clockOffsetMs - settled} ms on one slow sample`);
});
