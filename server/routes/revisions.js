'use strict';

// Version history: list, inspect, compare, preview, restore. Restore writes into the DRAFT and
// records a new revision; publishing that draft goes through the release policy like any other
// publish (POST .../publish-draft here, or the resource's own publish for playlists and decks).

const express = require('express');
const { codeField } = require('../lib/api-errors');
const fs = require('fs');
const path = require('path');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const { canWrite, requireWorkspaceRead, requireWorkspaceWrite } = require('../lib/permissions');
const revisions = require('../lib/revisions');
const releases = require('../lib/releases');
const policy = require('../lib/release-policy');
const { audit } = require('../lib/audit');
// #1192: a person limited to some folders and playlists reaches the history of those only.
const rscope = require('../lib/resource-scope');

const TYPES = revisions.RESOURCE_TYPES;

function loadResource(req, res) {
  const { type, id } = req.params;
  if (!TYPES.includes(type)) { res.status(400).json({ error: 'Unknown resource type' }); return null; }
  const row = db.prepare(`SELECT * FROM ${revisions.TABLE[type]} WHERE id = ?`).get(id);
  if (!row || (row.workspace_id || null) !== req.workspaceId || !rscope.reviewItemAllowed(db, req, req.workspaceId, type, id)) { res.status(404).json({ error: 'Not found' }); return null; }
  return row;
}

function present(rev, { withState = false } = {}) {
  const out = { ...rev };
  delete out.state;
  if (withState) out.state = revisions.redactState(revisions.parseJson(rev.state, null));
  out.has_file = !!rev.file_ref && revisions.refExists(rev.file_ref);
  return out;
}

router.get('/:type/:id', requireWorkspaceRead, (req, res) => {
  if (!loadResource(req, res)) return;
  const rows = revisions.list(db, req.params.type, req.params.id);
  const subs = db.prepare('SELECT id, revision_id, status FROM submissions WHERE resource_type = ? AND resource_id = ?').all(req.params.type, req.params.id);
  const byRev = new Map(subs.map((s) => [s.revision_id, s]));
  const live = revisions.lastPublished(db, req.params.type, req.params.id);
  res.json({
    resource_type: req.params.type, resource_id: req.params.id,
    has_draft: revisions.hasDraft(db, req.params.type, req.params.id),
    live_revision_id: live ? live.id : null,
    require_approval: policy.approvalRequired(db, req.workspaceId),
    revisions: rows.map((r) => ({ ...present(r), submission: byRev.get(r.id) || null, is_live: !!(live && live.id === r.id) })),
  });
});

router.get('/:type/:id/:rev', requireWorkspaceRead, (req, res) => {
  const row = loadResource(req, res);
  if (!row) return;
  const rev = revisions.get(db, req.params.rev);
  if (!rev || rev.resource_type !== req.params.type || rev.resource_id !== req.params.id) return res.status(404).json({ error: 'Revision not found' });
  const out = present(rev, { withState: true });
  if (req.params.type === 'playlist') out.names = revisions.namesIn(db, row.workspace_id, out.state);
  res.json(out);
});

router.get('/:type/:id/:rev/diff', requireWorkspaceRead, (req, res) => {
  const row = loadResource(req, res);
  if (!row) return;
  const b = revisions.get(db, req.params.rev);
  if (!b || b.resource_type !== req.params.type || b.resource_id !== req.params.id) return res.status(404).json({ error: 'Revision not found' });
  let aState = null, aLabel = 'live';
  if (req.query.against === 'current') { const cap = revisions.captureState(db, req.params.type, req.params.id); aState = cap && cap.state; aLabel = 'current'; }
  else if (req.query.against) {
    const a = revisions.get(db, String(req.query.against));
    if (!a || a.resource_type !== req.params.type || a.resource_id !== req.params.id) return res.status(404).json({ error: 'Comparison revision not found' });
    aState = revisions.parseJson(a.state, null); aLabel = `#${a.rev_no}`;
  } else { aState = revisions.captureLiveState(db, req.params.type, req.params.id); }
  // Against live: the live capture records fewer fields, so compare only those (diffFromLive).
  const diff = aLabel === 'live' ? revisions.diffFromLive : revisions.diffStates;
  const bState = revisions.parseJson(b.state, null);
  res.json({ against: aLabel, diff: diff(req.params.type, aState, bState), ...(req.params.type === 'playlist' ? { names: revisions.namesIn(db, row.workspace_id, aState, bState) } : {}) });
});

