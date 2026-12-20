'use strict';

/*
 * HTTP doors.
 *
 *   dashboardRoutes  /api/plugins/timetinker/*       requireAuth + resolveTenancy run by core. The
 *                    workspace is req.workspaceId and nothing else; every route checks the role
 *                    with core's own predicates (read: any member, write: editor+, admin: admin+).
 *   kioskRoutes      /api/plugin-kiosk/timetinker/*  no login. Core has already run the rate limit,
 *                    the 16 KiB body cap, the LAN fence and our authenticate() (a campaign code),
 *                    and confirmed the workspace still exists. The code decides the campaign; the
 *                    route re-checks it belongs to req.kioskWorkspaceId.
 */

const M = require('./model');
const archive = require('./archive');
const templates = require('./templates');
const { makeRouter, bodyOf } = require('./http');
const qr = require('./qr');

function dashboardRoutes(svc, access, { log } = {}) {
  const read = (req) => {
    if (!req.workspaceId) throw new M.HttpError(400, 'Pick a workspace first');
    if (!access.canRead(req)) throw new M.HttpError(403, 'No access to this workspace');
    return req.workspaceId;
  };
  const write = (req) => {
    const ws = read(req);
    if (!access.canWrite(req)) throw new M.HttpError(403, 'Only workspace editors can do this');
    return ws;
  };
  const admin = (req) => {
    const ws = read(req);
    if (!access.canAdmin(req)) throw new M.HttpError(403, 'Only workspace admins can do this');
    return ws;
  };
  const userId = (req) => (req.user && req.user.id != null ? String(req.user.id) : null);
  const actor = (req) => (userId(req) ? `user:${userId(req)}` : 'user');
  const q = (req) => req.query || {};
  const origin = (req) => {
    try {
      const host = req.get ? req.get('host') : null;
      return host && /^[A-Za-z0-9.:[\]-]+$/.test(host) ? `${req.protocol === 'https' ? 'https' : 'http'}://${host}` : '';
    } catch { return ''; }
  };
  const role = (req) => ({ canSeePrivate: access.canAdmin(req) });

  return makeRouter([
    ['GET', '/overview', (req) => svc.overview(read(req), userId(req))],
    ['GET', '/templates', (req) => { read(req); return { templates: templates.list() }; }],

    // Campaigns
    ['GET', '/campaigns', (req) => ({ campaigns: svc.listCampaigns(read(req), { status: q(req).status || null, limit: q(req).limit, offset: q(req).offset }) })],
    ['POST', '/campaigns', (req) => {
      const ws = write(req);
      const b = bodyOf(req);
      if (b.base_url === undefined) b.base_url = origin(req);
      return { status: 201, body: svc.createCampaign(ws, actor(req), { ...b, _demo: false }) };
    }],
    ['GET', '/campaigns/:id', (req, p) => svc.getCampaign(read(req), p.id)],
    ['PATCH', '/campaigns/:id', (req, p) => svc.updateCampaign(write(req), actor(req), p.id, bodyOf(req))],
    ['DELETE', '/campaigns/:id', (req, p) => svc.deleteCampaign(admin(req), actor(req), p.id)],
    ['POST', '/campaigns/:id/transition', (req, p) => svc.transitionCampaign(write(req), actor(req), p.id, bodyOf(req).to)],
    ['GET', '/campaigns/:id/codes', (req, p) => {
      const k = svc.campaignCodes(write(req), p.id, { origin: origin(req) });
      return { ...k, qr_svg: k.submit_url ? qr.svg(k.submit_url) : '' };
    }],
    ['POST', '/campaigns/:id/rotate-codes', (req, p) => svc.rotateCodes(admin(req), actor(req), p.id)],
    ['GET', '/campaigns/:id/analytics', (req, p) => svc.analytics(read(req), p.id)],
    ['GET', '/campaigns/:id/preview-feed', (req, p) => {
      // What a screen would get right now: the same filter, through the same function.
      const ws = read(req);
      return svc.displayFeed(svc.campaignRow(ws, p.id), { kind: 'all' });
    }],

    // Questions
    ['GET', '/campaigns/:id/questions', (req, p) => ({ questions: svc.listQuestions(read(req), p.id) })],
    ['POST', '/campaigns/:id/questions', (req, p) => ({ status: 201, body: { questions: svc.addQuestion(write(req), actor(req), p.id, bodyOf(req)) } })],
    ['PATCH', '/questions/:id', (req, p) => ({ questions: svc.updateQuestion(write(req), actor(req), p.id, bodyOf(req)) })],
    ['DELETE', '/questions/:id', (req, p) => ({ questions: svc.deleteQuestion(write(req), actor(req), p.id) })],

    // Submissions and moderation
    ['GET', '/campaigns/:id/submissions', (req, p) => {
      const ws = write(req);
      const x = q(req);
      return svc.listSubmissions(ws, p.id, { moderation: x.moderation || null, visibility: x.visibility || null, q: x.q || null, limit: x.limit, offset: x.offset }, role(req));
    }],
    ['POST', '/moderation', (req) => {
      const b = bodyOf(req);
      return svc.moderate(write(req), actor(req), b.ids, b.action, b.reason);
    }],
    ['GET', '/submissions/:id/history', (req, p) => ({ history: svc.moderationHistory(write(req), p.id) })],
    ['DELETE', '/submissions/:id', (req, p) => svc.deleteSubmission(admin(req), actor(req), p.id)],

    // Predictions, outcomes, leaderboard
    ['GET', '/campaigns/:id/predictions', (req, p) => {
      const ws = write(req);
      const x = q(req);
      return { predictions: svc.listPredictions(ws, p.id, { ...role(req), limit: x.limit, offset: x.offset }), total: svc.countPredictions(ws, p.id) };
    }],
    ['POST', '/predictions/:id/outcome', (req, p) => svc.recordOutcome(write(req), actor(req), p.id, bodyOf(req))],
    ['GET', '/campaigns/:id/leaderboard', (req, p) => ({ leaderboard: svc.leaderboard(read(req), p.id) })],

    // Reveals
    ['GET', '/reveals', (req) => svc.reveals(read(req), userId(req))],

    // Demo
    ['POST', '/demo', (req) => {
      const ws = write(req);
      const b = bodyOf(req);
      if (b.base_url === undefined) b.base_url = origin(req);
      return { status: 201, body: svc.startDemo(ws, actor(req), b) };
    }],

    // Capsules: the signed-in person's own. Any member may keep capsules.
    ['GET', '/capsules', (req) => ({ capsules: svc.listCapsules(read(req), userId(req)) })],
    ['POST', '/capsules', (req) => ({ status: 201, body: svc.createCapsule(read(req), userId(req), bodyOf(req)) })],
    ['GET', '/capsules/:id', (req, p) => svc.getCapsule(read(req), userId(req), p.id)],
    ['PATCH', '/capsules/:id', (req, p) => svc.updateCapsule(read(req), userId(req), p.id, bodyOf(req))],
    ['DELETE', '/capsules/:id', (req, p) => svc.deleteCapsule(read(req), userId(req), p.id)],
    ['POST', '/capsules/:id/transition', (req, p) => svc.transitionCapsule(read(req), userId(req), p.id, bodyOf(req).to)],
    ['POST', '/capsules/:id/entries', (req, p) => ({ status: 201, body: svc.addEntry(read(req), userId(req), p.id, bodyOf(req)) })],
    ['PATCH', '/entries/:id', (req, p) => svc.updateEntry(read(req), userId(req), p.id, bodyOf(req))],
    ['DELETE', '/entries/:id', (req, p) => svc.deleteEntry(read(req), userId(req), p.id)],
    ['GET', '/inbox', (req) => ({ inbox: svc.inbox(read(req), userId(req)) })],
    ['POST', '/inbox/:id/ack', (req, p) => svc.ackInbox(read(req), userId(req), p.id)],
    ['GET', '/capsules-export', (req) => {
      const ws = read(req);
      return { raw: JSON.stringify(archive.exportCapsules(svc, ws, userId(req)), null, 2), type: 'application/json',
        headers: { 'Content-Disposition': 'attachment; filename="timetinker-my-capsules.json"' } };
    }],
    ['POST', '/capsules-import', (req) => ({ status: 201, body: archive.importCapsules(svc, read(req), userId(req), bodyOf(req)) })],

    // Challenge coins
    ['GET', '/artifacts', (req) => svc.listArtifacts(write(req), { batch: q(req).batch || null, q: q(req).q || null, limit: q(req).limit, offset: q(req).offset })],
    ['POST', '/artifacts/batches', (req) => ({ status: 201, body: svc.createArtifactBatch(admin(req), actor(req), bodyOf(req)) })],
    ['GET', '/artifacts/:id', (req, p) => svc.getArtifact(write(req), p.id)],

    // Import, export, audit
    ['GET', '/export', (req) => {
      const x = q(req);
      const scope = x.scope === 'public' ? 'public' : 'backup';
      const ws = scope === 'public' ? write(req) : admin(req);
      const ids = x.campaign ? String(x.campaign).split(',').slice(0, M.LIMITS.listMax) : null;
      const doc = archive.exportCampaigns(svc, ws, { scope, campaignIds: ids });
      svc.audit(ws, actor(req), `export.${scope}`, 'workspace', '', `campaigns=${doc.campaigns.length}`);
      return { raw: JSON.stringify(doc, null, 2), type: 'application/json',
        headers: { 'Content-Disposition': `attachment; filename="timetinker-${scope}-${new Date(svc.now()).toISOString().slice(0, 10)}.json"` } };
    }],
    ['POST', '/import', (req) => {
      const ws = admin(req);
      const raw = JSON.stringify(req.body || {});
      if (raw.length > M.LIMITS.importBytes) throw new M.HttpError(413, 'Archive is too large');
      return { status: 201, body: archive.importCampaigns(svc, ws, actor(req), bodyOf(req)) };
    }],
    // Instance maintenance (snapshot health). Counts and times only; no paths, no data.
    ['GET', '/maintenance', (req) => {
      admin(req);
      const st = typeof svc.maintenanceStatus === 'function' ? svc.maintenanceStatus() : null;
      return { snapshots: st ? { running: st.running, last_ok_at: st.last_ok_at, last_bytes: st.last_bytes, last_ms: st.last_ms, last_error: st.last_error,
        last_error_at: st.last_error_at, consecutive_failures: st.consecutive_failures, next_attempt_at: st.next_attempt_at, kept: st.snapshots, keep: st.keep } : null,
        schema_version: svc.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value };
    }],
    ['GET', '/audit', (req) => ({ audit: svc.listAudit(admin(req), { limit: q(req).limit, before: q(req).before }) })],
  ], { log });
}

