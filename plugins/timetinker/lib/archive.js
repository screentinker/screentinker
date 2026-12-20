'use strict';

/*
 * The TimeTinker archive: a versioned, portable JSON document.
 *
 *   format  "timetinker-archive"
 *   version 1
 *   scope   "backup"   a workspace's campaigns, everything needed to restore them (admin only)
 *           "public"   only PORTABLE entries (feed.isPortable): revealed, approved, a public
 *                      visibility other than event_display, and both the public-display consent and
 *                      the separate reuse consent. Event-only entries never leave the event.
 *           "capsules" one person's own capsules (owner only)
 *
 * A public archive also says what a later importer needs to stay honest without a live connection
 * (there is no cross-plugin API): consent_model (entries carry explicit reuse consent), export_id
 * and exported_at, all_campaigns (false when only chosen campaigns were exported), and per campaign
 * `complete` (every portable entry of the campaign is in the file) and `withdrawn` (ids of entries
 * that had both consents but are not approved now: hidden, rejected or back to pending). An importer
 * may remove its copies of withdrawn ids, and may treat absence as withdrawal only for a campaign
 * marked complete in a file newer than the one it imported from.
 *
 * Every entry keeps what a later reader (a memoir generator, "BookTinker") needs: the original text
 * and time, the author label and whether attribution was allowed, visibility and consent, the
 * question it answered (its category), its prediction and recorded outcome, its revision history,
 * and an (empty, reserved) list of media references.
 *
 * Never exported: the plugin secret, participants' browser-key hashes, individual voters (votes
 * travel as counts), other people's private capsules.
 */

const crypto = require('crypto');
const M = require('./model');
const feed = require('./feed');

const FORMAT = 'timetinker-archive';
const GENERATOR_VERSION = require('../plugin.json').version;
const VERSION = 1;
const MAX_CAMPAIGNS = M.LIMITS.campaignsPerWorkspace;   // every campaign a workspace can hold, never silently fewer
const CONSENT_MODEL = 'explicit-reuse-v1';
const MAX_SUBMISSIONS = 100000;
const MAX_RESTORED_VOTES = 200000;   // per import, all predictions together

function iso(ms) { return ms == null ? null : new Date(ms).toISOString(); }
function ms(v) { return v == null || v === '' ? null : M.cleanTime(v, 'time'); }

