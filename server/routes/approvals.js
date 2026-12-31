'use strict';

// Content approval: settings, reviewer assignment, submissions and the review queue.
// Enforced here and in lib/release-policy.js; the dashboard only reflects what these say.

const express = require('express');
const { codeField } = require('../lib/api-errors');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const { canWrite, canAdmin, requireWorkspaceWrite, requireWorkspaceAdmin, requireWorkspaceRead } = require('../lib/permissions');
const approvals = require('../lib/approvals');
const revisions = require('../lib/revisions');
const releases = require('../lib/releases');
const { ReleaseError } = require('../lib/release-policy');
// #1192: a person limited to some folders and playlists reaches the reviews of those only.
const rscope = require('../lib/resource-scope');

function fail(res, e) {
  // A head office refusal (the guard, or the backstop's RAISE) keeps its code and corporate block.
  if (require('../lib/corporate/guard').send(res, e)) return undefined;
  if (e && (e.name === 'ApprovalError' || e.name === 'ReleaseError' || e.status)) {
    return res.status(e.status || 409).json({ error: e.message, ...codeField(e.code) });
  }
  console.error('[approvals]', e && e.message);
  return res.status(500).json({ error: 'Something went wrong' });
}

function actor(req) { return releases.actorOf(req); }

// ─── settings ────────────────────────────────────────────────────────────────────────────────

router.get('/settings', requireWorkspaceRead, (req, res) => {
  const s = approvals.settings(db, req.workspaceId);
  if (!s) return res.status(404).json({ error: 'Workspace not found' });
  // #1192: the member list is closed to a limited person, so neither list here, and the count is of
  // what they can open.
  const scope = rscope.scopeFor(db, req, req.workspaceId);
  if (scope) {
    return res.json({ ...s, reviewers: [], eligible: [], pending_submissions: approvals.queue(db, req.workspaceId, { scope }).length, is_reviewer: false, can_admin: false });
  }
  // Reviewers' emails are visible to members (they need to know who reviews); nothing else leaves.
  res.json({ ...s, is_reviewer: approvals.isReviewer(db, req.workspaceId, req.user.id), can_admin: canAdmin(req) });
});

router.put('/settings', requireWorkspaceAdmin, (req, res) => {
  const { require_approval, reviewers } = req.body || {};
  try {
    const s = approvals.updateSettings(db, {
      workspaceId: req.workspaceId,
      requireApproval: require_approval === undefined ? undefined : !!require_approval,
      reviewerIds: Array.isArray(reviewers) ? reviewers.map(String) : undefined,
      actor: actor(req), ip: req.ip,
    });
    res.json({ ...s, is_reviewer: approvals.isReviewer(db, req.workspaceId, req.user.id), can_admin: true });
  } catch (e) { fail(res, e); }
});

// ─── queue ───────────────────────────────────────────────────────────────────────────────────

router.get('/queue', requireWorkspaceRead, (req, res) => {
  const status = ['open', 'all', 'submitted', 'changes_requested', 'approved', 'published', 'withdrawn', 'superseded', 'cancelled'].includes(req.query.status) ? req.query.status : 'open';
  res.json(approvals.queue(db, req.workspaceId, { status, scope: rscope.scopeFor(db, req, req.workspaceId) }));
});

router.get('/mine', requireWorkspaceRead, (req, res) => {
  res.json(approvals.queue(db, req.workspaceId, { status: req.query.status === 'all' ? 'all' : 'open', userId: req.user.id, scope: rscope.scopeFor(db, req, req.workspaceId) }));
});

// ─── submissions ─────────────────────────────────────────────────────────────────────────────