function kioskRoutes(svc, { log } = {}) {
  /* The campaign the request's code names, for the purpose this route needs; 404 otherwise. */
  const campaignFor = (req, purpose) => {
    const t = req._timetinker;
    if (!t || t.purpose !== purpose || !t.campaign || t.campaign.workspace_id !== req.kioskWorkspaceId) throw M.notFound('Campaign');
    return svc.campaignById(t.campaign.id) || (() => { throw M.notFound('Campaign'); })();
  };
  const participant = (req) => String(req.headers['x-timetinker-participant'] || '');

  return makeRouter([
    ['GET', '/campaign', (req) => svc.participantCampaign(campaignFor(req, 'submit'))],
    ['POST', '/submissions', (req) => ({ status: 201, body: svc.submit(campaignFor(req, 'submit'), participant(req), bodyOf(req)) })],
    ['POST', '/receipt', (req) => svc.receiptLookup(campaignFor(req, 'submit'), String(bodyOf(req).code || ''))],
    ['GET', '/vote-feed', (req) => {
      const c = campaignFor(req, 'submit');
      const t = svc.now();
      return { campaign: svc.participantCampaign(c), revealed: M.isRevealed(c, t), voting_enabled: !!c.settingsObj.voting_enabled,
        server_now: t, candidates: svc.voteCandidates(c, { after: (req.query || {}).after || null }) };
    }],
    ['POST', '/votes', (req) => {
      const b = bodyOf(req);
      return svc.vote(campaignFor(req, 'submit'), participant(req), b.prediction_id, b.category);
    }],
    // A screen's feed. GET with the code in the query, so a player's opaque-origin frame can ask
    // without a CORS preflight; it is a display code (read-only, released content only).
    ['GET', '/display', (req) => {
      const kind = ['reveal', 'then_now', 'leaderboard', 'memories', 'countdown', 'participate'].includes(String((req.query || {}).kind)) ? String(req.query.kind) : 'reveal';
      const x = req.query || {};
      return svc.displayFeed(campaignFor(req, 'display'), { kind: kind === 'then_now' || kind === 'leaderboard' ? kind : 'reveal', after: x.after || null, limit: x.limit });
    }],
  ], { log, headers: { 'Access-Control-Allow-Origin': '*', 'Referrer-Policy': 'no-referrer' } });
}

module.exports = { dashboardRoutes, kioskRoutes };
