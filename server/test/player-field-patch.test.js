'use strict';

/*
 * #790 live field patch — the PLAYER half, asserted against player/index.html as text (the player
 * is a single-file SPA these tests read, not execute). The properties that keep it correct and safe:
 *   - it adopts the new widget_rev on matching items, so the playlist-update that follows does not
 *     reload what was just patched, and a later rotation uses the new rev;
 *   - it patches the live slide iframe(s) by postMessage and reloads only when nothing acks;
 *   - a failure never takes the player down.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
const handler = (() => {
  const i = SRC.indexOf("socket.on('device:field-patch'");
  assert.ok(i >= 0, 'the player must handle device:field-patch');
  let p = SRC.indexOf('(', i); let depth = 0;
  for (let j = p; j < SRC.length; j++) { const c = SRC[j]; if (c === '(') depth++; else if (c === ')') { depth--; if (depth === 0) return SRC.slice(i, j + 1); } }
  throw new Error('handler not balanced');
})();

test('adopts the new rev on matching items so the follow-up playlist-update is a no-op', () => {
  assert.match(handler, /it\.widget_rev\s*=\s*patchedRev\(it, data\)/, 'the item rev is advanced through patchedRev');
  assert.match(handler, /ids\.has\(it\.widget_id\)/, 'only items bound to the pushed widgets are touched');
});

/*
 * The rev the player adopts must EQUAL the rev the next playlist-update carries, or the player
 * re-renders the slide right after patching it (a black flash on a video wall). That payload rev is
 * updated_at + the render epoch + media / location salts, so it is never the bare updated_at the
 * patch used to set. Run the real function from the page, against that arithmetic.
 */
const patchedRev = (() => {
  const i = SRC.indexOf('function patchedRev(item, data)');
  assert.ok(i >= 0, 'the player must define patchedRev');
  let depth = 0;
  for (let j = SRC.indexOf('{', i); j < SRC.length; j++) {
    if (SRC[j] === '{') depth++;
    else if (SRC[j] === '}') { depth--; if (depth === 0) return new Function(`${SRC.slice(i, j + 1)}; return patchedRev;`)(); }
  }
  throw new Error('patchedRev not balanced');
})();

test('patchedRev lands exactly on the next payload rev, salts and all', () => {
  const epoch = 777, mediaSalt = 3;                        // what ws/deviceSocket.js adds to updated_at
  const payloadRev = (updatedAt) => updatedAt + epoch + mediaSalt;
  const item = { widget_id: 'w1', widget_rev: payloadRev(1000) };
  const data = { rev: 1500, revs: { w1: [1000, 1500] }, widgetIds: ['w1'], fields: {} };
  assert.equal(patchedRev(item, data), payloadRev(1500), 'the follow-up playlist-update matches: no re-render');
  assert.notEqual(data.rev, payloadRev(1500), 'the bare updated_at the player used to adopt never matched');
  // Two patches before the playlist-update catches up: still exact.
  item.widget_rev = patchedRev(item, data);
  assert.equal(patchedRev(item, { revs: { w1: [1500, 1505] } }), payloadRev(1505));
});

test('patchedRev falls back to the old behaviour when the server sends no usable revs', () => {
  assert.equal(patchedRev({ widget_id: 'w1', widget_rev: 10 }, { rev: 99 }), 99, 'an older server: adopt `rev` as before');
  assert.equal(patchedRev({ widget_id: 'w1', widget_rev: 10 }, { rev: 99, revs: { other: [1, 2] } }), 99, 'not this widget');
  assert.equal(patchedRev({ widget_id: 'w1', widget_rev: 10 }, { rev: 99, revs: { w1: ['x', 2] } }), 99, 'not numbers');
  assert.equal(patchedRev({ widget_id: 'w1', widget_rev: 10 }, {}), 10, 'nothing at all: keep what we hold');
});

test('patches the live iframe(s) and reloads only when nothing acks', () => {
  assert.match(handler, /postMessage\(\{ type: 'st-ds-patch'/, 'posts the patch to the slide agent');
  assert.match(handler, /st-ds-patch-ack/, 'listens for the agent ack');
  assert.match(handler, /if \(!acked && playlist\[currentIndex\] === target\) \{ try \{ renderContent\(target\)/,
    'falls back to an in-place reload of the PATCHED item only, when no slide confirmed the patch');
  assert.doesNotMatch(handler, /try \{ playCurrentItem\(\)/,
    'playCurrentItem would restart whatever is on screen 1.5s later and log a second play_start');
});

test('does nothing visible when the matching widget is not currently on screen', () => {
  assert.match(handler, /if \(!currentOnScreen\) return/, 'off-screen items only get their rev updated for the next rotation');
});

test('a patch can never crash the player', () => {
  assert.match(handler, /catch \(e\) \{[^}]*player[^}]*\}/, 'the whole handler is wrapped so a bad message is swallowed');
});
