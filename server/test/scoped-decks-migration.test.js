'use strict';
/*
 * #1192: member_group_scopes was created with CHECK (kind IN ('content_folder', 'playlist')). Granting
 * slide decks rebuilds it once. The rows must survive (losing one would shrink what somebody reaches,
 * and losing the limit would widen it), the cascade must stay, and a second start must change nothing.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const Database = require('better-sqlite3');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-deckmig-'));
const DBPATH = path.join(DATA_DIR, 'db', 'remote_display.db');
after(() => fs.rmSync(DATA_DIR, { recursive: true, force: true }));
const start = () => execFileSync(process.execPath, ['-e', "require('./db/database'); process.exit(0)"],
  { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR, NODE_ENV: 'test', SELF_HOSTED: 'true', JWT_SECRET: 'x' }, encoding: 'utf8' });

test('a database from before slide decks and screens could be granted keeps its grants', () => {
  fs.mkdirSync(path.dirname(DBPATH), { recursive: true });
  start();
  let db = new Database(DBPATH);
  db.pragma('foreign_keys = OFF');
  const now = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'member_group_scopes'").get().sql;
  assert.match(now, /'slide_deck'/);
  db.exec('DROP TABLE member_group_scopes');
  db.exec(now.replace(/,\s*'slide_deck', 'screen'/, ''));
  const ins = db.prepare('INSERT INTO member_group_scopes (group_id, kind, resource_id, added_by, added_at) VALUES (?, ?, ?, ?, ?)');
  const g = db.prepare("INSERT INTO member_groups (id, workspace_id, name, scope_mode) VALUES (?, 'w', ?, 'limited')");
  g.run('g1', 'one'); g.run('g2', 'two');
  ins.run('g1', 'content_folder', 'f1', 'u', 11); ins.run('g1', 'playlist', 'p1', 'u', 12); ins.run('g2', 'playlist', 'p1', null, 13);
  assert.throws(() => ins.run('g1', 'slide_deck', 'd1', 'u', 14), /CHECK/);
  const rows = db.prepare('SELECT * FROM member_group_scopes ORDER BY added_at').all();
  db.close();

  assert.match(start(), /slide decks and screens can be granted/);
  db = new Database(DBPATH);
  assert.deepEqual(db.prepare('SELECT * FROM member_group_scopes ORDER BY added_at').all(), rows);
  db.prepare("INSERT INTO member_group_scopes (group_id, kind, resource_id) VALUES ('g1', 'slide_deck', 'd1'), ('g1', 'screen', 's1')").run();
  assert.throws(() => db.prepare("INSERT INTO member_group_scopes (group_id, kind, resource_id) VALUES ('g1', 'widget', 'x')").run(), /CHECK/);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_member_group_scopes_resource'").get());
  db.pragma('foreign_keys = ON');
  db.prepare("DELETE FROM member_groups WHERE id = 'g2'").run();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM member_group_scopes WHERE group_id = 'g2'").get().n, 0, 'the cascade stays');
  db.close();
  assert.doesNotMatch(start(), /slide decks and screens can be granted/);
});
