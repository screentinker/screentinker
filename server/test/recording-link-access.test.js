'use strict';

/*
 * WHO CAN GET A STREAM RECORDING, and what its download link is.
 *
 * A recording is gigabytes, so the browser downloads it by itself, without the session header. The link therefore
 * IS the permission: whoever holds it can download that one recording, signed in or not, as often as they like, for
 * one minute. That is intended (docs/broadcast-docker.md, "Who can download a recording"). What has to hold:
 *   - only somebody who may see the workspace's recordings can make a link; a refusal gives no link
 *   - a link is one file, one minute, and nothing without the file; it opens nothing else
 *   - there is no other way to the file: no static address, no name in the link, nothing cached
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-reclink-'));
const LOG = path.join(DATA_DIR, 'server.log');
const NAME = 'Show-20261110-101500.mkv', OTHER = 'Other-20261110-111500.mkv';
const BYTES = 'inert recording bytes', LINK = /^\/stream-recording\/[A-Za-z0-9_-]{43}$/;
let proc, BASE, db;
const U = {};

async function call(method, p, token, { body, headers = {} } = {}) {
  const r = await fetch(BASE + p, { method, redirect: 'manual', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, body: json, headers: r.headers };
}
const link = (who, name = NAME, headers) => call('POST', `/api/stream-out/recordings/${encodeURIComponent(name)}/link`, who, { headers });
const folderOf = (ws) => path.join(DATA_DIR, 'uploads', 'recordings', ws);
function put(ws, name, bytes = BYTES) { fs.mkdirSync(folderOf(ws), { recursive: true }); fs.writeFileSync(path.join(folderOf(ws), name), bytes); }
async function group(body) {
  const g = await call('POST', '/api/member-groups', U.owner.jwt, { body });
  assert.equal(g.status, 201, g.text);
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const fd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'), stdio: ['ignore', fd, fd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test' },
  });
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ } if (!up) await new Promise((r) => setTimeout(r, 200)); }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  // The first account is the platform's own, so it plays no part here.
  // Each from an address of its own: sign-up is limited per address.
  let n = 0;
  for (const name of ['platform', 'owner', 'editor', 'viewer', 'limited', 'hidden', 'viewonly', 'neighbour', 'stranger']) {
    const r = await call('POST', '/api/auth/register', null, { headers: { 'X-Forwarded-For': `10.0.0.${++n}` }, body: { email: `${name}-${crypto.randomBytes(3).toString('hex')}@rec.test`, password: 'Passw0rd123', name } });
    assert.equal(r.status, 201, r.text);
    U[name] = { jwt: r.body.token, id: r.body.user.id, ws: r.body.current_workspace_id };
  }
  const org = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(U.owner.ws).organization_id;
  // A second workspace of the same organization, whose only member is the neighbour.
  U.second = crypto.randomUUID();
  db.prepare("INSERT INTO workspaces (id, organization_id, name, slug) VALUES (?, ?, 'Second', 'second')").run(U.second, org);
  const join = db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)');
  join.run(U.second, U.neighbour.id, 'workspace_admin');
  for (const [who, role] of [['editor', 'editor'], ['viewer', 'viewer'], ['limited', 'editor'], ['hidden', 'editor'], ['viewonly', 'editor']]) join.run(U.owner.ws, U[who].id, 'workspace_' + role);
  for (const [who, ws] of [['editor', U.owner.ws], ['viewer', U.owner.ws], ['limited', U.owner.ws], ['hidden', U.owner.ws], ['viewonly', U.owner.ws], ['neighbour', U.second]]) {
    const s = await call('POST', '/api/auth/switch-workspace', U[who].jwt, { body: { workspace_id: ws } });
    assert.equal(s.status, 200, s.text); U[who].jwt = s.body.token || U[who].jwt;
  }
  const folder = await call('POST', '/api/folders', U.owner.jwt, { body: { name: 'Lobby' } });
  assert.equal(folder.status, 201, folder.text);
  await group({ name: 'Info desk', member_ids: [U.limited.id], scope: { mode: 'limited', content_folders: [folder.body.id], playlists: [] } });
  await group({ name: 'No mixer', member_ids: [U.hidden.id], hidden_pages: ['mixer'] });
  await group({ name: 'Mixer view only', member_ids: [U.viewonly.id], readonly_pages: ['mixer'] });
  const t = await call('POST', '/api/tokens', U.owner.jwt, { body: { name: 'full', scope: 'full' } });
  assert.equal(t.status, 201, t.text); U.apiToken = t.body.token;
  put(U.owner.ws, NAME); put(U.owner.ws, OTHER, 'the other recording');
});
after(async () => {
  try { db.close(); } catch { /* */ }
  if (proc) await new Promise((r) => { proc.once('exit', r); proc.kill('SIGKILL'); });
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('everybody who may see the recordings may download one: the owner, an editor, a viewer', async () => {
  for (const who of ['owner', 'editor', 'viewer']) {
    const list = await call('GET', '/api/stream-out/recordings', U[who].jwt);
    assert.deepEqual(list.body.recordings.map((r) => r.name).sort(), [OTHER, NAME], who);
    const made = await link(U[who].jwt);
    assert.equal(made.status, 200, `${who}: ${made.text}`); assert.match(made.body.url, LINK);
    assert.equal((await call('GET', made.body.url)).text, BYTES, who);
  }
});

