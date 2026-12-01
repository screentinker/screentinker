'use strict';

/*
 * #964: Identify a screen (lib/identify.js, lib/device-command.js).
 *
 *   - it is an allowed command, gated on display.identify, which is in no baseline: a player that
 *     has not shipped the overlay is told 'unsupported' instead of the button reporting 'sent'
 *   - the payload is built HERE: name, link and QR come from the server, a caller's name/url are
 *     dropped, and only duration_sec is the caller's (clamped 3..60, default 10)
 *   - live only: an offline screen is not queued an overlay nobody will be looking at
 *   - the QR rows are the QR of the link, square, '0'/'1'
 *   - it is not a LAN, write-token, mesh, admin-only or corporate-gated command
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-identify-'));
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-identify';

const QRCode = require('qrcode');
const cmd = require('../lib/device-command');
const caps = require('../lib/player-capabilities');
const identify = require('../lib/identify');

const DECLARES = { id: 'dev-1', name: 'Lobby 2', platform: 'android', capabilities: JSON.stringify(['display.identify']) };
const LACKS = { id: 'dev-2', name: 'Old panel', platform: 'android', capabilities: JSON.stringify(['display.power']) };

function liveNs(id) {
  const sent = [];
  return {
    sent,
    adapter: { rooms: new Map([[id, new Set(['sock'])]]) },
    to: () => ({ emit: (ev, data) => sent.push({ ev, data }) }),
  };
}

test('identify is allowed, gated on display.identify, and in no baseline', () => {
  assert.ok(cmd.ALLOWED_COMMANDS.includes('identify'));
  assert.ok(caps.CAPABILITIES.includes('display.identify'));
  assert.deepEqual(caps.capabilitiesForCommand('identify'), ['display.identify']);
  for (const [family, list] of Object.entries(caps.BASELINE)) {
    assert.ok(!list.includes('display.identify'), `${family} baseline must not grant display.identify`);
  }
  assert.equal(cmd.deliverCommand(liveNs(LACKS.id), LACKS, 'identify', {}).status, 'unsupported');
});

test('⚠️ not a LAN, write-token, mesh or admin-only command', () => {
  for (const list of ['LOCAL_API_COMMANDS', 'WRITE_SCOPE_COMMANDS', 'MESH_COMMANDS', 'ADMIN_ONLY_COMMANDS']) {
    assert.ok(!cmd[list].includes('identify'), `${list} must not include identify`);
  }
});

test('⚠️ the payload is the server\'s: name, link and QR; a caller\'s name/url are dropped', () => {
  const ns = liveNs(DECLARES.id);
  const r = cmd.deliverCommand(ns, DECLARES, 'identify',
    { name: 'FAKE', url: 'https://evil.example/', qr: { rows: ['1'] }, duration_sec: 15 },
    { origin: 'https://signage.example.com' });
  assert.equal(r.status, 'sent');
  assert.equal(ns.sent.length, 1);
  const { ev, data } = ns.sent[0];
  assert.equal(ev, 'device:command');
  assert.equal(data.type, 'identify');
  assert.equal(data.payload.name, 'Lobby 2');
  assert.equal(data.payload.url, 'https://signage.example.com/app#/device/dev-1');
  assert.equal(data.payload.duration_sec, 15);
  const expect = QRCode.create(data.payload.url, { errorCorrectionLevel: 'M' }).modules.size;
  assert.equal(data.payload.qr.size, expect);
  assert.equal(data.payload.qr.rows.length, expect);
  for (const row of data.payload.qr.rows) assert.match(row, new RegExp(`^[01]{${expect}}$`));
});

test('the QR rows are the QR of the link', () => {
  const url = 'https://signage.example.com/app#/device/dev-1';
  const { size, rows } = identify.qrRows(url);
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) assert.equal(rows[y][x] === '1', !!qr.modules.data[y * size + x]);
  }
});

test('duration is clamped to 3..60, default 10', () => {
  assert.equal(identify.buildPayload(DECLARES, {}).duration_sec, 10);
  assert.equal(identify.buildPayload(DECLARES, { duration_sec: 1 }).duration_sec, 3);
  assert.equal(identify.buildPayload(DECLARES, { duration_sec: 600 }).duration_sec, 60);
  assert.equal(identify.buildPayload(DECLARES, { duration_sec: '12' }).duration_sec, 12);
});

test('no public origin (or a loopback one): the name alone, no link, no QR', () => {
  const saved = process.env.APP_URL;
  delete process.env.APP_URL;
  try {
    const p = identify.buildPayload(DECLARES, {}, '');
    assert.equal(p.name, 'Lobby 2');
    assert.equal(p.url, undefined);
    assert.equal(p.qr, undefined);
    assert.equal(identify.buildPayload(DECLARES, {}, 'http://localhost:3001').url, undefined);
    assert.equal(identify.buildPayload(DECLARES, {}, 'http://127.0.0.1:3001').url, undefined);
    process.env.APP_URL = 'https://app.example.com/';
    assert.equal(identify.buildPayload(DECLARES, {}, '').url, 'https://app.example.com/app#/device/dev-1');
  } finally {
    if (saved === undefined) delete process.env.APP_URL; else process.env.APP_URL = saved;
  }
});

test('a screen with no name shows its id', () => {
  assert.equal(identify.buildPayload({ id: 'dev-9' }, {}).name, 'dev-9');
});

test('⚠️ live only: an offline screen is not queued an overlay', () => {
  const ns = { adapter: { rooms: new Map() } };
  assert.equal(cmd.deliverCommand(ns, DECLARES, 'identify', {}).status, 'offline');
});

test('validateCommand: only a numeric duration_sec is the caller\'s to send', () => {
  assert.deepEqual(cmd.validateCommand('identify', undefined), { ok: true });
  assert.deepEqual(cmd.validateCommand('identify', { duration_sec: 20 }), { ok: true });
  assert.equal(cmd.validateCommand('identify', { duration_sec: 'soon' }).ok, false);
  assert.equal(cmd.validateCommand('identify', []).ok, false);
});
