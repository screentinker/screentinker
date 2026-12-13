'use strict';

/*
 * QA pass 4, verify-g1, verify-g2 and verify-g3: the storage allowance and batch refusals.
 *
 *   verify-g1  PUT /:id/replace stored any size, so an account went past its allowance one replace
 *              at a time. The size difference is now checked.
 *   verify-g2  checkStorageLimit rounded usage UP to whole MB, refusing a 168-byte file with most
 *              of a megabyte free. It now compares bytes.
 *   verify-g3  A multipart batch whose later file was a refused HTML bundle answered 400 but kept
 *              the files before it. Bundles are validated with the rest of the batch first.
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa4st-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { zipSync } = require('fflate');
const { db } = require('../db/database');
const config = require('../config');

const WS = 'ws-qa4st';
let server, base;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');
const pngOf = (n) => Buffer.concat([PNG, Buffer.alloc(Math.max(0, n - PNG.length), 0x20)]);
const partsInContentDir = () => fs.readdirSync(config.contentDir).filter((f) => f.endsWith('.part'));
const MB = 1024 * 1024;

async function postFiles(list, user) {
  const fd = new FormData();
  for (const [bytes, name, type] of list) fd.append('files', new Blob([bytes], { type }), name);
  const r = await fetch(`${base}/`, { method: 'POST', body: fd, headers: { 'x-test-user': user } });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function replaceFile(id, bytes, user) {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: 'image/png' }), 'new.png');
  const r = await fetch(`${base}/${id}/replace`, { method: 'PUT', body: fd, headers: { 'x-test-user': user } });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

function addUser(id, planId) {
  db.prepare("INSERT INTO users (id, email, name, role, plan_id) VALUES (?, ?, ?, 'user', ?)").run(id, `${id}@test`, id, planId);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(WS, id);
}
const usedBytes = (u) => db.prepare('SELECT COALESCE(SUM(file_size), 0) AS n FROM content WHERE user_id = ?').get(u).n;

before(async () => {
  db.prepare("INSERT INTO plans (id, name, display_name, max_storage_mb) VALUES ('two-qa4st', 'two', 'Two', 2)").run();
  db.prepare("INSERT INTO users (id, email, name, role) VALUES ('owner-qa4st', 'o@test', 'o', 'user')").run();
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run('org-qa4st', 'Org', 'owner-qa4st');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, 'org-qa4st', 'WS');
  fs.mkdirSync(config.contentDir, { recursive: true });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.workspaceId = WS;
    req.user = { id: req.get('x-test-user'), role: 'user' };
    next();
  });
  app.use('/', require('../routes/content'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((r) => server.close(r)));

test('verify-g1: a replace that would take the account past its allowance is refused; a smaller one is not', async () => {
  const u = 'u-qa4st-g1';
  addUser(u, 'two-qa4st');
  const a = await postFiles([[pngOf(700 * 1024), 'a.png', 'image/png']], u);
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const b = await postFiles([[pngOf(700 * 1024), 'b.png', 'image/png']], u);
  assert.equal(b.status, 201, JSON.stringify(b.body));
  const red = await postFiles([[PNG, 'red.png', 'image/png']], u);
  assert.equal(red.status, 201, JSON.stringify(red.body));
  const before = usedBytes(u);

  const big = await replaceFile(red.body.id, pngOf(1 * MB), u);
  assert.equal(big.status, 403, JSON.stringify(big.body));
  assert.equal(big.body.code, 'STORAGE_LIMIT');
  assert.match(big.body.error, /not replaced/);
  assert.equal(usedBytes(u), before, 'the row kept its old file');
  assert.equal(db.prepare('SELECT file_size FROM content WHERE id = ?').get(red.body.id).file_size, PNG.length);
  assert.deepEqual(partsInContentDir(), [], 'the staged file is gone');

  // The difference fits (room is about 0.63 MB): accepted, and usage stays under the limit.
  const ok = await replaceFile(red.body.id, pngOf(500 * 1024), u);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(usedBytes(u) <= 2 * MB);

  // Shrinking a file is always allowed, even for an account that is over its limit.
  db.prepare('UPDATE content SET file_size = ? WHERE id = ?').run(3 * MB, a.body.id);
  const shrink = await replaceFile(a.body.id, PNG, u);
  assert.equal(shrink.status, 200, JSON.stringify(shrink.body));
});

test('verify-g2: the "already full" check compares bytes, not usage rounded up to whole MB', async () => {
  const { checkStorageLimit } = require('../middleware/subscription');
  const u = 'u-qa4st-g2';
  addUser(u, 'two-qa4st');
  // 1.35 MB of a 2 MB allowance: about 0.65 MB still free.
  db.prepare('INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), u, WS, 'held.png', 'held-qa4st.png', 'image/png', 1417928);
  const run = () => {
    let sent = null;
    const res = { status(c) { this.c = c; return this; }, json(b) { sent = { c: this.c, b }; return this; } };
    checkStorageLimit({ user: { id: u }, workspaceId: WS }, res, () => { sent = 'next'; });
    return sent;
  };
  assert.equal(run(), 'next', 'not full');
  const small = await postFiles([[PNG, 'tiny.png', 'image/png']], u);
  assert.equal(small.status, 201, JSON.stringify(small.body));
  const exact = await postFiles([[pngOf(2 * MB - usedBytes(u)), 'exact.png', 'image/png']], u);
  assert.equal(exact.status, 201, 'a file of exactly the remaining room fits');
  const full = run();
  assert.equal(full.c, 403, 'and now it is full');
  assert.equal(full.b.code, 'STORAGE_LIMIT');
});

test('verify-g3: a batch with a refused bundle after a good file stores nothing', async () => {
  const u = 'u-qa4st-g3';
  addUser(u, 'two-qa4st');
  const zip = Buffer.from(zipSync({ 'index.html': Buffer.from('<h1>hi</h1>'), '../../../evil.html': Buffer.from('x') }));
  const r = await postFiles([[PNG, 'red.png', 'image/png'], [zip, 'bundle-trav.zip', 'application/zip']], u);
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.match(r.body.error, /unsafe path/);
  assert.match(r.body.error, /bundle-trav\.zip/);
  assert.match(r.body.error, /Nothing in this upload was added/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content WHERE user_id = ?').get(u).n, 0, 'red.png was not stored');
  assert.deepEqual(partsInContentDir(), [], 'and nothing staged is left');
  const ok = await postFiles([[PNG, 'red.png', 'image/png']], u);
  assert.equal(ok.status, 201, 'the same good file alone is accepted');
});
