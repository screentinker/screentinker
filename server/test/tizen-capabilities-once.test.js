'use strict';

/*
 * QA tv3-3: the Tizen app re-emits device:register every ~60 s (FIX C, a playlist refresh), and
 * every device:registered posted the '[capabilities]' and '[keepawake]' lines to the dashboard
 * device log again: 120 repeated lines an hour. They are now posted once per app start, and again
 * only when a value (or the device) changes. Runs the real reportCmd + reportCapabilities.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP = fs.readFileSync(path.join(__dirname, '..', '..', 'tizen', 'js', 'app.js'), 'utf8');

function harness() {
  const a = APP.indexOf('  function reportCmd(level, type, msg)');
  const b = APP.indexOf('  // The name on the preview card', a);
  assert.ok(a > 0 && b > a);
  const emitted = [];
  const socket = { emit: (ev, d) => emitted.push([ev, d]) };
  const win = { STDeviceControl: { capabilities: () => win.caps }, caps: { backend: 'none', reboot: false, panel: false }, webapis: { appcommon: {} } };
  const api = new Function('socket', 'window', 'STDeviceControl', 'webapis', 'tizen',
    `var deviceId = 'dev1'; ${APP.slice(a, b)}; return { reportCapabilities: reportCapabilities, setDevice: function (d) { deviceId = d; } };`,
  )(socket, win, win.STDeviceControl, win.webapis, undefined);
  const logs = () => emitted.filter(([ev]) => ev === 'device:log').map(([, d]) => d.message);
  return { ...api, win, logs };
}

test('THE BUG: the 60 s re-register does not re-post the startup lines', () => {
  const h = harness();
  h.reportCapabilities();
  assert.deepEqual(h.logs(), [
    '[capabilities] fleet control backend=none reboot=false panel=false',
    '[keepawake] keep-awake: setScreenSaver=true tizen.power=false',
  ]);
  for (let i = 0; i < 5; i++) h.reportCapabilities();
  assert.equal(h.logs().length, 2, 'still only the startup pair');
});

test('a change is reported, and so is a new device id (re-paired or another server)', () => {
  const h = harness();
  h.reportCapabilities();
  h.win.caps = { backend: 'b2bcontrol', reboot: true, panel: true };
  h.reportCapabilities();
  assert.equal(h.logs().length, 4);
  assert.match(h.logs()[2], /backend=b2bcontrol reboot=true panel=true/);
  h.setDevice('dev2');
  h.reportCapabilities();
  assert.equal(h.logs().length, 6);
});

test('device:registered still calls it (the first one posts the lines)', () => {
  assert.match(APP, /startHeartbeat\(\);\n\s*reportCapabilities\(\);/);
});
