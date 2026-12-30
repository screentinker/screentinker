'use strict';

/*
 * Who may start an AI generation that spends the workspace's image provider and saves a file to its
 * library, against the real server (mounts, page access, scoped roles and all) and a stub provider
 * on loopback that counts what reaches it.
 *
 * A caller who may not write is refused before anything happens: no request to the provider, no
 * library row, no file, no credits, no job. An editor's request reaches it exactly once and the
 * picture lands in the workspace the request was made in.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-aiwrite-'));
const LOG = path.join(DATA_DIR, 'server.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const U = {};
let proc, BASE, db, provider, hits = [], WS, folder, playlist;

const call = async (who, method, p, body, ws = WS) => {
  const r = await fetch(BASE + p, {
    method, headers: { 'Content-Type': 'application/json', 'X-Workspace-Id': ws, ...(who ? { Authorization: `Bearer ${U[who].token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};
async function register(name) {
  const r = await fetch(BASE + '/api/auth/register', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${Object.keys(U).length + 1}` },
    body: JSON.stringify({ email: `${name}-${crypto.randomBytes(3).toString('hex')}@ai.test`, password: 'Passw0rd123', name }) });
  const b = await r.json();
  assert.equal(r.status, 201, JSON.stringify(b));
  U[name] = { token: b.token, id: b.user.id, ws: b.current_workspace_id };
}
const listFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).sort() : []);
/** Everything a generation could leave behind. */
const traces = () => ({
  provider: hits.length,
  content: db.prepare('SELECT COUNT(*) AS n FROM content').get().n,
  activity: db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action LIKE 'ai%'").get().n,
  files: listFiles(path.join(DATA_DIR, 'uploads')),
});