function exportCampaigns(svc, ws, { scope = 'backup', campaignIds = null } = {}) {
  const db = svc.db;
  const t = svc.now();
  let rows = db.prepare('SELECT * FROM campaigns WHERE workspace_id = ? ORDER BY created_at LIMIT ?').all(ws, MAX_CAMPAIGNS);
  if (campaignIds) {
    const want = new Set(M.cleanIdList(campaignIds, 'Campaign'));
    rows = rows.filter((c) => want.has(c.id));
  }
  const campaigns = [];
  for (const raw of rows) {
    const c = svc.hydrate(raw);
    const revealed = M.isRevealed(c, t);
    if (scope === 'public' && !revealed) continue;
    const subTotal = db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE campaign_id = ?').get(c.id).n;
    const questions = db.prepare('SELECT id, text, kind, position, active FROM questions WHERE campaign_id = ? ORDER BY position').all(c.id);
    const subs = db.prepare('SELECT * FROM submissions WHERE campaign_id = ? ORDER BY created_at LIMIT ?').all(c.id, MAX_SUBMISSIONS);
    const preds = new Map(db.prepare(`SELECT p.*, o.actual_text, o.commentary, o.verdict, o.recorded_at FROM predictions p LEFT JOIN outcomes o ON o.prediction_id = p.id
      WHERE p.campaign_id = ? AND p.source_type = 'submission'`).all(c.id).map((p) => [p.source_id, p]));
    const voteRows = db.prepare(`SELECT v.prediction_id, v.category, COUNT(*) AS n FROM votes v JOIN predictions p ON p.id = v.prediction_id
      WHERE p.campaign_id = ? GROUP BY v.prediction_id, v.category`).all(c.id);
    const votesBy = new Map();
    for (const v of voteRows) { const o = votesBy.get(v.prediction_id) || {}; o[v.category] = v.n; votesBy.set(v.prediction_id, o); }
    const entries = [];
    for (const s of subs) {
      if (scope === 'public' && !feed.isPortable(s, c, t)) continue;
      const p = preds.get(s.id);
      const e = {
        id: s.id,
        question_id: s.question_id,
        category: s.question_text,
        kind: s.kind,
        original_text: s.text,
        created_at: iso(s.created_at),
        author: {
          display_name: scope === 'public' && s.visibility !== 'public_attributed' ? '' : s.display_name,
          attributed: s.visibility === 'public_attributed',
        },
        visibility: s.visibility,
        consent_public: !!s.consent_public,
        consent_reuse: Number(s.consent_reuse) === 1,
        revisions: [{ revision: 1, text: s.text, at: iso(s.created_at) }],
        media: [],
      };
      if (scope === 'backup') {
        e.moderation = s.moderation;
        e.moderated_at = iso(s.moderated_at);
        e.receipt_hash = s.receipt_hash;
        e.moderation_history = db.prepare('SELECT action, from_state, to_state, actor, reason, at FROM moderation_actions WHERE submission_id = ? ORDER BY at')
          .all(s.id).map((h) => ({ ...h, at: iso(h.at) }));
      }
      if (p) {
        e.prediction = {
          id: p.id, expected_at: iso(p.expected_at),
          outcome: p.actual_text ? { actual_text: p.actual_text, commentary: p.commentary, verdict: p.verdict, recorded_at: iso(p.recorded_at) } : null,
          votes: votesBy.get(p.id) || {},
        };
      }
      entries.push(e);
    }
    const out = {
      id: c.id, name: c.name, description: c.description, template: c.template, timezone: c.timezone,
      opens_at: iso(c.opens_at), closes_at: iso(c.closes_at), reveal_at: iso(c.reveal_at), expires_at: iso(c.expires_at),
      revealed_at: iso(c.revealed_at), branding: c.brandingObj, demo: !!c.demo,
      questions: questions.map((q) => ({ ...q, active: !!q.active })),
      entries,
    };
    if (scope === 'public') {
      out.complete = subs.length === subTotal;
      out.withdrawn = db.prepare(`SELECT id FROM submissions WHERE campaign_id = ? AND consent_public = 1 AND consent_reuse = 1
        AND visibility IN ('public_anonymous','public_attributed') AND moderation != 'approved' ORDER BY created_at, id LIMIT ?`).all(c.id, MAX_SUBMISSIONS).map((r) => r.id);
    }
    if (scope === 'backup') {
      out.status = c.status;
      out.sealed_at = iso(c.sealed_at);
      out.archived_at = iso(c.archived_at);
      out.settings = c.settingsObj;
      out.base_url = c.base_url;
    }
    campaigns.push(out);
  }
  const doc = { format: FORMAT, version: VERSION, scope, exported_at: iso(t), generator: `TimeTinker ${GENERATOR_VERSION}`, campaigns };
  if (scope === 'public') {
    doc.consent_model = CONSENT_MODEL;
    doc.export_id = crypto.randomUUID();
    doc.all_campaigns = !campaignIds;
  }
  if (scope === 'backup') {
    doc.artifacts = db.prepare('SELECT id, serial, batch, label, claim_hash, claimed_at, created_at FROM physical_artifacts WHERE workspace_id = ? ORDER BY serial LIMIT 100000').all(ws)
      .map((a) => ({ ...a, claimed_at: iso(a.claimed_at), created_at: iso(a.created_at),
        links: db.prepare('SELECT target_type, target_id, campaign_id, linked_at FROM artifact_links WHERE artifact_id = ?').all(a.id).map((l) => ({ ...l, linked_at: iso(l.linked_at) })) }));
  }
  return doc;
}

