'use strict';

/*
 * Content approval (optional, per workspace, off by default) and version history.
 *
 * Runs against a FRESH data dir so the migrations run here too: the baseline, the column
 * defaults, and the tables are exercised by the same process that then drives the routes.
 */
process.env.DATA_DIR = require('path').join(require('os').tmpdir(), 'st-approvals-' + process.pid + '-' + Date.now());
process.env.JWT_SECRET = 'test-secret-approvals';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { db } = require('../db/database');
const config = require('../config');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const revisions = require('../lib/revisions');
const approvals = require('../lib/approvals');
const releases = require('../lib/releases');
const retention = require('../lib/revision-retention');

const O = 'org-appr', WS = 'ws-appr', WS2 = 'ws-other';
const users = { admin: 'u-appr-admin', alice: 'u-appr-alice', bob: 'u-appr-bob', carol: 'u-appr-carol', viewer: 'u-appr-viewer', other: 'u-appr-other' };
for (const [k, id] of Object.entries(users)) {
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user',?)").run(id, `${k}@appr.local`, k);
}
db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', users.admin);
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Approvals WS');
db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS2, O, 'Other WS');
const mem = db.prepare('INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,?)');
mem.run(WS, users.admin, 'workspace_admin'); mem.run(WS, users.alice, 'workspace_editor'); mem.run(WS, users.bob, 'workspace_editor');
mem.run(WS, users.carol, 'workspace_editor'); mem.run(WS, users.viewer, 'workspace_viewer');
mem.run(WS2, users.other, 'workspace_admin');

const app = express();
app.use(express.json());
const emitted = [];
const nsp = { adapter: { rooms: new Map() }, to: () => ({ emit: (...a) => emitted.push(a) }), emit: (...a) => emitted.push(a) };
app.set('io', { of: () => nsp });
for (const [p, m] of [['playlists', 'playlists'], ['widgets', 'widgets'], ['layouts', 'layouts'], ['content', 'content'], ['slide-decks', 'slide-decks'], ['approvals', 'approvals'], ['revisions', 'revisions']]) {
  app.use(`/api/${p}`, requireAuth, resolveTenancy, require(`../routes/${m}`));
}
const server = app.listen(0);
after(() => { server.close(); try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ } });

const row = (id) => db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id);
async function call(method, pathname, who, body, ws = WS) {
  await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(row(users[who]), ws)}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null; try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

// ─── fixtures ────────────────────────────────────────────────────────────────────────────────
const CID = 'c-appr-1', PL = 'pl-appr-1', PL2 = 'pl-other-1', WID = 'w-appr-1', LID = 'l-appr-1';
function seedFile(name, bytes) { fs.mkdirSync(config.contentDir, { recursive: true }); fs.writeFileSync(path.join(config.contentDir, name), bytes); return name; }
before(() => {
  seedFile('appr-v1.png', Buffer.from('PNG-BYTES-V1'));
  db.prepare("INSERT OR IGNORE INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size,updated_at) VALUES (?,?,?,?,?,?,?,100)")
    .run(CID, users.alice, WS, 'photo.png', 'appr-v1.png', 'image/png', 12);
  db.prepare("INSERT OR IGNORE INTO widgets (id,user_id,workspace_id,widget_type,name,config,updated_at) VALUES (?,?,?,?,?,?,100)")
    .run(WID, users.alice, WS, 'text', 'Welcome', JSON.stringify({ text: 'Hello', api_key: 'sk-secret-123' }));
  db.prepare("INSERT OR IGNORE INTO layouts (id,user_id,workspace_id,name,width,height) VALUES (?,?,?,?,1920,1080)").run(LID, users.alice, WS, 'Lobby');
  db.prepare("INSERT OR IGNORE INTO layout_zones (id,layout_id,name,x_percent,y_percent,width_percent,height_percent,sort_order) VALUES ('z-appr-1',?, 'Main',0,0,100,100,0)").run(LID);
  db.prepare("INSERT OR IGNORE INTO playlists (id,user_id,workspace_id,name,status) VALUES (?,?,?,?,'draft')").run(PL, users.alice, WS, 'Lobby loop');
  db.prepare("INSERT OR IGNORE INTO playlist_items (playlist_id,content_id,sort_order,duration_sec) VALUES (?,?,0,10)").run(PL, CID);
  db.prepare("INSERT OR IGNORE INTO playlists (id,user_id,workspace_id,name,status) VALUES (?,?,?,?,'draft')").run(PL2, users.other, WS2, 'Other loop');
  db.prepare("INSERT OR IGNORE INTO playlist_items (playlist_id,widget_id,sort_order,duration_sec) VALUES (?,?,0,10)").run(PL2, WID);
});

const plRow = () => db.prepare('SELECT * FROM playlists WHERE id = ?').get(PL);
const wRow = () => db.prepare('SELECT * FROM widgets WHERE id = ?').get(WID);
const openSubs = () => db.prepare(`SELECT * FROM submissions WHERE resource_id = ? AND status IN ('submitted','changes_requested','approved')`).all(PL);

// ─── migration and defaults ─────────────────────────────────────────────────────────────────

test('migration: approval is off for every workspace and the baseline invents nothing', () => {
  assert.equal(db.prepare('SELECT require_approval FROM workspaces WHERE id = ?').get(WS).require_approval, 0);
  assert.equal(db.prepare('SELECT require_approval FROM workspaces WHERE id = ?').get(WS2).require_approval, 0);
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE id = 'revisions_baseline_v1'").get(), 'baseline one-shot recorded');
  // A row that predates history gets rev #1 from its own state, its own timestamp, and no author.
  db.prepare("INSERT OR IGNORE INTO widgets (id,user_id,workspace_id,widget_type,name,config,created_at,updated_at) VALUES ('w-old',?,?,'text','Old',?,1000,2000)").run(users.alice, WS, '{"text":"old"}');
  const n = revisions.baselineAll(db);
  assert.ok(n >= 1);
  const b = revisions.latest(db, 'widget', 'w-old');
  assert.equal(b.rev_no, 1); assert.equal(b.actor_kind, 'baseline'); assert.equal(b.actor_user_id, null); assert.equal(b.created_at, 2000); assert.equal(b.is_baseline, 1);
  assert.equal(revisions.baselineAll(db), 0, 'a second run records nothing');
});

// ─── with approval off: everything as before ────────────────────────────────────────────────

test('approval off: publishing, widget and layout edits are direct, and history records them', async () => {
  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 200);
  assert.equal(plRow().status, 'published'); assert.ok(plRow().published_snapshot);
  const live = revisions.lastPublished(db, 'playlist', PL);
  assert.ok(live && live.published_at, 'the published revision is marked');

  const w = await call('PUT', `/api/widgets/${WID}`, 'alice', { config: { text: 'Hello v2', api_key: 'sk-secret-123' } });
  assert.equal(w.status, 200); assert.equal(JSON.parse(wRow().config).text, 'Hello v2'); assert.equal(wRow().draft_config, null);
  const l = await call('PUT', `/api/layouts/${LID}`, 'alice', { zones: [{ id: 'z-appr-1', name: 'Main', x_percent: 0, y_percent: 0, width_percent: 50, height_percent: 100 }] });
  assert.equal(l.status, 200);
  assert.equal(db.prepare("SELECT width_percent FROM layout_zones WHERE id = 'z-appr-1'").get().width_percent, 50);
  assert.equal(db.prepare('SELECT draft_zones FROM layouts WHERE id = ?').get(LID).draft_zones, null);
  assert.ok(revisions.list(db, 'widget', WID).length >= 2, 'a save is a revision');
});

test('settings: only a workspace admin may change them, and a reviewer is required to enable', async () => {
  assert.equal((await call('PUT', '/api/approvals/settings', 'alice', { require_approval: true })).status, 403);
  assert.equal((await call('PUT', '/api/approvals/settings', 'viewer', { require_approval: true })).status, 403);
  const s = await call('GET', '/api/approvals/settings', 'admin');
  assert.equal(s.json.require_approval, false); assert.equal(s.json.can_enable, false); assert.ok(s.json.enable_blockers.includes('no_reviewer'));
  const noRev = await call('PUT', '/api/approvals/settings', 'admin', { require_approval: true });
  assert.equal(noRev.status, 400); assert.equal(noRev.json.code, 'no_reviewer');
  const bad = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.viewer] });
  assert.equal(bad.status, 400, 'a viewer cannot be a reviewer');
  const cross = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.other] });
  assert.equal(cross.status, 400, 'a member of another workspace cannot be a reviewer');
  const ok = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob, users.carol], require_approval: true });
  assert.equal(ok.status, 200); assert.equal(ok.json.require_approval, true);
  for (const body of [{ reviewers: [] }, { require_approval: true, reviewers: [] }]) {
    const clear = await call('PUT', '/api/approvals/settings', 'admin', body);
    assert.equal(clear.status, 400);
    assert.equal(clear.json.code, 'no_reviewer');
  }
  const kept = await call('GET', '/api/approvals/settings', 'admin');
  assert.deepEqual(kept.json.reviewers.map((r) => r.user_id).sort(), [users.bob, users.carol]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'approval:enabled' AND workspace_id = ?").get(WS).n, 1, 'audited');
  assert.equal(db.prepare('SELECT require_approval FROM workspaces WHERE id = ?').get(WS2).require_approval, 0, 'the other workspace is untouched');
});

