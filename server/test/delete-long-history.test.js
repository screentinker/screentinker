'use strict';

/*
 * Deleting content or a widget with a long play history (lib/detach-plays.js): the plays stay, only the link
 * goes, and the server keeps answering meanwhile. Production 2026-12-27: 23 s with everything stopped.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-detach-' + crypto.randomBytes(4).toString('hex'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
delete process.env.SELF_HOSTED;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');

const now = Math.floor(Date.now() / 1000);
let base, server;
before(async () => {
  db.prepare("INSERT INTO users (id, email, password_hash, role, plan_id, trial_expired_at) VALUES ('u','a@t.local','x','user','free',?)").run(now - 86400);
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES ('o','O','u')").run();
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES ('w','o','W')").run();
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES ('o','u','org_owner') ON CONFLICT DO NOTHING").run();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: 'u', role: 'admin', email: 'a@t.local' }; req.workspaceId = 'w'; req.workspaceRole = 'workspace_admin'; req.orgRole = 'org_owner'; req.organizationId = 'o'; next(); });
  app.use('/content', require('../routes/content'));
  app.use('/widgets', require('../routes/widgets'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); try { db.close(); } catch { /* closed */ } fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });


test('bulk delete: plays keep their record, only the link goes, and the loop runs in between', async () => {
  db.prepare("INSERT INTO devices (id, name, user_id, workspace_id) VALUES ('live2', 'live2', 'u', 'w')").run();
  const ids = [];
  const play = db.prepare("INSERT INTO play_logs (device_id, content_id, content_name, started_at, ended_at, duration_sec, workspace_id) VALUES ('live2', ?, ?, ?, ?, 10, 'w')");
  db.transaction(() => {
    for (let i = 0; i < 6; i++) {
      const id = crypto.randomUUID(); ids.push(id);
      db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size) VALUES (?, 'u', 'w', ?, ?, 'image/png', 1)").run(id, `f${i}.png`, `${id}.png`);
      for (let k = 0; k < 5000; k++) play.run(id, `f${i}.png`, now - k * 10, now - k * 10 + 10);
    }
  })();
  let ticks = 0; const beat = setInterval(() => { ticks++; }, 1);
  const r = await fetch(`${base}/content/batch/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(0, 5) }) });
  clearInterval(beat);
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(body.deleted, 5);
  assert.ok(ticks >= 3, `other work ran during the delete (${ticks})`);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM content').get().n, 1);
  assert.deepEqual({ ...db.prepare('SELECT COUNT(*) n, SUM(duration_sec) s, SUM(content_id IS NULL) c FROM play_logs').get() }, { n: 30000, s: 300000, c: 25000 });
  const one = await fetch(`${base}/content/${ids[5]}`, { method: 'DELETE' });
  assert.equal(one.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM play_logs WHERE content_id IS NOT NULL').get().n, 0);
});

test('one bad id still refuses the whole batch before anything is deleted', async () => {
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size) VALUES (?, 'u', 'w', 'k.png', 'k.png', 'image/png', 1)").run(id);
  const r = await fetch(`${base}/content/batch/delete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [id, crypto.randomUUID()] }) });
  assert.equal(r.status, 404);
  assert.ok(db.prepare('SELECT 1 FROM content WHERE id = ?').get(id));
});

test('widget delete: the same, and another widget keeps its link', async () => {
  const [gone, kept] = [crypto.randomUUID(), crypto.randomUUID()];
  for (const id of [gone, kept]) db.prepare("INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, 'u', 'w', 'text', 'sign', '{}')").run(id);
  const play = db.prepare("INSERT INTO play_logs (device_id, widget_id, content_name, started_at, ended_at, duration_sec, workspace_id) VALUES ('live2', ?, 'sign', ?, ?, 10, 'w')");
  db.transaction(() => { for (let k = 0; k < 20000; k++) play.run(k % 10 ? gone : kept, now - k * 10, now - k * 10 + 10); })();
  let ticks = 0; const beat = setInterval(() => { ticks++; }, 1);
  const r = await fetch(`${base}/widgets/${gone}`, { method: 'DELETE' });
  clearInterval(beat);
  assert.equal(r.status, 200);
  assert.ok(ticks >= 2, `other work ran during the delete (${ticks})`);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM widgets WHERE id = ?').get(gone).n, 0);
  assert.deepEqual({ ...db.prepare("SELECT COUNT(*) n, SUM(widget_id IS NULL) c, SUM(widget_id = ?) k FROM play_logs WHERE content_name = 'sign'").get(kept) }, { n: 20000, c: 18000, k: 2000 });
});