function exportCapsules(svc, ws, userId) {
  const db = svc.db;
  const caps = db.prepare('SELECT * FROM capsules WHERE workspace_id = ? AND owner_user_id = ? ORDER BY created_at').all(ws, String(userId));
  return {
    format: FORMAT, version: VERSION, scope: 'capsules', exported_at: iso(svc.now()), generator: `TimeTinker ${GENERATOR_VERSION}`,
    capsules: caps.map((cap) => ({
      id: cap.id, type: cap.type, visibility: cap.visibility, title: cap.title, status: cap.status, timezone: cap.timezone,
      reveal_at: iso(cap.reveal_at), sealed_at: iso(cap.sealed_at), revealed_at: iso(cap.revealed_at), created_at: iso(cap.created_at),
      entries: db.prepare('SELECT * FROM capsule_entries WHERE capsule_id = ? ORDER BY created_at').all(cap.id).map((e) => {
        const p = db.prepare(`SELECT p.*, o.actual_text, o.commentary, o.verdict, o.recorded_at FROM predictions p LEFT JOIN outcomes o ON o.prediction_id = p.id
          WHERE p.source_type = 'entry' AND p.source_id = ?`).get(e.id);
        return {
          id: e.id, kind: e.kind, category: e.category, original_text: e.text, created_at: iso(e.created_at), updated_at: iso(e.updated_at),
          author: { display_name: 'owner', attributed: false }, visibility: cap.visibility, consent_public: false,
          revisions: db.prepare('SELECT revision, text, revised_at FROM entry_revisions WHERE entry_id = ? ORDER BY revision').all(e.id)
            .map((r) => ({ revision: r.revision, text: r.text, at: iso(r.revised_at) })),
          prediction: p ? { original_text: p.original_text, outcome: p.actual_text ? { actual_text: p.actual_text, commentary: p.commentary, verdict: p.verdict, recorded_at: iso(p.recorded_at) } : null } : null,
          media: [],
        };
      }),
    })),
  };
}

/* ------------------------------------------------------------------ import */

function assertDoc(doc, scopes) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw M.bad('not a TimeTinker archive');
  if (doc.format !== FORMAT) throw M.bad('not a TimeTinker archive (format)');
  if (doc.version !== VERSION) throw M.bad(`unsupported archive version ${doc.version}; this plugin reads version ${VERSION}`);
  if (!scopes.includes(doc.scope)) throw M.bad(`this import takes a ${scopes.join(' or ')} archive, not ${doc.scope}`);
}
const arr = (v, label, max) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw M.bad(`${label} must be a list`);
  if (v.length > max) throw M.bad(`too many ${label}`);
  return v;
};

/*
 * Restore campaigns into THIS workspace, always as new records (new ids), so an archive from one
 * workspace can never touch another's rows. A campaign whose reveal time has not come is restored
 * as sealed or scheduled at most: an import can never reveal anything early.
 */
