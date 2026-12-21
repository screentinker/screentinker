'use strict';

/*
 * Approval on, nobody able to approve.
 *
 * #1271 made the settings route refuse to remove the last reviewer. Release review 2026-12-17
 * (identity track) found the other two ways the last reviewer stops being one: demoted to viewer, or
 * removed from the workspace, through the Members routes. Both answered 200, approval stayed on with
 * no eligible reviewer, pending submissions could be neither approved (not_reviewer, even for the
 * admin) nor published (awaiting_review, "once a reviewer approves it"), and the Content approval
 * card showed its blocked message only while approval was OFF, so nothing told the admin.
 *
 * The rule this guards: the state is REPORTED (member change answer, activity log, settings
 * `blocked_reasons`, the card, a banner, the publish refusal), never repaired behind the admin's
 * back. Approval stays on, nothing pending is published, screens keep the last approved release.
 */
process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-appr-gap-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-approval-gap';
process.env.NODE_ENV = 'test';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');

const O = 'org-gap', WS = 'ws-gap';
const users = { admin: 'u-gap-admin', rev: 'u-gap-rev', rev2: 'u-gap-rev2', ed: 'u-gap-ed', viewer: 'u-gap-viewer' };
for (const [k, id] of Object.entries(users)) {
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user',?)").run(id, `${k}@gap.local`, k);
}
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Gap Org', users.admin);
db.prepare('INSERT OR IGNORE INTO organization_members (organization_id,user_id,role) VALUES (?,?,?)').run(O, users.admin, 'org_owner');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Gap WS');
const mem = db.prepare('INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,?)');
mem.run(WS, users.admin, 'workspace_admin'); mem.run(WS, users.rev, 'workspace_editor'); mem.run(WS, users.rev2, 'workspace_editor');
mem.run(WS, users.ed, 'workspace_editor'); mem.run(WS, users.viewer, 'workspace_viewer');

const app = express();
app.use(express.json());
const nsp = { adapter: { rooms: new Map() }, to: () => ({ emit: () => {} }), emit: () => {}, sockets: new Map(), in: () => ({ fetchSockets: async () => [] }) };
app.set('io', { of: () => nsp });
for (const p of ['playlists', 'approvals']) app.use(`/api/${p}`, requireAuth, resolveTenancy, require(`../routes/${p}`));
app.use('/api/workspaces', requireAuth, require('../routes/workspaces'));
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

const row = (id) => db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id);
async function call(method, pathname, who, body) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(row(users[who]), WS)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}
const plRow = (id) => db.prepare('SELECT status, published_snapshot FROM playlists WHERE id = ?').get(id);
const wsRow = () => db.prepare('SELECT require_approval FROM workspaces WHERE id = ?').get(WS);
const logged = (action) => db.prepare('SELECT COUNT(*) n FROM activity_log WHERE action = ? AND workspace_id = ?').get(action, WS).n;
const setRole = (who, role) => db.prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?').run(role, WS, users[who]);

let PL, CID, pending;

test('setup: a published playlist, approval on with one reviewer, and a change waiting for review', async () => {
  CID = 'c-gap-1';
  db.prepare("INSERT OR IGNORE INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size) VALUES (?,?,?,?,?,?,?)").run(CID, users.ed, WS, 'a.png', 'a.png', 'image/png', 1);
  db.prepare("INSERT OR IGNORE INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size) VALUES (?,?,?,?,?,?,?)").run('c-gap-2', users.ed, WS, 'b.png', 'b.png', 'image/png', 1);
  const pl = await call('POST', '/api/playlists', 'ed', { name: 'Lobby' });
  assert.equal(pl.status, 201); PL = pl.json.id;
  assert.equal((await call('POST', `/api/playlists/${PL}/items`, 'ed', { content_id: CID, duration_sec: 10 })).status, 201);
  assert.equal((await call('POST', `/api/playlists/${PL}/publish`, 'ed')).status, 200);
  const on = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.rev], require_approval: true });
  assert.equal(on.status, 200); assert.deepEqual(on.json.blocked_reasons, [], 'a working setup is not blocked');
  assert.equal((await call('POST', `/api/playlists/${PL}/items`, 'ed', { content_id: 'c-gap-2', duration_sec: 10 })).status, 201);
  const sub = await call('POST', '/api/approvals/submit', 'ed', { resource_type: 'playlist', resource_id: PL });
  assert.equal(sub.status, 201); pending = sub.json.id;
});