test('a lone admin cannot enable approval and lock the workspace out of publishing', async () => {
  /*
   * WS2 has exactly one member. Assigning themselves as the reviewer satisfies "at least one
   * reviewer", which used to be the whole gate - and approval then wedged the workspace forever,
   * because every submission is authored by the only person who could approve it.
   */
  const self = await call('PUT', '/api/approvals/settings', 'other', { reviewers: [users.other] }, WS2);
  assert.equal(self.status, 200, 'assigning yourself as a reviewer is allowed');
  assert.equal(self.json.can_enable, false, 'but it does not unlock the toggle');
  assert.ok(self.json.enable_blockers.includes('single_user'));

  const on = await call('PUT', '/api/approvals/settings', 'other', { require_approval: true }, WS2);
  assert.equal(on.status, 400); assert.equal(on.json.code, 'single_user');
  assert.equal(db.prepare('SELECT require_approval FROM workspaces WHERE id = ?').get(WS2).require_approval, 0);

  // And the other workspace, which has five members, is unaffected by the stricter gate.
  const s = await call('GET', '/api/approvals/settings', 'admin');
  assert.ok(s.json.eligible.length >= 2);
});

test('enabling approval changes nothing on screens: the published playlist stays published', () => {
  const p = plRow();
  assert.equal(p.status, 'published'); assert.ok(p.published_snapshot);
});

// ─── with approval on ────────────────────────────────────────────────────────────────────────

test('approval on: publish is refused on the server, edits become drafts, the other workspace is unaffected', async () => {
  db.prepare("INSERT INTO playlist_items (playlist_id,widget_id,sort_order,duration_sec) VALUES (?,?,1,10)").run(PL, WID);
  db.prepare("UPDATE playlists SET status = 'draft' WHERE id = ?").run(PL);
  const before = plRow().published_snapshot;
  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'approval_required');
  assert.equal(plRow().published_snapshot, before, 'players still have the old snapshot');

  const w = await call('PUT', `/api/widgets/${WID}`, 'alice', { config: { text: 'Hello v3', api_key: 'sk-secret-123' } });
  assert.equal(w.status, 200); assert.equal(w.json.draft, true);
  assert.equal(JSON.parse(wRow().config).text, 'Hello v2', 'live config untouched');
  assert.equal(JSON.parse(wRow().draft_config).config.text, 'Hello v3');
  assert.equal(wRow().updated_at, JSON.parse(JSON.stringify(wRow())).updated_at);

  const l = await call('PUT', `/api/layouts/${LID}`, 'alice', { zones: [{ id: 'z-appr-1', name: 'Main', width_percent: 25, height_percent: 100 }] });
  assert.equal(l.status, 200); assert.equal(l.json.draft, true);
  assert.equal(db.prepare("SELECT width_percent FROM layout_zones WHERE id = 'z-appr-1'").get().width_percent, 50, 'live zones untouched');
  const z = await call('POST', `/api/layouts/${LID}/zones`, 'alice', { name: 'Side' });
  assert.equal(z.status, 409, 'zone-level writes cannot bypass the draft');

  const other = await call('POST', `/api/playlists/${PL2}/publish`, 'other', null, WS2);
  assert.equal(other.status, 200, 'the workspace without approval publishes directly');
});

test('the editor is shown its own draft, not the live version it would overwrite', async () => {
  /*
   * Both editors assign the API response straight onto their canvas/form. When those responses
   * carried the LIVE record, the author's saved-but-unreviewed work appeared to vanish and the
   * next save posted the stale state back over the draft.
   */
  const put = await call('PUT', `/api/layouts/${LID}`, 'alice', { name: 'Lobby draft', zones: [{ id: 'z-appr-1', name: 'Main', width_percent: 25, height_percent: 100 }] });
  assert.equal(put.status, 200); assert.equal(put.json.draft, true);
  assert.equal(put.json.zones[0].width_percent, 25, 'PUT echoes the draft it just saved');
  assert.equal(put.json.name, 'Lobby draft');

  const got = await call('GET', `/api/layouts/${LID}`, 'alice');
  assert.equal(got.json.zones[0].width_percent, 50, 'zones stays LIVE - renderers read this route');
  assert.equal(got.json.draft.zones[0].width_percent, 25, 'and the draft is offered alongside it');
  assert.equal(got.json.draft.name, 'Lobby draft');

  // Widgets carry theirs on the row itself; the dashboard reads draft_config when present.
  // Keep api_key in the payload: later tests assert this widget's newest revision redacts it.
  const w = await call('PUT', `/api/widgets/${WID}`, 'alice', { name: 'Welcome v4', config: { text: 'Hello v4', api_key: 'sk-secret-123' } });
  assert.equal(w.json.pending_review, true);
  const row = db.prepare('SELECT config, draft_config FROM widgets WHERE id = ?').get(WID);
  assert.equal(JSON.parse(row.draft_config).config.text, 'Hello v4');
  assert.notEqual(JSON.parse(row.config).text, 'Hello v4', 'live config untouched');
});

const CURL = 'c-appr-url';
test('approval on: changing what a remote item points at is a draft, not a live edit', async () => {
  db.prepare("INSERT OR IGNORE INTO content (id,user_id,workspace_id,filename,remote_url,mime_type,updated_at) VALUES (?,?,?,?,?,?,100)")
    .run(CURL, users.alice, WS, 'Weather page', 'https://example.com/old', 'text/html');
  revisions.recordCurrent(db, 'content', CURL, { actor: { userId: users.alice }, summary: 'Added' });
  const r = await call('PUT', `/api/content/${CURL}`, 'alice', { remote_url: 'https://example.com/new', filename: 'Weather page 2' });
  assert.equal(r.status, 200); assert.equal(r.json.pending_review, true);
  const live = db.prepare('SELECT * FROM content WHERE id = ?').get(CURL);
  assert.equal(live.remote_url, 'https://example.com/old', 'the live URL did not move');
  assert.equal(live.filename, 'Weather page 2', 'a name is a detail and applies live');
  assert.equal(JSON.parse(live.draft_json).remote_url, 'https://example.com/new');
  const direct = await call('POST', `/api/revisions/content/${CURL}/publish-draft`, 'alice');
  assert.equal(direct.status, 409); assert.equal(direct.json.code, 'approval_required');
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'content', resource_id: CURL });
  assert.equal(sub.status, 201);
  assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'carol')).status, 200);
  const pub = await call('POST', `/api/approvals/${sub.json.id}/publish`, 'alice');
  assert.equal(pub.status, 200);
  const after = db.prepare('SELECT * FROM content WHERE id = ?').get(CURL);
  assert.equal(after.remote_url, 'https://example.com/new', 'released: the URL is applied');
  assert.equal(after.draft_json, null);
});

let submissionId;
test('submit, review queue, approve by a reviewer, publish by the creator', async () => {
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: PL, note: 'Please review' });
  assert.equal(sub.status, 201); submissionId = sub.json.id; assert.equal(sub.json.status, 'submitted');
  const q = await call('GET', '/api/approvals/queue', 'bob');
  assert.equal(q.status, 200);
  const entry = q.json.find((s) => s.id === submissionId);
  assert.ok(entry); assert.equal(entry.submitter_email, 'alice@appr.local'); assert.equal(entry.resource_name, 'Lobby loop'); assert.ok(entry.submitted_at);
  const detail = await call('GET', `/api/approvals/${submissionId}`, 'bob');
  assert.equal(detail.json.diff_from_live.items.added.length, 1, 'the diff against live shows the added widget');

  // Approval is a decision, not a release.
  const ap = await call('POST', `/api/approvals/${submissionId}/approve`, 'bob', { comment: 'Looks good' });
  assert.equal(ap.status, 200); assert.equal(ap.json.status, 'approved'); assert.equal(ap.json.reviewer_id, users.bob); assert.ok(ap.json.decided_at);
  assert.equal(plRow().status, 'draft', 'approval alone did not publish');

  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 200);
  assert.equal(plRow().status, 'published');
  assert.equal(JSON.parse(plRow().published_snapshot).length, 2);
  const s = approvals.getSubmission(db, submissionId);
  assert.equal(s.status, 'published'); assert.equal(s.published_by, users.alice);
  const live = revisions.lastPublished(db, 'playlist', PL);
  assert.equal(live.id, s.revision_id, 'the exact reviewed revision is what went live');
});

test('every playlist item mutation is a revision with its author', async () => {
  const before = revisions.list(db, 'playlist', PL).length;
  const add = await call('POST', `/api/playlists/${PL}/items`, 'alice', { widget_id: WID, duration_sec: 5 });
  assert.equal(add.status, 201);
  const itemId = add.json.id;
  assert.equal((await call('PUT', `/api/playlists/${PL}/items/${itemId}`, 'alice', { duration_sec: 9 })).status, 200);
  assert.equal((await call('POST', `/api/playlists/${PL}/items/reorder`, 'alice', { order: db.prepare('SELECT id FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order DESC').all(PL).map((r) => r.id) })).status, 200);
  assert.equal((await call('DELETE', `/api/playlists/${PL}/items/${itemId}`, 'alice')).status, 200);
  const list = revisions.list(db, 'playlist', PL);
  const mine = list.slice(0, list.length - before);
  assert.deepEqual(mine.map((r) => r.summary).sort(), ['Added item', 'Edited item', 'Removed item', 'Reordered items']);
  assert.ok(mine.every((r) => r.actor_user_id === users.alice));
});

test('removing a reviewer, or their write access, voids their pending approval at publish time', async () => {
  // Carol approves; the admin then drops Carol from the reviewer list before anyone publishes.
  assert.equal((await call('PUT', `/api/playlists/${PL}`, 'alice', { name: 'Lobby loop v2' })).status, 200);
  let sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: PL });
  assert.equal(sub.status, 201);
  assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'carol')).status, 200);
  assert.equal((await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob] })).status, 200);
  const reopened = await call('GET', `/api/approvals/${sub.json.id}`, 'alice');
  assert.equal(reopened.json.status, 'submitted', 'back in the queue, visibly'); assert.equal(reopened.json.reviewer_id, null);
  let pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'awaiting_review');
  assert.equal(plRow().status, 'draft', 'nothing went live');

  // The gate itself rechecks too: a reviewer downgraded outside the settings page (members admin).
  assert.equal((await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob, users.carol] })).status, 200);
  assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'carol')).status, 200);
  db.prepare("UPDATE workspace_members SET role = 'workspace_viewer' WHERE workspace_id = ? AND user_id = ?").run(WS, users.carol);
  pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'approver_ineligible');
  assert.equal(approvals.getSubmission(db, sub.json.id).status, 'submitted', 'returned to the queue');
  assert.equal(plRow().status, 'draft');
  db.prepare("UPDATE workspace_members SET role = 'workspace_editor' WHERE workspace_id = ? AND user_id = ?").run(WS, users.carol);
  // With a standing reviewer it publishes.
  assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob')).status, 200);
  pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 200); assert.equal(plRow().status, 'published');
});