test('nobody else gets a link, or is told whether the recording is there', async () => {
  const refused = {
    'nobody signed in': [await link(null), 401],
    'an API token, whatever its scope': [await link(U.apiToken), null],
    'another organization': [await link(U.stranger.jwt), 404],
    'another workspace of the same organization': [await link(U.neighbour.jwt), 404],
    'another organization, naming this workspace': [await link(U.stranger.jwt, NAME, { 'X-Workspace-Id': U.owner.ws }), null],
    'the neighbour, naming this workspace': [await link(U.neighbour.jwt, NAME, { 'X-Workspace-Id': U.owner.ws }), null],
    'somebody limited to some folders': [await link(U.limited.jwt), null],
    'somebody who has the mixer hidden': [await link(U.hidden.jwt), 404],
  };
  for (const [who, [r, status]] of Object.entries(refused)) {
    if (status) assert.equal(r.status, status, `${who}: ${r.text}`);
    assert.ok([401, 403, 404].includes(r.status), `${who}: ${r.status} ${r.text}`);
    assert.doesNotMatch(r.text, /stream-recording/, who);
  }
  // The same answer for a recording that is there and one that is not.
  assert.deepEqual((await link(U.stranger.jwt)).body, (await link(U.stranger.jwt, 'Nothing-20261110-101500.mkv')).body);
});

test('"view only" on the mixer lists the recordings and makes no link; nobody who only reads can delete one', async () => {
  assert.equal((await call('GET', '/api/stream-out/recordings', U.viewonly.jwt)).status, 200);
  const made = await link(U.viewonly.jwt);
  assert.equal(made.status, 403, made.text); assert.doesNotMatch(made.text, /stream-recording/);
  for (const who of ['viewonly', 'viewer']) assert.equal((await call('DELETE', `/api/stream-out/recordings/${NAME}`, U[who].jwt)).status, 403, who);
  assert.ok(fs.existsSync(path.join(folderOf(U.owner.ws), NAME)));
});

test('the link is the permission: it works without a session, more than once, and in parts', async () => {
  const { body: { url } } = await link(U.viewer.jwt);
  assert.equal((await call('GET', url)).text, BYTES, 'nobody signed in');
  assert.equal((await call('GET', url, U.stranger.jwt)).text, BYTES, 'somebody else');
  const part = await call('GET', url, null, { headers: { Range: 'bytes=6-14' } });
  assert.deepEqual([part.status, part.text], [206, 'recording'], 'a browser that resumes asks again');
});

