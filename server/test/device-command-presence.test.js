'use strict';
/* #1311: the presence sensor setting, from the dashboard to a Raspberry Pi, and what the Pi reports back. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ALLOWED_COMMANDS, MESH_COMMANDS, validateCommand } = require('../lib/device-command');
const caps = require('../lib/player-capabilities');

const ok = (sensor) => validateCommand('set_presence_sensor', { sensor }).ok;

test('a pin on the header and 1 to 240 minutes, or none; nothing else', () => {
  assert.ok(ALLOWED_COMMANDS.includes('set_presence_sensor'));
  assert.ok(ok({ pin: 17, minutes: 10 }) && ok({ pin: 2, minutes: 1, active_low: true }) && ok({ pin: 27, minutes: 240, active_low: false }) && ok(null));
  for (const bad of [undefined, 1, 'x', [], {}, { pin: 1, minutes: 5 }, { pin: 28, minutes: 5 }, { pin: '17', minutes: 5 }, { pin: 17 }, { pin: 17, minutes: 0 }, { pin: 17, minutes: 241 }, { pin: 17, minutes: 1.5 }, { pin: 17, minutes: 5, active_low: 'yes' }]) assert.equal(ok(bad), false, JSON.stringify(bad));
  assert.equal(validateCommand('set_presence_sensor').ok, false);
});

test('only a player that says it has the pins is sent it, and no other server may', () => {
  const pi = (c) => ({ platform: 'linux', capabilities: JSON.stringify(c) });
  assert.equal(caps.commandAllowed(pi(['display.presence_sensor']), 'set_presence_sensor').ok, true);
  assert.equal(caps.commandAllowed(pi(['display.power']), 'set_presence_sensor').ok, false);
  assert.equal(caps.commandAllowed({ platform: 'linux' }, 'set_presence_sensor').ok, false, 'in no baseline');
  if (MESH_COMMANDS) assert.ok(!MESH_COMMANDS.includes('set_presence_sensor'));
});

test('what a player reports is stored as known keys only', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'ws', 'deviceSocket.js'), 'utf8');
  const i = src.indexOf('const PRESENCE_STATES'), clean = vm.runInNewContext(`${src.slice(i, src.indexOf('\n}\n', i) + 2)}; cleanPresence`, { JSON, Number });
  assert.equal(clean({ pin: 17, minutes: 10, active_low: true, state: 'ok', html: '<b>' }), '{"pin":17,"minutes":10,"active_low":true,"state":"ok"}');
  assert.equal(JSON.parse(clean({ pin: 17, minutes: 10, state: '<img>' })).state, 'error');
  for (const none of [null, undefined, 'x', {}, { pin: '17', minutes: 10 }, { pin: 99, minutes: 10 }]) assert.equal(clean(none), null);
});
