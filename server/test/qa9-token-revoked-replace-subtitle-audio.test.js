'use strict';

/*
 * QA pass 9 (verify9-1): THE OTHER UPLOAD ROUTES REFUSE A TOKEN REVOKED WHILE THE BYTES ARRIVE.
 *
 * Pass 7 and 8 made the single-shot, resumable and agency uploads look at the token again once the
 * bytes are in (apiToken.tokenRevokedSince). Replacing a file (PUT /api/content/:id/replace),
 * attaching a subtitle (POST /:id/subtitle), an audio track (POST /:id/audio-tracks) and uploading a
 * font (POST /api/fonts) did not: a token revoked a third of the way through a 3 MB replace still
 * put the new bytes live (200). Now each answers 401 TOKEN_REVOKED, saves nothing, removes its temp
 * file, and the old bytes stay live.
 *
 * "Revoked while in flight" is simulated as in qa7-token-revoked-mid-upload.test.js: a middleware
 * revokes the request's own token after it authenticated, before the route reads the body.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa9rev-' + crypto.randomBytes(4).toString('hex'));

const { db } = require('../db/database');
const { apiTokenAuth, generateToken, hashToken, displayPrefix } = require('../middleware/apiToken');
const { resolveTenancy } = require('../lib/tenancy');
const config = require('../config');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const BIG = Buffer.concat([PNG, Buffer.alloc(200 * 1024, 7)]);
const VTT = Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n');
const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
let server, base, ws, user;

function mint(scope = 'write') {
  const id = rid('tok'), secret = generateToken();
  db.prepare(`INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`)
    .run(id, hashToken(secret), displayPrefix(secret), 'feed', user, ws, scope);
  return { id, secret };
}
const revokeNow = (req, res, next) => {
  if (req.headers['x-test-revoke'] === '1') db.prepare("UPDATE api_tokens SET revoked_at = strftime('%s','now') WHERE id = ?").run(req.apiToken.id);
  next();
};
const hdr = (t, revoke) => ({ Authorization: 'Bearer ' + t.secret, ...(revoke ? { 'x-test-revoke': '1' } : {}) });
const contentFiles = () => new Set(fs.readdirSync(config.contentDir));
const newFiles = (beforeSet) => [...contentFiles()].filter((f) => !beforeSet.has(f));

async function uploadOriginal() {
  const fd = new FormData();
  fd.append('file', new Blob([PNG], { type: 'image/png' }), 'orig.png');
  const r = await fetch(base + '/api/content', { method: 'POST', headers: hdr(mint()), body: fd });
  assert.equal(r.status, 201, await r.clone().text());
  const body = await r.json();
  return Array.isArray(body) ? body[0] : body;
}
const row = (id) => db.prepare('SELECT * FROM content WHERE id = ?').get(id);

before(async () => {
  fs.mkdirSync(config.contentDir, { recursive: true });
  user = rid('u');
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, 'A', 'x', 'local', 'user', 'free', 1)`).run(user, `${user}@t.local`);
  db.prepare("INSERT INTO plans (id, name, display_name, max_devices, max_storage_mb) VALUES ('free', 'free', 'free', 5, 1000) ON CONFLICT(id) DO UPDATE SET max_storage_mb = 1000").run();
  const org = rid('org'); ws = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'O', user);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(org, user);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(ws, org, 'Downtown');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(ws, user);
  const app = express();
  app.use(express.json());
  app.use('/api/content', apiTokenAuth, resolveTenancy, revokeNow, require('../routes/content'));
  app.use('/api/fonts', apiTokenAuth, resolveTenancy, revokeNow, require('../routes/fonts'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); });

test('replace: a token revoked in flight is refused, the old bytes stay live and no temp file is left', async () => {
  const c = await uploadOriginal();
  const was = row(c.id);
  const files = contentFiles();
  const fd = new FormData();
  fd.append('file', new Blob([BIG], { type: 'image/png' }), 'new.png');
  const r = await fetch(base + `/api/content/${c.id}/replace`, { method: 'PUT', headers: hdr(mint(), true), body: fd });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  const now = row(c.id);
  assert.equal(now.file_size, was.file_size, 'the old bytes are still the live ones');
  assert.equal(now.filepath, was.filepath);
  assert.deepEqual(newFiles(files), [], 'the uploaded bytes were removed');
  // A live token still replaces.
  const fd2 = new FormData();
  fd2.append('file', new Blob([BIG], { type: 'image/png' }), 'new.png');
  const ok = await fetch(base + `/api/content/${c.id}/replace`, { method: 'PUT', headers: hdr(mint()), body: fd2 });
  assert.equal(ok.status, 200, await ok.text());
  assert.equal(row(c.id).file_size, BIG.length);
});

test('subtitle: a token revoked in flight is refused and attaches nothing', async () => {
  const c = await uploadOriginal();
  const files = contentFiles();
  const fd = new FormData();
  fd.append('subtitle', new Blob([VTT], { type: 'text/vtt' }), 'en.vtt');
  fd.append('subtitle_lang', 'en');
  const r = await fetch(base + `/api/content/${c.id}/subtitle`, { method: 'POST', headers: hdr(mint(), true), body: fd });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(row(c.id).subtitle_url, null);
  assert.deepEqual(newFiles(files), []);
  const fd2 = new FormData();
  fd2.append('subtitle', new Blob([VTT], { type: 'text/vtt' }), 'en.vtt');
  const ok = await fetch(base + `/api/content/${c.id}/subtitle`, { method: 'POST', headers: hdr(mint()), body: fd2 });
  assert.equal(ok.status, 200, await ok.text());
  assert.ok(row(c.id).subtitle_url);
});

test('audio track: a token revoked in flight is refused and adds no track', async () => {
  const c = await uploadOriginal();
  const files = contentFiles();
  const mk = () => {
    const fd = new FormData();
    fd.append('lang', 'en');
    fd.append('audio', new Blob([Buffer.alloc(4096, 1)], { type: 'audio/mpeg' }), 'en.mp3');
    fd.append('caption', new Blob([VTT], { type: 'text/vtt' }), 'en.vtt');
    return fd;
  };
  const r = await fetch(base + `/api/content/${c.id}/audio-tracks`, { method: 'POST', headers: hdr(mint(), true), body: mk() });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.deepEqual(require('../lib/content-audio-tracks').listTracks(c.id), []);
  assert.deepEqual(newFiles(files), [], 'neither the audio nor the caption file was kept');
  const ok = await fetch(base + `/api/content/${c.id}/audio-tracks`, { method: 'POST', headers: hdr(mint()), body: mk() });
  assert.equal(ok.status, 200, await ok.text());
  assert.equal(require('../lib/content-audio-tracks').listTracks(c.id).length, 1);
});

test('font: a token revoked in flight is refused before the font is looked at or saved', async () => {
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM custom_fonts WHERE workspace_id = ?').get(ws).n;
  const n = count();
  const mk = () => {
    const fd = new FormData();
    fd.append('font', new Blob([Buffer.from('not really a font')], { type: 'font/ttf' }), 'x.ttf');
    return fd;
  };
  const r = await fetch(base + '/api/fonts', { method: 'POST', headers: hdr(mint(), true), body: mk() });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(count(), n);
  // A live token gets as far as the font check (these bytes are not a font).
  const live = await fetch(base + '/api/fonts', { method: 'POST', headers: hdr(mint()), body: mk() });
  assert.equal(live.status, 400, await live.text());
});
