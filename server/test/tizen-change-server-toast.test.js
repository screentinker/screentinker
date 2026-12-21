'use strict';

/*
 * qa-tv-3: Return -> "Change server" on a paired Tizen TV showed the setup form with a sticky
 * "Reconnecting…" pill. socket.disconnect() fires 'disconnect' synchronously (socket.io v4), and
 * that handler puts up the sticky toast; nothing cleared it until the next successful connect.
 *
 * Runs the real toast helpers, the real 'disconnect' handler and the real backToServerPrompt
 * against fakes, with a socket whose disconnect() fires its handler synchronously like v4 does.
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

function harness() {
  const toastSrc = slice('  var toastTimer = null;', '  // Keep the screen awake');
  const onDisconnect = slice("    socket.on('disconnect', function", "    socket.on('device:registered'");
  const backSrc = slice('  function backToServerPrompt()', '  var elExitDialog');
  const promptSrc = slice('  function showServerPrompt()', "  elReset.addEventListener('click', function");
  const classes = () => {
    const set = new Set();
    return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) };
  };
  const elToast = { textContent: '', classList: classes() };
  elToast.classList.add('hidden');
  const elUrl = { value: '', focus() {} };
  const elSetupStatus = { textContent: '', className: '' };
  const handlers = {};
  const socket = {
    on(ev, fn) { handlers[ev] = fn; },
    disconnect() { if (handlers.disconnect) handlers.disconnect('io client disconnect'); },   // v4: synchronous
  };
  const shown = [];
  const fns = new Function(
    'elToast', 'socket', 'elUrl', 'elSetupStatus', 'elSetup', 'show', 'teardownSession', 'stopHeartbeat', 'mono', 'serverUrl', 'navigator', 'setTimeout', 'clearTimeout',
    'offlinePlaysLinkChanged',
    `var authenticated = true, disconnectedAtMono = 0, linkLostDuringGap = false, gapClose = null;
     function describeClose() { return null; }
     ${toastSrc}
     ${onDisconnect}
     ${promptSrc}
     ${backSrc}
     return { toast: toast, backToServerPrompt: backToServerPrompt };`,
  )(elToast, socket, elUrl, elSetupStatus, 'setup', (el) => shown.push(el), () => {}, () => {}, () => 1, 'http://x', { onLine: true },
    () => 1, () => {}, () => {});
  return { ...fns, elToast, elSetupStatus, elUrl, handlers, shown, toastVisible: () => !elToast.classList.contains('hidden') };
}

test('a dropped link still shows the sticky "Reconnecting…"', () => {
  const h = harness();
  h.handlers.disconnect('transport close');
  assert.equal(h.toastVisible(), true);
  assert.match(h.elToast.textContent, /Reconnecting/);
});

test('THE BUG: "Change server" leaves no "Reconnecting…" on the setup form', () => {
  const h = harness();
  h.backToServerPrompt();
  assert.deepEqual(h.shown, ['setup']);
  assert.equal(h.toastVisible(), false, 'the app disconnected on purpose; it is not reconnecting');
});

test('...nor an older banner that was already up', () => {
  const h = harness();
  h.toast('Reconnecting…', true);   // e.g. the link had dropped before the operator pressed Return
  h.backToServerPrompt();
  assert.equal(h.toastVisible(), false);
});

// QA pass 8 devices-p8-4: the pairing screen's own "Change server" button (#resetBtn) takes the same
// socket.disconnect() path, so it must clear the toast the same way.
function resetHarness() {
  const toastSrc = slice('  var toastTimer = null;', '  // Keep the screen awake');
  const onDisconnect = slice("    socket.on('disconnect', function", "    socket.on('device:registered'");
  const resetSrc = slice("  elReset.addEventListener('click', function", '  // TV remote RETURN key');
  const promptSrc = slice('  function showServerPrompt()', "  elReset.addEventListener('click', function");
  const classes = () => {
    const set = new Set();
    return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) };
  };
  const elToast = { textContent: '', classList: classes() };
  elToast.classList.add('hidden');
  const handlers = {};
  const socket = {
    on(ev, fn) { handlers[ev] = fn; },
    disconnect() { if (handlers.disconnect) handlers.disconnect('io client disconnect'); },
  };
  let resetClick = null;
  const elReset = { addEventListener(ev, fn) { if (ev === 'click') resetClick = fn; } };
  const elSetupStatus = { textContent: '', className: '' };
  const shown = [];
  const fns = new Function(
    'elToast', 'socket', 'elReset', 'elUrl', 'elSetupStatus', 'elSetup', 'show', 'teardownSession', 'stopHeartbeat', 'mono', 'navigator', 'setTimeout', 'clearTimeout',
    'del', 'LS', 'clearOfflinePlan', 'clearOfflinePlays',
    `var authenticated = true, disconnectedAtMono = 0, linkLostDuringGap = false, gapClose = null;
     function describeClose() { return null; }
     var suspension = null, deviceId = 'd', deviceToken = 't', serverUrl = 'http://x';
     ${toastSrc}
     ${onDisconnect}
     ${promptSrc}
     ${resetSrc}
     return { toast: toast };`,
  )(elToast, socket, elReset, { focus() {} }, elSetupStatus, 'setup', (el) => shown.push(el), () => {}, () => {}, () => 1, { onLine: true },
    () => 1, () => {}, () => {}, {}, () => {}, () => {});
  return { ...fns, click: () => resetClick(), shown, elSetupStatus, toastVisible: () => !elToast.classList.contains('hidden') };
}

test('devices-p8-4: the pairing screen "Change server" (#resetBtn) leaves no "Reconnecting…"', () => {
  const h = resetHarness();
  h.click();
  assert.deepEqual(h.shown, ['setup']);
  assert.equal(h.toastVisible(), false);
});

test('devices-p8-4: ...nor an older banner that was already up', () => {
  const h = resetHarness();
  h.toast('Reconnecting…', true);
  h.click();
  assert.equal(h.toastVisible(), false);
});

// QA pass 9 devices-p9-2: the pairing screen's Change server left doConnect's "Connecting…" under
// the Connect button. Both ways to the form now share one reset (showServerPrompt).
test('devices-p9-2: the pairing screen "Change server" clears the old "Connecting…" line', () => {
  const h = resetHarness();
  h.elSetupStatus.textContent = 'Connecting…';
  h.elSetupStatus.className = 'status';
  h.click();
  assert.equal(h.elSetupStatus.textContent, '');
  assert.equal(h.elSetupStatus.className, 'status');
  assert.deepEqual(h.shown, ['setup']);
});

test('devices-p9-2: Return > Change server clears it too, and fills in the server it left', () => {
  const h = harness();
  h.elSetupStatus.textContent = 'Could not reach server: x';
  h.elSetupStatus.className = 'status error';
  h.backToServerPrompt();
  assert.equal(h.elSetupStatus.textContent, '');
  assert.equal(h.elSetupStatus.className, 'status');
  assert.equal(h.elUrl.value, 'http://x');
});

test('devices-p9-2: both paths go through the one helper, so they cannot drift again', () => {
  const back = slice('  function backToServerPrompt()', '  var elExitDialog');
  const reset = slice("  elReset.addEventListener('click', function", '  // TV remote RETURN key');
  assert.match(back, /showServerPrompt\(\)/);
  assert.match(reset, /showServerPrompt\(\)/);
  for (const src of [back, reset]) {
    assert.doesNotMatch(src, /socket\.disconnect|clearToast|show\(elSetup\)/, 'no second copy of the reset');
  }
});