async function assertBlockedButSafe(label) {
  const snapBefore = plRow(PL).published_snapshot;
  const s = await call('GET', '/api/approvals/settings', 'admin');
  assert.equal(s.json.require_approval, true, `${label}: approval is NOT switched off`);
  assert.deepEqual(s.json.blocked_reasons, ['no_reviewer'], `${label}: settings say nobody can approve`);
  assert.ok(s.json.reviewers.some((r) => r.user_id === users.rev && r.eligible === false), `${label}: the lapsed reviewer is listed as not eligible`);
  assert.equal((await call('POST', `/api/approvals/${pending}/approve`, 'admin', { comment: 'x' })).json.code, 'not_reviewer', `${label}: an admin is still not a reviewer`);
  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'ed');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'awaiting_review', `${label}: the pending change is NOT published`);
  assert.match(pub.json.error, /nobody in this workspace can review it right now/, `${label}: and the refusal says why`);
  assert.match(pub.json.error, /assign a reviewer .* or turn approval off/i, `${label}: and what unblocks it`);
  assert.equal(plRow(PL).published_snapshot, snapBefore, `${label}: screens keep the last approved release`);
  assert.equal(db.prepare('SELECT status FROM submissions WHERE id = ?').get(pending).status, 'submitted', `${label}: still waiting`);
  assert.equal(wsRow().require_approval, 1);
}

test('demoting the last reviewer to viewer: allowed, reported, nothing switched off or published', async () => {
  const before = logged('approval:no_reviewer');
  const r = await call('PUT', `/api/workspaces/${WS}/members/${users.rev}`, 'admin', { role: 'workspace_viewer' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.approval_blocked, ['no_reviewer'], 'the answer tells the admin who made the change');
  assert.equal(logged('approval:no_reviewer'), before + 1, 'and the activity log records it');
  await assertBlockedButSafe('demoted');
  // A second change while it is already blocked does not log it again.
  assert.equal((await call('PUT', `/api/workspaces/${WS}/members/${users.viewer}`, 'admin', { role: 'workspace_viewer' })).status, 200);
  assert.equal(logged('approval:no_reviewer'), before + 1);
  setRole('rev', 'workspace_editor');
  assert.deepEqual((await call('GET', '/api/approvals/settings', 'admin')).json.blocked_reasons, [], 'restoring the role clears it');
});

test('removing the last reviewer from the workspace: same', async () => {
  const before = logged('approval:no_reviewer');
  const r = await call('DELETE', `/api/workspaces/${WS}/members/${users.rev}`, 'admin');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.approval_blocked, ['no_reviewer']);
  assert.equal(logged('approval:no_reviewer'), before + 1);
  await assertBlockedButSafe('removed');
});

test('the way out: assigning another reviewer clears the block and the pending change can be approved and published', async () => {
  const s = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.rev2] });
  assert.equal(s.status, 200); assert.deepEqual(s.json.blocked_reasons, []);
  assert.equal((await call('POST', `/api/approvals/${pending}/approve`, 'rev2', { comment: 'ok' })).status, 200);
  assert.equal((await call('POST', `/api/playlists/${PL}/publish`, 'ed')).status, 200);
  assert.equal(JSON.parse(plRow(PL).published_snapshot).length, 2);
});

