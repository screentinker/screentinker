'use strict';

/*
 * Fixes from the API reference audit, against the real server.js (so the mount order, the token
 * gate, tenancy and lib/api-errors.js are the ones production runs):
 *   1. POST /api/devices/:id/settings-pin answers an API token without the PIN; a session gets it.
 *   2. DELETE /api/fonts/:id refuses a read-only member of the font's workspace.
 *   3. POST /api/data-sources/:id/refresh past the workspace's manual sync budget is a 429.
 *   4. The subtitle and audio-track uploads check who may change the item before taking the file,
 *      and a wrong file type is a 400, not a 500.
 *   5. POST /api/widgets refuses widget_type cap_alert (only an emergency feed makes one).
 *   6. A revision diff ?against=<id> must be a revision of the same type and resource.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { freePort } = require('./helpers/free-port');

const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'st-api-audit-'));
const DATA_DIR = path.join(TMP, 'data');
let BASE, proc, sqlite;
const U = {};

async function api(who, method, p, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (who && who.token) headers.Authorization = `Bearer ${who.token}`;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(BASE + p, { method, headers, body: payload });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, text, json };
}

function mint(owner, scope) {
  const secret = 'st_' + crypto.randomBytes(24).toString('base64url');
  sqlite.prepare('INSERT INTO api_tokens (id, token_hash, prefix, name, user_id, workspace_id, scope) VALUES (?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), crypto.createHash('sha256').update(secret).digest('hex'), secret.slice(0, 11), 'audit', owner.id, owner.ws, scope);
  return { token: secret };
}

function contentFiles() {
  try { return fs.readdirSync(path.join(DATA_DIR, 'uploads', 'content')).sort(); } catch { return []; }
}

function videoRow(ws) {
  const id = crypto.randomUUID();
  sqlite.prepare("INSERT INTO content (id, user_id, workspace_id, filename, mime_type, filepath) VALUES (?, ?, ?, 'v.mp4', 'video/mp4', 'v.mp4')")
    .run(id, U.a.id, ws);
  return id;
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const logFd = fs.openSync(path.join(TMP, 'server.log'), 'w');
  const env = { ...process.env };
  delete env.DISABLE_REGISTRATION;
  Object.assign(env, { DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test', JWT_SECRET: 'api-audit-' + crypto.randomBytes(8).toString('hex') });
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', logFd, logFd] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ }
    if (!up) await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(path.join(TMP, 'server.log'), 'utf8').slice(-2000));

  let n = 0;
  const reg = async (email) => {
    const r = await api(null, 'POST', '/api/auth/register', { email, password: 'Passw0rd123!', createOrg: true }, { 'X-Forwarded-For': `192.0.2.${++n}` });
    assert.equal(r.status, 201, `register ${email}: ${r.text}`);
    return { token: r.json.token, id: r.json.user.id, ws: r.json.current_workspace_id };
  };
  U.admin = await reg('admin@audit.local');   // first user is platform staff; kept out of the way
  U.a = await reg('owner-a@audit.local');
  U.viewer = await reg('viewer-a@audit.local');

  const Database = require('better-sqlite3');
  sqlite = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  sqlite.pragma('busy_timeout = 5000');
  sqlite.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_viewer')").run(U.a.ws, U.viewer.id);
});

after(() => {
  try { if (proc) proc.kill('SIGKILL'); } catch { /* */ }
  try { if (sqlite) sqlite.close(); } catch { /* */ }
  if (!process.env.KEEP_TMP) { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } }
});