test('self-approval is refused, for the submitter and for anyone who authored part of the submission', async () => {
  // Bob edits the playlist THROUGH THE ITEM ROUTE (the way a person does), Alice submits it: Bob
  // may not approve it. The route must have recorded Bob as the author or the check is blind.
  const add = await call('POST', `/api/playlists/${PL}/items`, 'bob', { content_id: CID, duration_sec: 7 });
  assert.equal(add.status, 201, JSON.stringify(add.json));
  const bobsRev = revisions.latest(db, 'playlist', PL);
  assert.equal(bobsRev.actor_user_id, users.bob, 'the item add is a revision by Bob');
  assert.equal(bobsRev.summary, 'Added item');
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: PL });
  assert.equal(sub.status, 201);
  const own = await call('POST', `/api/approvals/${sub.json.id}/approve`, 'alice');
  assert.equal(own.status, 403); assert.equal(own.json.code, 'not_reviewer');
  const bobs = await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob');
  assert.equal(bobs.status, 403); assert.equal(bobs.json.code, 'self_approval');
  const carols = await call('POST', `/api/approvals/${sub.json.id}/approve`, 'carol');
  assert.equal(carols.status, 200);
  submissionId = sub.json.id;
});

test('approval binds to the exact revision: an edit after approval invalidates it', async () => {
  db.prepare('UPDATE playlist_items SET duration_sec = 99 WHERE playlist_id = ? AND sort_order = 2').run(PL);
  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'approval_stale');
  const again = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: PL });
  assert.equal(again.status, 201);
  assert.equal(approvals.getSubmission(db, submissionId).status, 'superseded', 'the old approval is superseded, not reused');
  submissionId = again.json.id;
});

test('a referenced asset changing after approval invalidates it too', async () => {
  assert.equal((await call('POST', `/api/approvals/${submissionId}/approve`, 'carol')).status, 200);
  // The content's released bytes change (as a replace that went live would): the playlist's
  // approval covered the old asset, so it must not release the new one unseen.
  db.prepare('UPDATE content SET updated_at = updated_at + 50 WHERE id = ?').run(CID);
  const pub = await call('POST', `/api/approvals/${submissionId}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'deps_changed');
});

test('concurrent reviews and stale versions are refused with a useful message', async () => {
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: PL });
  const s = approvals.getSubmission(db, sub.json.id);
  const stale = await call('POST', `/api/approvals/${s.id}/approve`, 'carol', { version: s.version - 1 });
  assert.equal(stale.status, 409); assert.equal(stale.json.code, 'version_conflict');
  const rc = await call('POST', `/api/approvals/${s.id}/request-changes`, 'carol', { comment: 'Shorten item 3', version: s.version });
  assert.equal(rc.status, 200); assert.equal(rc.json.status, 'changes_requested'); assert.equal(rc.json.comment, 'Shorten item 3');
  // QA pass 8 fresh8-5: publishing now is refused with the reviewer's comment in the message.
  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'changes_requested');
  assert.match(pub.json.error, /requested changes: "Shorten item 3"\. Address them/);
  // Bob authored part of this submission, so his refusal is self-approval; Carol's is "not pending".
  const bobs = await call('POST', `/api/approvals/${s.id}/approve`, 'bob');
  assert.equal(bobs.status, 403); assert.equal(bobs.json.code, 'self_approval');
  const second = await call('POST', `/api/approvals/${s.id}/approve`, 'carol');
  assert.equal(second.status, 409); assert.equal(second.json.code, 'not_pending');
  const noComment = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: PL });
  const rc2 = await call('POST', `/api/approvals/${noComment.json.id}/request-changes`, 'carol', {});
  assert.equal(rc2.status, 400, 'changes requested need a comment');
  submissionId = noComment.json.id;
});

test('withdrawing, and a reviewer whose access was removed cannot review any more', async () => {
  const wd = await call('POST', `/api/approvals/${submissionId}/withdraw`, 'bob');
  assert.equal(wd.status, 403, 'only the submitter or an admin withdraws');
  const ok = await call('POST', `/api/approvals/${submissionId}/withdraw`, 'alice');
  assert.equal(ok.status, 200); assert.equal(ok.json.status, 'withdrawn');
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: PL });
  submissionId = sub.json.id;
  db.prepare("UPDATE workspace_members SET role = 'workspace_viewer' WHERE workspace_id = ? AND user_id = ?").run(WS, users.carol);
  const gone = await call('POST', `/api/approvals/${submissionId}/approve`, 'carol');
  assert.equal(gone.status, 403, 'downgraded to viewer: no longer a reviewer, immediately');
  db.prepare("UPDATE workspace_members SET role = 'workspace_editor' WHERE workspace_id = ? AND user_id = ?").run(WS, users.carol);
  const s = await call('GET', '/api/approvals/settings', 'admin');
  assert.ok(s.json.reviewers.find((r) => r.user_id === users.carol).eligible);
});

test('disabling approval needs an admin, warns, keeps history, cancels pending work without publishing', async () => {
  assert.equal(approvals.getSubmission(db, submissionId).status, 'submitted');
  assert.equal((await call('PUT', '/api/approvals/settings', 'alice', { require_approval: false })).status, 403);
  const before = plRow().published_snapshot;
  const s = await call('GET', '/api/approvals/settings', 'admin');
  assert.ok(s.json.pending_submissions >= 1, 'the UI is told how many submissions are pending before the switch');
  const off = await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
  assert.equal(off.status, 200);
  assert.equal(approvals.getSubmission(db, submissionId).status, 'cancelled');
  assert.equal(plRow().published_snapshot, before, 'nothing was published by turning the setting off');
  assert.ok(db.prepare('SELECT COUNT(*) n FROM submissions WHERE resource_id = ?').get(PL).n >= 5, 'review history preserved');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'approval:disabled' AND workspace_id = ?").get(WS).n, 1);
  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 200, 'publishing is direct again');
});

test('turning approval off and clearing every reviewer in the same save is allowed', async () => {
  // Its own workspace, so the shared one keeps its reviewers for the tests below.
  const WS3 = 'ws-appr-clear';
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS3, O, 'Clear WS');
  mem.run(WS3, users.admin, 'workspace_admin'); mem.run(WS3, users.bob, 'workspace_editor');
  const on = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob], require_approval: true }, WS3);
  assert.equal(on.status, 200); assert.equal(on.json.require_approval, true);
  const stuck = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [] }, WS3);
  assert.equal(stuck.status, 400); assert.equal(stuck.json.code, 'no_reviewer', 'not while approval is still required');
  const off = await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false, reviewers: [] }, WS3);
  assert.equal(off.status, 200);
  assert.equal(off.json.require_approval, false);
  assert.deepEqual(off.json.reviewers, [], 'the list is cleared in the same save');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'approval:disabled' AND workspace_id = ?").get(WS3).n, 1);
});

// ─── version history ─────────────────────────────────────────────────────────────────────────

test('history lists revisions with author, time and publication status, and redacts secrets', async () => {
  const h = await call('GET', `/api/revisions/playlist/${PL}`, 'alice');
  assert.equal(h.status, 200);
  assert.ok(h.json.revisions.length >= 3);
  const live = h.json.revisions.find((r) => r.is_live);
  assert.ok(live && live.published_at, 'the live revision is identified');
  assert.ok(h.json.revisions.some((r) => r.actor_email === 'alice@appr.local'));
  const wh = await call('GET', `/api/revisions/widget/${WID}`, 'alice');
  const one = await call('GET', `/api/revisions/widget/${WID}/${wh.json.revisions[0].id}`, 'alice');
  assert.equal(one.json.state.config.api_key, '***', 'secret-looking fields are masked');
  assert.equal(JSON.parse(wRow().config).api_key || JSON.parse(wRow().draft_config).config.api_key, 'sk-secret-123', 'but stored intact');
  assert.equal((await call('GET', `/api/revisions/playlist/${PL}`, 'other', null, WS2)).status, 404, 'history is workspace-scoped');
});

test('compare: added, removed and reordered items between two playlist revisions', async () => {
  const list = revisions.list(db, 'playlist', PL);
  const newest = list[0], oldest = list[list.length - 1];
  const d = await call('GET', `/api/revisions/playlist/${PL}/${newest.id}/diff?against=${oldest.id}`, 'alice');
  assert.equal(d.status, 200);
  assert.ok(d.json.diff.items.added.length >= 1);
});

test('restore creates a NEW draft revision by the restorer; the live version is untouched; approval policy applies', async () => {
  const list = revisions.list(db, 'playlist', PL);
  const target = list.find((r) => JSON.parse(r.state).items.length === 1) || list[list.length - 1];
  const liveBefore = plRow().published_snapshot;
  const r = await call('POST', `/api/revisions/playlist/${PL}/${target.id}/restore`, 'bob');
  assert.equal(r.status, 200); assert.equal(r.json.draft, true);
  assert.equal(r.json.revision.actor_user_id, users.bob); assert.equal(r.json.revision.actor_kind, 'restore');
  assert.ok(r.json.revision.rev_no > target.rev_no, 'appended, never rewritten');
  assert.equal(plRow().status, 'draft'); assert.equal(plRow().published_snapshot, liveBefore);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM playlist_items WHERE playlist_id = ?').get(PL).n, JSON.parse(target.state).items.length);
  assert.equal(r.json.next, 'publish', 'approval off: the normal publish path follows');

  // Approval on: the restored draft needs fresh approval.
  await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob, users.carol], require_approval: true });
  const pub = await call('POST', `/api/playlists/${PL}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'approval_required');
  const r2 = await call('POST', `/api/revisions/playlist/${PL}/${target.id}/restore`, 'alice');
  assert.equal(r2.json.next, 'submit_for_review');
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
});