test('member changes that leave a reviewer, or happen with approval off, say nothing about approval', async () => {
  let r = await call('PUT', `/api/workspaces/${WS}/members/${users.viewer}`, 'admin', { role: 'workspace_editor' });
  assert.equal(r.status, 200); assert.equal(r.json.approval_blocked, undefined);
  r = await call('PUT', `/api/workspaces/${WS}/members/${users.viewer}`, 'admin', { role: 'workspace_viewer' });
  assert.equal(r.json.approval_blocked, undefined);
  assert.equal((await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false, reviewers: [] })).status, 200);
  r = await call('PUT', `/api/workspaces/${WS}/members/${users.rev2}`, 'admin', { role: 'workspace_viewer' });
  assert.equal(r.status, 200); assert.equal(r.json.approval_blocked, undefined, 'approval off: no gap to report');
  assert.deepEqual((await call('GET', '/api/approvals/settings', 'admin')).json.blocked_reasons, []);
});

// ─── the dashboard ───────────────────────────────────────────────────────────────────────────

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'js');
function renderCard(settings) {
  const src = fs.readFileSync(path.join(FRONT, 'components', 'approval-settings.js'), 'utf8')
    .replace(/^import .*?;\r?\n/gm, '')
    .replace(/^export (async function|function|const) /gm, '$1 ');
  const host = { innerHTML: '', querySelector: () => ({ onclick: null }) };
  const box = { module: {}, api: { getApprovalSettings: async () => settings }, t: (k, v) => (v ? `${k}:${JSON.stringify(v)}` : k), showToast: () => {}, confirmDialog: async () => true, document: undefined };
  vm.runInNewContext(`${src}\nmodule.exports = { renderApprovalSettings };`, box);
  return box.module.exports.renderApprovalSettings(host).then(() => host.innerHTML);
}
const base = {
  can_admin: true, require_approval: true, can_enable: false, enable_blockers: ['no_reviewer'], pending_submissions: 1,
  eligible: [{ id: 'a', email: 'admin@x', name: 'Admin', role: 'workspace_admin' }, { id: 'e', email: 'ed@x', name: 'Ed', role: 'workspace_editor' }],
  reviewers: [{ user_id: 'r', email: 'rev@x', name: 'Rev', eligible: false }],
};

test('Content approval card: approval on and nobody able to approve is said, with the lapsed reviewer named', async () => {
  const html = await renderCard({ ...base, blocked_reasons: ['no_reviewer'] });
  assert.match(html, /approval\.stranded_no_reviewer/, 'the blocked state is shown while approval is ON');
  assert.match(html, /role="alert"/);
  assert.match(html, /approval\.lapsed_reviewers:\{&quot;names&quot;:&quot;Rev&quot;\}/, 'the reviewer who lost access is named (escaped)');
  assert.match(html, /id="approvalToggle" checked/, 'the toggle still shows approval on');
});

test('Content approval card: a working setup shows no blocked message', async () => {
  const html = await renderCard({ ...base, enable_blockers: [], can_enable: true, blocked_reasons: [], reviewers: [{ user_id: 'e', email: 'ed@x', name: 'Ed', eligible: true }] });
  assert.doesNotMatch(html, /approval\.stranded_/);
  assert.doesNotMatch(html, /approval\.lapsed_reviewers/);
});

test('admins get a page-wide banner from the same settings; it is text and a link, nothing else', () => {
  const app = fs.readFileSync(path.join(FRONT, 'app.js'), 'utf8');
  const at = app.indexOf('function updateApprovalBlockedBanner(');
  assert.ok(at > 0, 'the banner exists');
  const fn = app.slice(at, app.indexOf('\n}\n', at));
  assert.match(fn, /s\.can_admin && s\.require_approval && Array\.isArray\(s\.blocked_reasons\) && s\.blocked_reasons\.length/, 'admins only, only while blocked');
  assert.doesNotMatch(fn, /innerHTML|api\./, 'textContent only, and it calls nothing');
  assert.match(app, /updateApprovalBlockedBanner\(s\);/, 'fed by the reviews badge refresh');
  const members = fs.readFileSync(path.join(FRONT, 'views', 'workspace-members.js'), 'utf8');
  assert.equal((members.match(/warnApprovalBlocked\(r\);/g) || []).length, 2, 'role change and removal both warn');
});