// The bytes a content revision retained, for preview. Same permission as reading the item.
router.get('/:type/:id/:rev/file', requireWorkspaceRead, (req, res) => {
  if (req.params.type !== 'content') return res.status(400).json({ error: 'Only content revisions have a file' });
  if (!loadResource(req, res)) return;
  const rev = revisions.get(db, req.params.rev);
  if (!rev || rev.resource_id !== req.params.id) return res.status(404).json({ error: 'Revision not found' });
  const which = req.query.thumb === '1' ? rev.thumb_ref : rev.file_ref;
  const state = revisions.parseJson(rev.state, {});
  // Retained in a storage backend (lib/storage): stream it from whichever copy answers.
  const storageLoc = require('../lib/storage/locations');
  if (which && storageLoc.isStorageRef(which)) {
    const locs = storageLoc.orderForRead(storageLoc.historyLocations(which));
    if (!locs.length) return res.status(404).json({ error: 'The media for this revision is no longer retained' });
    res.setHeader('Cache-Control', 'private, max-age=300');
    return require('../lib/storage/serve').serveFromStorage(req, res,
      { id: rev.resource_id, mime_type: req.query.thumb === '1' ? 'image/jpeg' : (state.mime_type || null), filepath: which },
      'asset', { locations: locs });
  }
  const abs = which ? revisions.resolveFileRef(which) : null;
  if (!abs) return res.status(404).json({ error: 'The media for this revision is no longer retained' });
  res.setHeader('Cache-Control', 'private, max-age=300');
  if (req.query.thumb !== '1' && state.mime_type) res.setHeader('Content-Type', state.mime_type);
  res.sendFile(abs, { dotfiles: 'allow' });
});

// A widget revision rendered as the player would render it, for an srcdoc preview.
router.get('/:type/:id/:rev/render', requireWorkspaceRead, (req, res) => {
  if (req.params.type !== 'widget') return res.status(400).json({ error: 'Only widget revisions render' });
  const row = loadResource(req, res);
  if (!row) return;
  const rev = revisions.get(db, req.params.rev);
  if (!rev || rev.resource_id !== req.params.id) return res.status(404).json({ error: 'Revision not found' });
  const state = revisions.parseJson(rev.state, {});
  const { renderWidgetHtml, imageResolverFor } = require('./widgets');
  const type = state.widget_type || row.widget_type;
  // #940: a slide's data-source images resolve in the widget's own workspace, as on the screen.
  const html = renderWidgetHtml(type, state.config || {}, { resolveImage: imageResolverFor ? imageResolverFor(row) : undefined, workspaceId: type === 'slide' ? row.workspace_id : undefined });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(html);
});

/*
 * CORPORATE (critique H7): a restore rewrites the draft — a governed playlist's items, or an
 * org-owned asset's bytes (via file_ref). The same author rule as the resource's own routes, applied
 * before acting. Throws a CorporateError the catch below answers with its code.
 */
function assertCorporateWritable(req) {
  const corpGuard = require('../lib/corporate/guard');
  if (req.params.type === 'playlist') corpGuard.assertPlaylistWritable(req, { id: req.params.id }, 'restore');
  else corpGuard.assertMediaWritable(req, req.params.type, req.params.id);
}
function sendCorporate(res, e, req) {
  return require('../lib/corporate/guard').send(res, e, req);
}

