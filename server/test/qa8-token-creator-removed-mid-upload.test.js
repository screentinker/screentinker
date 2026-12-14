'use strict';

/*
 * QA pass 8 (verify8-2): AN UPLOAD WHOSE TOKEN STOPS IN FLIGHT BECAUSE ITS CREATOR LOST THE WORKSPACE.
 *
 * Pass 7 made the upload paths look at the token again once the bytes are in (a single-shot upload,
 * each chunk, finalize, an agency upload) and refuse a token revoked meanwhile. A token whose creator
 * was removed from its workspace (or from the organization that gave them access) is not revoked, it
 * is "stopped" (GET /organizations/:org/tokens), and the next request with it is refused; but an
 * upload already under way still saved. Now the same check counts a stopped token: 401
 * TOKEN_REVOKED, nothing saved, a resumable session discarded.
 *
 * "Removed while in flight" is simulated by removing the creator right after authentication, before
 * the route reads the body (a middleware between the two), the same moment as far as the route can
 * tell (as in qa7-token-revoked-mid-upload.test.js).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa8rm-' + crypto.randomBytes(4).toString('hex'));

const { db } = require('../db/database');
const { apiTokenAuth, generateToken, hashToken, displayPrefix } = require('../middleware/apiToken');
const { resolveTenancy } = require('../lib/tenancy');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
let server, base, ws, org, owner, playlist;

function addUser() {
  const id = rid('u');
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, 'U', 'x', 'local', 'user', 'free', 1)`).run(id, `${id}@t.local`);
  return id;
}
// An editor of the workspace (or, with orgAdmin, an organization admin who reaches it only through
// the organization) and a token they made there.
function creatorWithToken(scope, { orgAdmin = false } = {}) {
  const user = addUser();
  if (orgAdmin) db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_admin')").run(org, user);
  else db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(ws, user);
  const id = rid('tok'), secret = generateToken();
  db.prepare(`INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`)
    .run(id, hashToken(secret), displayPrefix(secret), 'feed', user, ws, scope);
  if (scope === 'agency') db.prepare('INSERT INTO api_token_targets (token_id, playlist_id) VALUES (?, ?)').run(id, playlist);
  return { id, secret, user };
}
const contentCount = () => db.prepare('SELECT COUNT(*) AS n FROM content WHERE workspace_id = ?').get(ws).n;
const revokedAt = (id) => db.prepare('SELECT revoked_at FROM api_tokens WHERE id = ?').get(id).revoked_at;
// Takes the request's creator out of the workspace ('ws') or the organization ('org') after the
// request authenticated, as an admin's DELETE .../members/:id would.
const removeNow = (req, res, next) => {
  const what = req.headers['x-test-remove'];
  if (what === 'ws') db.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?').run(ws, req.user.id);
  if (what === 'org') db.prepare('DELETE FROM organization_members WHERE organization_id = ? AND user_id = ?').run(org, req.user.id);
  next();
};
function form(file) {
  const fd = new FormData();
  fd.append('file', new Blob([file], { type: 'image/png' }), 'a.png');
  return fd;
}
const auth = (t, remove) => ({ Authorization: 'Bearer ' + t.secret, ...(remove ? { 'x-test-remove': remove } : {}) });

before(async () => {
  const config = require('../config');
  require('node:fs').mkdirSync(config.contentDir, { recursive: true });
  owner = addUser();
  db.prepare("INSERT INTO plans (id, name, display_name, max_devices, max_storage_mb) VALUES ('free', 'free', 'free', 5, 1000) ON CONFLICT(id) DO UPDATE SET max_storage_mb = 1000").run();
  org = rid('org'); ws = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'O', owner);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(org, owner);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(ws, org, 'Downtown');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(ws, owner);
  playlist = rid('pl');
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(playlist, owner, ws, 'Promo');
  const app = express();
  app.use(express.json());
  app.use('/api/content', apiTokenAuth, resolveTenancy, removeNow, require('../routes/content'));
  app.use('/api/agency', apiTokenAuth, resolveTenancy, removeNow, require('../routes/agency'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); });

test('an agency upload whose creator is removed from the workspace in flight is refused and saves nothing', async () => {
  const t = creatorWithToken('agency');
  const n = contentCount();
  const r = await fetch(base + '/api/agency/content', { method: 'POST', headers: auth(t, 'ws'), body: form(PNG) });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(contentCount(), n, 'nothing landed in the library');
  assert.equal(revokedAt(t.id), null, 'the token is stopped, not revoked: nothing here writes to it');
  // A creator who is still a member uploads.
  const ok = await fetch(base + '/api/agency/content', { method: 'POST', headers: auth(creatorWithToken('agency')), body: form(PNG) });
  assert.equal(ok.status, 201, await ok.text());
  assert.equal(contentCount(), n + 1);
});

test('a single-shot upload through the content API is refused the same way', async () => {
  const t = creatorWithToken('write');
  const n = contentCount();
  const r = await fetch(base + '/api/content', { method: 'POST', headers: auth(t, 'ws'), body: form(PNG) });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(contentCount(), n);
  const ok = await fetch(base + '/api/content', { method: 'POST', headers: auth(creatorWithToken('write')), body: form(PNG) });
  assert.equal(ok.status, 201, await ok.text());
});

test('a creator who reached the workspace as organization admin and is removed from the organization in flight', async () => {
  const t = creatorWithToken('write', { orgAdmin: true });
  const n = contentCount();
  const r = await fetch(base + '/api/content', { method: 'POST', headers: auth(t, 'org'), body: form(PNG) });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(contentCount(), n);
  const a = creatorWithToken('agency', { orgAdmin: true });
  const ra = await fetch(base + '/api/agency/content', { method: 'POST', headers: auth(a, 'org'), body: form(PNG) });
  assert.equal(ra.status, 401, await ra.clone().text());
  assert.equal(contentCount(), n);
  // Still an organization admin: the upload goes through.
  const ok = await fetch(base + '/api/content', { method: 'POST', headers: auth(creatorWithToken('write', { orgAdmin: true })), body: form(PNG) });
  assert.equal(ok.status, 201, await ok.text());
});

async function openSession(t) {
  const s = await fetch(base + '/api/content/uploads', { method: 'POST', headers: { ...auth(t), 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: 'a.png', size: PNG.length }) });
  assert.equal(s.status, 201, await s.clone().text());
  return (await s.json()).id;
}
const patch = (t, id, remove) => fetch(base + `/api/content/uploads/${id}`, { method: 'PATCH',
  headers: { ...auth(t, remove), 'Content-Type': 'application/octet-stream', 'Upload-Offset': '0' }, body: PNG });

test('a resumable upload: a chunk arriving as its creator is removed is refused, and the session is gone', async () => {
  const t = creatorWithToken('write');
  const id = await openSession(t);
  const r = await patch(t, id, 'ws');
  assert.equal(r.status, 401);
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(db.prepare('SELECT 1 FROM upload_sessions WHERE id = ?').get(id), undefined, 'the session cannot be finished by anyone');
});

test('a resumable upload: finalize after the creator was removed since the last chunk is refused and saves nothing', async () => {
  const t = creatorWithToken('write');
  const n = contentCount();
  const id = await openSession(t);
  assert.equal((await patch(t, id)).status, 200);
  const f = await fetch(base + `/api/content/uploads/${id}/finalize`, { method: 'POST', headers: auth(t, 'ws') });
  assert.equal(f.status, 401);
  assert.equal((await f.json()).code, 'TOKEN_REVOKED');
  assert.equal(contentCount(), n);
  assert.equal(db.prepare('SELECT 1 FROM upload_sessions WHERE id = ?').get(id), undefined);
  // A member's resumable upload still finishes.
  const m = creatorWithToken('write');
  const mid = await openSession(m);
  assert.equal((await patch(m, mid)).status, 200);
  const ok = await fetch(base + `/api/content/uploads/${mid}/finalize`, { method: 'POST', headers: auth(m) });
  assert.ok(ok.status === 200 || ok.status === 201, await ok.text());
});