router.post('/submit', requireWorkspaceWrite, (req, res) => {
  const { resource_type: type, resource_id: id, note } = req.body || {};
  if (!revisions.RESOURCE_TYPES.includes(type) || !id) return res.status(400).json({ error: 'resource_type and resource_id are required' });
  if (!rscope.reviewItemAllowed(db, req, req.workspaceId, type, id)) return res.status(404).json({ error: 'Not found' });
  // A playlist whose nested playlist would play nothing could never be released (lib/releases.js):
  // say so now, rather than after a reviewer's approval that the child's own release would stale.
  if (type === 'playlist') {
    const pl = db.prepare('SELECT workspace_id FROM playlists WHERE id = ?').get(String(id));
    if (pl && pl.workspace_id === req.workspaceId && require('../lib/release-policy').approvalRequired(db, pl.workspace_id)) {
      const empty = require('./playlists').emptyChildRefusal(String(id));
      if (empty) return res.status(empty.status).json({ error: empty.error, code: empty.code || 'child_empty' });
    }
  }
  try {
    res.status(201).json(approvals.submit(db, { type, id: String(id), workspaceId: req.workspaceId, actor: actor(req), note, ip: req.ip }));
  } catch (e) { fail(res, e); }
});

function loadSubmission(req, res) {
  const s = approvals.getSubmission(db, req.params.id);
  const outside = s && rscope.isScoped(db, req, s.workspace_id) && (s.request_id || !rscope.reviewItemAllowed(db, req, s.workspace_id, s.resource_type, s.resource_id));
  if (!s || s.workspace_id !== req.workspaceId || outside) { res.status(404).json({ error: 'Submission not found' }); return null; }
  return s;
}

/*
 * Readable names for the ids a playlist state mentions, so the Reviews page can say "menu.png"
 * instead of "content cc1a6429". This workspace's rows only; anything else stays unnamed.
 */
function namesFor(workspaceId, states) {
  const ids = { content: new Set(), widget: new Set(), playlist: new Set(), zone: new Set() };
  for (const st of states) {
    for (const it of (st && Array.isArray(st.items) ? st.items : [])) {
      if (it.content_id) ids.content.add(it.content_id);
      if (it.widget_id) ids.widget.add(it.widget_id);
      if (it.child_playlist_id) ids.playlist.add(it.child_playlist_id);
      if (it.zone_id) ids.zone.add(it.zone_id);
    }
  }
  const sql = {
    content: 'SELECT id, filename AS name FROM content WHERE workspace_id = ? AND id IN',
    widget: 'SELECT id, name FROM widgets WHERE workspace_id = ? AND id IN',
    playlist: 'SELECT id, name FROM playlists WHERE workspace_id = ? AND id IN',
    zone: 'SELECT z.id, z.name FROM layout_zones z JOIN layouts l ON l.id = z.layout_id WHERE l.workspace_id = ? AND z.id IN',
  };
  const out = {};
  for (const [kind, set] of Object.entries(ids)) {
    out[kind] = {};
    const list = [...set].slice(0, 500);
    if (!list.length) continue;
    try {
      for (const r of db.prepare(`${sql[kind]} (${list.map(() => '?').join(',')})`).all(workspaceId, ...list)) out[kind][r.id] = r.name;
    } catch (_) { /* a hand-built schema without the table: names are a nicety */ }
  }
  return out;
}

/*
 * An "On this day" playlist's review covers its POOL (every item its rules can pick on any day,
 * lib/release-policy.js depsOf), not just today's matches in the diff. What joined the pool since
 * the last released review (all of it on a first review) is what this approval lets play on its day
 * without another review, so the reviewer is shown it. null for anything else.
 */
const POOL_NAMES_MAX = 50;
function poolSummary(req, s) {
  if (s.resource_type !== 'playlist') return null;
  const deps = revisions.parseJson(s.deps, null);
  if (!deps) return null;
  const pool = Array.isArray(deps.pool) ? deps.pool : null;
  // What this submission added, as recorded when it was made (deps.pool_new): it survives the
  // previous pool being pruned. A submission made before that record: worked out from the previous
  // reviewed pool while it is still there, otherwise not said at all (never guessed).
  let newIds = null, added = null;
  if (deps.pool_new && Number.isFinite(Number(deps.pool_new.count))) {
    added = Number(deps.pool_new.count);
    newIds = Array.isArray(deps.pool_new.ids) ? deps.pool_new.ids : [];
  } else if (pool) {
    try {
      const prev = db.prepare(`SELECT deps FROM submissions WHERE resource_type = 'playlist' AND resource_id = ? AND status = 'published' AND id != ?
                                ORDER BY published_at DESC, rowid DESC LIMIT 1`).get(s.resource_id, s.id);
      const pd = prev ? revisions.parseJson(prev.deps, null) : null;
      if (pd && Array.isArray(pd.pool)) {
        const before = new Set(pd.pool);
        newIds = pool.filter((id) => !before.has(id));
        added = newIds.length;
      }
    } catch (_) { added = null; }
  }
  if (!pool && added == null) return null;
  const name = db.prepare('SELECT filename FROM content WHERE id = ? AND workspace_id = ?');
  const names = (newIds || []).slice(0, POOL_NAMES_MAX).map((id) => { const r = name.get(id, req.workspaceId); return r ? r.filename : null; }).filter(Boolean);
  return { total: pool ? pool.length : null, added, names };
}

