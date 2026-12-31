'use strict';

/*
 * #1192 lib/resource-scope.js: who is limited, and to what (docs/scoped-roles.md).
 * Against the real schema (db/database.js migrations) in a throwaway data directory.
 */

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

let db, rscope;
const id = () => crypto.randomUUID();
const W = {};
const U = {};
const F = {};
const P = {};

function user(name, role = 'user') {
  const uid = id();
  db.prepare("INSERT INTO users (id, email, password_hash, name, role) VALUES (?, ?, 'x', ?, ?)").run(uid, `${name}-${uid.slice(0, 6)}@t.local`, name, role);
  return uid;
}
function member(ws, uid, role) { db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(ws, uid, role); }
function folder(ws, name, parent = null) {
  const fid = id();
  db.prepare('INSERT INTO content_folders (id, user_id, workspace_id, parent_id, name) VALUES (?, ?, ?, ?, ?)').run(fid, U.owner, ws, parent, name);
  return fid;
}
function playlist(ws, name) {
  const pid = id();
  db.prepare('INSERT INTO playlists (id, user_id, workspace_id, name) VALUES (?, ?, ?, ?)').run(pid, U.owner, ws, name);
  return pid;
}
function group(ws, { mode = 'limited', everyone = 0, members = [], folders = [], playlists = [] } = {}) {
  const gid = id();
  db.prepare('INSERT INTO member_groups (id, workspace_id, name, everyone, scope_mode) VALUES (?, ?, ?, ?, ?)').run(gid, ws, 'g-' + gid.slice(0, 4), everyone, mode);
  for (const m of members) db.prepare('INSERT INTO member_group_members (group_id, user_id) VALUES (?, ?)').run(gid, m);
  for (const f of folders) db.prepare("INSERT INTO member_group_scopes (group_id, kind, resource_id) VALUES (?, 'content_folder', ?)").run(gid, f);
  for (const p of playlists) db.prepare("INSERT INTO member_group_scopes (group_id, kind, resource_id) VALUES (?, 'playlist', ?)").run(gid, p);
  return gid;
}
const scope = (uid, ws, role = 'user') => rscope.scopeForUser(db, uid, role, ws);

before(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-rscope-'));
  process.env.DATA_DIR = dir; process.env.SELF_HOSTED = 'true'; process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'test-' + crypto.randomBytes(4).toString('hex');
  ({ db } = require('../db/database'));
  rscope = require('../lib/resource-scope');
  const org = id();
  U.owner = user('owner');
  db.prepare("INSERT INTO organizations (id, name, owner_user_id) VALUES (?, 'Org', ?)").run(org, U.owner);
  W.a = id(); W.b = id();
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, 'A')").run(W.a, org);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, 'B')").run(W.b, org);
  U.ed = user('editor'); member(W.a, U.ed, 'workspace_editor'); member(W.b, U.ed, 'workspace_editor');
  U.ed2 = user('editor2'); member(W.a, U.ed2, 'workspace_editor');
  U.viewer = user('viewer'); member(W.a, U.viewer, 'workspace_viewer');
  U.admin = user('admin'); member(W.a, U.admin, 'workspace_admin');
  U.orgAdmin = user('org-admin'); member(W.a, U.orgAdmin, 'workspace_editor');
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_admin')").run(org, U.orgAdmin);
  U.staff = user('staff', 'platform_admin'); member(W.a, U.staff, 'workspace_editor');
  F.lobby = folder(W.a, 'Lobby'); F.sub = folder(W.a, 'Sub', F.lobby); F.deep = folder(W.a, 'Deep', F.sub);
  F.cafe = folder(W.a, 'Cafe'); F.other = folder(W.b, 'Other');
  P.lobby = playlist(W.a, 'Lobby'); P.cafe = playlist(W.a, 'Cafe'); P.other = playlist(W.b, 'Other');
});

test('no limited group: not scoped (today\'s behaviour), and an all group changes nothing', () => {
  assert.equal(scope(U.ed2, W.a), null);
  const g = group(W.a, { mode: 'all', members: [U.ed2] });
  assert.equal(scope(U.ed2, W.a), null);
  db.prepare('DELETE FROM member_groups WHERE id = ?').run(g);
});