before(async () => {
  provider = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { hits.push({ url: req.url, body }); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: [{ b64_json: PNG_B64 }] })); });
  });
  await new Promise((r) => provider.listen(0, '127.0.0.1', r));
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const fd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), stdio: ['ignore', fd, fd],
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' } });
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ } if (!up) await sleep(200); }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  for (const n of ['platform', 'owner', 'admin', 'editor', 'viewer', 'scoped', 'readonly', 'stranger']) await register(n);
  WS = U.owner.ws;
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  const join = db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)');
  join.run(WS, U.admin.id, 'workspace_admin');
  for (const n of ['editor', 'scoped', 'readonly']) join.run(WS, U[n].id, 'workspace_editor');
  join.run(WS, U.viewer.id, 'workspace_viewer');
  for (const ws of [WS, U.stranger.ws]) {
    db.prepare("INSERT INTO ai_settings (workspace_id, image_base_url, image_model, image_provider) VALUES (?, ?, 'stub', 'openai')")
      .run(ws, `http://127.0.0.1:${provider.address().port}/v1`);
  }
  folder = await call('owner', 'POST', '/api/folders', { name: 'Lobby' });
  playlist = await call('owner', 'POST', '/api/playlists', { name: 'Lobby loop' });
  const limited = await call('owner', 'POST', '/api/member-groups', { name: 'Lobby desk', member_ids: [U.scoped.id],
    scope: { mode: 'limited', content_folders: [folder.body.id], playlists: [playlist.body.id] } });
  assert.equal(limited.status, 201, JSON.stringify(limited.body));
  const ro = await call('owner', 'POST', '/api/member-groups', { name: 'Library is view only', member_ids: [U.readonly.id], readonly_pages: ['content'] });
  assert.equal(ro.status, 201, JSON.stringify(ro.body));
});
after(async () => {
  try { db.close(); } catch { /* */ }
  if (provider) provider.close();
  if (proc) await new Promise((r) => { proc.once('exit', r); proc.kill('SIGKILL'); });
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

// The generations that save a file to the library.
const SAVING = ['/api/ai/generate-background', '/api/ai/generate-layered', '/api/ai/hosted/generate'];
const BODY = { prompt: 'a calm blue wall', objects: ['a cup'] };

test('not signed in: refused, and nothing happens', async () => {
  const was = traces();
  for (const p of SAVING) assert.equal((await call(null, 'POST', p, BODY)).status, 401, p);
  assert.deepEqual(traces(), was);
});

test('a viewer is refused before the provider is asked or anything is saved', async () => {
  for (const p of SAVING) {
    const was = traces();
    const r = await call('viewer', 'POST', p, BODY);
    if (p.includes('/hosted/')) assert.ok(r.status === 403 || r.status === 404, `${p}: ${r.status}`);   // off on this server: 404
    else assert.equal(r.status, 403, `${p}: ${JSON.stringify(r.body)}`);
    assert.deepEqual(traces(), was, p);
  }
});

test('the refusal comes before the workspace\'s settings are looked at', async () => {
  // No prompt: an editor hears about the prompt, a viewer only that they may not.
  assert.equal((await call('viewer', 'POST', '/api/ai/generate-background', {})).status, 403);
  assert.equal((await call('editor', 'POST', '/api/ai/generate-background', {})).status, 400);
});

test('an editor limited to some folders is refused: the picture would land outside them', async () => {
  const was = traces();
  const r = await call('scoped', 'POST', '/api/ai/generate-background', BODY);
  assert.ok(r.status === 403 || r.status === 404, `${r.status} ${JSON.stringify(r.body)}`);
  assert.deepEqual(traces(), was);
});

test('an editor whose Content page is view only cannot add to the library this way either', async () => {
  // The same person cannot upload: a generated picture is the same library write.
  const up = await call('readonly', 'POST', '/api/content/remote', { url: 'https://example.com/x.png', name: 'x' });
  assert.equal(up.status, 403, JSON.stringify(up.body));
  for (const p of SAVING) {
    const was = traces();
    const r = await call('readonly', 'POST', p, BODY);
    assert.equal(r.status, up.status, `${p}: ${JSON.stringify(r.body)}`);
    assert.deepEqual(traces(), was, p);
  }
});

test('someone from another workspace cannot aim one here', async () => {
  const mine = () => db.prepare('SELECT COUNT(*) AS n FROM content WHERE workspace_id = ?').get(WS).n;
  const was = mine();
  await call('stranger', 'POST', '/api/ai/generate-background', { ...BODY, workspace_id: WS, workspaceId: WS });
  assert.equal(mine(), was);
});

for (const who of ['editor', 'admin', 'owner']) {
  test(`${who}: one request, one provider call, one library item in the workspace asked for`, async () => {
    const was = traces();
    const r = await call(who, 'POST', '/api/ai/generate-background', { ...BODY, workspace_id: U.stranger.ws });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const now = traces();
    assert.equal(now.provider, was.provider + 1, 'the provider is asked exactly once');
    assert.equal(now.content, was.content + 1, 'exactly one library item');
    const row = db.prepare('SELECT workspace_id, user_id FROM content ORDER BY rowid DESC LIMIT 1').get();
    assert.deepEqual(row, { workspace_id: WS, user_id: U[who].id });
  });
}

test('ten pictures a minute: the eleventh is refused, and the provider is not asked', async () => {
  // An address of its own: the limit is counted per address and route, and the cases above used some.
  const ask = async (ip) => (await fetch(BASE + '/api/ai/generate-background', { method: 'POST', body: JSON.stringify(BODY),
    headers: { 'Content-Type': 'application/json', 'X-Workspace-Id': WS, 'X-Forwarded-For': ip, Authorization: `Bearer ${U.owner.token}` } })).status;
  const was = traces();
  const got = [];
  for (let i = 0; i < 12; i++) got.push(await ask('203.0.113.200'));
  assert.deepEqual(got, [...Array(10).fill(200), 429, 429]);
  const now = traces();
  assert.equal(now.provider, was.provider + 10, 'ten provider calls');
  assert.equal(now.content, was.content + 10, 'ten library items');
});
