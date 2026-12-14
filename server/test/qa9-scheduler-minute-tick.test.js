'use strict';

/*
 * QA pass 9 fresh9-3: the scheduler ticks on the wall-clock minute (just after :00), not every 60 s
 * counted from the server's start second, so a schedule override starts and ends within about a
 * second of its minute. Driven with a fake clock: no real timer is armed.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa9-sched-'));
const scheduler = require('../services/scheduler');

test('msToNextTick lands just after the next minute boundary', () => {
  const base = Date.UTC(2026, 11, 13, 23, 0, 0);
  assert.equal(scheduler.msToNextTick(base + 45000), 15500);   // booted at :45 -> first tick at :00.5
  assert.equal(scheduler.msToNextTick(base + 22000), 38500);
  assert.equal(scheduler.msToNextTick(base + 500), 60000);     // exactly on the tick: the next minute's
  assert.equal(scheduler.msToNextTick(base + 200), 300);       // woken a little early: this minute's tick
  assert.equal(scheduler.msToNextTick(base + 59999), 501);
});

test('every tick fires within a second of the minute, re-aligned each time, however late a timer ran', () => {
  let clock = Date.UTC(2026, 11, 13, 22, 59, 50) + 137;   // a server booted at an odd second
  const armed = [];
  const evaluations = [];
  const fakeIo = { of: () => { evaluations.push(clock); return null; } };
  scheduler.startScheduler(fakeIo, { now: () => clock, setTimeout: (fn, ms) => { armed.push({ fn, ms }); } });
  assert.equal(armed.length, 1, 'one timer armed at start');
  for (let i = 0; i < 5; i++) {
    const { fn, ms } = armed.shift();
    // Real timers fire late: add some drift (and a slow tick) on every round.
    clock += ms + (i * 120);
    fn();
    assert.equal(armed.length, 1, 'each tick arms exactly one next tick');
  }
  assert.equal(evaluations.length, 5);
  for (const at of evaluations) {
    const into = at % 60000;
    assert.ok(into >= 500 && into < 1500, `tick at ${new Date(at).toISOString()} is just after the minute`);
  }
  // Consecutive minutes, none skipped or doubled.
  for (let i = 1; i < evaluations.length; i++) {
    assert.equal(Math.floor(evaluations[i] / 60000) - Math.floor(evaluations[i - 1] / 60000), 1);
  }
});

test('a tick that throws still arms the next one', () => {
  let clock = Date.UTC(2026, 11, 13, 10, 0, 30);
  const armed = [];
  const origError = console.error;
  console.error = () => {};
  try {
    scheduler.startScheduler({ of: () => { throw new Error('boom'); } }, { now: () => clock, setTimeout: (fn, ms) => armed.push({ fn, ms }) });
    const { fn, ms } = armed.shift();
    clock += ms;
    fn();
    assert.equal(armed.length, 1);
  } finally { console.error = origError; }
});