test('one limited group: its folders with every folder below them, and its playlists', () => {
  const g = group(W.a, { members: [U.ed], folders: [F.lobby], playlists: [P.lobby] });
  const s = scope(U.ed, W.a);
  assert.deepEqual([...s.folders].sort(), [F.lobby, F.sub, F.deep].sort());
  assert.deepEqual([...s.anchors], [F.lobby]);
  assert.deepEqual([...s.playlists], [P.lobby]);
  assert.equal(scope(U.ed, W.b), null, 'limited in A says nothing about B');
  // A subfolder moved out of the granted folder leaves the scope at once.
  db.prepare('UPDATE content_folders SET parent_id = NULL WHERE id = ?').run(F.sub);
  assert.deepEqual([...scope(U.ed, W.a).folders], [F.lobby]);
  db.prepare('UPDATE content_folders SET parent_id = ? WHERE id = ?').run(F.lobby, F.sub);
  db.prepare('DELETE FROM member_groups WHERE id = ?').run(g);
});

test('two limited groups: the union; a limited and an all group: still limited', () => {
  const g1 = group(W.a, { members: [U.ed], folders: [F.lobby] });
  const g2 = group(W.a, { members: [U.ed], playlists: [P.cafe] });
  const g3 = group(W.a, { mode: 'all', members: [U.ed] });
  const s = scope(U.ed, W.a);
  assert.ok(s.folders.has(F.lobby) && s.playlists.has(P.cafe));
  assert.ok(!s.folders.has(F.cafe) && !s.playlists.has(P.lobby));
  for (const g of [g1, g2, g3]) db.prepare('DELETE FROM member_groups WHERE id = ?').run(g);
});

test('an everyone group applies to every member, but never to admins, org admins or platform staff', () => {
  const g = group(W.a, { everyone: 1, folders: [F.cafe] });
  assert.ok(scope(U.ed2, W.a));
  assert.ok(scope(U.viewer, W.a), 'a viewer can be limited too');
  assert.equal(scope(U.admin, W.a), null);
  assert.equal(scope(U.orgAdmin, W.a), null, 'an org admin is never limited, even as a direct editor member');
  assert.equal(scope(U.staff, W.a, 'platform_admin'), null);
  assert.equal(scope(U.owner, W.a), null, 'not a member: nothing to limit');
  db.prepare('DELETE FROM member_groups WHERE id = ?').run(g);
});

test('fail closed: no grants, deleted grants and another workspace\'s ids reach nothing, and the limit stays', () => {
  const g = group(W.a, { members: [U.ed], folders: [F.other, id()], playlists: [P.other, id()] });
  const s = scope(U.ed, W.a);
  assert.ok(s, 'still limited');
  assert.equal(s.folders.size, 0);
  assert.equal(s.playlists.size, 0);
  assert.equal(rscope.contentInScope(s, { workspace_id: W.a, folder_id: F.lobby }), false);
  assert.equal(rscope.contentInScope(s, { workspace_id: W.a, folder_id: null }), false);
  db.prepare('DELETE FROM member_groups WHERE id = ?').run(g);
  const empty = group(W.a, { members: [U.ed] });
  assert.ok(scope(U.ed, W.a));
  db.prepare('DELETE FROM member_groups WHERE id = ?').run(empty);
});

test('row checks: root content never, platform templates always, other workspaces never', () => {
  const s = { workspaceId: W.a, folders: new Set([F.lobby]), anchors: new Set([F.lobby]), playlists: new Set([P.lobby]) };
  assert.equal(rscope.contentInScope(s, { workspace_id: W.a, folder_id: F.lobby }), true);
  assert.equal(rscope.contentInScope(s, { workspace_id: W.a, folder_id: null }), false);
  assert.equal(rscope.contentInScope(s, { workspace_id: null, folder_id: null }), true);
  assert.equal(rscope.contentInScope(s, { workspace_id: W.b, folder_id: F.lobby }), false);
  assert.equal(rscope.playlistInScope(s, { id: P.lobby, workspace_id: W.a }), true);
  assert.equal(rscope.playlistInScope(s, { id: P.lobby, workspace_id: W.b }), false);
  assert.equal(rscope.contentInScope(null, { workspace_id: W.a, folder_id: null }), true, 'not scoped: everything');
});