router.get('/:id', requireWorkspaceRead, (req, res) => {
  const s = loadSubmission(req, res);
  if (!s) return;
  const rev = revisions.get(db, s.revision_id);
  const live = revisions.captureLiveState(db, s.resource_type, s.resource_id);
  const state = rev ? revisions.parseJson(rev.state, null) : null;
  res.json({
    ...s, deps: undefined,
    resource_name: (() => { try { const r = db.prepare(`SELECT * FROM ${revisions.TABLE[s.resource_type]} WHERE id = ?`).get(s.resource_id); return r ? (r.name || r.filename) : null; } catch (_) { return null; } })(),
    affected_devices: approvals.affectedDevices(db, s.resource_type, s.resource_id).length,
    revision: rev ? { ...rev, state: revisions.redactState(state) } : null,
    live_state: live ? revisions.redactState(live) : null,
    diff_from_live: state ? revisions.diffFromLive(s.resource_type, live, state) : null,
    names: namesFor(req.workspaceId, [state, live]),
    // The pool names items of the whole library (#1192).
    pool: rscope.isScoped(db, req, s.workspace_id) ? null : poolSummary(req, s),
    authors: [...approvals.authorsOf(db, s)],
    is_reviewer: approvals.isReviewer(db, req.workspaceId, req.user.id),
    ...publishRight(req, s),
    // A content request: who sent it, where and when it should show, and whether this member may
    // decide it (with approval off, any editor may; see approvals.mayDecide).
    request: (() => { const r = requestOf(s); return r ? require('../lib/content-requests').requestDetail(r, req) : null; })(),
  });
});

/*
 * Head office (spec §6.2, R11): a reviewer in the HQ workspace may APPROVE a corporate playlist, but
 * only a corporate author may PUBLISH it — publishPlaylist refuses anyone else. The queue says so
 * ("Waiting for an admin to publish") instead of offering a Publish button that is refused.
 */
function publishRight(req, s) {
  const write = canWrite(req);
  if (s.resource_type !== 'playlist') return { can_publish: write };
  const corpGuard = require('../lib/corporate/guard');
  const g = corpGuard.governanceOf(db, s.resource_id);
  if (g.kind !== 'corporate' && g.kind !== 'corporate_child') return { can_publish: write };
  const author = !req.viaToken && corpGuard.canAuthor(req, g.orgId);
  return { can_publish: write && author, waiting_for_author: !author, corporate: true };
}

/*
 * 3.0 content requests (lib/content-requests.js). A submission that reviews a request is decided in
 * the queue like any other, but the request is what the reviewer is deciding: approving puts it on its
 * screens for its dates (through the release gate), asking for changes rejects it and mails the
 * requester the reason, and withdrawing cancels it. So those three hand over to the request's own
 * handlers, which call approvals.decide themselves — nothing here decides twice.
 */
function requestOf(sub) {
  const r = sub && sub.request_id ? require('../lib/content-requests').getRequest(sub.request_id, sub.workspace_id) : null;
  return r && r.submission_id === sub.id ? r : null;
}

router.post('/:id/withdraw', requireWorkspaceWrite, (req, res) => {
  const sub = loadSubmission(req, res);
  if (!sub) return;
  const r = requestOf(sub);
  if (r && r.status === 'pending') {
    // Staff withdrawing a request from the queue cancels it; the requester's status link says so.
    require('../lib/content-requests').cancelRequest(r, { by: req.user.id, ip: req.ip });
    return res.json(approvals.getSubmission(db, sub.id));
  }
  try { res.json(approvals.withdraw(db, { submissionId: req.params.id, actor: actor(req), isAdmin: canAdmin(req), ip: req.ip })); }
  catch (e) { fail(res, e); }
});