test('1. settings-pin: an API token is told the PIN is set, a session gets the PIN', async () => {
  const dev = crypto.randomUUID();
  sqlite.prepare("INSERT INTO devices (id, user_id, workspace_id, name, status) VALUES (?, ?, ?, 'Lobby', 'offline')").run(dev, U.a.id, U.a.ws);

  const tok = mint(U.a, 'write');
  const viaToken = await api(tok, 'POST', `/api/devices/${dev}/settings-pin`, { rotate: true });
  assert.equal(viaToken.status, 200, viaToken.text);
  assert.equal(viaToken.json.settings_pin, undefined, 'the PIN is not returned to a token');
  assert.equal(viaToken.json.secret_set, true);
  assert.equal(typeof viaToken.json.note, 'string');
  const stored = sqlite.prepare('SELECT settings_pin FROM devices WHERE id = ?').get(dev).settings_pin;
  assert.match(stored, /^[0-9]{6}$/, 'the rotation still happened');
  assert.doesNotMatch(viaToken.text, new RegExp(stored));

  const viaSession = await api(U.a, 'POST', `/api/devices/${dev}/settings-pin`, { rotate: true }, { 'X-Workspace-Id': U.a.ws });
  assert.equal(viaSession.status, 200, viaSession.text);
  assert.match(viaSession.json.settings_pin, /^[0-9]{6}$/, 'the dashboard still gets the PIN it shows');
  assert.equal(viaSession.json.settings_pin, sqlite.prepare('SELECT settings_pin FROM devices WHERE id = ?').get(dev).settings_pin);
});

test('2. a read-only member cannot delete a font of the workspace; an editor can', async () => {
  const mk = () => {
    const id = crypto.randomUUID();
    sqlite.prepare(`INSERT INTO custom_fonts (id, workspace_id, uploaded_by, name, css_family, filepath, format, file_size, created_at)
      VALUES (?, ?, ?, 'Face', ?, ?, 'woff2', 10, strftime('%s','now'))`).run(id, U.a.ws, U.a.id, 'stu_' + id.slice(0, 8), id + '.woff2');
    return id;
  };
  const f = mk();
  const asViewer = await api(U.viewer, 'DELETE', `/api/fonts/${f}`, undefined, { 'X-Workspace-Id': U.a.ws });
  assert.equal(asViewer.status, 403, asViewer.text);
  assert.ok(sqlite.prepare('SELECT 1 FROM custom_fonts WHERE id = ?').get(f), 'the font is still there');
  // From the viewer's own workspace as current, the font's workspace is what decides.
  const fromOwn = await api(U.viewer, 'DELETE', `/api/fonts/${f}`, undefined, { 'X-Workspace-Id': U.viewer.ws });
  assert.equal(fromOwn.status, 403, fromOwn.text);
  assert.ok(sqlite.prepare('SELECT 1 FROM custom_fonts WHERE id = ?').get(f));

  const asOwner = await api(U.a, 'DELETE', `/api/fonts/${f}`, undefined, { 'X-Workspace-Id': U.a.ws });
  assert.equal(asOwner.status, 200, asOwner.text);
  assert.equal(sqlite.prepare('SELECT 1 FROM custom_fonts WHERE id = ?').get(f), undefined);
});

test('3. past the manual sync budget, refresh answers 429 with a message, not a 500', async () => {
  const created = await api(U.a, 'POST', '/api/data-sources', { name: 'Menu', type: 'table', config: { columns: ['Item'], rows: [['x']] } }, { 'X-Workspace-Id': U.a.ws });
  assert.equal(created.status, 201, created.text);
  const statuses = [];
  let limited = null;
  for (let i = 0; i < 40 && !limited; i++) {
    const r = await api(U.a, 'POST', `/api/data-sources/${created.json.id}/refresh`, undefined, { 'X-Workspace-Id': U.a.ws });
    statuses.push(r.status);
    if (r.status !== 200) limited = r;
  }
  assert.ok(limited, 'the budget is 30 a minute: 40 refreshes must hit it');
  assert.equal(limited.status, 429, `statuses: ${statuses.join(',')} ${limited.text}`);
  assert.match(limited.json.error, /manual syncs/i);
});

test('4a. subtitle upload: a viewer is refused before the file is read, a wrong type is a 400', async () => {
  const c = videoRow(U.a.ws);
  const before = contentFiles();

  // A viewer sending a file the filter would also refuse: the permission answer comes first.
  let fd = new FormData();
  fd.append('subtitle', new Blob(['not a subtitle']), 'notes.txt');
  let r = await api(U.viewer, 'POST', `/api/content/${c}/subtitle`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 403, r.text);

  fd = new FormData();
  fd.append('subtitle', new Blob(['WEBVTT\n\n00:00.000 --> 00:01.000\nhi\n'], { type: 'text/vtt' }), 'a.vtt');
  r = await api(U.viewer, 'POST', `/api/content/${c}/subtitle`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 403, r.text);
  assert.deepEqual(contentFiles(), before, 'nothing left on disk');

  fd = new FormData();
  fd.append('subtitle', new Blob(['not a subtitle']), 'notes.txt');
  r = await api(U.a, 'POST', `/api/content/${c}/subtitle`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /\.vtt/);
  assert.deepEqual(contentFiles(), before);

  fd = new FormData();
  fd.append('subtitle', new Blob(['WEBVTT\n\n00:00.000 --> 00:01.000\nhi\n'], { type: 'text/vtt' }), 'a.vtt');
  r = await api(U.a, 'POST', `/api/content/${c}/subtitle`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.subtitle_url, /\.vtt$/);
});