router.post('/:type/:id/:rev/restore', requireWorkspaceWrite, async (req, res) => {
  if (!loadResource(req, res)) return;
  // #1192: an old version can hold items, a layout or rules outside the scope, so a limited person does not restore.
  if (rscope.isScoped(db, req, req.workspaceId)) return res.status(403).json(rscope.refusedBody());
  // #714: restoring an admin-only playlist's revision rewrites its contents.
  if (req.params.type === 'playlist' && require('./playlists').adminLockRefused(req, res, req.params.id)) return;
  let materialized = null;
  try {
    assertCorporateWritable(req);
    // A content revision retained in a storage backend is fetched to local disk first; the restore
    // itself works on local files exactly as before (lib/revisions.materializeRefs).
    if (req.params.type === 'content') {
      const rev = revisions.get(db, req.params.rev);
      if (rev && rev.resource_id === req.params.id) materialized = await revisions.materializeRefs(db, rev);
    }
    const out = revisions.restoreToDraft(db, { type: req.params.type, id: req.params.id, revisionId: req.params.rev, actor: { ...releases.actorOf(req), kind: 'restore' }, materialized });
    audit('history:restored', { userId: req.user.id, workspaceId: req.workspaceId, ip: req.ip, details: { resource_type: req.params.type, resource_id: req.params.id, from_revision: out.restoredFrom.id, to_revision: out.revision.id } });
    res.json({
      revision: present(out.revision), restored_from: present(out.restoredFrom),
      draft: true, require_approval: policy.approvalRequired(db, req.workspaceId),
      next: policy.approvalRequired(db, req.workspaceId) ? 'submit_for_review' : (req.params.type === 'playlist' || req.params.type === 'slide_deck' ? 'publish' : 'publish_draft'),
      // Local slots this revision had that no longer exist — said, not silently skipped.
      ...(out.dropped && out.dropped.length ? { dropped: out.dropped } : {}),
    });
  } catch (e) {
    if (sendCorporate(res, e, req)) return;
    // A refusal (e.status) is answered; anything else is a fault for the global handler, which
    // never sends the raw exception text.
    if (!e || !e.status) throw e;
    res.status(e.status).json({ error: e.message, ...codeField(e.code) });
  } finally {
    for (const f of Object.values(materialized || {})) { if (f) { try { require('fs').unlinkSync(f); } catch (_) { /* already gone */ } } }
  }
});

// Widgets, layouts and content: publish (or discard) the separate draft. Gated like any release.
router.post('/:type/:id/publish-draft', requireWorkspaceWrite, (req, res) => {
  if (!loadResource(req, res)) return;
  if (!['widget', 'layout', 'content'].includes(req.params.type)) return res.status(400).json({ error: 'Playlists and decks publish through their own publish action' });
  if (req.params.type === 'content' && rscope.draftChangesUngranted(db, req, req.params.id)) return res.status(403).json(rscope.smartPlaylistBody());
  try {
    const out = releases.releaseDraft(db, req.params.type, req.params.id, req, { actor: releases.actorOf(req) });
    res.json({ released: true, mode: out.gate.mode });
  } catch (e) {
    if (sendCorporate(res, e, req)) return;
    // A refusal (e.status) is answered; anything else is a fault for the global handler, which
    // never sends the raw exception text.
    if (!e || !e.status) throw e;
    res.status(e.status).json({ error: e.message, ...codeField(e.code) });
  }
});

router.post('/:type/:id/discard-draft', requireWorkspaceWrite, (req, res) => {
  if (!loadResource(req, res)) return;
  if (req.params.type === 'content' && rscope.draftChangesUngranted(db, req, req.params.id, { discard: true })) return res.status(403).json(rscope.smartPlaylistBody());
  try {
    releases.discardDraft(db, req.params.type, req.params.id, req);
    revisions.recordCurrent(db, req.params.type, req.params.id, { actor: releases.actorOf(req), summary: 'Draft discarded' });
    res.json({ discarded: true });
  } catch (e) {
    if (sendCorporate(res, e, req)) return;
    // A refusal (e.status) is answered; anything else is a fault for the global handler, which
    // never sends the raw exception text.
    if (!e || !e.status) throw e;
    res.status(e.status).json({ error: e.message, ...codeField(e.code) });
  }
});

module.exports = router;