test('the SQL fragments: nothing when not scoped, bound json lists when scoped, empty lists match nothing', () => {
  assert.deepEqual(rscope.contentSql(null), { sql: '', params: [] });
  const s = { workspaceId: W.a, folders: new Set(), anchors: new Set(), playlists: new Set() };
  const c = rscope.contentSql(s, 'c');
  const n = db.prepare(`SELECT COUNT(*) AS n FROM content c WHERE 1${c.sql} AND c.workspace_id IS NOT NULL`).get(...c.params).n;
  assert.equal(n, 0);
  const p = rscope.playlistSql(s, 'p');
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM playlists p WHERE 1${p.sql}`).get(...p.params).n, 0);
  s.playlists.add(P.lobby);
  const p2 = rscope.playlistSql(s, 'p');
  assert.deepEqual(db.prepare(`SELECT id FROM playlists p WHERE 1${p2.sql}`).all(...p2.params).map((r) => r.id), [P.lobby]);
});

test('requests: memoised per request, and refused outside an aware router (or with no router at all)', () => {
  const g = group(W.a, { members: [U.ed], folders: [F.lobby] });
  const req = { user: { id: U.ed, role: 'user' } };
  assert.ok(rscope.isScoped(db, req, W.a));
  const ws = { id: W.a };
  assert.equal(rscope.blockedOutsideAware(db, req, ws), true, 'no scope gate passed: fail closed');
  assert.equal(rscope.blockedOutsideAware(db, { ...req, scopeMount: { aware: false } }, ws), true);
  assert.equal(rscope.blockedOutsideAware(db, { ...req, scopeMount: { aware: true } }, ws), false);
  assert.equal(rscope.blockedOutsideAware(db, { user: { id: U.ed2, role: 'user' } }, ws), false, 'not scoped: never blocked');
  // The gate: refused on an unclassified or refused router, through on an aware one.
  const run = (mount) => {
    let status = null;
    let passed = false;
    const res = { status(c) { status = c; return { json() {} }; } };
    rscope.scopeGate(mount, { db })({ user: { id: U.ed, role: 'user' }, workspaceId: W.a }, res, () => { passed = true; });
    return passed ? 'next' : status;
  };
  assert.equal(run('/api/content'), 'next');
  assert.equal(run('/api/devices'), 403);
  assert.equal(run('/api/not-classified'), 403);
  db.prepare('DELETE FROM member_groups WHERE id = ?').run(g);
});

test('cleanScope: ids must be folders and playlists of this workspace', () => {
  assert.deepEqual(rscope.cleanScope(db, W.a, undefined), { value: undefined });
  assert.ok(rscope.cleanScope(db, W.a, { mode: 'some' }).error);
  assert.ok(rscope.cleanScope(db, W.a, { mode: 'limited', content_folders: [F.other] }).error);
  assert.ok(rscope.cleanScope(db, W.a, { mode: 'limited', playlists: [P.other] }).error);
  assert.ok(rscope.cleanScope(db, W.a, { mode: 'all', playlists: [P.lobby] }).error);
  assert.ok(rscope.cleanScope(db, W.a, { mode: 'limited', playlists: 'x' }).error);
  assert.deepEqual(rscope.cleanScope(db, W.a, { mode: 'limited', content_folders: [F.lobby, F.lobby], playlists: [P.lobby] }).value,
    { mode: 'limited', content_folders: [F.lobby], playlists: [P.lobby], slide_decks: [], screens: [] });
  assert.ok(rscope.cleanScope(db, W.a, { mode: 'limited', slide_decks: ['nope'] }).error);
  assert.ok(rscope.cleanScope(db, W.a, { mode: 'limited', screens: ['nope'] }).error);
});