test('4b. audio-track upload: a viewer is refused before the file is read, a wrong type is a 400', async () => {
  const c = videoRow(U.a.ws);
  const before = contentFiles();

  let fd = new FormData();
  fd.append('lang', 'fr');
  fd.append('audio', new Blob(['x']), 'track.exe');
  let r = await api(U.viewer, 'POST', `/api/content/${c}/audio-tracks`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 403, r.text);
  assert.deepEqual(contentFiles(), before);

  fd = new FormData();
  fd.append('lang', 'fr');
  fd.append('audio', new Blob(['x']), 'track.exe');
  r = await api(U.a, 'POST', `/api/content/${c}/audio-tracks`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /Audio must be/);

  fd = new FormData();
  fd.append('lang', 'fr');
  fd.append('audio', new Blob(['ID3'], { type: 'audio/mpeg' }), 'track.mp3');
  fd.append('caption', new Blob(['nope']), 'c.srt');
  r = await api(U.a, 'POST', `/api/content/${c}/audio-tracks`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /Caption must be/);
  assert.deepEqual(contentFiles(), before, 'the audio written before the caption was refused is removed');

  fd = new FormData();
  fd.append('lang', 'fr');
  fd.append('audio', new Blob(['ID3'], { type: 'audio/mpeg' }), 'track.mp3');
  r = await api(U.a, 'POST', `/api/content/${c}/audio-tracks`, fd, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.tracks.length, 1);
});

test('5. the generic widget create refuses cap_alert', async () => {
  const r = await api(U.a, 'POST', '/api/widgets', { widget_type: 'cap_alert', name: 'Fake alert', config: {} }, { 'X-Workspace-Id': U.a.ws });
  assert.equal(r.status, 400, r.text);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM widgets WHERE widget_type = 'cap_alert' AND workspace_id = ?").get(U.a.ws).n, 0);
  const ok = await api(U.a, 'POST', '/api/widgets', { widget_type: 'clock', name: 'Clock', config: {} }, { 'X-Workspace-Id': U.a.ws });
  assert.equal(ok.status, 201, ok.text);
});

test('6. a diff against a revision of another resource type with the same id is a 404', async () => {
  const c = videoRow(U.a.ws);
  const ins = sqlite.prepare(`INSERT INTO revisions (id, workspace_id, resource_type, resource_id, rev_no, created_at, state, state_hash)
    VALUES (?, ?, ?, ?, ?, strftime('%s','now'), ?, ?)`);
  const mine = crypto.randomUUID(), sameType = crypto.randomUUID(), otherType = crypto.randomUUID();
  ins.run(mine, U.a.ws, 'content', c, 1, JSON.stringify({ filename: 'one.mp4' }), 'h1');
  ins.run(sameType, U.a.ws, 'content', c, 2, JSON.stringify({ filename: 'two.mp4' }), 'h2');
  ins.run(otherType, U.a.ws, 'playlist', c, 1, JSON.stringify({ name: 'OTHER-RESOURCE' }), 'h3');

  const ok = await api(U.a, 'GET', `/api/revisions/content/${c}/${mine}/diff?against=${sameType}`, undefined, { 'X-Workspace-Id': U.a.ws });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.against, '#2');

  const cross = await api(U.a, 'GET', `/api/revisions/content/${c}/${mine}/diff?against=${otherType}`, undefined, { 'X-Workspace-Id': U.a.ws });
  assert.equal(cross.status, 404, cross.text);
  assert.doesNotMatch(cross.text, /OTHER-RESOURCE/);
});
