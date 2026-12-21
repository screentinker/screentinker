'use strict';

/*
 * M-5 (release review mesh soak): the web player cleared its pairing (enterRepairMode) on EVERY
 * device:auth-error, including the server's retryable "Not authenticated. Send device:register
 * first." (retry: true), which means "register again, keep your identity". Behind a replica whose
 * primary is slow to verify, or on a busy server, an event sent during the register unpaired the
 * screen. Runs the REAL handler body out of index.html (and legacy.html) against recording fakes.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function handlerFrom(file) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'player', file), 'utf8');
  let at = src.indexOf("socket.on('device:auth-error', ");
  if (at < 0) at = src.indexOf('socket.on("device:auth-error", ');   // legacy.html (esbuild output)
  assert.ok(at > 0, `${file}: the auth-error handler exists`);
  const open = src.indexOf('{', at);   // the body of "(data) => {" or "function (data) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
  }
  throw new Error('unbalanced');
}

function run(file, data) {
  const timers = [];
  const calls = { repair: 0, register: 0, enrolRefused: 0 };
  const scope = {
    console: { warn() {}, log() {} },
    config: { deviceId: 'dev1', deviceToken: 'tok1', paired: true, enrolKey: null },
    socket: { connected: true },
    authRetryTimer: null,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    enterRepairMode: () => { calls.repair++; },
    register: () => { calls.register++; },
    showEnrolKeyRefused: () => { calls.enrolRefused++; },
    String, RegExp,
  };
  vm.createContext(scope);
  vm.runInContext(`var __h = function (data) ${handlerFrom(file)};`, scope);
  scope.__h(data);
  return { scope, calls, timers };
}

for (const file of ['index.html', 'legacy.html']) {
  test(`${file}: a retryable auth-error keeps the pairing and registers again (debounced)`, () => {
    const r = run(file, { error: 'Not authenticated. Send device:register first.', reason: 'not_registered', retry: true });
    assert.equal(r.calls.repair, 0, 'THE BUG: the pairing was cleared on a retryable auth-error');
    assert.equal(r.scope.config.deviceId, 'dev1');
    assert.equal(r.timers.length, 1);
    assert.equal(r.timers[0].ms, 3000);
    r.timers[0].fn();
    assert.equal(r.calls.register, 1, 'registered again');
    const r2 = run(file, { error: 'Registration failed, please retry' });
    assert.equal(r2.calls.repair, 0, 'the server\'s own wording is retryable without the flag');
  });

  test(`${file}: a definite rejection still enters repair mode`, () => {
    assert.equal(run(file, { error: 'Invalid device token' }).calls.repair, 1);
    const enrol = run(file, { error: 'Unknown key', reason: 'enrol_key_unknown', retry: true });
    assert.equal(enrol.calls.repair, 1, 'a dead enrolment key is still dropped, whatever else the answer says');
    assert.equal(enrol.calls.enrolRefused, 1);
  });
}