test('widgets: restore to draft, preview the revision, publish the draft', async () => {
  const list = revisions.list(db, 'widget', WID);
  const old = list.find((r) => JSON.parse(r.state).config.text === 'Hello');
  assert.ok(old, 'the first saved config is in history');
  const render = await call('GET', `/api/revisions/widget/${WID}/${old.id}/render`, 'alice');
  assert.equal(render.status, 200);
  const r = await call('POST', `/api/revisions/widget/${WID}/${old.id}/restore`, 'alice');
  assert.equal(r.status, 200); assert.equal(JSON.parse(wRow().draft_config).config.text, 'Hello');
  assert.equal(JSON.parse(wRow().config).text, 'Hello v2', 'live untouched by the restore');
  const p = await call('POST', `/api/revisions/widget/${WID}/publish-draft`, 'alice');
  assert.equal(p.status, 200);
  assert.equal(JSON.parse(wRow().config).text, 'Hello'); assert.equal(wRow().draft_config, null);
  assert.ok(revisions.lastPublished(db, 'widget', WID));
});

test('content: replaced bytes are retained, previewable, restorable, and publishing the draft keeps both', async () => {
  const seed = revisions.recordCurrent(db, 'content', CID, { actor: { userId: users.alice }, summary: 'Uploaded' });
  assert.equal(seed.file_ref, 'appr-v1.png');
  // A replace that went live (approval off): the old bytes move to .history, the row points at the new file.
  const retained = revisions.retainContentFile(db, CID, 'appr-v1.png', 'r1');
  assert.ok(retained.startsWith('.history/'));
  assert.ok(!fs.existsSync(path.join(config.contentDir, 'appr-v1.png')), 'moved, not copied, when unreferenced');
  db.prepare('UPDATE revisions SET file_ref = ? WHERE resource_type = ? AND resource_id = ? AND file_ref = ?').run(retained, 'content', CID, 'appr-v1.png');
  seedFile('appr-v2.png', Buffer.from('PNG-BYTES-V2'));
  db.prepare("UPDATE content SET filepath = 'appr-v2.png', file_size = 12, updated_at = updated_at + 1 WHERE id = ?").run(CID);
  const v2 = revisions.recordCurrent(db, 'content', CID, { actor: { userId: users.alice }, summary: 'Replaced file' });
  assert.equal(v2.file_ref, 'appr-v2.png');

  const oldRev = revisions.list(db, 'content', CID).find((r) => r.file_ref === retained);
  const f = await fetch(`http://127.0.0.1:${server.address().port}/api/revisions/content/${CID}/${oldRev.id}/file`, { headers: { Authorization: `Bearer ${generateToken(row(users.alice), WS)}` } });
  assert.equal(f.status, 200); assert.equal(await f.text(), 'PNG-BYTES-V1', 'the old bytes are served');
  assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/revisions/content/${CID}/${oldRev.id}/file`, { headers: { Authorization: `Bearer ${generateToken(row(users.other), WS2)}` } })).status, 404);

  const r = await call('POST', `/api/revisions/content/${CID}/${oldRev.id}/restore`, 'bob');
  assert.equal(r.status, 200);
  const draft = JSON.parse(db.prepare('SELECT draft_json FROM content WHERE id = ?').get(CID).draft_json);
  assert.equal(fs.readFileSync(path.join(config.contentDir, draft.filepath)).toString(), 'PNG-BYTES-V1', 'the draft carries the OLD bytes');
  assert.equal(db.prepare('SELECT filepath FROM content WHERE id = ?').get(CID).filepath, 'appr-v2.png', 'live untouched');

  const p = await call('POST', `/api/revisions/content/${CID}/publish-draft`, 'bob');
  assert.equal(p.status, 200);
  const c = db.prepare('SELECT * FROM content WHERE id = ?').get(CID);
  assert.equal(fs.readFileSync(path.join(config.contentDir, c.filepath)).toString(), 'PNG-BYTES-V1');
  assert.equal(c.draft_json, null);
  const v2rev = revisions.list(db, 'content', CID).find((x) => x.id === v2.id);
  assert.ok(v2rev.file_ref.startsWith('.history/'), 'the replaced v2 bytes were retained in turn');
  assert.ok(fs.existsSync(revisions.resolveFileRef(v2rev.file_ref)));

  // A revision whose bytes are gone cannot pretend to restore.
  fs.unlinkSync(revisions.resolveFileRef(v2rev.file_ref));
  const gone = await call('POST', `/api/revisions/content/${CID}/${v2rev.id}/restore`, 'bob');
  assert.equal(gone.status, 409);
});

test('restoring a URL revision and publishing it actually releases that URL (every captured field, not just bytes)', async () => {
  // Approval is off here. A -> B live; restore A; publish; the live row must equal A.
  const a = revisions.latest(db, 'content', CURL);            // https://example.com/new after the release above
  assert.equal(JSON.parse(a.state).remote_url, 'https://example.com/new');
  const r = await call('PUT', `/api/content/${CURL}`, 'alice', { remote_url: 'https://example.com/b', captions_enabled: true });
  assert.equal(r.status, 200); assert.equal(r.json.pending_review, undefined, 'approval off: live edit');
  assert.equal(db.prepare('SELECT remote_url FROM content WHERE id = ?').get(CURL).remote_url, 'https://example.com/b');
  const restore = await call('POST', `/api/revisions/content/${CURL}/${a.id}/restore`, 'bob');
  assert.equal(restore.status, 200); assert.equal(restore.json.next, 'publish_draft');
  assert.equal(db.prepare('SELECT remote_url FROM content WHERE id = ?').get(CURL).remote_url, 'https://example.com/b', 'restore alone changes nothing live');
  const pub = await call('POST', `/api/revisions/content/${CURL}/publish-draft`, 'bob');
  assert.equal(pub.status, 200);
  const releasedState = revisions.captureLiveState(db, 'content', CURL);
  const wanted = JSON.parse(a.state);
  for (const k of revisions.CONTENT_DRAFT_FIELDS) assert.equal(releasedState[k] ?? null, wanted[k] ?? null, `released ${k} matches the restored revision`);
  assert.equal(releasedState.remote_url, 'https://example.com/new');
  assert.equal(releasedState.captions_enabled, 0);
});

test('#1004: restoring older photo bytes does not keep the newer photo\'s capture date; the restored bytes are read on release', async () => {
  const sharp = require('sharp');
  const jpegTaken = (stamp, bg) => sharp({ create: { width: 8, height: 8, channels: 3, background: bg } })
    .jpeg().withExif({ IFD2: { DateTimeOriginal: stamp } }).toBuffer();
  const CJ = 'c-appr-otd';
  seedFile('otd-v1.jpg', await jpegTaken('2019:07:04 21:30:00', '#102030'));
  db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,file_size,taken_at,updated_at) VALUES (?,?,?,?,?,'image/jpeg',10,'2019-07-04 21:30:00',100)")
    .run(CJ, users.alice, WS, 'otd.jpg', 'otd-v1.jpg');
  revisions.recordCurrent(db, 'content', CJ, { actor: { userId: users.alice }, summary: 'Uploaded' });
  // Replaced by a photo taken in 2021 (the replace path writes its date with the bytes).
  const retained = revisions.retainContentFile(db, CJ, 'otd-v1.jpg', 'r1');
  db.prepare('UPDATE revisions SET file_ref = ? WHERE resource_type = ? AND resource_id = ? AND file_ref = ?').run(retained, 'content', CJ, 'otd-v1.jpg');
  seedFile('otd-v2.jpg', await jpegTaken('2021:12:25 08:00:00', '#302010'));
  db.prepare("UPDATE content SET filepath = 'otd-v2.jpg', taken_at = '2021-12-25 08:00:00', updated_at = updated_at + 1 WHERE id = ?").run(CJ);
  revisions.recordCurrent(db, 'content', CJ, { actor: { userId: users.alice }, summary: 'Replaced file' });

  const oldRev = revisions.list(db, 'content', CJ).find((r) => r.file_ref === retained);
  assert.equal((await call('POST', `/api/revisions/content/${CJ}/${oldRev.id}/restore`, 'bob')).status, 200);
  assert.equal(JSON.parse(db.prepare('SELECT draft_json FROM content WHERE id = ?').get(CJ).draft_json).taken_at, undefined, 'a restore draft carries no date of its own');
  assert.equal((await call('POST', `/api/revisions/content/${CJ}/publish-draft`, 'bob')).status, 200);
  const taken = () => db.prepare('SELECT taken_at FROM content WHERE id = ?').get(CJ).taken_at;
  assert.notEqual(taken(), '2021-12-25 08:00:00', 'the replaced photo\'s date is gone at release');
  for (let i = 0; i < 100 && taken() !== '2019-07-04 21:30:00'; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(taken(), '2019-07-04 21:30:00', 'the restored bytes were read without waiting for a reboot');
});

test('discarding a draft keeps the bytes that history still references', async () => {
  const list = revisions.list(db, 'content', CID);
  const withBytes = list.filter((r) => r.file_ref && revisions.resolveFileRef(r.file_ref) && fs.existsSync(revisions.resolveFileRef(r.file_ref)));
  const target = withBytes.find((r) => r.file_ref.startsWith('.history/')) || withBytes[0];
  assert.ok(target, 'a restorable revision exists');
  const r = await call('POST', `/api/revisions/content/${CID}/${target.id}/restore`, 'bob');
  assert.equal(r.status, 200);
  const pending = JSON.parse(db.prepare('SELECT draft_json FROM content WHERE id = ?').get(CID).draft_json).filepath;
  const restoredRev = revisions.latest(db, 'content', CID);
  assert.equal(restoredRev.file_ref, pending, 'the restore revision points at the pending copy');
  const d = await call('POST', `/api/revisions/content/${CID}/discard-draft`, 'bob');
  assert.equal(d.status, 200);
  assert.ok(!fs.existsSync(path.join(config.contentDir, pending)), 'the pending copy left the live directory');
  const moved = revisions.get(db, restoredRev.id);
  assert.ok(moved.file_ref.startsWith('.history/'), 'and was retained for the revision that describes it');
  assert.ok(fs.existsSync(revisions.resolveFileRef(moved.file_ref)));
  const again = await call('POST', `/api/revisions/content/${CID}/${restoredRev.id}/restore`, 'bob');
  assert.equal(again.status, 200, 'that revision restores after the discard');
  assert.equal((await call('POST', `/api/revisions/content/${CID}/discard-draft`, 'bob')).status, 200);
  const liveFile = db.prepare('SELECT filepath FROM content WHERE id = ?').get(CID).filepath;
  assert.ok(fs.existsSync(path.join(config.contentDir, liveFile)), 'the live file is never touched by a discard');
});

test('retention keeps the newest, the live release, pending reviews and the baseline; prunes the rest and their files', () => {
  for (let i = 0; i < 8; i++) {
    db.prepare("UPDATE widgets SET config = ? WHERE id = ?").run(JSON.stringify({ text: 'v' + i }), WID);
    revisions.recordCurrent(db, 'widget', WID, { actor: { userId: users.alice }, summary: 'edit ' + i });
  }
  const before = revisions.list(db, 'widget', WID).length;
  assert.ok(before > 3);
  const live = revisions.lastPublished(db, 'widget', WID);
  const out = retention.prune(db, { keep: 3 });
  assert.ok(out.revisions_deleted > 0);
  const after = revisions.list(db, 'widget', WID);
  assert.ok(after.length < before, 'older unprotected revisions were pruned');
  // keep 3, plus the live release, plus the baseline: nothing else survives.
  assert.ok(after.length <= 5, `expected at most 5, got ${after.length}`);
  assert.ok(after.some((r) => r.is_baseline), 'the baseline survives');
  assert.ok(after.some((r) => r.id === live.id), 'the live revision survives even beyond the keep window');
  // Files: a retained file no revision names any more is removed; a named one stays.
  const hist = path.join(revisions.historyDir(), CID);
  fs.mkdirSync(hist, { recursive: true });
  fs.writeFileSync(path.join(hist, 'orphan__x.png'), 'x');
  const out2 = retention.prune(db, { keep: 3 });
  assert.ok(!fs.existsSync(path.join(hist, 'orphan__x.png')));
  assert.ok(out2.files_kept >= 1, 'the retained v1 bytes named by a revision are kept');
});

test('permissions: viewers read history but cannot restore, submit or publish drafts', async () => {
  assert.equal((await call('GET', `/api/revisions/playlist/${PL}`, 'viewer')).status, 200);
  const list = revisions.list(db, 'playlist', PL);
  assert.equal((await call('POST', `/api/revisions/playlist/${PL}/${list[0].id}/restore`, 'viewer')).status, 403);
  assert.equal((await call('POST', '/api/approvals/submit', 'viewer', { resource_type: 'playlist', resource_id: PL })).status, 403);
  assert.equal((await call('POST', `/api/revisions/widget/${WID}/publish-draft`, 'viewer')).status, 403);
});

test('slide decks: publish goes through the gate; the deck is the reviewed unit', async () => {
  const created = await call('POST', '/api/slide-decks', 'alice', { name: 'Deck' });
  assert.equal(created.status, 201);
  const deckId = created.json.id;
  await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob], require_approval: true });
  const pub = await call('POST', `/api/slide-decks/${deckId}/publish`, 'alice');
  assert.equal(pub.status, 409); assert.equal(pub.json.code, 'approval_required');
  const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'slide_deck', resource_id: deckId });
  assert.equal(sub.status, 201);
  assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob')).status, 200);
  const pub2 = await call('POST', `/api/slide-decks/${deckId}/publish`, 'alice');
  assert.equal(pub2.status, 200);
  assert.equal(approvals.getSubmission(db, sub.json.id).status, 'published');
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
});

// ─── smart playlists under approval ─────────────────────────────────────────────────────────

test('⚠️ smart playlist under approval: new matches never go live unreviewed, can be submitted, and the reviewer sees them', async () => {
  const smart = require('../lib/smart-playlist');
  const { publishPlaylist } = require('../routes/playlists');
  const addTagged = (id, file) => db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,tags) VALUES (?,?,?,?,?,'image/png','[\"apprsmart\"]')")
    .run(id, users.alice, WS, file, `appr-${id}.png`);
  addTagged('sm-a', 'smart-a.png');
  const on = await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob], require_approval: true });
  assert.equal(on.status, 200, JSON.stringify(on.json));

  const pl = await call('POST', '/api/playlists', 'alice', { name: 'Smart under review', smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'apprsmart' }] } });
  assert.equal(pl.status, 201);
  const id = pl.json.id;
  const snap = () => JSON.parse(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(id).published_snapshot || 'null');
  const flow = async () => {
    const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: id });
    assert.equal(sub.status, 201, JSON.stringify(sub.json));
    const detail = await call('GET', `/api/approvals/${sub.json.id}`, 'bob');
    assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob', {})).status, 200);
    return { sub, detail };
  };

  // First release: reviewed, approved, published.
  await flow();
  assert.equal((await call('POST', `/api/playlists/${id}/publish`, 'alice')).status, 200);
  assert.deepEqual(snap().map((i) => i.content_id), ['sm-a']);

  // New content matches. The automatic refresh must NOT put it live in a gated workspace...
  addTagged('sm-b', 'smart-b.png');
  smart.refreshNow(db, (pid, seen) => publishPlaylist(pid, null, seen), WS);
  assert.deepEqual(snap().map((i) => i.content_id), ['sm-a'], 'unreviewed content stayed off screens');

  // ...but it IS an unpublished change, so it can go to review, and the reviewer sees exactly it.
  const hist = await call('GET', `/api/revisions/playlist/${id}`, 'alice');
  assert.equal(hist.json.has_draft, true, 'the approval bar offers Submit');
  const { detail } = await flow();
  assert.deepEqual(detail.json.diff_from_live.items.added.map((a) => a.content_id), ['sm-b'], 'the review diff names the new file');

  // Matches change AFTER approval: the approval no longer covers what would go live.
  addTagged('sm-c', 'smart-c.png');
  const stale = await call('POST', `/api/playlists/${id}/publish`, 'alice');
  assert.equal(stale.status, 409, 'an approval of {a,b} cannot release {a,b,c}');
  assert.deepEqual(snap().map((i) => i.content_id), ['sm-a']);

  // Re-review the current set, then it goes live.
  await flow();
  assert.equal((await call('POST', `/api/playlists/${id}/publish`, 'alice')).status, 200);
  assert.deepEqual(snap().map((i) => i.content_id), ['sm-a', 'sm-b', 'sm-c']);

  // A REMOVAL goes live by itself, approval or not: content taken down must come off screens.
  db.prepare("UPDATE content SET tags = '[]' WHERE id = 'sm-b'").run();
  smart.refreshNow(db, (pid, seen) => publishPlaylist(pid, null, seen), WS);
  assert.deepEqual(snap().map((i) => i.content_id), ['sm-a', 'sm-c']);
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
});

// ─── "On this day" under approval (#1004 follow-up) ─────────────────────────────────────────

test('"On this day" under approval: the daily change goes live unreviewed; new or re-tagged content and a person\'s edit still wait; a pending edit survives midnight', { skip: 86400000 - (Date.now() % 86400000) < 3 * 60 * 1000 && 'within 3 minutes of UTC midnight' }, async () => {
  const smart = require('../lib/smart-playlist');
  const { publishPlaylist } = require('../routes/playlists');
  const refresh = () => smart.refreshNow(db, (pid, seen) => publishPlaylist(pid, null, seen), WS);
  const d = new Date();
  const today = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const otherDay = today === '06-15' ? '06-16' : '06-15';
  const nowSec = Math.floor(Date.now() / 1000);
  const addPhoto = (id, taken, created) => db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,taken_at,created_at) VALUES (?,?,?,?,?,'image/jpeg',?,?)")
    .run(id, users.alice, WS, `${id}.jpg`, `appr-${id}.jpg`, taken, created);
  const RULES = { match: 'all', rules: [{ field: 'date', op: 'on_this_day' }], sort: 'name', timezone: 'UTC', fallback: 'none' };
  addPhoto('otd-a', `2019-${today} 10:00:00`, nowSec - 5000);
  addPhoto('otd-b', `2018-${otherDay} 10:00:00`, nowSec - 5000);

  assert.equal((await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob], require_approval: true })).status, 200);
  const pl = await call('POST', '/api/playlists', 'alice', { name: 'Memories under review', smart_rules: RULES });
  assert.equal(pl.status, 201);
  const id = pl.json.id;
  const row = () => db.prepare('SELECT * FROM playlists WHERE id = ?').get(id);
  const live = () => JSON.parse(row().published_snapshot || '[]').map((i) => i.content_id);
  const submitAndApprove = async () => {
    const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: id });
    assert.equal(sub.status, 201, JSON.stringify(sub.json));
    return sub.json.id;
  };
  let subId = await submitAndApprove();
  assert.equal((await call('POST', `/api/approvals/${subId}/approve`, 'bob', {})).status, 200);
  assert.equal((await call('POST', `/api/playlists/${id}/publish`, 'alice')).status, 200);
  assert.deepEqual(live(), ['otd-a']);

  // Midnight: another photo already in the library now matches. That goes live with no review.
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2018-${today} 10:00:00`, 'otd-b');
  refresh();
  assert.deepEqual(live(), ['otd-a', 'otd-b'], 'the day\'s change went live in an approval workspace');

  // A photo uploaded AFTER the last release (a forged capture date, say) does not ride along.
  addPhoto('otd-new', `2017-${today} 10:00:00`, nowSec + 60);
  refresh();
  assert.deepEqual(live(), ['otd-a', 'otd-b'], 'a new upload waits for an approved release');
  assert.equal(revisions.hasDraft(db, 'playlist', id), true, 'and can be submitted for review');

  // An ordinary (non-date) smart playlist is unchanged: its additions still wait.
  const plain = await call('POST', '/api/playlists', 'alice', { name: 'Plain smart', smart_rules: { rules: [{ field: 'type', op: 'is', value: 'image' }] } });
  const plainSub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: plain.json.id });
  assert.equal((await call('POST', `/api/approvals/${plainSub.json.id}/approve`, 'bob', {})).status, 200);
  assert.equal((await call('POST', `/api/playlists/${plain.json.id}/publish`, 'alice')).status, 200);
  const plainBefore = db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(plain.json.id).published_snapshot;
  addPhoto('otd-plain-new', '', nowSec - 100);
  refresh();
  assert.equal(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(plain.json.id).published_snapshot, plainBefore, 'a plain smart playlist still waits');

  // A person's edit to the same playlist still needs approval, and the refresh never publishes it.
  const edited = { ...RULES, sort: 'newest' };
  assert.equal((await call('PUT', `/api/playlists/${id}`, 'alice', { smart_rules: edited })).status, 200);
  assert.equal(row().status, 'draft');
  const direct = await call('POST', `/api/playlists/${id}/publish`, 'alice');
  assert.equal(direct.status, 409);
  assert.equal(direct.json.code, 'approval_required');
  subId = await submitAndApprove();

  // Midnight again while it waits: the matches change, the refresh leaves the draft alone.
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${otherDay} 10:00:00`, 'otd-a');
  refresh();
  assert.equal(row().status, 'draft', 'the pending edit is not overwritten');
  assert.equal(JSON.parse(row().smart_rules).sort, 'newest');
  assert.equal(JSON.parse(row().published_smart_rules).sort, 'name', 'screens still run the released rules');
  assert.deepEqual(live(), ['otd-a', 'otd-b'], 'nothing was published from the draft');

  // ...and the pending submission is still good: approved and released the next day, not stale.
  const ok = await call('POST', `/api/approvals/${subId}/approve`, 'bob', {});
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const rel = await call('POST', `/api/playlists/${id}/publish`, 'alice');
  assert.equal(rel.status, 200, JSON.stringify(rel.json));
  assert.equal(row().status, 'published');
  assert.equal(JSON.parse(row().published_smart_rules).sort, 'newest');
  assert.deepEqual(live().sort(), ['otd-b', 'otd-new'], 'the reviewed release brings the held upload too');

  // A published parent that also nests a playlist with an unreleased draft is not republished by
  // the daily change: that would put the sibling's draft on screens unreviewed.
  const parent = await call('POST', '/api/playlists', 'admin', { name: 'Family loop' });
  const sib = await call('POST', '/api/playlists', 'admin', { name: 'Sibling' });
  db.prepare('INSERT INTO playlist_items (playlist_id,child_playlist_id,sort_order,duration_sec) VALUES (?,?,0,10), (?,?,1,10)').run(parent.json.id, id, parent.json.id, sib.json.id);
  db.prepare('INSERT INTO playlist_items (playlist_id,content_id,sort_order,duration_sec) VALUES (?,?,0,10)').run(sib.json.id, CID);
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
  assert.equal((await call('POST', `/api/playlists/${sib.json.id}/publish`, 'admin')).status, 200);
  assert.equal((await call('POST', `/api/playlists/${parent.json.id}/publish`, 'admin')).status, 200);
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: true });
  const parentBefore = db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(parent.json.id).published_snapshot;
  db.prepare("UPDATE playlists SET status = 'draft' WHERE id = ?").run(sib.json.id);   // a person's pending edit
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${today} 10:00:00`, 'otd-a');
  refresh();
  assert.deepEqual(live().sort(), ['otd-b', 'otd-new'], 'held while a sibling has a draft');
  assert.equal(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(parent.json.id).published_snapshot, parentBefore);
  // The sibling released again: the day's change goes through, parent included.
  db.prepare("UPDATE playlists SET status = 'published' WHERE id = ?").run(sib.json.id);
  refresh();
  assert.deepEqual(live().sort(), ['otd-a', 'otd-b', 'otd-new']);
  assert.ok(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(parent.json.id).published_snapshot.includes('otd-a'));

  // A person's pending change to the PARENT survives the child's daily change: the parent's
  // approval stamps the daily child by its released rules, not by its day's snapshot.
  assert.equal((await call('PUT', `/api/playlists/${parent.json.id}`, 'alice', { playback_order: 'shuffle' })).status, 200);
  const parentSub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: parent.json.id });
  assert.equal(parentSub.status, 201, JSON.stringify(parentSub.json));
  assert.equal((await call('POST', `/api/approvals/${parentSub.json.id}/approve`, 'bob', {})).status, 200);
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${otherDay} 10:00:00`, 'otd-a');
  refresh();
  assert.deepEqual(live().sort(), ['otd-b', 'otd-new'], 'the child changed at midnight');
  const parentRel = await call('POST', `/api/playlists/${parent.json.id}/publish`, 'alice');
  assert.equal(parentRel.status, 200, JSON.stringify(parentRel.json));

  // Two "On this day" playlists in the same parent both still change (neither holds the other back).
  const twin = await call('POST', '/api/playlists', 'alice', { name: 'Memories twin', smart_rules: RULES });
  const twinSub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: twin.json.id });
  assert.equal((await call('POST', `/api/approvals/${twinSub.json.id}/approve`, 'bob', {})).status, 200);
  assert.equal((await call('POST', `/api/playlists/${twin.json.id}/publish`, 'alice')).status, 200);
  assert.equal((await call('POST', `/api/playlists/${parent.json.id}/items`, 'alice', { child_playlist_id: twin.json.id })).status, 201);
  const twinParentSub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: parent.json.id });
  assert.equal((await call('POST', `/api/approvals/${twinParentSub.json.id}/approve`, 'bob', {})).status, 200);
  assert.equal((await call('POST', `/api/playlists/${parent.json.id}/publish`, 'alice')).status, 200);
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${today} 10:00:00`, 'otd-a');
  refresh();
  assert.ok(live().includes('otd-a'));
  assert.ok(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(twin.json.id).published_snapshot.includes('otd-a'), 'the twin changed too');

  // The rules cannot be steered: tagging an older photo into reach of "on this day AND tagged fam"
  // waits for review, although its date matches today.
  addPhoto('otd-fam', `2016-${today} 10:00:00`, nowSec - 9000);
  addPhoto('otd-old', `2015-${today} 10:00:00`, nowSec - 9000);
  db.prepare(`UPDATE content SET tags = '["otdfam"]' WHERE id = 'otd-fam'`).run();
  const fam = await call('POST', '/api/playlists', 'alice', { name: 'Family memories', smart_rules: { ...RULES, rules: [...RULES.rules, { field: 'tag', op: 'has', value: 'otdfam' }] } });
  const famId = fam.json.id;
  const famLive = () => JSON.parse(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(famId).published_snapshot || '[]').map((i) => i.content_id);
  const famSub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: famId });
  assert.equal((await call('POST', `/api/approvals/${famSub.json.id}/approve`, 'bob', {})).status, 200);
  assert.equal((await call('POST', `/api/playlists/${famId}/publish`, 'alice')).status, 200);
  assert.deepEqual(famLive(), ['otd-fam']);
  assert.equal((await call('PUT', '/api/content/otd-old', 'alice', { tags: ['otdfam'] })).status, 200);
  refresh();
  assert.deepEqual(famLive(), ['otd-fam'], 'a newly tagged photo is not in the reviewed pool');

  // ...and an editor cannot publish it in behind an unrelated approval: what joined the pool after
  // the review makes that approval stale.
  assert.equal((await call('PUT', `/api/playlists/${famId}`, 'alice', { smart_rules: { ...RULES, rules: [...RULES.rules, { field: 'tag', op: 'has', value: 'otdfam' }], image_duration: 20 } })).status, 200);
  const famSub2 = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: famId });
  assert.equal((await call('POST', `/api/approvals/${famSub2.json.id}/approve`, 'bob', {})).status, 200);
  addPhoto('otd-late', `2014-${today} 10:00:00`, nowSec);
  db.prepare(`UPDATE content SET tags = '["otdfam"]' WHERE id = 'otd-late'`).run();
  const late = await call('POST', `/api/playlists/${famId}/publish`, 'alice');
  assert.equal(late.status, 409);
  assert.equal(late.json.code, 'deps_changed');
  assert.deepEqual(famLive(), ['otd-fam']);

  // The reviewer is shown what joined the pool since the last approved release.
  const famDetail = await call('GET', `/api/approvals/${famSub2.json.id}`, 'bob');
  assert.equal(famDetail.status, 200);
  assert.equal(famDetail.json.pool.added, 1);
  assert.deepEqual(famDetail.json.pool.names, ['otd-old.jpg']);
  assert.equal(famDetail.json.deps, undefined, 'the raw deps stay hidden');

  // A parent's release flattens the daily child within the child's reviewed pool: photos that
  // joined its reach later (otd-fam, otd-old, otd-late) cannot ride a parent's unrelated approval.
  const parentSnap = () => db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(parent.json.id).published_snapshot;
  assert.equal((await call('PUT', `/api/playlists/${parent.json.id}`, 'alice', { playback_order: 'sequential' })).status, 200);
  const parentSub2 = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: parent.json.id });
  assert.equal((await call('POST', `/api/approvals/${parentSub2.json.id}/approve`, 'bob', {})).status, 200);
  assert.equal((await call('POST', `/api/playlists/${parent.json.id}/publish`, 'alice')).status, 200);
  for (const cid of ['otd-fam', 'otd-old', 'otd-late']) {
    assert.ok(!parentSnap().includes(cid), `${cid} is outside the child's reviewed pool`);
    assert.ok(!live().includes(cid));
  }
  assert.ok(parentSnap().includes('otd-a'), 'the child\'s reviewed day is there');

  // Reviewing the child brings them in; an unrelated pool item expiring meanwhile does not make
  // that approval stale (only an item joining the pool does).
  assert.equal((await call('PUT', `/api/playlists/${id}`, 'alice', { smart_rules: { ...RULES, sort: 'newest', image_duration: 15 } })).status, 200);
  const childSub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: id });
  assert.equal((await call('POST', `/api/approvals/${childSub.json.id}/approve`, 'bob', {})).status, 200);
  db.prepare('UPDATE content SET expires_at = 1 WHERE id = ?').run('otd-plain-new');
  const childRel = await call('POST', `/api/playlists/${id}/publish`, 'alice');
  assert.equal(childRel.status, 200, JSON.stringify(childRel.json));
  for (const cid of ['otd-fam', 'otd-old', 'otd-late']) assert.ok(parentSnap().includes(cid), `${cid} reviewed now`);

  // "On this day OR tagged x" is not a daily playlist: a tag alone would put content on screens, so
  // its additions wait like any smart playlist's (no date rule smuggled in to skip the review).
  const anyPl = await call('POST', '/api/playlists', 'alice', { name: 'Any', smart_rules: { ...RULES, match: 'any', rules: [...RULES.rules, { field: 'tag', op: 'has', value: 'otdany' }] } });
  const anySub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: anyPl.json.id });
  assert.equal((await call('POST', `/api/approvals/${anySub.json.id}/approve`, 'bob', {})).status, 200);
  assert.equal((await call('POST', `/api/playlists/${anyPl.json.id}/publish`, 'alice')).status, 200);
  const anyBefore = db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(anyPl.json.id).published_snapshot;
  db.prepare(`UPDATE content SET tags = '["otdany"]' WHERE id = ?`).run(CID);
  refresh();
  assert.equal(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(anyPl.json.id).published_snapshot, anyBefore, 'the tagged addition waits for review');
  db.prepare('UPDATE content SET tags = NULL WHERE id = ?').run(CID);
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
});