router.post('/:id/approve', requireWorkspaceWrite, async (req, res) => {
  const sub = loadSubmission(req, res);
  if (!sub) return;
  const r = requestOf(sub);
  if (r) {
    try {
      const out = await require('../lib/content-requests').approveRequest(req, r.id, { comment: req.body && req.body.comment, version: req.body && req.body.version });
      automationEvent(sub, 'content_approved');
      return res.json({ ...approvals.getSubmission(db, sub.id), request: out.request, all_published: out.all_published });
    } catch (e) { return fail(res, e); }
  }
  try {
    const out = approvals.decide(db, { submissionId: req.params.id, decision: 'approve', reviewer: actor(req), comment: req.body && req.body.comment, expectedVersion: req.body && req.body.version, ip: req.ip });
    automationEvent(sub, 'content_approved');
    res.json(out);
  }
  catch (e) { fail(res, e); }
});

/** Zapier-style subscribers (lib/automation/events.js): what was approved / released, by name. */
function automationEvent(sub, type) {
  const table = { content: 'content', playlist: 'playlists', widget: 'widgets', layout: 'layouts' }[sub.resource_type];
  let name = null;
  try { if (table) { const r = db.prepare(`SELECT ${table === 'content' ? 'filename' : 'name'} AS n FROM ${table} WHERE id = ?`).get(sub.resource_id); name = r ? r.n : null; } } catch (_) { /* */ }
  const data = type === 'playlist_published'
    ? { playlist_id: sub.resource_id, playlist_name: name, submission_id: sub.id }
    : { resource_type: sub.resource_type, resource_id: sub.resource_id, name, submission_id: sub.id };
  require('../lib/automation/events').emit(db, sub.workspace_id, type, data);
}

router.post('/:id/request-changes', requireWorkspaceWrite, (req, res) => {
  const sub = loadSubmission(req, res);
  if (!sub) return;
  const r = requestOf(sub);
  if (r) {
    // A requester cannot edit and resubmit, so "changes requested" on a request is a decline with a reason.
    try {
      require('../lib/content-requests').rejectRequest(req, r.id, { reason: req.body && req.body.comment, version: req.body && req.body.version });
      return res.json(approvals.getSubmission(db, sub.id));
    } catch (e) { return fail(res, e); }
  }
  try { res.json(approvals.decide(db, { submissionId: req.params.id, decision: 'request_changes', reviewer: actor(req), comment: req.body && req.body.comment, expectedVersion: req.body && req.body.version, ip: req.ip })); }
  catch (e) { fail(res, e); }
});

/*
 * Approval and publishing are two acts. Approving records a decision; THIS releases the
 * approved revision to screens, and only a member who could publish anyway may do it. The gate
 * is re-run here, so an edit or an asset change between approval and this click is refused.
 */
router.post('/:id/publish', requireWorkspaceWrite, async (req, res) => {
  const s = loadSubmission(req, res);
  if (!s) return;
  if (s.status !== 'approved') return res.status(409).json({ error: `This submission is ${s.status.replace('_', ' ')}; only an approved submission can be published`, code: 'not_approved' });
  if (s.resource_type === 'content' && rscope.draftChangesUngranted(db, req, s.resource_id)) return res.status(403).json(rscope.smartPlaylistBody());
  const r = requestOf(s);
  if (r) {
    try {
      const out = await require('../lib/content-requests').publishRequest(req, r.id);
      return res.json({ submission: approvals.getSubmission(db, s.id), released: out.all_published, request: out.request });
    } catch (e) { return fail(res, e); }
  }
  try {
    const out = releases.releaseDraft(db, s.resource_type, s.resource_id, req, { actor: actor(req) });
    if (s.resource_type === 'playlist') automationEvent(s, 'playlist_published');
    res.json({ submission: approvals.getSubmission(db, s.id), released: true, changed: out && out.changed !== false });
  } catch (e) { fail(res, e); }
});

module.exports = router;
