'use strict';

/*
 * QA pass 7 (friction): AN API TOKEN REVOKED DURING AN UPLOAD CANNOT FINISH IT.
 *
 * The token is checked when a request starts. An agency upload (a few megabytes) revoked a third of
 * the way through still landed in the library (201); only the next request was refused. Upload
 * paths now look at the token again once the bytes are in (a single-shot upload, each chunk of a
 * resumable one) and before a resumable upload is finalized: 401 TOKEN_REVOKED, nothing saved.
 *
 * "Revoked while in flight" is simulated by revoking the token right after authentication, before
 * the route reads the body (a middleware between the two), which is the same moment as far as the
 * route can tell.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa7rev-' + crypto.randomBytes(4).toString('hex'));

const { db } = require('../db/database');
const { apiTokenAuth, generateToken, hashToken, displayPrefix } = require('../middleware/apiToken');
const { resolveTenancy } = require('../lib/tenancy');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
let server, base, ws, user, playlist;

function mint(scope) {
  const id = rid('tok'), secret = generateToken();
  db.prepare(`INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`)
    .run(id, hashToken(secret), displayPrefix(secret), 'agency', user, ws, scope);
  if (scope === 'agency') db.prepare('INSERT INTO api_token_targets (token_id, playlist_id) VALUES (?, ?)').run(id, playlist);
  return { id, secret };
}
const revoked = (id) => !!db.prepare('SELECT revoked_at FROM api_tokens WHERE id = ?').get(id).revoked_at;
const contentCount = () => db.prepare('SELECT COUNT(*) AS n FROM content WHERE workspace_id = ?').get(ws).n;
// Revokes the request's own token after it authenticated, when the header asks for it.
const revokeNow = (req, res, next) => {
  if (req.headers['x-test-revoke'] === '1') db.prepare("UPDATE api_tokens SET revoked_at = strftime('%s','now') WHERE id = ?").run(req.apiToken.id);
  next();
};
function form(file) {
  const fd = new FormData();
  fd.append('file', new Blob([file], { type: 'image/png' }), 'a.png');
  return fd;
}

before(async () => {
  const config = require('../config');
  require('node:fs').mkdirSync(config.contentDir, { recursive: true });
  user = rid('u');
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, 'A', 'x', 'local', 'user', 'free', 1)`).run(user, `${user}@t.local`);
  db.prepare("INSERT INTO plans (id, name, display_name, max_devices, max_storage_mb) VALUES ('free', 'free', 'free', 5, 1000) ON CONFLICT(id) DO UPDATE SET max_storage_mb = 1000").run();
  const org = rid('org'); ws = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'O', user);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(org, user);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(ws, org, 'Downtown');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(ws, user);
  playlist = rid('pl');
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(playlist, user, ws, 'Promo');
  const app = express();
  app.use(express.json());
  app.use('/api/content', apiTokenAuth, resolveTenancy, revokeNow, require('../routes/content'));
  app.use('/api/agency', apiTokenAuth, resolveTenancy, revokeNow, require('../routes/agency'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); });

test('an agency upload whose token is revoked in flight is refused and saves nothing', async () => {
  const t = mint('agency');
  const before = contentCount();
  const r = await fetch(base + '/api/agency/content', { method: 'POST', headers: { Authorization: 'Bearer ' + t.secret, 'x-test-revoke': '1' }, body: form(PNG) });
  assert.equal(r.status, 401, await r.text());
  assert.ok(revoked(t.id));
  assert.equal(contentCount(), before, 'nothing landed in the library');
  // A live token still uploads.
  const ok = await fetch(base + '/api/agency/content', { method: 'POST', headers: { Authorization: 'Bearer ' + mint('agency').secret }, body: form(PNG) });
  assert.equal(ok.status, 201, await ok.text());
  assert.equal(contentCount(), before + 1);
});

test('a single-shot upload through the content API is refused the same way', async () => {
  const t = mint('write');
  const before = contentCount();
  const r = await fetch(base + '/api/content', { method: 'POST', headers: { Authorization: 'Bearer ' + t.secret, 'x-test-revoke': '1' }, body: form(PNG) });
  assert.equal(r.status, 401, await r.clone().text());
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(contentCount(), before);
});

async function openSession(t) {
  const s = await fetch(base + '/api/content/uploads', { method: 'POST', headers: { Authorization: 'Bearer ' + t.secret, 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: 'a.png', size: PNG.length }) });
  assert.equal(s.status, 201, await s.clone().text());
  return (await s.json()).id;
}
const patch = (t, id, revoke) => fetch(base + `/api/content/uploads/${id}`, { method: 'PATCH',
  headers: { Authorization: 'Bearer ' + t.secret, 'Content-Type': 'application/octet-stream', 'Upload-Offset': '0', ...(revoke ? { 'x-test-revoke': '1' } : {}) }, body: PNG });

test('a resumable upload: a chunk arriving as its token is revoked is refused, and the session is gone', async () => {
  const t = mint('write');
  const id = await openSession(t);
  const r = await patch(t, id, true);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).code, 'TOKEN_REVOKED');
  assert.equal(db.prepare('SELECT 1 FROM upload_sessions WHERE id = ?').get(id), undefined, 'the session cannot be finished by anyone');
});

test('a resumable upload: finalize with a token revoked since the last chunk is refused and saves nothing', async () => {
  const t = mint('write');
  const before = contentCount();
  const id = await openSession(t);
  assert.equal((await patch(t, id, false)).status, 200);
  const f = await fetch(base + `/api/content/uploads/${id}/finalize`, { method: 'POST', headers: { Authorization: 'Bearer ' + t.secret, 'x-test-revoke': '1' } });
  assert.equal(f.status, 401);
  assert.equal((await f.json()).code, 'TOKEN_REVOKED');
  assert.equal(contentCount(), before);
});