test('a link is one recording and nothing more', async () => {
  const { body: { url } } = await link(U.owner.jwt), ticket = url.split('/').pop();
  const again = (await link(U.owner.jwt)).body.url;
  assert.notEqual(url, again, 'each link is new');
  assert.ok(!url.includes('Show') && !url.includes(U.owner.ws), 'it names neither the file nor the workspace');
  for (const p of [`${url}/../${OTHER}`, `${url}/${OTHER}`, `/stream-recording/${ticket}x`, `/stream-recording/${ticket.slice(1)}`, `/stream-recording/${'A'.repeat(43)}`]) {
    const r = await call('GET', p);
    assert.ok(!r.text.includes('recording bytes') && !r.text.includes('the other recording'), p);
  }
  for (const [method, p] of [['GET', '/api/stream-out/recordings'], ['GET', '/api/content'], ['POST', `/api/stream-out/recordings/${NAME}/link`], ['DELETE', `/api/stream-out/recordings/${NAME}`]]) {
    assert.equal((await call(method, p, ticket)).status, 401, `the ticket is not a session: ${method} ${p}`);
  }
  assert.ok(fs.existsSync(path.join(folderOf(U.owner.ws), NAME)));
});

test('there is no other address for the file, and the answer is a download nobody keeps', async () => {
  for (const p of [`/uploads/recordings/${U.owner.ws}/${NAME}`, `/recordings/${U.owner.ws}/${NAME}`, `/uploads/content/../recordings/${U.owner.ws}/${NAME}`, `/uploads/content/%2e%2e/recordings/${U.owner.ws}/${NAME}`]) {
    for (const who of [null, U.owner.jwt]) assert.ok(!(await call('GET', p, who)).text.includes(BYTES), p);
  }
  const r = await call('GET', (await link(U.owner.jwt)).body.url);
  assert.match(r.headers.get('cache-control') || '', /no-store/);
  assert.match(r.headers.get('content-disposition') || '', /^attachment; filename="?Show-20261110-101500\.mkv"?$/);
});

test('deleting the recording ends every link to it', async () => {
  put(U.owner.ws, 'Gone-20261110-121500.mkv');
  const { body: { url } } = await link(U.viewer.jwt, 'Gone-20261110-121500.mkv');
  assert.equal((await call('GET', url)).status, 200);
  assert.equal((await call('DELETE', '/api/stream-out/recordings/Gone-20261110-121500.mkv', U.editor.jwt)).status, 200);
  assert.equal((await call('GET', url)).status, 404);
});

test('somebody who leaves the workspace makes no more links; one they already have ends with its minute', async () => {
  const { body: { url } } = await link(U.editor.jwt);
  db.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?').run(U.owner.ws, U.editor.id);
  const r = await link(U.editor.jwt);
  assert.ok([401, 403, 404].includes(r.status), `${r.status} ${r.text}`); assert.doesNotMatch(r.text, /stream-recording/);
  assert.equal((await call('GET', url)).status, 200, 'inside the minute the link still is the permission');
});

test('after a minute the link is nothing, with the file still there', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-reclink-in-'));
  const script = `
    const express = require('express'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
    const so = require('./routes/stream-out'), lib = require('./lib/stream-out');
    const dir = lib.recordingsDir('ws-1'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, '${NAME}'), 'x');
    const app = express(); app.use((q, r, n) => { q.workspaceId = 'ws-1'; q.user = { id: 'u' }; n(); });
    app.use(so.renderer({ sendPlayer() {} })); app.use('/api/stream-out', so);
    const real = Date.now; let ahead = 0; Date.now = () => real() + ahead;
    const s = http.createServer(app).listen(0, '127.0.0.1', async () => {
      const base = 'http://127.0.0.1:' + s.address().port, out = [];
      const { url } = await (await fetch(base + '/api/stream-out/recordings/${NAME}/link', { method: 'POST' })).json();
      for (const ms of [0, 55000, 61000, 3600000]) { ahead = ms; out.push((await fetch(base + url)).status); }
      console.log('RESULT ' + JSON.stringify(out)); process.exit(0);
    });`;
  try {
    const out = await new Promise((resolve) => {
      const p = spawn(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: dir, SELF_HOSTED: 'true', NODE_ENV: 'test' } });
      let s = ''; for (const c of [p.stdout, p.stderr]) c.on('data', (d) => (s += d)); p.on('exit', () => resolve(s));
    });
    assert.match(out, /RESULT \[200,200,404,404\]/, out.slice(-1500));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
