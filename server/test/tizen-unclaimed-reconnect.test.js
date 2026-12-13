'use strict';

/*
 * QA tv2-1: a Tizen screen that was never claimed and restarts (power cycle, app relaunch) boots with
 * its stored id/token, and used to land on "No content assigned yet" with no pairing code: the
 * server answered the reconnect 'online', the app shows its card only on 'provisioning', and the
 * empty playlist-update that follows hid the card anyway.
 *
 * Runs the real device:registered and device:paired handlers and the real stage switch from
 * onPlaylist against fakes. Every name the slices touch that the test does not care about resolves
 * to a no-op through a `with` scope. The server side is in pair-link-qr.test.js.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'app.js'), 'utf8');

function slice(from, to) {
  const a = APP.indexOf(from), b = APP.indexOf(to, a);
  assert.ok(a > 0 && b > a, 'found: ' + from);
  return APP.slice(a, b);
}

function el(name, hidden) {
  const set = new Set(hidden ? ['hidden'] : []);
  return { name, textContent: '', classList: { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) } };
}

// A no-op that is also every property of itself, so `kioskOutbox.onRegistered()` and the like run.
const NOOP = new Proxy(function () {}, { get: () => NOOP, apply: () => undefined });

// The harness's own variables: these must resolve to the function scope, not the `with` object.
const OWN = new Set(['awaitingClaim', 'pairLink', 'stage']);

function harness() {
  const registered = slice("    socket.on('device:registered', function", "    // v4 degrade-safe ARM");
  const paired = slice("    socket.on('device:paired', function", "    socket.on('device:unpaired'");
  const stageSwitch = slice('    // Not while the screen is unclaimed (QA tv2-1)', '\n\n', ) + '\n';
  const showSrc = slice('  function show(el) {', '\n');
  const showPairingSrc = slice('  function showPairing() {', '  /*');
  const elSetup = el('setup', true), elPairing = el('pairing', true), elStage = el('stage', false);
  const handlers = {};
  const scope = new Proxy({
    socket: { on(ev, fn) { handlers[ev] = fn; }, emit() {} },
    elSetup, elPairing, elStage, elPairCode: el('code'),
    pairingCode: () => '815295',
  }, {
    has: (t, k) => typeof k === 'string' && !OWN.has(k) && !(k in globalThis && !(k in t)),
    get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : NOOP),   // no Symbol.unscopables
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const api = new Function('scope', `
    var awaitingClaim = false, pairLink = null;
    with (scope) {
      ${showSrc}
      ${showPairingSrc}
      ${registered}
      ${paired}
      var stage = function () { ${stageSwitch} };
    }
    return { stage: stage, claim: function () { return awaitingClaim; } };`)(scope);
  const visible = () => [elSetup, elPairing, elStage].filter((e) => !e.classList.contains('hidden')).map((e) => e.name);
  return { ...api, handlers, visible, scope };
}

test('THE BUG: an unclaimed screen that reconnects shows its code, and the empty playlist that follows keeps it up', () => {
  const h = harness();
  assert.deepEqual(h.visible(), ['stage'], 'a stored id/token boots to the stage (cached payload)');
  h.handlers['device:registered']({ device_id: 'd1', device_token: 't', status: 'provisioning' });
  assert.deepEqual(h.visible(), ['pairing']);
  assert.equal(h.scope.elPairCode.textContent, '815295');
  h.stage();   // onPlaylist's stage switch for the {assignments:[]} payload sent right after
  assert.deepEqual(h.visible(), ['pairing'], 'the pairing card stays up until device:paired');
  h.handlers['device:paired']({ device_id: 'd1' });
  assert.deepEqual(h.visible(), ['stage']);
  assert.equal(h.claim(), false);
});

test('an older server that answers online but sends a pair_link (unclaimed only) still shows the code', () => {
  const h = harness();
  h.handlers['device:registered']({ device_id: 'd1', device_token: 't', status: 'online', pair_link: { url: 'https://x.test/app#/pair?code=815295', qr: { rows: [] } } });
  assert.deepEqual(h.visible(), ['pairing']);
  h.stage();
  assert.deepEqual(h.visible(), ['pairing']);
});

test('a claimed screen reconnecting online stays on its content', () => {
  const h = harness();
  h.handlers['device:registered']({ device_id: 'd1', device_token: 't', status: 'online' });
  assert.deepEqual(h.visible(), ['stage']);
  h.stage();
  assert.deepEqual(h.visible(), ['stage']);
});
