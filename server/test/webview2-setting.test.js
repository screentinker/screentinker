'use strict';

// #1281: the per-screen switch that lets the native Windows player show full-screen web items in
// Microsoft Edge WebView2 (native logic/web_engine.py, ui/webview2_host.py).
//
//   - devices.webview2 (0 by default) is set with PUT /api/devices/:id { webview2 } and logged
//   - the payload carries web_engine: 'webview2' ONLY for a screen that has it on; every other
//     screen's payload is byte-for-byte what it was
//   - the dashboard offers the toggle on Windows players only, and sends it only when it rendered
//   - it is a per-PC setting, never copied with a screen's configuration

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-wv2-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { Server } = require('socket.io');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const copy = require('../lib/device-config-copy');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const WS = 'ws-wv2';
const PL = 'pl-wv2';
let buildPlaylistPayload;

before(() => {
  const httpServer = http.createServer(); const io = new Server(httpServer); setupDeviceSocket(io);
  buildPlaylistPayload = setupDeviceSocket.buildPlaylistPayload;
  db.prepare('INSERT INTO users (id, email) VALUES (?,?)').run('u', 'wv2@example.test');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?,?,?)').run('org-wv2', 'Org', 'u');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?,?,?)').run(WS, 'org-wv2', 'WS');
  db.prepare('INSERT INTO content (id, workspace_id, filename, mime_type, file_size, filepath, remote_url, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run('c-yt', WS, 'live', 'video/youtube', 0, '', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 1000, 1000);
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?,?,?,?)').run(PL, 'u', WS, 'wv2');
  db.prepare('INSERT INTO playlist_items (playlist_id, content_id, sort_order, duration_sec) VALUES (?,?,?,?)').run(PL, 'c-yt', 0, 30);
  db.prepare('UPDATE playlists SET published_snapshot = ? WHERE id = ?')
    .run(JSON.stringify([{ content_id: 'c-yt', mime_type: 'video/youtube', duration_sec: 30 }]), PL);
  const add = db.prepare('INSERT INTO devices (id, name, playlist_id, workspace_id, platform, client_type) VALUES (?,?,?,?,?,?)');
  add.run('d-on', 'on', PL, WS, 'windows/10.0.19045', 'win');
  add.run('d-off', 'off', PL, WS, 'windows/10.0.19045', 'win');
  db.prepare('UPDATE devices SET webview2 = 1 WHERE id = ?').run('d-on');
});
after(() => { try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

test('the column exists and is off for every existing screen', () => {
  assert.equal(db.prepare('SELECT webview2 FROM devices WHERE id = ?').get('d-off').webview2, 0);
});

test('the payload carries web_engine only for a screen that switched it on', () => {
  const on = buildPlaylistPayload('d-on');
  const off = buildPlaylistPayload('d-off');
  assert.equal(on.web_engine, 'webview2');
  assert.equal('web_engine' in off, false, 'absent, not null: an unchanged payload for every other screen');
  const { web_engine: _w, ...rest } = on;
  assert.deepEqual(Object.keys(rest).sort(), Object.keys(off).sort());
});

test('assemblePayload sends it only for the exact value', () => {
  const a = setupDeviceSocket.assemblePayload;
  assert.equal(a({ assignments: [], web_engine: 'webview2' }).web_engine, 'webview2');
  for (const v of [null, undefined, '', 'qtwebengine', 1]) {
    assert.equal('web_engine' in a({ assignments: [], web_engine: v }), false, String(v));
  }
});

test('it is a per-PC setting: never copied with a screen configuration', () => {
  assert.equal(copy.NEVER_COPY.webview2, 'panel');
});

test('PUT /api/devices/:id stores it, logs a change, and pushes the payload', () => {
  const src = read('server/routes/devices.js');
  assert.match(src, /h264_copies, webview2, preload_mode \} = req\.body;/);
  assert.match(src, /updates\.push\('webview2 = \?'\); values\.push\(webview2On\);/);
  assert.match(src, /logActivity\(req\.user\.id, 'device_webview2'/);
  assert.match(src, /const payloadFields = \[[^\]]*webview2On\]/);
  assert.match(read('frontend/js/i18n/en.js'), /'activity\.ev\.device_webview2':/);
});

test('the dashboard offers it on Windows players only and sends it only when shown', () => {
  const src = read('frontend/js/views/device-detail.js');
  assert.match(src, /\$\{isWindowsDevice\(device\) \? `\s*<div style="margin:12px 0">\s*<label[^>]*>\s*<input type="checkbox" id="webview2Toggle" \$\{Number\(device\.webview2\) === 1 \? 'checked' : ''\}>/);
  assert.match(src, /\.\.\.\(document\.getElementById\('webview2Toggle'\)\s*\? \{ webview2: document\.getElementById\('webview2Toggle'\)\.checked \? 1 : 0 \} : \{\}\)/);
  const en = read('frontend/js/i18n/en.js');
  assert.match(en, /'device\.webview2\.toggle':/);
  assert.match(en, /'device\.webview2\.hint':/);
});

test('the native player reads the same key', () => {
  const we = read('native/screentinker_native/logic/web_engine.py');
  assert.match(we, /PAYLOAD_KEY = "web_engine"/);
  assert.match(we, /WEBVIEW2 = "webview2"/);
});