function importCampaigns(svc, ws, actor, doc) {
  assertDoc(doc, ['backup', 'public']);
  const db = svc.db;
  const t = svc.now();
  const camps = arr(doc.campaigns, 'campaigns', MAX_CAMPAIGNS);
  const summary = { campaigns: 0, entries: 0, artifacts: 0, skipped: 0 };
  const idMap = new Map();
  let votesLeft = MAX_RESTORED_VOTES;
  db.transaction(() => {
    for (const raw of camps) {
      if (!raw || typeof raw !== 'object') throw M.bad('campaign entry is not an object');
      const id = M.newId();
      idMap.set(raw.id, id);
      const name = M.cleanText(raw.name, M.LIMITS.name, 'campaign name');
      const description = M.cleanText(raw.description || '', M.LIMITS.description, 'description', { required: false, multiline: true });
      const timezone = M.cleanTimezone(raw.timezone);
      const times = { opens_at: ms(raw.opens_at), closes_at: ms(raw.closes_at), reveal_at: ms(raw.reveal_at), expires_at: ms(raw.expires_at) };
      let status = raw.status && M.CAMPAIGN_STATUSES.includes(raw.status) ? raw.status : (doc.scope === 'public' ? 'revealed' : 'draft');
      let revealedAt = ms(raw.revealed_at);
      if (status === 'revealed' || status === 'archived') {
        if (times.reveal_at == null || times.reveal_at > t) { status = times.reveal_at != null ? 'scheduled' : 'sealed'; revealedAt = null; }
        else if (revealedAt == null) revealedAt = times.reveal_at;
      }
      if (status === 'collecting') status = 'draft';   // never reopen public collection by importing
      const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
      const branding = raw.branding && typeof raw.branding === 'object' ? raw.branding : {};
      const cleanSettings = { ...svc.DEFAULT_SETTINGS };
      // Re-validate through a throwaway campaign row's rules.
      for (const k of ['allow_anonymous', 'allow_names', 'require_moderation', 'voting_enabled', 'show_counts']) if (k in settings) cleanSettings[k] = M.cleanBool(settings[k]);
      if (settings.max_chars !== undefined) cleanSettings.max_chars = M.cleanInt(settings.max_chars, 20, M.LIMITS.entryMax, 'character limit');
      if (settings.instructions !== undefined) cleanSettings.instructions = M.cleanText(settings.instructions, 1000, 'instructions', { required: false, multiline: true });
      if (Array.isArray(settings.allowed_visibilities)) cleanSettings.allowed_visibilities = [...new Set(['private', ...settings.allowed_visibilities.filter((v) => M.VISIBILITIES.includes(v))])];
      const cleanBrand = {
        theme: ['classic', 'terminal', 'festive', 'gold', 'romance', 'warm'].includes(branding.theme) ? branding.theme : 'classic',
        accent: M.cleanColor(branding.accent, '#4f7cff'), background: M.cleanColor(branding.background, '#0b1220'),
        text: M.cleanColor(branding.text, '#f5f7ff'), logo_text: M.cleanText(branding.logo_text || '', 40, 'logo text', { required: false }),
      };
      db.prepare(`INSERT INTO campaigns (id, workspace_id, name, description, template, status, timezone, opens_at, closes_at, reveal_at, expires_at,
        sealed_at, revealed_at, archived_at, branding, settings, base_url, demo, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`)
        .run(id, ws, name, description, 'imported', status, timezone, times.opens_at, times.closes_at, times.reveal_at, times.expires_at,
          status === 'draft' ? null : (ms(raw.sealed_at) || t), revealedAt, status === 'archived' ? (ms(raw.archived_at) || t) : null,
          JSON.stringify(cleanBrand), JSON.stringify(cleanSettings), raw.demo ? 1 : 0, t, t);
      const qMap = new Map();
      arr(raw.questions, 'questions', M.LIMITS.questionsPerCampaign).forEach((q, i) => {
        const qid = M.newId();
        qMap.set(q && q.id, qid);
        db.prepare('INSERT INTO questions (id, campaign_id, workspace_id, text, kind, position, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(qid, id, ws, M.cleanText(q && q.text, M.LIMITS.question, 'question'), M.ENTRY_KINDS.includes(q && q.kind) ? q.kind : 'message', i, q && q.active === false ? 0 : 1, t);
      });
      for (const e of arr(raw.entries, 'entries', MAX_SUBMISSIONS)) {
        if (!e || typeof e !== 'object') throw M.bad('entry is not an object');
        const sid = M.newId();
        const text = M.cleanText(e.original_text, M.LIMITS.entryMax, 'entry', { multiline: true });
        const visibility = M.VISIBILITIES.includes(e.visibility) ? e.visibility : 'private';
        const consent = e.consent_public === true ? 1 : 0;
        // Reuse consent travels with the entry and is never added by importing.
        const reuse = consent && e.consent_reuse === true && M.PORTABLE_VISIBILITIES.includes(visibility) ? 1 : 0;
        // A public archive's entries were approved to be shown; a backup carries its own state.
        const moderation = doc.scope === 'public' ? 'approved' : (M.MODERATION.includes(e.moderation) ? e.moderation : 'pending');
        const author = e.author && typeof e.author === 'object' ? e.author : {};
        const displayName = M.cleanText(author.display_name || '', M.LIMITS.displayName, 'display name', { required: false });
        let receipt = typeof e.receipt_hash === 'string' && /^[0-9a-f]{64}$/.test(e.receipt_hash) ? e.receipt_hash : null;
        if (!receipt || db.prepare('SELECT 1 FROM submissions WHERE receipt_hash = ?').get(receipt)) receipt = M.sha256(`imported|${sid}|${crypto.randomBytes(16).toString('hex')}`);
        const createdAt = ms(e.created_at) || t;
        db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_id, question_text, participant_id, kind, text, display_name,
          visibility, consent_public, consent_reuse, moderation, receipt_hash, dedupe_hash, request_id, created_at, moderated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
          .run(sid, id, ws, qMap.get(e.question_id) || null, M.cleanText(e.category || '', M.LIMITS.question, 'category', { required: false }),
            M.ENTRY_KINDS.includes(e.kind) ? e.kind : 'message', text, displayName, visibility, consent, reuse, moderation, receipt, M.dedupeKey(text), createdAt,
            moderation === 'pending' ? null : (ms(e.moderated_at) || t));
        idMap.set(e.id, sid);
        if (e.prediction && typeof e.prediction === 'object') {
          const pid = M.newId();
          db.prepare(`INSERT INTO predictions (id, workspace_id, campaign_id, capsule_id, source_type, source_id, original_text, author_label, created_at, expected_at)
            VALUES (?, ?, ?, NULL, 'submission', ?, ?, ?, ?, ?)`).run(pid, ws, id, sid, text, displayName, createdAt, ms(e.prediction.expected_at));
          const o = e.prediction.outcome;
          if (o && typeof o === 'object' && o.actual_text) {
            db.prepare('INSERT INTO outcomes (id, prediction_id, workspace_id, actual_text, commentary, verdict, recorded_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
              .run(M.newId(), pid, ws, M.cleanText(o.actual_text, M.LIMITS.outcome, 'outcome', { multiline: true }),
                M.cleanText(o.commentary || '', M.LIMITS.commentary, 'commentary', { required: false, multiline: true }),
                M.VOTE_CATEGORIES.includes(o.verdict) ? o.verdict : null, ms(o.recorded_at) || t, t);
          }
          const votes = e.prediction.votes && typeof e.prediction.votes === 'object' ? e.prediction.votes : {};
          for (const cat of M.VOTE_CATEGORIES) {
            const n = Math.min(Math.max(Math.floor(Number(votes[cat])) || 0, 0), votesLeft);
            votesLeft -= n;
            for (let i = 0; i < n; i++) {
              db.prepare('INSERT INTO votes (id, prediction_id, workspace_id, category, voter_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
                .run(M.newId(), pid, ws, cat, M.sha256(`restored|${pid}|${cat}|${i}`), t);
            }
          }
        }
        summary.entries++;
      }
      svc.audit(ws, actor, 'campaign.imported', 'campaign', id, `scope=${doc.scope}`);
      summary.campaigns++;
    }
    if (doc.scope === 'backup') {
      for (const a of arr(doc.artifacts, 'artifacts', M.LIMITS.artifactsPerWorkspace)) {
        if (!a || typeof a.serial !== 'string' || !/^[A-Z0-9-]{4,40}$/.test(a.serial) || !/^[0-9a-f]{64}$/.test(String(a.claim_hash))) { summary.skipped++; continue; }
        if (db.prepare('SELECT 1 FROM physical_artifacts WHERE workspace_id = ? AND serial = ?').get(ws, a.serial)) { summary.skipped++; continue; }
        const aid = M.newId();
        db.prepare('INSERT INTO physical_artifacts (id, workspace_id, serial, batch, label, claim_hash, claimed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(aid, ws, a.serial, String(a.batch || '').slice(0, 80), String(a.label || '').slice(0, 80), a.claim_hash, ms(a.claimed_at), ms(a.created_at) || t);
        for (const l of arr(a.links, 'links', 10000)) {
          const target = l && idMap.get(l.target_id);
          if (!target || l.target_type !== 'submission') continue;
          db.prepare('INSERT OR IGNORE INTO artifact_links (id, artifact_id, workspace_id, target_type, target_id, campaign_id, linked_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(M.newId(), aid, ws, 'submission', target, idMap.get(l.campaign_id) || null, ms(l.linked_at) || t);
        }
        summary.artifacts++;
      }
    }
  })();
  return summary;
}

function importCapsules(svc, ws, userId, doc) {
  assertDoc(doc, ['capsules']);
  const db = svc.db;
  const t = svc.now();
  const caps = arr(doc.capsules, 'capsules', 1000);
  let n = 0;
  db.transaction(() => {
    for (const raw of caps) {
      const id = M.newId();
      const revealAt = ms(raw.reveal_at);
      let status = M.CAMPAIGN_STATUSES.includes(raw.status) ? raw.status : 'draft';
      let revealedAt = ms(raw.revealed_at);
      if ((status === 'revealed' || status === 'archived') && (revealAt == null || revealAt > t)) { status = revealAt != null ? 'scheduled' : 'sealed'; revealedAt = null; }
      if ((status === 'revealed' || status === 'archived') && revealedAt == null) revealedAt = revealAt;
      db.prepare(`INSERT INTO capsules (id, workspace_id, campaign_id, owner_user_id, type, visibility, title, status, timezone, reveal_at, sealed_at, revealed_at, created_at, updated_at)
        VALUES (?, ?, NULL, ?, ?, 'private', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, ws, String(userId), ['personal', 'prediction', 'memory'].includes(raw.type) ? raw.type : 'personal',
          M.cleanText(raw.title, M.LIMITS.capsuleTitle, 'title'), status, M.cleanTimezone(raw.timezone), revealAt,
          status === 'draft' || status === 'collecting' ? null : (ms(raw.sealed_at) || t), revealedAt, ms(raw.created_at) || t, t);
      for (const e of arr(raw.entries, 'entries', M.LIMITS.entriesPerCapsule)) {
        const eid = M.newId();
        const text = M.cleanText(e && e.original_text, M.LIMITS.entryMax, 'entry', { multiline: true });
        const revs = arr(e.revisions, 'revisions', M.LIMITS.revisionsPerEntry);
        db.prepare('INSERT INTO capsule_entries (id, capsule_id, workspace_id, kind, category, text, author_label, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(eid, id, ws, M.ENTRY_KINDS.includes(e.kind) ? e.kind : 'message', M.cleanText(e.category || '', 60, 'category', { required: false }), text, 'owner',
            Math.max(1, revs.length), ms(e.created_at) || t, ms(e.updated_at) || t);
        revs.forEach((r, i) => {
          db.prepare('INSERT INTO entry_revisions (id, entry_id, workspace_id, revision, text, revised_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(M.newId(), eid, ws, i + 1, M.cleanText(r && r.text, M.LIMITS.entryMax, 'revision', { multiline: true }), ms(r && r.at) || t);
        });
        if (e.prediction && e.prediction.original_text) {
          const pid = M.newId();
          db.prepare(`INSERT INTO predictions (id, workspace_id, campaign_id, capsule_id, source_type, source_id, original_text, author_label, created_at, expected_at)
            VALUES (?, ?, NULL, ?, 'entry', ?, ?, 'owner', ?, ?)`).run(pid, ws, id, eid, M.cleanText(e.prediction.original_text, M.LIMITS.entryMax, 'prediction', { multiline: true }), ms(e.created_at) || t, revealAt);
          const o = e.prediction.outcome;
          if (o && o.actual_text) {
            db.prepare('INSERT INTO outcomes (id, prediction_id, workspace_id, actual_text, commentary, verdict, recorded_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
              .run(M.newId(), pid, ws, M.cleanText(o.actual_text, M.LIMITS.outcome, 'outcome', { multiline: true }), M.cleanText(o.commentary || '', M.LIMITS.commentary, 'commentary', { required: false, multiline: true }),
                M.VOTE_CATEGORIES.includes(o.verdict) ? o.verdict : null, ms(o.recorded_at) || t, t);
          }
        }
      }
      n++;
    }
    svc.audit(ws, 'owner', 'capsules.imported', 'capsule', '', `count=${caps.length}`);
  })();
  return { capsules: n };
}

module.exports = { FORMAT, VERSION, CONSENT_MODEL, exportCampaigns, exportCapsules, importCampaigns, importCapsules };
