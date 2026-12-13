'use strict';

/*
 * QA pass 3, gaps-6 and gaps-8: refusals on the multipart upload path.
 *
 *   gaps-6  The storage allowance was enforced only once an account was already over it: one
 *           multipart batch could land 2 MB on a 1 MB plan. The batch is now refused as a unit
 *           when its size does not fit, and the self-hosted message does not say "Upgrade".
 *   gaps-8  A zip the bundle validator refused (compression ratio, unsafe path) answered 500
 *           "Upload failed"; the validator's own message now reaches the client as a 400.
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa3up-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { zipSync } = require('fflate');
const { db } = require('../db/database');
const config = require('../config');

const WS = 'ws-qa3up';
const USER = 'u-qa3up';
let server, base;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');
const pngOf = (n) => Buffer.concat([PNG, Buffer.alloc(Math.max(0, n - PNG.length), 0x20)]);
const partsInContentDir = () => fs.readdirSync(config.contentDir).filter((f) => f.endsWith('.part'));

async function postFiles(list, user = USER) {
  const fd = new FormData();
  for (const [bytes, name, type] of list) fd.append('files', new Blob([bytes], { type }), name);
  const r = await fetch(`${base}/`, { method: 'POST', body: fd, headers: { 'x-test-user': user } });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

function addUser(id, planId) {
  db.prepare("INSERT INTO users (id, email, name, role, plan_id) VALUES (?, ?, ?, 'user', ?)").run(id, `${id}@test`, id, planId);
}

before(async () => {
  db.prepare("INSERT INTO plans (id, name, display_name, max_storage_mb) VALUES ('unl-qa3up', 'unl', 'Unlimited', -1)").run();
  db.prepare("INSERT INTO plans (id, name, display_name, max_storage_mb) VALUES ('tiny-qa3up', 'tiny', 'Tiny', 1)").run();
  addUser(USER, 'unl-qa3up');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run('org-qa3up', 'Org', USER);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, 'org-qa3up', 'WS');
  fs.mkdirSync(config.contentDir, { recursive: true });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.workspaceId = WS;
    req.user = { id: req.get('x-test-user') || USER, role: 'user' };
    next();
  });
  app.use('/', require('../routes/content'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((r) => server.close(r)));

test('gaps-6: a multipart batch larger than the allowance is refused as a unit', async () => {
  const u = 'u-qa3up-tiny';
  addUser(u, 'tiny-qa3up');
  const f = (n) => [pngOf(700 * 1024), `p${n}.png`, 'image/png'];
  const { status, body } = await postFiles([f(1), f(2), f(3)], u);
  assert.equal(status, 403, JSON.stringify(body));
  assert.equal(body.code, 'STORAGE_LIMIT');
  assert.ok(body.needed_bytes >= 3 * 700 * 1024);
  assert.doesNotMatch(body.error, /upgrade/i, 'a self-hosted server has nothing to buy');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content WHERE user_id = ?').get(u).n, 0, 'nothing was stored');
  assert.deepEqual(partsInContentDir(), [], 'and the staged files are gone');

  const one = await postFiles([f(4)], u);
  assert.equal(one.status, 201, 'a single file that fits is still accepted');
  const two = await postFiles([f(5)], u);
  assert.equal(two.status, 403, 'and the next one that would overshoot is refused before it lands');
});

test('gaps-6: the already-over refusal on self-hosted does not say Upgrade', () => {
  const { checkStorageLimit } = require('../middleware/subscription');
  const u = 'u-qa3up-over';
  addUser(u, 'tiny-qa3up');
  db.prepare('INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), u, WS, 'big.png', 'big-qa3up.png', 'image/png', 2 * 1024 * 1024);
  let sent = null;
  const res = { status(c) { this.c = c; return this; }, json(b) { sent = { c: this.c, b }; return this; } };
  checkStorageLimit({ user: { id: u }, workspaceId: WS }, res, () => { sent = 'next'; });
  assert.equal(sent.c, 403);
  assert.doesNotMatch(sent.b.error, /upgrade/i);
  assert.match(sent.b.error, /Admin, Plans/);
});

test('gaps-8: a bundle refused for its compression ratio answers 400 with the reason', async () => {
  const zip = Buffer.from(zipSync({ 'index.html': Buffer.from('<h1>hi</h1>'), 'pad.txt': new Uint8Array(4 * 1024 * 1024) }, { level: 9 }));
  const { status, body } = await postFiles([[zip, 'site.zip', 'application/zip']]);
  assert.equal(status, 400, JSON.stringify(body));
  assert.match(body.error, /compression ratio/);
  assert.deepEqual(partsInContentDir(), []);
});

test('gaps-8: a bundle with an unsafe path answers 400 with the reason', async () => {
  const zip = Buffer.from(zipSync({ 'index.html': Buffer.from('<h1>hi</h1>'), '../../../evil.html': Buffer.from('x') }));
  const { status, body } = await postFiles([[zip, 'site.zip', 'application/zip']]);
  assert.equal(status, 400, JSON.stringify(body));
  assert.match(body.error, /unsafe path/);
});