test('"On this day" under approval, review fixes: unreviewed parent items, no reviewed pool yet, pools pruned', { skip: 86400000 - (Date.now() % 86400000) < 3 * 60 * 1000 && 'within 3 minutes of UTC midnight' }, async () => {
  const smart = require('../lib/smart-playlist');
  const { publishPlaylist } = require('../routes/playlists');
  const refresh = () => smart.refreshNow(db, (pid, seen) => publishPlaylist(pid, null, seen), WS);
  const d = new Date();
  const today = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const otherDay = today === '06-15' ? '06-16' : '06-15';
  const nowSec = Math.floor(Date.now() / 1000);
  // Tagged, so the photos the earlier test left in the library stay out of these playlists.
  const addPhoto = (id, taken) => db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,taken_at,created_at,tags) VALUES (?,?,?,?,?,'image/jpeg',?,?,'[\"otdfix\"]')")
    .run(id, users.alice, WS, `${id}.jpg`, `appr-${id}.jpg`, taken, nowSec - 5000);
  const RULES = { match: 'all', rules: [{ field: 'date', op: 'on_this_day' }, { field: 'tag', op: 'has', value: 'otdfix' }], sort: 'name', timezone: 'UTC', fallback: 'none' };
  const snapOf = (pid) => JSON.parse(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(pid).published_snapshot || '[]').map((i) => i.content_id);
  const review = async (pid) => {
    const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: pid });
    assert.equal(sub.status, 201, JSON.stringify(sub.json));
    assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob', {})).status, 200);
    const pub = await call('POST', `/api/playlists/${pid}/publish`, 'alice');
    assert.equal(pub.status, 200, JSON.stringify(pub.json));
    return sub.json.id;
  };
  await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob], require_approval: true });

  // F2: released before this review model (no reviewed pool): the ordinary gate, never an empty day.
  addPhoto('r2-a', `2019-${today} 10:00:00`);
  addPhoto('r2-b', `2018-${otherDay} 10:00:00`);
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
  const old = await call('POST', '/api/playlists', 'alice', { name: 'Old memories', smart_rules: RULES });
  assert.equal((await call('POST', `/api/playlists/${old.json.id}/publish`, 'alice')).status, 200);
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: true });
  assert.deepEqual(snapOf(old.json.id), ['r2-a']);
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${otherDay} 10:00:00`, 'r2-a');
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2018-${today} 10:00:00`, 'r2-b');
  refresh();
  assert.deepEqual(snapOf(old.json.id), ['r2-a'], 'a day that adds waits for review, as before; it is not emptied');
  // One review and it changes by itself from then on.
  await review(old.json.id);
  assert.deepEqual(snapOf(old.json.id), ['r2-b']);
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${today} 10:00:00`, 'r2-a');
  refresh();
  assert.deepEqual(snapOf(old.json.id).sort(), ['r2-a', 'r2-b']);

  // F1: a published parent with an unreviewed item that a folder sync added (status stays
  // 'published', lib/cloud-folders.js) is not republished by the child's daily change.
  addPhoto('r1-evil', '');
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${otherDay} 10:00:00`, 'r2-a');
  refresh();
  assert.deepEqual(snapOf(old.json.id), ['r2-b']);
  const parent = await call('POST', '/api/playlists', 'alice', { name: 'Synced loop' });
  assert.equal((await call('POST', `/api/playlists/${parent.json.id}/items`, 'alice', { child_playlist_id: old.json.id })).status, 201);
  await review(parent.json.id);
  db.prepare('INSERT INTO playlist_items (playlist_id,content_id,sort_order,duration_sec) VALUES (?,?,5,10)').run(parent.json.id, 'r1-evil');
  assert.equal(db.prepare('SELECT status FROM playlists WHERE id = ?').get(parent.json.id).status, 'published', 'the sync shape: still published');
  const parentBefore = snapOf(parent.json.id);
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${today} 10:00:00`, 'r2-a');
  refresh();
  assert.deepEqual(snapOf(parent.json.id), parentBefore, 'the unreviewed item did not go live');
  assert.ok(!snapOf(parent.json.id).includes('r1-evil'));
  assert.deepEqual(snapOf(old.json.id), ['r2-b'], 'the daily change waits with it');
  // The same for a hand-built SIBLING with such an item.
  db.prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND content_id = ?').run(parent.json.id, 'r1-evil');
  const sib = await call('POST', '/api/playlists', 'alice', { name: 'Synced sibling' });
  db.prepare('INSERT INTO playlist_items (playlist_id,content_id,sort_order,duration_sec) VALUES (?,?,0,10)').run(sib.json.id, CID);
  await review(sib.json.id);
  assert.equal((await call('POST', `/api/playlists/${parent.json.id}/items`, 'alice', { child_playlist_id: sib.json.id })).status, 201);
  await review(parent.json.id);
  db.prepare('INSERT INTO playlist_items (playlist_id,content_id,sort_order,duration_sec) VALUES (?,?,1,10)').run(sib.json.id, 'r1-evil');
  const before2 = snapOf(parent.json.id);
  refresh();
  assert.deepEqual(snapOf(parent.json.id), before2);
  assert.ok(!snapOf(parent.json.id).includes('r1-evil'), 'the sibling\'s unreviewed item stayed off screens');
  // Reviewed: the day goes through again.
  await review(sib.json.id);
  refresh();
  assert.ok(snapOf(old.json.id).includes('r2-a'));

  // F4: only open submissions and the latest published one keep a pool; the list never loads deps.
  const pools = db.prepare("SELECT status, json_extract(deps, '$.pool') IS NOT NULL AS has_pool FROM submissions WHERE resource_id = ? ORDER BY submitted_at").all(old.json.id);
  assert.equal(pools.filter((r) => r.has_pool).length, 1, JSON.stringify(pools));
  assert.equal(pools.find((r) => r.has_pool).status, 'published');
  await call('PUT', `/api/playlists/${old.json.id}`, 'alice', { smart_rules: { ...RULES, image_duration: 12 } });
  const open = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: old.json.id });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM submissions WHERE resource_id = ? AND json_extract(deps, '$.pool') IS NOT NULL").get(old.json.id).n, 2, 'the open one and the live one');
  const q = approvals.queue(db, WS, { status: 'all' });
  assert.ok(q.length && q.every((r) => !('deps' in r) || r.deps === undefined));
  await call('POST', `/api/approvals/${open.json.id}/withdraw`, 'alice', {});
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM submissions WHERE resource_id = ? AND json_extract(deps, '$.pool') IS NOT NULL").get(old.json.id).n, 1, 'withdrawn: pool dropped');
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
});

test('"On this day" under approval, second review: a refused skip is judged on full matches, removals always go live, ordinary parent operations do not stall it, pool bookkeeping', { skip: 86400000 - (Date.now() % 86400000) < 3 * 60 * 1000 && 'within 3 minutes of UTC midnight' }, async () => {
  const smart = require('../lib/smart-playlist');
  const policy = require('../lib/release-policy');
  const { publishPlaylist } = require('../routes/playlists');
  const refresh = () => smart.refreshNow(db, (pid, seen) => publishPlaylist(pid, null, seen), WS);
  const d = new Date();
  const today = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const otherDay = today === '06-15' ? '06-16' : '06-15';
  const nowSec = Math.floor(Date.now() / 1000);
  const addPhoto = (id, taken, tag) => db.prepare("INSERT INTO content (id,user_id,workspace_id,filename,filepath,mime_type,taken_at,created_at,tags) VALUES (?,?,?,?,?,'image/jpeg',?,?,?)")
    .run(id, users.alice, WS, `${id}.jpg`, `appr-${id}.jpg`, taken, nowSec - 5000, JSON.stringify([tag]));
  const snapOf = (pid) => JSON.parse(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(pid).published_snapshot || '[]').map((i) => i.content_id);
  const review = async (pid) => {
    const sub = await call('POST', '/api/approvals/submit', 'alice', { resource_type: 'playlist', resource_id: pid });
    assert.equal(sub.status, 201, JSON.stringify(sub.json));
    assert.equal((await call('POST', `/api/approvals/${sub.json.id}/approve`, 'bob', {})).status, 200);
    const pub = await call('POST', `/api/playlists/${pid}/publish`, 'alice');
    assert.equal(pub.status, 200, JSON.stringify(pub.json));
    return sub.json.id;
  };
  await call('PUT', '/api/approvals/settings', 'admin', { reviewers: [users.bob], require_approval: true });
  const RULES = { match: 'all', rules: [{ field: 'date', op: 'on_this_day' }, { field: 'tag', op: 'has', value: 'r1e' }], sort: 'name', timezone: 'UTC', fallback: 'none' };

  addPhoto('r1e-a', `2019-${today} 10:00:00`, 'r1e');
  addPhoto('r1e-evil', '', 'none');
  addPhoto('r1e-s', '', 'r1es');
  addPhoto('q1-keep', '', 'r1es');
  addPhoto('q1-exp', '', 'r1es');
  const r1eC = require('crypto').randomUUID();
  addPhoto(r1eC, '', 'none');
  const daily = (await call('POST', '/api/playlists', 'alice', { name: 'R1e memories', smart_rules: RULES })).json.id;
  const firstSub = await review(daily);
  const tagSmart = (await call('POST', '/api/playlists', 'alice', { name: 'R1e tagged', smart_rules: { rules: [{ field: 'tag', op: 'has', value: 'r1es' }] } })).json.id;
  await review(tagSmart);
  const parent = (await call('POST', '/api/playlists', 'alice', { name: 'R1e parent' })).json.id;
  assert.equal((await call('POST', `/api/playlists/${parent}/items`, 'alice', { child_playlist_id: daily })).status, 201);
  assert.equal((await call('POST', `/api/playlists/${parent}/items`, 'alice', { child_playlist_id: tagSmart })).status, 201);
  assert.equal((await call('POST', `/api/playlists/${parent}/items`, 'alice', { content_id: r1eC })).status, 201);
  // The parent plays in a layout zone (for the layout delete below).
  db.prepare("INSERT INTO layouts (id,user_id,workspace_id,name,width,height) VALUES ('l-r1e',?,?,'R1e layout',1920,1080)").run(users.alice, WS);
  db.prepare("INSERT INTO layout_zones (id,layout_id,name,x_percent,y_percent,width_percent,height_percent,sort_order) VALUES ('z-r1e','l-r1e','Main',0,0,100,100,0)").run();
  db.prepare("UPDATE playlist_items SET zone_id = 'z-r1e' WHERE playlist_id = ?").run(parent);
  await review(parent);
  assert.deepEqual(snapOf(parent).sort(), ['q1-exp', 'q1-keep', 'r1e-a', 'r1e-s', r1eC].sort());

  // A folder sync's unreviewed file on the parent (status stays 'published').
  db.prepare('INSERT INTO playlist_items (playlist_id,content_id,sort_order,duration_sec) VALUES (?,?,9,10)').run(parent, 'r1e-evil');

  // N1 / R1e: at midnight yesterday's only match leaves and a NEW upload matches today. The skip is
  // refused (unreviewed parent); the ordinary check sees the new upload as an addition and holds.
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${otherDay} 10:00:00`, 'r1e-a');
  addPhoto('r1e-new', `2018-${today} 10:00:00`, 'r1e');
  refresh();
  assert.deepEqual(snapOf(daily), ['r1e-a'], 'held: the new upload counts as an addition');
  assert.ok(!snapOf(parent).includes('r1e-evil'), 'the parent\'s unreviewed file stayed off screens');

  // Removal-only refreshes go live exactly as on base, dirty parent or not: expired, deleted and
  // untagged content must come off screens. (The parent republished here still flattens its current
  // items, the unreviewed file included: base behaviour, which the separate parent-release change
  // addresses by rebuilding parents from their last released state.)
  db.prepare('UPDATE content SET expires_at = 1 WHERE id = ?').run('r1e-new');
  refresh();
  assert.deepEqual(snapOf(daily), [], 'the empty day went live');
  // Q1a: the expiry sweep takes an expired item off a smart playlist under that dirty parent.
  db.prepare('UPDATE content SET expires_at = ? WHERE id = ?').run(nowSec - 10, 'q1-exp');
  require('../services/content-expiry').sweepExpiredContent(null);
  assert.deepEqual(snapOf(tagSmart).sort(), ['q1-keep', 'r1e-s'], 'the expired item left the smart playlist\'s screens');
  db.prepare(`UPDATE content SET tags = '[]' WHERE id = 'r1e-s'`).run();
  refresh();
  assert.deepEqual(snapOf(tagSmart), ['q1-keep'], 'and an untagged one');

  // The parent as reviewed again; a rename (live, unreviewed) does not stop the daily change.
  db.prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND content_id = ?').run(parent, 'r1e-evil');
  assert.equal((await call('PUT', `/api/playlists/${parent}`, 'alice', { name: 'R1e parent, renamed' })).status, 200);
  const nextDay = async (on, why) => {
    db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${on ? today : otherDay} 10:00:00`, 'r1e-a');
    refresh();
    assert.deepEqual(snapOf(daily), on ? ['r1e-a'] : [], why);
  };
  await nextDay(true, 'after a rename');
  // Ordinary operations that change the parent without a revision do not stall it either:
  // a content delete (the row goes with the content, the snapshot is scrubbed)...
  await nextDay(false, 'removal');
  assert.equal((await call('DELETE', `/api/content/${r1eC}`, 'admin')).status, 200);
  await nextDay(true, 'after a content delete in the parent');
  assert.ok(snapOf(parent).includes('r1e-a'));
  // ...a folder sync renumbering the items in the same order...
  await nextDay(false, 'removal');
  db.prepare('UPDATE playlist_items SET sort_order = sort_order * 3 + 7 WHERE playlist_id = ?').run(parent);
  await nextDay(true, 'after the items were renumbered');
  // ...and a layout delete (its zones and the playlist's layout go).
  await nextDay(false, 'removal');
  assert.equal((await call('DELETE', '/api/layouts/l-r1e', 'admin')).status, 200);
  await nextDay(true, 'after a layout delete');
  // A genuinely new item on the parent still holds the daily change (it would go live with it).
  db.prepare('INSERT INTO playlist_items (playlist_id,content_id,sort_order,duration_sec) VALUES (?,?,99,10)').run(parent, 'r1e-evil');
  await nextDay(false, 'removal goes live as on base');
  db.prepare('UPDATE content SET taken_at = ? WHERE id = ?').run(`2019-${today} 10:00:00`, 'r1e-a');
  refresh();
  assert.deepEqual(snapOf(daily), [], 'an addition waits while the parent has an unreviewed item');
  db.prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND content_id = ?').run(parent, 'r1e-evil');

  // L2: an older published submission's pool is pruned, but what it added is still said.
  addPhoto('r1e-b', `2017-${otherDay} 10:00:00`, 'r1e');
  await call('PUT', `/api/playlists/${daily}`, 'alice', { smart_rules: { ...RULES, image_duration: 11 } });
  await review(daily);
  const oldDetail = await call('GET', `/api/approvals/${firstSub}`, 'bob');
  assert.equal(oldDetail.status, 200);
  assert.equal(oldDetail.json.pool.total, null, 'its pool was pruned');
  const n = JSON.parse(db.prepare('SELECT deps FROM submissions WHERE id = ?').get(firstSub).deps).pool_new;
  assert.deepEqual(n.ids, ['r1e-a'], 'the first review added exactly the pool it saw');
  assert.equal(oldDetail.json.pool.added, 1);

  // L1 + L4: same-second releases keep the later pool; a malformed row does not stop the pruning.
  const rev = db.prepare('SELECT id FROM revisions LIMIT 1').get().id;
  const ins = db.prepare(`INSERT INTO submissions (id,workspace_id,resource_type,resource_id,revision_id,state_hash,deps,submitted_at,status,updated_at,published_at)
                          VALUES (?,?,'playlist','tie-pl',?,'h',?,1,?,1,?)`);
  ins.run('tie-old', WS, rev, JSON.stringify({ pool: ['x'] }), 'published', 500);
  ins.run('tie-new', WS, rev, JSON.stringify({ pool: ['y'] }), 'published', 500);
  ins.run('tie-bad', WS, rev, '{"pool":[', 'superseded', null);
  ins.run('tie-sup', WS, rev, JSON.stringify({ pool: ['z'], content: {} }), 'superseded', null);
  assert.equal(policy.latestPublishedSubmission(db, 'tie-pl').id, 'tie-new');
  policy.prunePools(db, 'playlist', 'tie-pl');
  const depsOfSub = (id) => db.prepare('SELECT deps FROM submissions WHERE id = ?').get(id).deps;
  assert.deepEqual(JSON.parse(depsOfSub('tie-new')).pool, ['y'], 'the later of two same-second releases keeps its pool');
  assert.equal(JSON.parse(depsOfSub('tie-old')).pool, undefined);
  assert.equal(JSON.parse(depsOfSub('tie-sup')).pool, undefined, 'pruned despite the malformed row');
  assert.equal(depsOfSub('tie-bad'), '{"pool":[', 'the malformed row is left alone');
  db.prepare("DELETE FROM submissions WHERE resource_id = 'tie-pl'").run();
  await call('PUT', '/api/approvals/settings', 'admin', { require_approval: false });
});
