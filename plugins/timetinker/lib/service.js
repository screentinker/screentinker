'use strict';

/*
 * TimeTinker business logic over its own database handle. Framework-free: callers pass the
 * workspace id (always the one core resolved, never one a request named), an actor label for the
 * audit log, and plain input objects. Every read and write is scoped by workspace_id in SQL, and an
 * id from another workspace answers exactly like an id that does not exist (404).
 */

const crypto = require('crypto');
const M = require('./model');
const feed = require('./feed');
const tokens = require('./tokens');
const templates = require('./templates');

const { LIMITS, bad, notFound, conflict, forbidden, HttpError } = M;

const DEFAULT_SETTINGS = Object.freeze({
  kind: 'event',
  instructions: '',
  max_chars: LIMITS.entryDefault,
  allow_anonymous: true,
  allow_names: true,
  require_moderation: true,
  allowed_visibilities: ['private', 'public_anonymous', 'public_attributed', 'event_display'],
  default_visibility: 'private',
  voting_enabled: false,
  per_participant: LIMITS.perParticipantDefault,
  retention_days: null,
  show_counts: true,
});

function createService({ db, secret, now = () => Date.now(), log = () => {} }) {
  const codes = tokens.createCodes(secret);
  const tx = (fn) => db.transaction(fn)();
  let auditInserts = 0;

  /* ---------------------------------------------------------------- audit */

  // The audit log never holds message text: only who did what to which id.
  function audit(ws, actor, action, targetType = '', targetId = '', detail = '') {
    db.prepare('INSERT INTO audit_log (workspace_id, actor, action, target_type, target_id, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(ws, String(actor || 'system').slice(0, 80), action, targetType, targetId, String(detail || '').slice(0, 300), now());
    if (++auditInserts % 500 === 0) {
      db.prepare(`DELETE FROM audit_log WHERE workspace_id = ? AND seq <= (
        SELECT seq FROM audit_log WHERE workspace_id = ? ORDER BY seq DESC LIMIT 1 OFFSET ?)`).run(ws, ws, LIMITS.auditKeep);
    }
  }
  function listAudit(ws, { limit = 100, before = null } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 100, 1), LIMITS.listMax);
    const rows = before
      ? db.prepare('SELECT * FROM audit_log WHERE workspace_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?').all(ws, Number(before), lim)
      : db.prepare('SELECT * FROM audit_log WHERE workspace_id = ? ORDER BY seq DESC LIMIT ?').all(ws, lim);
    return rows.map((r) => ({ seq: r.seq, actor: r.actor, action: r.action, target_type: r.target_type, target_id: r.target_id, detail: r.detail, at: r.at }));
  }

  /* ---------------------------------------------------------------- campaigns */

  function hydrate(c) {
    if (!c) return c;
    c.brandingObj = M.parseJson(c.branding, {});
    c.settingsObj = { ...DEFAULT_SETTINGS, ...M.parseJson(c.settings, {}) };
    return c;
  }
  function campaignRow(ws, id) {
    const c = db.prepare('SELECT * FROM campaigns WHERE id = ? AND workspace_id = ?').get(M.cleanId(id, 'Campaign'), ws);
    if (!c) throw notFound('Campaign');
    return hydrate(c);
  }
  function campaignById(id) {
    return hydrate(db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id) || null);
  }

  function cleanBranding(input, base) {
    const b = { ...(base || {}) };
    if (!input || typeof input !== 'object') return b;
    if (input.theme !== undefined) b.theme = M.cleanEnum(input.theme, ['classic', 'terminal', 'festive', 'gold', 'romance', 'warm'], 'theme');
    if (input.accent !== undefined) b.accent = M.cleanColor(input.accent, b.accent);
    if (input.background !== undefined) b.background = M.cleanColor(input.background, b.background);
    if (input.text !== undefined) b.text = M.cleanColor(input.text, b.text);
    if (input.logo_text !== undefined) b.logo_text = M.cleanText(input.logo_text, 40, 'logo text', { required: false });
    return b;
  }

  function cleanSettings(input, base) {
    const s = { ...DEFAULT_SETTINGS, ...(base || {}) };
    if (!input || typeof input !== 'object') return s;
    if (input.kind !== undefined) s.kind = M.cleanEnum(input.kind, ['event', 'group'], 'kind');
    if (input.instructions !== undefined) s.instructions = M.cleanText(input.instructions, 1000, 'instructions', { required: false, multiline: true });
    if (input.max_chars !== undefined) s.max_chars = M.cleanInt(input.max_chars, 20, LIMITS.entryMax, 'character limit');
    for (const k of ['allow_anonymous', 'allow_names', 'require_moderation', 'voting_enabled', 'show_counts']) {
      if (input[k] !== undefined) s[k] = M.cleanBool(input[k]);
    }
    if (input.allowed_visibilities !== undefined) {
      if (!Array.isArray(input.allowed_visibilities)) throw bad('allowed visibilities must be a list');
      const v = [...new Set(input.allowed_visibilities.map((x) => M.cleanEnum(x, M.VISIBILITIES, 'visibility')))];
      if (!v.includes('private')) v.unshift('private');   // keeping it private is always allowed
      s.allowed_visibilities = v;
    }
    if (input.default_visibility !== undefined) s.default_visibility = M.cleanEnum(input.default_visibility, M.VISIBILITIES, 'default visibility');
    if (!s.allowed_visibilities.includes(s.default_visibility)) s.default_visibility = 'private';
    if (input.per_participant !== undefined) s.per_participant = M.cleanInt(input.per_participant, 1, LIMITS.perParticipantMax, 'entries per participant');
    if (input.retention_days !== undefined) {
      s.retention_days = input.retention_days === null || input.retention_days === '' ? null
        : M.cleanInt(input.retention_days, 1, LIMITS.retentionMaxDays, 'retention days');
    }
    // A public moderation opt-out must be explicit; it is audited by the caller.
    return s;
  }

  function cleanBaseUrl(v) {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v !== 'string' || v.length > 200) throw bad('submission address is not valid');
    let u;
    try { u = new URL(v); } catch { throw bad('submission address must be a full http(s) address'); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw bad('submission address must be http or https');
    if (u.username || u.password) throw bad('submission address must not carry a login');
    return u.origin;
  }

  function checkTimes(t) {
    if (t.opens_at != null && t.closes_at != null && t.closes_at <= t.opens_at) throw bad('the submission deadline must be after the opening time');
    if (t.closes_at != null && t.reveal_at != null && t.reveal_at < t.closes_at) throw bad('the reveal must be at or after the submission deadline');
    if (t.reveal_at != null && t.expires_at != null && t.expires_at <= t.reveal_at) throw bad('expiry must be after the reveal');
  }

  function publicCampaignSummary(c, counts) {
    return {
      id: c.id, name: c.name, description: c.description, template: c.template, status: c.status,
      timezone: c.timezone, opens_at: c.opens_at, closes_at: c.closes_at, reveal_at: c.reveal_at,
      expires_at: c.expires_at, sealed_at: c.sealed_at, revealed_at: c.revealed_at, archived_at: c.archived_at,
      branding: c.brandingObj, settings: c.settingsObj, base_url: c.base_url, demo: !!c.demo,
      created_at: c.created_at, updated_at: c.updated_at, counts: counts || undefined,
    };
  }

  function campaignCounts(id) {
    const r = db.prepare(`SELECT COUNT(*) AS total,
      SUM(moderation = 'pending' AND visibility != 'private') AS pending,
      SUM(moderation = 'approved' AND visibility != 'private') AS approved,
      SUM(visibility = 'private') AS private
      FROM submissions WHERE campaign_id = ?`).get(id);
    const q = db.prepare('SELECT COUNT(*) AS n FROM questions WHERE campaign_id = ?').get(id);
    return { total: r.total || 0, pending: r.pending || 0, approved: r.approved || 0, private: r.private || 0, questions: q.n };
  }

  function listCampaigns(ws, { status = null, limit = 100, offset = 0 } = {}) {
    const lim = Math.min(Math.max(Number(limit) || 100, 1), LIMITS.listMax);
    const off = Math.max(Number(offset) || 0, 0);
    const rows = status
      ? db.prepare('SELECT * FROM campaigns WHERE workspace_id = ? AND status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?').all(ws, M.cleanEnum(status, M.CAMPAIGN_STATUSES, 'status'), lim, off)
      : db.prepare('SELECT * FROM campaigns WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?').all(ws, lim, off);
    return rows.map((c) => publicCampaignSummary(hydrate(c), campaignCounts(c.id)));
  }

  function getCampaign(ws, id) {
    const c = campaignRow(ws, id);
    return publicCampaignSummary(c, campaignCounts(c.id));
  }

  function createCampaign(ws, actor, input = {}) {
    const n = db.prepare('SELECT COUNT(*) AS n FROM campaigns WHERE workspace_id = ?').get(ws).n;
    if (n >= LIMITS.campaignsPerWorkspace) throw bad(`At most ${LIMITS.campaignsPerWorkspace} campaigns per workspace`);
    const tplId = input.template ? String(input.template) : 'blank';
    const tpl = templates.get(tplId);
    if (!tpl) throw bad('unknown template');
    const t = now();
    const id = M.newId();
    const timezone = M.cleanTimezone(input.timezone !== undefined ? input.timezone : (tpl.timezone || 'UTC'));
    const defaultName = templates.campaignName(tpl, t, timezone);
    const name = M.cleanText(input.name !== undefined ? input.name : defaultName, LIMITS.name, 'name');
    const description = M.cleanText(input.description !== undefined ? input.description : tpl.description, LIMITS.description, 'description', { required: false, multiline: true });
    const times = {
      opens_at: M.cleanTime(input.opens_at, 'opening time'),
      closes_at: M.cleanTime(input.closes_at, 'submission deadline'),
      reveal_at: input.reveal_at !== undefined ? M.cleanTime(input.reveal_at, 'reveal time') : templates.suggestedReveal(tpl, t, timezone),
      expires_at: M.cleanTime(input.expires_at, 'expiry'),
    };
    checkTimes(times);
    if (times.reveal_at != null && times.reveal_at <= t && !input._demo) throw bad('the reveal must be in the future');
    const branding = cleanBranding(input.branding, tpl.branding);
    const settings = cleanSettings(input.settings, { instructions: tpl.instructions });
    const baseUrl = cleanBaseUrl(input.base_url);
    tx(() => {
      db.prepare(`INSERT INTO campaigns (id, workspace_id, name, description, template, status, timezone, opens_at, closes_at, reveal_at, expires_at,
        branding, settings, base_url, demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, ws, name, description, tplId, timezone, times.opens_at, times.closes_at, times.reveal_at, times.expires_at,
          JSON.stringify(branding), JSON.stringify(settings), baseUrl, input._demo ? 1 : 0, t, t);
      const qs = Array.isArray(input.questions) ? input.questions : tpl.questions;
      qs.slice(0, LIMITS.questionsPerCampaign).forEach((q, i) => insertQuestion(ws, id, q, i));
      audit(ws, actor, input._demo ? 'campaign.demo_created' : 'campaign.created', 'campaign', id, `template=${tplId}`);
    });
    return getCampaign(ws, id);
  }

  function updateCampaign(ws, actor, id, input = {}) {
    const c = campaignRow(ws, id);
    const t = now();
    if (c.status === 'archived') throw conflict('An archived campaign cannot be changed', 'archived');
    const next = {
      name: input.name !== undefined ? M.cleanText(input.name, LIMITS.name, 'name') : c.name,
      description: input.description !== undefined ? M.cleanText(input.description, LIMITS.description, 'description', { required: false, multiline: true }) : c.description,
      timezone: input.timezone !== undefined ? M.cleanTimezone(input.timezone) : c.timezone,
      opens_at: input.opens_at !== undefined ? M.cleanTime(input.opens_at, 'opening time') : c.opens_at,
      closes_at: input.closes_at !== undefined ? M.cleanTime(input.closes_at, 'submission deadline') : c.closes_at,
      reveal_at: input.reveal_at !== undefined ? M.cleanTime(input.reveal_at, 'reveal time') : c.reveal_at,
      expires_at: input.expires_at !== undefined ? M.cleanTime(input.expires_at, 'expiry') : c.expires_at,
    };
    const sealedOrLater = ['sealed', 'scheduled', 'revealed'].includes(c.status);
    if (sealedOrLater && (next.opens_at !== c.opens_at || next.closes_at !== c.closes_at)) {
      throw conflict('The submission window of a sealed campaign cannot change', 'sealed');
    }
    if (c.status === 'revealed' && next.reveal_at !== c.reveal_at) throw conflict('A revealed campaign keeps its reveal time', 'revealed');
    // Never early: a reveal time can only be set in the future. Moving it earlier, to a time that has
    // not come yet, is allowed and audited; "reveal now" is not a thing.
    if (next.reveal_at !== c.reveal_at && next.reveal_at != null && next.reveal_at <= t) throw bad('the reveal must be in the future');
    if (c.status === 'scheduled' && next.reveal_at == null) throw bad('a scheduled campaign needs a reveal time');
    checkTimes(next);
    const branding = input.branding !== undefined ? cleanBranding(input.branding, c.brandingObj) : c.brandingObj;
    const settings = input.settings !== undefined ? cleanSettings(input.settings, c.settingsObj) : c.settingsObj;
    if (sealedOrLater && input.settings && (input.settings.allowed_visibilities !== undefined || input.settings.max_chars !== undefined)) {
      throw conflict('What participants could choose cannot change after sealing', 'sealed');
    }
    const baseUrl = input.base_url !== undefined ? cleanBaseUrl(input.base_url) : c.base_url;
    tx(() => {
      const r = db.prepare(`UPDATE campaigns SET name = ?, description = ?, timezone = ?, opens_at = ?, closes_at = ?, reveal_at = ?, expires_at = ?,
        branding = ?, settings = ?, base_url = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND status = ?`)
        .run(next.name, next.description, next.timezone, next.opens_at, next.closes_at, next.reveal_at, next.expires_at,
          JSON.stringify(branding), JSON.stringify(settings), baseUrl, t, c.id, ws, c.status);
      if (!r.changes) throw conflict('The campaign changed meanwhile; reload and try again', 'stale');
      const changed = [];
      if (next.reveal_at !== c.reveal_at) changed.push('reveal_at');
      if (settings.require_moderation !== c.settingsObj.require_moderation) changed.push(`require_moderation=${settings.require_moderation}`);
      audit(ws, actor, 'campaign.updated', 'campaign', c.id, changed.join(','));
    });
    return getCampaign(ws, c.id);
  }

  function deleteCampaign(ws, actor, id) {
    const c = campaignRow(ws, id);
    tx(() => {
      purgeCampaign(c.id);
      audit(ws, actor, 'campaign.deleted', 'campaign', c.id, c.demo ? 'demo' : '');
    });
    return { deleted: true };
  }

  function purgeCampaign(id) {
    // Artifact links and predictions that point at its submissions go with it (FK cascades cover
    // questions, participants, submissions, moderation actions, predictions, outcomes and votes).
    db.prepare("DELETE FROM artifact_links WHERE campaign_id = ?").run(id);
    db.prepare("DELETE FROM reveal_events WHERE target_type = 'campaign' AND target_id = ?").run(id);
    db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
  }

  /*
   * Erase one entry for good (an author's removal request). Admin only, audited without its text.
   * Its prediction, the votes and outcome on it, coin links and moderation history go with it, and
   * the participant record (which holds a display name) when nothing else of theirs remains. Copies
   * already downloaded or imported elsewhere are outside this database: see docs/PRIVACY.md.
   */
  function deleteSubmission(ws, actor, id) {
    const s = db.prepare('SELECT id, campaign_id, participant_id FROM submissions WHERE id = ? AND workspace_id = ?').get(M.cleanId(id, 'Entry'), ws);
    if (!s) throw notFound('Entry');
    tx(() => {
      db.prepare("DELETE FROM predictions WHERE source_type = 'submission' AND source_id = ?").run(s.id);
      db.prepare("DELETE FROM artifact_links WHERE target_type = 'submission' AND target_id = ?").run(s.id);
      db.prepare('DELETE FROM submissions WHERE id = ?').run(s.id);
      if (s.participant_id && !db.prepare('SELECT 1 FROM submissions WHERE participant_id = ? LIMIT 1').get(s.participant_id)) {
        db.prepare('DELETE FROM participants WHERE id = ?').run(s.participant_id);
      }
      audit(ws, actor, 'submission.deleted', 'submission', s.id, '');
    });
    return { deleted: true };
  }

  /*
   * An operator's lifecycle change. Compare-and-set on the current status, so a double click or a
   * race with the scheduler cannot skip a state or apply twice.
   */
  function transitionCampaign(ws, actor, id, to) {
    const c = campaignRow(ws, id);
    const target = M.cleanEnum(to, M.CAMPAIGN_STATUSES, 'status');
    if (target === c.status) return getCampaign(ws, c.id);
    if (!M.canTransition(c.status, target)) throw conflict(`Cannot go from ${c.status} to ${target}`, 'bad_transition');
    const t = now();
    if (target === 'collecting') {
      const q = db.prepare('SELECT COUNT(*) AS n FROM questions WHERE campaign_id = ? AND active = 1').get(c.id).n;
      if (!q) throw bad('Add at least one active question before opening');
      if (M.collectionEnded(c, t)) throw bad('The submission deadline has passed; move it first');
    }
    if (target === 'scheduled' && c.reveal_at == null) throw bad('Set a reveal time before scheduling');
    if (target === 'scheduled' && c.reveal_at <= t) throw bad('The reveal time has passed; set a new one');
    if (target === 'revealed') {
      if (c.reveal_at == null || t < c.reveal_at) throw conflict('Not before the reveal time', 'too_early');
    }
    tx(() => {
      const sets = ['status = ?', 'updated_at = ?'];
      const args = [target, t];
      if ((target === 'sealed' || target === 'scheduled') && c.sealed_at == null) { sets.push('sealed_at = ?'); args.push(t); }
      if (target === 'collecting') { sets.push('sealed_at = NULL'); }
      if (target === 'revealed') { sets.push('revealed_at = ?'); args.push(t); }
      if (target === 'archived') { sets.push('archived_at = ?'); args.push(t); }
      const r = db.prepare(`UPDATE campaigns SET ${sets.join(', ')} WHERE id = ? AND workspace_id = ? AND status = ?`).run(...args, c.id, ws, c.status);
      if (!r.changes) throw conflict('The campaign changed meanwhile; reload and try again', 'stale');
      if (target === 'revealed') recordReveal(ws, 'campaign', c.id, 'reveal', c.reveal_at, t);
      audit(ws, actor, `campaign.${target}`, 'campaign', c.id, `from=${c.status}`);
    });
    return getCampaign(ws, c.id);
  }

  function recordReveal(ws, targetType, targetId, action, scheduledFor, executedAt) {
    const id = M.newId();
    const r = db.prepare(`INSERT INTO reveal_events (id, workspace_id, target_type, target_id, action, scheduled_for, executed_at, late_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(target_type, target_id, action, scheduled_for) DO NOTHING`)
      .run(id, ws, targetType, targetId, action, scheduledFor || executedAt, executedAt, Math.max(0, executedAt - (scheduledFor || executedAt)));
    return r.changes ? id : null;
  }

  function rotateCodes(ws, actor, id) {
    const c = campaignRow(ws, id);
    db.prepare('UPDATE campaigns SET rotation = rotation + 1, updated_at = ? WHERE id = ? AND workspace_id = ?').run(now(), c.id, ws);
    audit(ws, actor, 'campaign.codes_rotated', 'campaign', c.id);
    return campaignCodes(ws, c.id);
  }

  function campaignCodes(ws, id, { origin = '' } = {}) {
    const c = campaignRow(ws, id);
    const submit = codes.make('submit', c.id, c.rotation);
    const display = codes.make('display', c.id, c.rotation);
    const base = c.base_url || origin || '';
    return {
      submit_code: submit,
      display_code: display,
      submit_url: base ? `${base}/plugins/timetinker/submit.html#c=${submit}` : '',
      vote_url: base ? `${base}/plugins/timetinker/vote.html#c=${submit}` : '',
      base_url: base,
    };
  }

  /* A code from a phone or a screen -> its campaign, or null (bad shape, bad MAC, rotated, wrong purpose). */
  function campaignForCode(code, purpose) {
    const parsed = codes.parse(code);
    if (!parsed || parsed.purpose !== purpose) return null;
    const c = campaignById(parsed.campaignId);
    if (!c) return null;
    return codes.verify(parsed, c.rotation) ? c : null;
  }

  /* ---------------------------------------------------------------- questions */

  function insertQuestion(ws, campaignId, q, position) {
    const text = M.cleanText(q && q.text, LIMITS.question, 'question');
    const kind = M.cleanEnum(q && q.kind, M.ENTRY_KINDS, 'question kind', 'message');
    const id = M.newId();
    db.prepare('INSERT INTO questions (id, campaign_id, workspace_id, text, kind, position, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .run(id, campaignId, ws, text, kind, position, now());
    return id;
  }
  function listQuestions(ws, campaignId) {
    const c = campaignRow(ws, campaignId);
    return db.prepare('SELECT id, text, kind, position, active FROM questions WHERE campaign_id = ? ORDER BY position, created_at').all(c.id)
      .map((q) => ({ ...q, active: !!q.active }));
  }
  function questionEditable(c) {
    if (['sealed', 'scheduled', 'revealed', 'archived'].includes(c.status)) throw conflict('Questions cannot change after sealing', 'sealed');
  }
  function addQuestion(ws, actor, campaignId, input) {
    const c = campaignRow(ws, campaignId);
    questionEditable(c);
    const n = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS p FROM questions WHERE campaign_id = ?').get(c.id);
    if (n.n >= LIMITS.questionsPerCampaign) throw bad(`At most ${LIMITS.questionsPerCampaign} questions`);
    const id = insertQuestion(ws, c.id, input, n.p + 1);
    audit(ws, actor, 'question.added', 'question', id);
    return listQuestions(ws, c.id);
  }
  function questionRow(ws, id) {
    const q = db.prepare('SELECT * FROM questions WHERE id = ? AND workspace_id = ?').get(M.cleanId(id, 'Question'), ws);
    if (!q) throw notFound('Question');
    return q;
  }
  function updateQuestion(ws, actor, id, input = {}) {
    const q = questionRow(ws, id);
    const c = campaignRow(ws, q.campaign_id);
    const used = db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE question_id = ?').get(q.id).n;
    const text = input.text !== undefined ? M.cleanText(input.text, LIMITS.question, 'question') : q.text;
    if (text !== q.text) {
      questionEditable(c);
      // Answers keep the wording they answered (submissions.question_text), so editing is safe.
    }
    const kind = input.kind !== undefined ? M.cleanEnum(input.kind, M.ENTRY_KINDS, 'question kind') : q.kind;
    if (kind !== q.kind && used) throw conflict('A question with answers keeps its kind', 'in_use');
    const active = input.active !== undefined ? (M.cleanBool(input.active) ? 1 : 0) : q.active;
    const position = input.position !== undefined ? M.cleanInt(input.position, 0, 1000, 'position') : q.position;
    db.prepare('UPDATE questions SET text = ?, kind = ?, active = ?, position = ? WHERE id = ?').run(text, kind, active, position, q.id);
    audit(ws, actor, 'question.updated', 'question', q.id);
    return listQuestions(ws, c.id);
  }
  function deleteQuestion(ws, actor, id) {
    const q = questionRow(ws, id);
    const c = campaignRow(ws, q.campaign_id);
    questionEditable(c);
    const used = db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE question_id = ?').get(q.id).n;
    if (used) throw conflict('This question has answers; turn it off instead', 'in_use');
    db.prepare('DELETE FROM questions WHERE id = ?').run(q.id);
    audit(ws, actor, 'question.deleted', 'question', q.id);
    return listQuestions(ws, c.id);
  }

  /* ---------------------------------------------------------------- participant view (kiosk door) */

  function participantCampaign(c) {
    const t = now();
    const s = c.settingsObj;
    const blocker = M.submissionBlocker(c, t);
    return {
      ...feed.publicCampaign(c, t),
      challenge_coins: c.template !== 'christmas',
      instructions: s.instructions,
      max_chars: s.max_chars,
      allow_anonymous: s.allow_anonymous,
      allow_names: s.allow_names,
      allowed_visibilities: s.allowed_visibilities,
      default_visibility: s.default_visibility,
      require_moderation: s.require_moderation,
      voting_enabled: s.voting_enabled,
      accepting: !blocker,
      blocker,
      server_now: t,
      questions: db.prepare('SELECT id, text, kind FROM questions WHERE campaign_id = ? AND active = 1 ORDER BY position, created_at').all(c.id),
    };
  }

  function receiptFor(submissionId) {
    // Derived, so a retried request gets the same receipt back without the plaintext being stored.
    const mac = crypto.createHmac('sha256', secret).update(`receipt|${submissionId}`).digest();
    const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    const parts = [];
    for (let g = 0; g < 6; g++) {
      let s = '';
      for (let i = 0; i < 4; i++) s += ALPHABET[mac[g * 4 + i] & 31];
      parts.push(s);
    }
    return `TT-${parts.join('-')}`;
  }

  /*
   * A participant's submission, from the fenced kiosk door. `key` is the browser's own random key
   * (kept as a keyed hash); `requestId` makes a retried POST return the same receipt instead of a
   * second entry; the same text from the same participant is refused as a duplicate.
   */
  function submit(c, key, input = {}) {
    const t = now();
    if (!tokens.PARTICIPANT_KEY_RE.test(String(key || ''))) throw bad('This page needs to be reloaded', 'no_participant');
    const blocker = M.submissionBlocker(c, t);
    if (blocker) throw conflict(blocker === 'not_open' ? 'Submissions have not opened yet' : 'Submissions are closed', blocker);
    const s = c.settingsObj;
    const qid = M.cleanId(input.question_id, 'Question');
    const q = db.prepare('SELECT * FROM questions WHERE id = ? AND campaign_id = ? AND active = 1').get(qid, c.id);
    if (!q) throw notFound('Question');
    const text = M.cleanText(input.text, s.max_chars, 'your answer', { multiline: true });
    const visibility = M.cleanEnum(input.visibility, M.VISIBILITIES, 'visibility', s.default_visibility);
    if (!s.allowed_visibilities.includes(visibility)) throw bad('That visibility is not offered for this campaign');
    const consent = M.cleanBool(input.consent_public);
    if (visibility !== 'private' && !consent) throw bad('Tick the box to agree to public display, or keep it private', 'consent_required');
    // Reuse beyond this event is a separate, optional consent, and only for the public visibilities.
    const reuse = input.consent_reuse === undefined || input.consent_reuse === null ? false : M.cleanBool(input.consent_reuse);
    if (reuse && !(consent && M.PORTABLE_VISIBILITIES.includes(visibility))) {
      throw bad(visibility === 'event_display' ? 'Event-only entries stay at this event and cannot be kept for future memories'
        : 'Only entries shown publicly can be kept for future memories', 'reuse_not_allowed');
    }
    let displayName = '';
    if (s.allow_names) displayName = M.cleanText(input.display_name, LIMITS.displayName, 'display name', { required: false });
    if (!s.allow_anonymous && !displayName) throw bad('This campaign asks for a name or handle', 'name_required');
    if (visibility === 'public_attributed' && !displayName) throw bad('Add a name or handle to be credited, or pick anonymous', 'name_required');
    const requestId = input.request_id === undefined || input.request_id === null || input.request_id === '' ? null
      : (typeof input.request_id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(input.request_id) ? input.request_id : (() => { throw bad('request id is not valid'); })());
    const keyHash = tokens.hashParticipantKey(secret, c.id, key);
    const dedupe = M.dedupeKey(`${qid}|${text}`);
    let artifact = null;
    if (input.artifact && (input.artifact.serial || input.artifact.claim_code)) artifact = claimArtifact(c.workspace_id, input.artifact);

    return tx(() => {
      let p = db.prepare('SELECT * FROM participants WHERE campaign_id = ? AND key_hash = ?').get(c.id, keyHash);
      if (p && requestId) {
        const prior = db.prepare('SELECT id, created_at FROM submissions WHERE campaign_id = ? AND participant_id = ? AND request_id = ?').get(c.id, p.id, requestId);
        if (prior) return { receipt: receiptFor(prior.id), created_at: prior.created_at, reveal_at: c.reveal_at, replay: true };
      }
      if (p) {
        const dup = db.prepare('SELECT id, created_at FROM submissions WHERE campaign_id = ? AND participant_id = ? AND dedupe_hash = ?').get(c.id, p.id, dedupe);
        if (dup) throw new HttpError(409, 'You already sent this exact answer', 'duplicate');
        if (p.submissions >= s.per_participant) throw new HttpError(429, `You can send at most ${s.per_participant} answers to this campaign`, 'participant_limit');
        if (t - p.last_at < LIMITS.participantMinIntervalMs) throw new HttpError(429, 'Please wait a few seconds before sending another', 'too_fast');
      }
      const total = db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE campaign_id = ?').get(c.id).n;
      if (total >= LIMITS.submissionsPerCampaign) throw new HttpError(429, 'This campaign is full', 'campaign_full');
      if (!p) {
        p = { id: M.newId(), submissions: 0 };
        db.prepare('INSERT INTO participants (id, campaign_id, workspace_id, key_hash, display_name, submissions, created_at, last_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)')
          .run(p.id, c.id, c.workspace_id, keyHash, displayName, t, t);
      }
      const id = M.newId();
      const receipt = receiptFor(id);
      // Public entries wait for a moderator unless the campaign explicitly turned moderation off.
      const moderation = visibility !== 'private' && !s.require_moderation ? 'approved' : 'pending';
      db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_id, question_text, participant_id, kind, text, display_name,
        visibility, consent_public, consent_reuse, moderation, receipt_hash, dedupe_hash, request_id, created_at, moderated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, c.id, c.workspace_id, q.id, q.text, p.id, q.kind, text, displayName, visibility, consent ? 1 : 0, reuse ? 1 : 0, moderation,
          tokens.hashCode(receipt), dedupe, requestId, t, moderation === 'approved' ? t : null);
      db.prepare('UPDATE participants SET submissions = submissions + 1, last_at = ?, display_name = CASE WHEN ? != \'\' THEN ? ELSE display_name END WHERE id = ?')
        .run(t, displayName, displayName, p.id);
      if (q.kind === 'prediction') {
        db.prepare(`INSERT INTO predictions (id, workspace_id, campaign_id, capsule_id, source_type, source_id, original_text, author_label, created_at, expected_at)
          VALUES (?, ?, ?, NULL, 'submission', ?, ?, ?, ?, ?)`).run(M.newId(), c.workspace_id, c.id, id, text, displayName, t, c.reveal_at);
      }
      if (artifact) linkArtifact(c.workspace_id, artifact.id, 'submission', id, c.id);
      audit(c.workspace_id, 'participant', 'submission.received', 'submission', id, `visibility=${visibility}${reuse ? ' reuse=yes' : ''}`);
      return { receipt, created_at: t, reveal_at: c.reveal_at, replay: false, artifact: artifact ? artifact.serial : undefined };
    });
  }

  /* A receipt holder's view of their own entry. The text comes back only after the reveal. */
  function receiptLookup(c, code) {
    const t = now();
    const s = db.prepare('SELECT * FROM submissions WHERE receipt_hash = ? AND campaign_id = ?').get(tokens.hashCode(code), c.id);
    if (!s) throw notFound('Receipt');
    const revealed = M.isRevealed(c, t);
    return {
      campaign: c.name,
      question: s.question_text,
      created_at: s.created_at,
      reveal_at: c.reveal_at,
      revealed,
      visibility: s.visibility,
      kept_for_reuse: Number(s.consent_reuse) === 1,
      shown_publicly: revealed && feed.isDisplayable(s, c, t),
      text: revealed ? s.text : null,
    };
  }

  /* ---------------------------------------------------------------- moderation */

  function submissionView(s, c, canSeePrivate, t) {
    const isPrivate = s.visibility === 'private';
    const sealedText = isPrivate && !(canSeePrivate && M.isRevealed(c, t));
    return {
      id: s.id, campaign_id: s.campaign_id, question_id: s.question_id, question: s.question_text, kind: s.kind,
      text: sealedText ? null : s.text, sealed: sealedText,
      display_name: s.display_name, visibility: s.visibility, consent_public: !!s.consent_public, consent_reuse: Number(s.consent_reuse) === 1,
      moderation: s.moderation, created_at: s.created_at, moderated_at: s.moderated_at,
      displayable: feed.isDisplayable(s, c, t), portable: feed.isPortable(s, c, t),
    };
  }

  /*
   * The moderation list. Private entries are counted but their text stays sealed: a moderator never
   * needs to read what nobody will ever display, and a workspace admin sees it only after the reveal.
   */
  function listSubmissions(ws, campaignId, { moderation = null, visibility = null, q = null, limit = 50, offset = 0 } = {}, { canSeePrivate = false } = {}) {
    const c = campaignRow(ws, campaignId);
    const t = now();
    const where = ['campaign_id = ?'];
    const args = [c.id];
    if (moderation) { where.push('moderation = ?'); args.push(M.cleanEnum(moderation, M.MODERATION, 'moderation')); }
    if (visibility === 'public') where.push("visibility != 'private'");
    else if (visibility) { where.push('visibility = ?'); args.push(M.cleanEnum(visibility, M.VISIBILITIES, 'visibility')); }
    if (q) {
      const needle = M.cleanText(q, 100, 'search', { required: false });
      if (needle) {
        // Search never reaches into sealed private text.
        where.push("visibility != 'private'");
        where.push("(text LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\')");
        const like = `%${needle.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
        args.push(like, like);
      }
    }
    const lim = Math.min(Math.max(Number(limit) || 50, 1), LIMITS.listMax);
    const off = Math.max(Number(offset) || 0, 0);
    // security-ok(sql-dynamic): where[] holds only fixed fragments with ? placeholders; every value is a bound parameter
    const rows = db.prepare(`SELECT * FROM submissions WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, lim, off);
    // security-ok(sql-dynamic): where[] holds only fixed fragments with ? placeholders; every value is a bound parameter
    const total = db.prepare(`SELECT COUNT(*) AS n FROM submissions WHERE ${where.join(' AND ')}`).get(...args).n;
    return { total, items: rows.map((s) => submissionView(s, c, canSeePrivate, t)) };
  }

  function moderate(ws, actor, ids, action, reason = '') {
    const list = M.cleanIdList(ids, 'Submission');
    const act = M.cleanEnum(action, M.MOD_ACTIONS, 'action');
    const why = M.cleanText(reason, LIMITS.reason, 'reason', { required: false });
    const rule = M.MOD_RULES[act];
    const t = now();
    const result = { changed: 0, skipped: 0, not_found: 0 };
    tx(() => {
      for (const id of list) {
        const s = db.prepare('SELECT id, moderation, visibility FROM submissions WHERE id = ? AND workspace_id = ?').get(id, ws);
        if (!s) { result.not_found++; continue; }
        if (s.visibility === 'private' || !rule.from.includes(s.moderation)) { result.skipped++; continue; }
        const to = rule.to || (s.moderation === 'hidden' ? 'approved' : 'pending');
        const r = db.prepare('UPDATE submissions SET moderation = ?, moderated_at = ? WHERE id = ? AND moderation = ?').run(to, t, s.id, s.moderation);
        if (!r.changes) { result.skipped++; continue; }
        db.prepare('INSERT INTO moderation_actions (id, submission_id, workspace_id, action, from_state, to_state, actor, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(M.newId(), s.id, ws, act, s.moderation, to, String(actor).slice(0, 80), why, t);
        result.changed++;
      }
      audit(ws, actor, `moderation.${act}`, 'submission', list.length === 1 ? list[0] : '', `changed=${result.changed} skipped=${result.skipped}`);
    });
    if (result.not_found === list.length) throw notFound('Submission');
    return result;
  }

  function moderationHistory(ws, submissionId) {
    const s = db.prepare('SELECT id FROM submissions WHERE id = ? AND workspace_id = ?').get(M.cleanId(submissionId, 'Submission'), ws);
    if (!s) throw notFound('Submission');
    return db.prepare('SELECT action, from_state, to_state, actor, reason, at FROM moderation_actions WHERE submission_id = ? ORDER BY at, rowid').all(s.id);
  }

  /* ---------------------------------------------------------------- the display feed */

  /*
   * Everything a screen may show for a campaign, right now, one bounded PAGE at a time.
   *
   * Entries only after the reveal, and only through feed.isDisplayable (SQL pre-filter + JS re-check
   * of every row). Pages are keyset-paginated on (created_at, id), so every eligible entry is reached
   * eventually however many there are, two entries with the same timestamp are both reached, and an
   * entry approved or hidden meanwhile simply appears or disappears from the next page fetched. The
   * leaderboard is ranked in SQL over the WHOLE eligible population before its limit.
   *
   * `after` is the cursor a previous page returned ("<created_at>_<id>"); absent = the first page.
   */
  function displayFeed(c, { kind = 'reveal', after = null, limit = LIMITS.feedPage } = {}) {
    const t = now();
    const out = { v: 1, server_now: t, campaign: feed.publicCampaign(c, t), revealed: M.isRevealed(c, t), entries: [], stats: null, then_now: [], leaderboard: [] };
    const s = c.settingsObj;
    out.questions = db.prepare('SELECT text, kind FROM questions WHERE campaign_id = ? AND active = 1 ORDER BY position, created_at').all(c.id);
    if (s.show_counts) {
      const r = db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT participant_id) AS p FROM submissions WHERE campaign_id = ?').get(c.id);
      out.stats = { entries: r.n, participants: r.p };
    }
    out.accepting = !M.submissionBlocker(c, t);
    out.page = { kind, after: null, next: null, total: 0, size: 0 };
    if (!out.revealed) return out;
    const lim = Math.min(Math.max(Number(limit) || LIMITS.feedPage, 1), LIMITS.feedPageMax);
    const cur = parseCursor(after);
    out.page.after = cur ? after : null;
    if (kind === 'then_now') {
      const pg = predictionPage(c, t, cur, lim, { withOutcome: true });
      out.then_now = pg.items;
      Object.assign(out.page, { next: pg.next, total: pg.total, size: pg.items.length });
    } else if (kind === 'leaderboard') {
      out.leaderboard = leaderboardFor(c, t, LIMITS.leaderboardRows);
      out.page.total = out.leaderboard.length;
    } else {
      const pg = entryPage(c, t, cur, lim);
      out.entries = pg.items;
      Object.assign(out.page, { next: pg.next, total: pg.total, size: pg.items.length });
      if (kind === 'all') {
        out.then_now = predictionPage(c, t, null, lim, { withOutcome: true }).items;
        out.leaderboard = leaderboardFor(c, t, LIMITS.leaderboardRows);
      }
    }
    return out;
  }

  const CURSOR_RE = /^(\d{1,15})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
  function parseCursor(v) {
    if (v === undefined || v === null || v === '') return null;
    const m = CURSOR_RE.exec(String(v));
    if (!m) throw bad('cursor is not valid', 'bad_cursor');
    return { at: Number(m[1]), id: m[2] };
  }
  const cursorOf = (at, id) => `${at}_${id}`;

  function entryPage(c, t, cur, lim) {
    const rows = cur
      // security-ok(sql-dynamic): feed.DISPLAYABLE_SQL is a constant fragment; the where/from/cols strings are fixed text; values are bound parameters
      ? db.prepare(`SELECT s.* FROM submissions s WHERE s.campaign_id = ? AND ${feed.DISPLAYABLE_SQL} AND (s.created_at, s.id) > (?, ?) ORDER BY s.created_at, s.id LIMIT ?`).all(c.id, cur.at, cur.id, lim + 1)
      // security-ok(sql-dynamic): feed.DISPLAYABLE_SQL is a constant fragment; the where/from/cols strings are fixed text; values are bound parameters
      : db.prepare(`SELECT s.* FROM submissions s WHERE s.campaign_id = ? AND ${feed.DISPLAYABLE_SQL} ORDER BY s.created_at, s.id LIMIT ?`).all(c.id, lim + 1);
    const more = rows.length > lim;
    const page = rows.slice(0, lim);
    const last = page[page.length - 1];
    // security-ok(sql-dynamic): feed.DISPLAYABLE_SQL is a constant fragment; the where/from/cols strings are fixed text; values are bound parameters
    const total = db.prepare(`SELECT COUNT(*) AS n FROM submissions s WHERE s.campaign_id = ? AND ${feed.DISPLAYABLE_SQL}`).get(c.id).n;
    return { items: page.filter((r) => feed.isDisplayable(r, c, t)).map(feed.publicEntry), next: more && last ? cursorOf(last.created_at, last.id) : null, total };
  }

  /* Predictions whose source entry is displayable (and, for then-and-now, that have an outcome). */
  function predictionPage(c, t, cur, lim, { withOutcome = false } = {}) {
    // security-ok(sql-dynamic): feed.DISPLAYABLE_SQL is a constant fragment; the where/from/cols strings are fixed text; values are bound parameters
    const where = `p.campaign_id = ? AND p.source_type = 'submission' AND ${feed.DISPLAYABLE_SQL}${withOutcome ? ' AND o.actual_text IS NOT NULL' : ''}`;
    const from = `FROM predictions p JOIN submissions s ON s.id = p.source_id LEFT JOIN outcomes o ON o.prediction_id = p.id`;
    const cols = 'p.id AS p_id, p.original_text, p.created_at AS p_created_at, o.actual_text, o.commentary, o.verdict, s.*';
    const rows = cur
      // security-ok(sql-dynamic): cols/from/where are fixed text in this function (plus the constant DISPLAYABLE_SQL); values are bound parameters
      ? db.prepare(`SELECT ${cols} ${from} WHERE ${where} AND (p.created_at, p.id) > (?, ?) ORDER BY p.created_at, p.id LIMIT ?`).all(c.id, cur.at, cur.id, lim + 1)
      // security-ok(sql-dynamic): cols/from/where are fixed text in this function (plus the constant DISPLAYABLE_SQL); values are bound parameters
      : db.prepare(`SELECT ${cols} ${from} WHERE ${where} ORDER BY p.created_at, p.id LIMIT ?`).all(c.id, lim + 1);
    const more = rows.length > lim;
    const page = rows.slice(0, lim);
    const last = page[page.length - 1];
    // security-ok(sql-dynamic): cols/from/where are fixed text in this function (plus the constant DISPLAYABLE_SQL); values are bound parameters
    const total = db.prepare(`SELECT COUNT(*) AS n ${from} WHERE ${where}`).get(c.id).n;
    const shown = page.filter((r) => feed.isDisplayable(r, c, t));
    const tally = voteTallies(shown.map((r) => r.p_id));
    const items = shown.map((r) => {
      const e = feed.publicEntry(r);
      return { id: r.p_id, question: e.question, prediction: r.original_text, by: e.by, predicted_at: r.p_created_at,
        outcome: r.actual_text || null, commentary: r.commentary || '', verdict: r.verdict || null, votes: tally.get(r.p_id) || emptyTally() };
    });
    return { items, next: more && last ? cursorOf(last.p_created_at, last.p_id) : null, total };
  }

  /* Ranked in SQL across every eligible, voted prediction; only then limited. */
  function leaderboardFor(c, t, limit) {
    if (!M.isRevealed(c, t)) return [];
    // security-ok(sql-dynamic): cols/from/where are fixed text in this function (plus the constant DISPLAYABLE_SQL); values are bound parameters
    const rows = db.prepare(`SELECT p.id AS p_id, p.original_text, p.created_at AS p_created_at, s.*,
        SUM(v.category = 'correct') AS v_correct, SUM(v.category = 'incorrect') AS v_incorrect, SUM(v.category = 'partial') AS v_partial,
        SUM(v.category = 'technically') AS v_technically, SUM(v.category = 'too_early') AS v_too_early, COUNT(v.id) AS v_total
      FROM predictions p JOIN submissions s ON s.id = p.source_id JOIN votes v ON v.prediction_id = p.id
      WHERE p.campaign_id = ? AND p.source_type = 'submission' AND ${feed.DISPLAYABLE_SQL}
      GROUP BY p.id
      ORDER BY (SUM(v.category = 'correct') + 0.5 * (SUM(v.category = 'partial') + SUM(v.category = 'technically'))) DESC, COUNT(v.id) DESC, p.created_at, p.id
      LIMIT ?`).all(c.id, limit);
    return rows.filter((r) => feed.isDisplayable(r, c, t)).map((r, n) => {
      const e = feed.publicEntry(r);
      const votes = { correct: r.v_correct, incorrect: r.v_incorrect, partial: r.v_partial, technically: r.v_technically, too_early: r.v_too_early, total: r.v_total };
      return { id: r.p_id, question: e.question, prediction: r.original_text, by: e.by, predicted_at: r.p_created_at, votes, rank: n + 1, score: score(votes) };
    });
  }

  /* ---------------------------------------------------------------- predictions, outcomes, votes */

  function emptyTally() { const o = {}; for (const k of M.VOTE_CATEGORIES) o[k] = 0; o.total = 0; return o; }
  function voteTallies(ids) {
    const m = new Map();
    if (!ids.length) return m;
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const rows = db.prepare(`SELECT prediction_id, category, COUNT(*) AS n FROM votes WHERE prediction_id IN (${chunk.map(() => '?').join(',')}) GROUP BY prediction_id, category`).all(...chunk);
      for (const r of rows) {
        const tl = m.get(r.prediction_id) || emptyTally();
        tl[r.category] = r.n; tl.total += r.n;
        m.set(r.prediction_id, tl);
      }
    }
    return m;
  }
  // "Most right" first: correct counts fully, partially and technically correct count half.
  function score(v) { return v.correct + 0.5 * (v.partial + v.technically); }

  function listPredictions(ws, campaignId, { canSeePrivate = false, limit = 100, offset = 0 } = {}) {
    const c = campaignRow(ws, campaignId);
    const t = now();
    const lim = Math.min(Math.max(Number(limit) || 100, 1), LIMITS.listMax);
    const off = Math.max(Number(offset) || 0, 0);
    const rows = db.prepare(`SELECT p.*, s.visibility, s.moderation, s.consent_public, s.question_text, s.campaign_id AS s_campaign, s.display_name,
      o.actual_text, o.commentary, o.verdict, o.recorded_at
      FROM predictions p JOIN submissions s ON s.id = p.source_id AND p.source_type = 'submission'
      LEFT JOIN outcomes o ON o.prediction_id = p.id WHERE p.campaign_id = ? ORDER BY p.created_at, p.id LIMIT ? OFFSET ?`).all(c.id, lim, off);
    const tally = voteTallies(rows.map((r) => r.id));
    return rows.map((r) => {
      const sealed = r.visibility === 'private' && !(canSeePrivate && M.isRevealed(c, t));
      return {
        id: r.id, question: r.question_text, prediction: sealed ? null : r.original_text, sealed,
        by: r.visibility === 'public_attributed' ? r.display_name : '', visibility: r.visibility, moderation: r.moderation,
        predicted_at: r.created_at, expected_at: r.expected_at,
        outcome: r.actual_text || null, commentary: r.commentary || '', verdict: r.verdict || null, recorded_at: r.recorded_at || null,
        votes: tally.get(r.id) || emptyTally(),
      };
    });
  }
  function countPredictions(ws, campaignId) {
    const c = campaignRow(ws, campaignId);
    return db.prepare("SELECT COUNT(*) AS n FROM predictions WHERE campaign_id = ? AND source_type = 'submission'").get(c.id).n;
  }

  /* The original prediction is never edited; an outcome is recorded next to it, after the reveal. */
  function recordOutcome(ws, actor, predictionId, input = {}) {
    const p = db.prepare('SELECT * FROM predictions WHERE id = ? AND workspace_id = ?').get(M.cleanId(predictionId, 'Prediction'), ws);
    if (!p) throw notFound('Prediction');
    const t = now();
    if (p.campaign_id) {
      const c = campaignRow(ws, p.campaign_id);
      if (!M.isRevealed(c, t)) throw conflict('Outcomes are recorded after the reveal', 'not_revealed');
    } else if (p.capsule_id) {
      const cap = db.prepare('SELECT * FROM capsules WHERE id = ? AND workspace_id = ?').get(p.capsule_id, ws);
      if (!cap || !M.isRevealed(cap, t)) throw conflict('Outcomes are recorded after the reveal', 'not_revealed');
    }
    const actual = M.cleanText(input.actual_text, LIMITS.outcome, 'what actually happened', { multiline: true });
    const commentary = M.cleanText(input.commentary, LIMITS.commentary, 'commentary', { required: false, multiline: true });
    const verdict = input.verdict === undefined || input.verdict === null || input.verdict === '' ? null : M.cleanEnum(input.verdict, M.VOTE_CATEGORIES, 'verdict');
    db.prepare(`INSERT INTO outcomes (id, prediction_id, workspace_id, actual_text, commentary, verdict, recorded_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(prediction_id) DO UPDATE SET actual_text = excluded.actual_text, commentary = excluded.commentary, verdict = excluded.verdict, updated_at = excluded.updated_at`)
      .run(M.newId(), p.id, ws, actual, commentary, verdict, t, t);
    audit(ws, actor, 'outcome.recorded', 'prediction', p.id);
    return { ok: true };
  }

  /*
   * An audience vote from a phone (kiosk door). One per browser key per prediction, changeable.
   * This is a show of hands, not a verified one-person-one-vote: a person with two browsers has two.
   */
  function vote(c, key, predictionId, category) {
    const t = now();
    if (!c.settingsObj.voting_enabled) throw conflict('Voting is not open for this campaign', 'voting_off');
    if (!tokens.PARTICIPANT_KEY_RE.test(String(key || ''))) throw bad('This page needs to be reloaded', 'no_participant');
    const cat = M.cleanEnum(category, M.VOTE_CATEGORIES, 'category');
    const p = db.prepare("SELECT * FROM predictions WHERE id = ? AND campaign_id = ? AND source_type = 'submission'").get(M.cleanId(predictionId, 'Prediction'), c.id);
    if (!p) throw notFound('Prediction');
    const sub = db.prepare('SELECT * FROM submissions WHERE id = ?').get(p.source_id);
    if (!feed.isDisplayable(sub, c, t)) throw notFound('Prediction');
    const voter = crypto.createHmac('sha256', secret).update(`voter|${c.id}|${key}`).digest('hex');
    db.prepare(`INSERT INTO votes (id, prediction_id, workspace_id, category, voter_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(prediction_id, voter_hash) DO UPDATE SET category = excluded.category, created_at = excluded.created_at`)
      .run(M.newId(), p.id, c.workspace_id, cat, voter, t);
    return { ok: true, votes: voteTallies([p.id]).get(p.id) || emptyTally() };
  }

  /* The vote page's list: every displayable prediction of a revealed campaign, a page at a time. */
  function voteCandidates(c, { after = null, limit = LIMITS.feedPage } = {}) {
    const t = now();
    if (!M.isRevealed(c, t)) return { items: [], next: null, total: 0 };
    const lim = Math.min(Math.max(Number(limit) || LIMITS.feedPage, 1), LIMITS.feedPageMax);
    const pg = predictionPage(c, t, parseCursor(after), lim);
    return { items: pg.items.map((x) => ({ id: x.id, question: x.question, prediction: x.prediction, by: x.by, votes: x.votes })), next: pg.next, total: pg.total };
  }

  function leaderboard(ws, campaignId) {
    const c = campaignRow(ws, campaignId);
    return leaderboardFor(c, now(), LIMITS.leaderboardRows);
  }

  /* ---------------------------------------------------------------- capsules (signed-in owners) */

  function capsuleRow(ws, userId, id) {
    const cap = db.prepare('SELECT * FROM capsules WHERE id = ? AND workspace_id = ?').get(M.cleanId(id, 'Capsule'), ws);
    // Someone else's private capsule answers exactly like a missing one.
    if (!cap || cap.owner_user_id !== String(userId)) throw notFound('Capsule');
    return cap;
  }
  function capsuleView(cap, t, entries) {
    const open = cap.status === 'draft' || cap.status === 'collecting';
    const readable = open || M.isRevealed(cap, t);
    const out = {
      id: cap.id, type: cap.type, visibility: cap.visibility, title: cap.title, status: cap.status, timezone: cap.timezone,
      reveal_at: cap.reveal_at, expires_at: cap.expires_at, sealed_at: cap.sealed_at, revealed_at: cap.revealed_at,
      campaign_id: cap.campaign_id, created_at: cap.created_at, updated_at: cap.updated_at, readable, editable: open,
    };
    if (entries) {
      out.entries = readable ? entries.map((e) => ({ id: e.id, kind: e.kind, category: e.category, text: e.text, revision: e.revision, created_at: e.created_at, updated_at: e.updated_at })) : [];
      out.entry_count = entries.length;
    }
    return out;
  }
  function listCapsules(ws, userId) {
    const t = now();
    return db.prepare('SELECT * FROM capsules WHERE workspace_id = ? AND owner_user_id = ? ORDER BY created_at DESC LIMIT ?').all(ws, String(userId), LIMITS.listMax)
      .map((cap) => ({ ...capsuleView(cap, t), entry_count: db.prepare('SELECT COUNT(*) AS n FROM capsule_entries WHERE capsule_id = ?').get(cap.id).n }));
  }
  function getCapsule(ws, userId, id) {
    const cap = capsuleRow(ws, userId, id);
    const entries = db.prepare('SELECT * FROM capsule_entries WHERE capsule_id = ? ORDER BY created_at LIMIT ?').all(cap.id, LIMITS.entriesPerCapsule);
    const view = capsuleView(cap, now(), entries);
    if (view.readable) {
      view.predictions = db.prepare(`SELECT p.id, p.source_id, p.original_text, o.actual_text, o.commentary, o.verdict FROM predictions p
        LEFT JOIN outcomes o ON o.prediction_id = p.id WHERE p.capsule_id = ? ORDER BY p.created_at`).all(cap.id);
    }
    return view;
  }
  function createCapsule(ws, userId, input = {}) {
    if (!userId) throw forbidden('Sign in to keep a capsule');
    const n = db.prepare('SELECT COUNT(*) AS n FROM capsules WHERE workspace_id = ?').get(ws).n;
    if (n >= LIMITS.capsulesPerWorkspace) throw bad('This workspace has too many capsules');
    const type = M.cleanEnum(input.type, ['personal', 'prediction', 'memory'], 'capsule type', 'personal');
    // 1.0: a signed-in capsule is private to its owner. Public sharing goes through campaigns, which
    // have moderation; "selected recipients" needs a membership check the plugin API does not offer.
    const visibility = M.cleanEnum(input.visibility, ['private'], 'visibility', 'private');
    const title = M.cleanText(input.title, LIMITS.capsuleTitle, 'title');
    const timezone = M.cleanTimezone(input.timezone);
    const revealAt = M.cleanTime(input.reveal_at, 'reveal time');
    const t = now();
    if (revealAt != null && revealAt <= t) throw bad('the reveal must be in the future');
    const id = M.newId();
    db.prepare(`INSERT INTO capsules (id, workspace_id, campaign_id, owner_user_id, type, visibility, title, status, timezone, reveal_at, created_at, updated_at)
      VALUES (?, ?, NULL, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`).run(id, ws, String(userId), type, visibility, title, timezone, revealAt, t, t);
    audit(ws, 'owner', 'capsule.created', 'capsule', id, `type=${type}`);
    return getCapsule(ws, userId, id);
  }
  function updateCapsule(ws, userId, id, input = {}) {
    const cap = capsuleRow(ws, userId, id);
    const t = now();
    const open = cap.status === 'draft' || cap.status === 'collecting';
    const title = input.title !== undefined ? M.cleanText(input.title, LIMITS.capsuleTitle, 'title') : cap.title;
    const timezone = input.timezone !== undefined ? M.cleanTimezone(input.timezone) : cap.timezone;
    let revealAt = cap.reveal_at;
    if (input.reveal_at !== undefined) {
      if (!open && cap.status !== 'sealed' && cap.status !== 'scheduled') throw conflict('A revealed capsule keeps its reveal time', 'revealed');
      revealAt = M.cleanTime(input.reveal_at, 'reveal time');
      if (revealAt != null && revealAt <= t) throw bad('the reveal must be in the future');
      if (cap.status === 'scheduled' && revealAt == null) throw bad('a scheduled capsule needs a reveal time');
    }
    db.prepare('UPDATE capsules SET title = ?, timezone = ?, reveal_at = ?, updated_at = ? WHERE id = ?').run(title, timezone, revealAt, t, cap.id);
    audit(ws, 'owner', 'capsule.updated', 'capsule', cap.id);
    return getCapsule(ws, userId, cap.id);
  }
  function deleteCapsule(ws, userId, id) {
    const cap = capsuleRow(ws, userId, id);
    tx(() => {
      db.prepare("DELETE FROM artifact_links WHERE target_type = 'capsule' AND target_id = ?").run(cap.id);
      db.prepare("DELETE FROM reveal_events WHERE target_type = 'capsule' AND target_id = ?").run(cap.id);
      db.prepare('DELETE FROM capsules WHERE id = ?').run(cap.id);
      audit(ws, 'owner', 'capsule.deleted', 'capsule', cap.id);
    });
    return { deleted: true };
  }
  function addEntry(ws, userId, capsuleId, input = {}) {
    const cap = capsuleRow(ws, userId, capsuleId);
    if (cap.status !== 'draft' && cap.status !== 'collecting') throw conflict('This capsule is sealed', 'sealed');
    const n = db.prepare('SELECT COUNT(*) AS n FROM capsule_entries WHERE capsule_id = ?').get(cap.id).n;
    if (n >= LIMITS.entriesPerCapsule) throw bad(`At most ${LIMITS.entriesPerCapsule} entries`);
    const kind = M.cleanEnum(input.kind, M.ENTRY_KINDS, 'entry kind', cap.type === 'prediction' ? 'prediction' : (cap.type === 'memory' ? 'memory' : 'message'));
    const text = M.cleanText(input.text, LIMITS.entryMax, 'entry', { multiline: true });
    const category = M.cleanText(input.category, 60, 'category', { required: false });
    const t = now();
    const id = M.newId();
    tx(() => {
      db.prepare('INSERT INTO capsule_entries (id, capsule_id, workspace_id, kind, category, text, author_label, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(id, cap.id, ws, kind, category, text, 'owner', t, t);
      db.prepare('INSERT INTO entry_revisions (id, entry_id, workspace_id, revision, text, revised_at) VALUES (?, ?, ?, 1, ?, ?)').run(M.newId(), id, ws, text, t);
      db.prepare('UPDATE capsules SET updated_at = ? WHERE id = ?').run(t, cap.id);
    });
    return getCapsule(ws, userId, cap.id);
  }
  function entryOf(ws, userId, entryId) {
    const e = db.prepare('SELECT * FROM capsule_entries WHERE id = ? AND workspace_id = ?').get(M.cleanId(entryId, 'Entry'), ws);
    if (!e) throw notFound('Entry');
    const cap = capsuleRow(ws, userId, e.capsule_id);   // 404 for anyone but the owner
    return { e, cap };
  }
  function updateEntry(ws, userId, entryId, input = {}) {
    const { e, cap } = entryOf(ws, userId, entryId);
    if (cap.status !== 'draft' && cap.status !== 'collecting') throw conflict('This capsule is sealed', 'sealed');
    const text = M.cleanText(input.text, LIMITS.entryMax, 'entry', { multiline: true });
    if (text === e.text) return getCapsule(ws, userId, cap.id);
    if (e.revision >= LIMITS.revisionsPerEntry) throw bad('This entry has been revised too many times; add a new one');
    const t = now();
    tx(() => {
      db.prepare('UPDATE capsule_entries SET text = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(text, t, e.id);
      db.prepare('INSERT INTO entry_revisions (id, entry_id, workspace_id, revision, text, revised_at) VALUES (?, ?, ?, ?, ?, ?)').run(M.newId(), e.id, ws, e.revision + 1, text, t);
    });
    return getCapsule(ws, userId, cap.id);
  }
  function deleteEntry(ws, userId, entryId) {
    const { e, cap } = entryOf(ws, userId, entryId);
    if (cap.status !== 'draft' && cap.status !== 'collecting') throw conflict('This capsule is sealed', 'sealed');
    db.prepare('DELETE FROM capsule_entries WHERE id = ?').run(e.id);
    return getCapsule(ws, userId, cap.id);
  }
  function transitionCapsule(ws, userId, id, to) {
    const cap = capsuleRow(ws, userId, id);
    const target = M.cleanEnum(to, M.CAMPAIGN_STATUSES, 'status');
    if (target === cap.status) return getCapsule(ws, userId, cap.id);
    if (!M.canTransition(cap.status, target)) throw conflict(`Cannot go from ${cap.status} to ${target}`, 'bad_transition');
    const t = now();
    if (target === 'scheduled' && (cap.reveal_at == null || cap.reveal_at <= t)) throw bad('Set a reveal time in the future before scheduling');
    if (target === 'revealed' && (cap.reveal_at == null || t < cap.reveal_at)) throw conflict('Not before the reveal time', 'too_early');
    if ((target === 'sealed' || target === 'scheduled') && !db.prepare('SELECT 1 FROM capsule_entries WHERE capsule_id = ? LIMIT 1').get(cap.id)) {
      throw bad('Write at least one entry before sealing');
    }
    tx(() => {
      const sets = ['status = ?', 'updated_at = ?'];
      const args = [target, t];
      if ((target === 'sealed' || target === 'scheduled') && cap.sealed_at == null) { sets.push('sealed_at = ?'); args.push(t); }
      if (target === 'collecting') sets.push('sealed_at = NULL');
      if (target === 'revealed') { sets.push('revealed_at = ?'); args.push(t); }
      if (target === 'archived') { sets.push('archived_at = ?'); args.push(t); }
      const r = db.prepare(`UPDATE capsules SET ${sets.join(', ')} WHERE id = ? AND status = ?`).run(...args, cap.id, cap.status);
      if (!r.changes) throw conflict('The capsule changed meanwhile; reload and try again', 'stale');
      if (target === 'sealed' || target === 'scheduled') sealCapsulePredictions(ws, cap.id, t);
      if (target === 'revealed') afterCapsuleReveal(ws, cap, cap.reveal_at, t);
      audit(ws, 'owner', `capsule.${target}`, 'capsule', cap.id, `from=${cap.status}`);
    });
    return getCapsule(ws, userId, cap.id);
  }
  // At sealing, each prediction entry is copied into predictions: that copy is the original, kept
  // unchanged whatever happens later.
  function sealCapsulePredictions(ws, capsuleId, t) {
    const rows = db.prepare("SELECT * FROM capsule_entries WHERE capsule_id = ? AND kind = 'prediction'").all(capsuleId);
    const cap = db.prepare('SELECT reveal_at FROM capsules WHERE id = ?').get(capsuleId);
    for (const e of rows) {
      db.prepare(`INSERT INTO predictions (id, workspace_id, campaign_id, capsule_id, source_type, source_id, original_text, author_label, created_at, expected_at)
        VALUES (?, ?, NULL, ?, 'entry', ?, ?, 'owner', ?, ?) ON CONFLICT(source_type, source_id) DO NOTHING`)
        .run(M.newId(), ws, capsuleId, e.id, e.text, e.created_at, cap && cap.reveal_at);
    }
  }
  function afterCapsuleReveal(ws, cap, scheduledFor, t) {
    const eventId = recordReveal(ws, 'capsule', cap.id, 'reveal', scheduledFor, t);
    if (eventId) {
      db.prepare(`INSERT INTO delivery_queue (id, workspace_id, event_id, channel, recipient, target_type, target_id, state, created_at)
        VALUES (?, ?, ?, 'dashboard', ?, 'capsule', ?, 'pending', ?) ON CONFLICT(event_id, channel, recipient) DO NOTHING`)
        .run(M.newId(), ws, eventId, cap.owner_user_id, cap.id, t);
    }
  }

  /* In-app "your capsule opened" notices (the dashboard channel of the delivery queue). */
  function inbox(ws, userId) {
    return db.prepare(`SELECT d.id, d.target_id AS capsule_id, d.created_at, c.title FROM delivery_queue d JOIN capsules c ON c.id = d.target_id
      WHERE d.workspace_id = ? AND d.recipient = ? AND d.channel = 'dashboard' AND d.state = 'pending' ORDER BY d.created_at DESC LIMIT 50`).all(ws, String(userId));
  }
  function ackInbox(ws, userId, id) {
    const r = db.prepare("UPDATE delivery_queue SET state = 'delivered', delivered_at = ?, attempts = attempts + 1 WHERE id = ? AND workspace_id = ? AND recipient = ? AND state = 'pending'")
      .run(now(), M.cleanId(id, 'Notice'), ws, String(userId));
    if (!r.changes) throw notFound('Notice');
    return { ok: true };
  }

  /* ---------------------------------------------------------------- challenge coins */

  const SERIAL_PREFIX_RE = /^[A-Z0-9]{2,8}(-[A-Z0-9]{1,8}){0,2}$/;
  const SERIAL_RE = /^[A-Z0-9]{2,8}(-[A-Z0-9]{1,8}){0,2}-\d{4,6}$/;

  function createArtifactBatch(ws, actor, input = {}) {
    const prefix = String(input.prefix || '').toUpperCase().trim();
    if (!SERIAL_PREFIX_RE.test(prefix)) throw bad('prefix must look like CC27-FN (letters, digits, up to two dashes)');
    const count = M.cleanInt(input.count, 1, LIMITS.artifactsPerBatch, 'count');
    const label = M.cleanText(input.label, 80, 'label', { required: false });
    const total = db.prepare('SELECT COUNT(*) AS n FROM physical_artifacts WHERE workspace_id = ?').get(ws).n;
    if (total + count > LIMITS.artifactsPerWorkspace) throw bad('Too many artifacts in this workspace');
    const batch = `${prefix}@${new Date(now()).toISOString().slice(0, 19)}Z`;
    const t = now();
    const items = [];
    tx(() => {
      const rows = db.prepare("SELECT serial FROM physical_artifacts WHERE workspace_id = ? AND serial LIKE ? ESCAPE '\\'").all(ws, `${prefix.replace(/[\\%_]/g, (m) => '\\' + m)}-%`);
      let max = 0;
      for (const r of rows) { const n = Number(r.serial.slice(prefix.length + 1)); if (Number.isInteger(n) && n > max) max = n; }
      const width = Math.max(4, String(max + count).length);
      if (width > 6) throw bad('serial numbers would run past 999999 for this prefix');
      for (let i = 1; i <= count; i++) {
        const serial = `${prefix}-${String(max + i).padStart(width, '0')}`;
        const claim = tokens.randomCode(5, 'CLAIM');
        db.prepare('INSERT INTO physical_artifacts (id, workspace_id, serial, batch, label, claim_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(M.newId(), ws, serial, batch, label, tokens.hashCode(claim), t);
        items.push({ serial, claim_code: claim });
      }
      audit(ws, actor, 'artifacts.batch_created', 'batch', batch, `count=${count}`);
    });
    // The claim codes are returned this once and never again (only their hashes are kept).
    const csv = ['serial,claim_code', ...items.map((x) => `${x.serial},${x.claim_code}`)].join('\n') + '\n';
    return { batch, items, csv };
  }

  function listArtifacts(ws, { batch = null, q = null, limit = 100, offset = 0 } = {}) {
    const where = ['workspace_id = ?'];
    const args = [ws];
    if (batch) { where.push('batch = ?'); args.push(String(batch).slice(0, 80)); }
    if (q) { where.push("serial LIKE ? ESCAPE '\\'"); args.push(`%${String(q).toUpperCase().slice(0, 40).replace(/[\\%_]/g, (m) => '\\' + m)}%`); }
    const lim = Math.min(Math.max(Number(limit) || 100, 1), LIMITS.listMax);
    // security-ok(sql-dynamic): where[] holds only fixed fragments with ? placeholders; every value is a bound parameter
    const rows = db.prepare(`SELECT a.id, a.serial, a.batch, a.label, a.claimed_at, a.created_at,
      (SELECT COUNT(*) FROM artifact_links l WHERE l.artifact_id = a.id) AS links FROM physical_artifacts a
      WHERE ${where.join(' AND ')} ORDER BY a.serial LIMIT ? OFFSET ?`).all(...args, lim, Math.max(Number(offset) || 0, 0));
    const batches = db.prepare('SELECT batch, label, COUNT(*) AS n, MIN(created_at) AS created_at FROM physical_artifacts WHERE workspace_id = ? GROUP BY batch, label ORDER BY created_at DESC LIMIT 100').all(ws);
    return { items: rows, batches };
  }

  function getArtifact(ws, id) {
    const a = db.prepare('SELECT id, serial, batch, label, claimed_at, created_at FROM physical_artifacts WHERE id = ? AND workspace_id = ?').get(M.cleanId(id, 'Artifact'), ws);
    if (!a) throw notFound('Artifact');
    const t = now();
    a.links = db.prepare(`SELECT l.target_type, l.target_id, l.linked_at, c.name AS campaign FROM artifact_links l
      LEFT JOIN campaigns c ON c.id = l.campaign_id WHERE l.artifact_id = ? ORDER BY l.linked_at LIMIT ?`).all(a.id, LIMITS.listMax)
      .map((l) => {
        if (l.target_type !== 'submission') return l;
        const s = db.prepare('SELECT * FROM submissions WHERE id = ?').get(l.target_id);
        const c = s && campaignById(s.campaign_id);
        // The coin's history shows what anyone could see on a screen, nothing sealed.
        return { ...l, displayable: !!(s && c && feed.isDisplayable(s, c, t)), text: s && c && feed.isDisplayable(s, c, t) ? s.text : null };
      });
    return a;
  }

  /*
   * The claim check. The serial is public (printed on the coin) and proves nothing; the claim code
   * (inside the box, scratch-off, or the like) is the credential.
   */
  function claimArtifact(ws, input) {
    const serial = String(input.serial || '').toUpperCase().trim();
    if (!SERIAL_RE.test(serial)) throw bad('coin serial is not valid', 'bad_serial');
    const a = db.prepare('SELECT * FROM physical_artifacts WHERE workspace_id = ? AND serial = ?').get(ws, serial);
    const given = tokens.hashCode(input.claim_code || '');
    const ok = a && crypto.timingSafeEqual(Buffer.from(a.claim_hash), Buffer.from(given));
    if (!ok) throw new HttpError(403, 'That coin serial and claim code do not match', 'bad_claim');
    return a;
  }
  function linkArtifact(ws, artifactId, targetType, targetId, campaignId) {
    const t = now();
    db.prepare(`INSERT INTO artifact_links (id, artifact_id, workspace_id, target_type, target_id, campaign_id, linked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(artifact_id, target_type, target_id) DO NOTHING`).run(M.newId(), artifactId, ws, targetType, targetId, campaignId, t);
    db.prepare('UPDATE physical_artifacts SET claimed_at = COALESCE(claimed_at, ?) WHERE id = ?').run(t, artifactId);
  }

  /* ---------------------------------------------------------------- overview, analytics, reveals */

  function overview(ws, userId) {
    const byStatus = {};
    for (const s of M.CAMPAIGN_STATUSES) byStatus[s] = 0;
    for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM campaigns WHERE workspace_id = ? GROUP BY status').all(ws)) byStatus[r.status] = r.n;
    const pending = db.prepare("SELECT COUNT(*) AS n FROM submissions WHERE workspace_id = ? AND moderation = 'pending' AND visibility != 'private'").get(ws).n;
    const entries = db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE workspace_id = ?').get(ws).n;
    const capsules = db.prepare('SELECT COUNT(*) AS n FROM capsules WHERE workspace_id = ? AND owner_user_id = ?').get(ws, String(userId || '')).n;
    return { campaigns: byStatus, pending_moderation: pending, entries, my_capsules: capsules, upcoming: upcomingReveals(ws, userId).slice(0, 5), inbox: userId ? inbox(ws, userId) : [] };
  }

  function upcomingReveals(ws, userId) {
    const camp = db.prepare("SELECT id, name, status, reveal_at, demo FROM campaigns WHERE workspace_id = ? AND status IN ('draft','collecting','sealed','scheduled') AND reveal_at IS NOT NULL ORDER BY reveal_at LIMIT 50").all(ws)
      .map((c) => ({ target_type: 'campaign', id: c.id, name: c.name, status: c.status, reveal_at: c.reveal_at, demo: !!c.demo }));
    const caps = userId ? db.prepare("SELECT id, title, status, reveal_at FROM capsules WHERE workspace_id = ? AND owner_user_id = ? AND status IN ('sealed','scheduled') AND reveal_at IS NOT NULL ORDER BY reveal_at LIMIT 50").all(ws, String(userId))
      .map((c) => ({ target_type: 'capsule', id: c.id, name: c.title, status: c.status, reveal_at: c.reveal_at })) : [];
    return [...camp, ...caps].sort((a, b) => a.reveal_at - b.reveal_at);
  }
  function reveals(ws, userId) {
    const past = db.prepare(`SELECT e.target_type, e.target_id, e.action, e.scheduled_for, e.executed_at, e.late_ms,
      COALESCE(c.name, '') AS name FROM reveal_events e LEFT JOIN campaigns c ON c.id = e.target_id AND e.target_type = 'campaign'
      WHERE e.workspace_id = ? AND (e.target_type = 'campaign' OR e.target_id IN (SELECT id FROM capsules WHERE owner_user_id = ?))
      ORDER BY e.executed_at DESC LIMIT 100`).all(ws, String(userId || ''));
    return { upcoming: upcomingReveals(ws, userId), past };
  }

  function analytics(ws, campaignId) {
    const c = campaignRow(ws, campaignId);
    const byModeration = db.prepare("SELECT moderation, COUNT(*) AS n FROM submissions WHERE campaign_id = ? AND visibility != 'private' GROUP BY moderation").all(c.id);
    const byVisibility = db.prepare('SELECT visibility, COUNT(*) AS n FROM submissions WHERE campaign_id = ? GROUP BY visibility').all(c.id);
    const byQuestion = db.prepare('SELECT question_text AS question, COUNT(*) AS n FROM submissions WHERE campaign_id = ? GROUP BY question_text ORDER BY n DESC LIMIT 50').all(c.id);
    const byDay = db.prepare("SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM submissions WHERE campaign_id = ? GROUP BY day ORDER BY day DESC LIMIT 400").all(c.id).reverse();
    const people = db.prepare('SELECT COUNT(*) AS n FROM participants WHERE campaign_id = ?').get(c.id).n;
    const votes = db.prepare('SELECT COUNT(*) AS n FROM votes v JOIN predictions p ON p.id = v.prediction_id WHERE p.campaign_id = ?').get(c.id).n;
    const named = db.prepare("SELECT COUNT(*) AS n FROM submissions WHERE campaign_id = ? AND display_name != ''").get(c.id).n;
    return { campaign: c.name, participants: people, votes, named_entries: named, by_moderation: byModeration, by_visibility: byVisibility, by_question: byQuestion, by_day: byDay };
  }

  /* ---------------------------------------------------------------- demo */

  /*
   * The accelerated demo: a SEPARATE campaign, flagged demo, whose own dates are minutes apart. It
   * uses the real server clock and the real scheduler; nothing about time is faked, and no real
   * campaign is touched. Defaults: collect for 2 minutes, reveal 1 minute after sealing.
   */
  function startDemo(ws, actor, input = {}) {
    const collect = M.cleanInt(input.collect_seconds === undefined ? 120 : input.collect_seconds, 30, 3600, 'collect seconds');
    const gap = M.cleanInt(input.reveal_after_seconds === undefined ? 60 : input.reveal_after_seconds, 15, 3600, 'reveal delay');
    const tplId = input.template === 'cyphercon' ? 'cyphercon' : 'christmas';
    const tpl = templates.get(tplId);
    const t = now();
    const c = createCampaign(ws, actor, {
      template: tplId,
      timezone: input.timezone,
      name: `DEMO: ${tpl.name}`.slice(0, LIMITS.name),
      description: 'A short practice run. This campaign is separate from your real messages.',
      opens_at: t,
      closes_at: t + collect * 1000,
      reveal_at: t + (collect + gap) * 1000,
      settings: { voting_enabled: true, require_moderation: true, default_visibility: 'public_anonymous', instructions: 'Write a practice message. Approved public messages appear at the time shown above.' },
      base_url: input.base_url,
      _demo: true,
    });
    transitionCampaign(ws, actor, c.id, 'collecting');
    return getCampaign(ws, c.id);
  }

  /* ---------------------------------------------------------------- workspace lifecycle */

  const WS_TABLES = ['audit_log', 'delivery_queue', 'reveal_events', 'votes', 'outcomes', 'predictions', 'artifact_links', 'physical_artifacts',
    'entry_revisions', 'capsule_entries', 'capsules', 'moderation_actions', 'submissions', 'participants', 'questions', 'campaigns'];
  function deleteWorkspace(ws) {
    tx(() => {
      for (const tbl of WS_TABLES) db.prepare(`DELETE FROM ${tbl} WHERE workspace_id = ?`).run(String(ws));
      db.prepare('DELETE FROM orphan_watch WHERE workspace_id = ?').run(String(ws));
    });
  }
  function knownWorkspaces() {
    const set = new Set();
    for (const tbl of ['campaigns', 'capsules', 'physical_artifacts', 'audit_log']) {
      for (const r of db.prepare(`SELECT DISTINCT workspace_id AS w FROM ${tbl}`).all()) set.add(r.w);
    }
    return [...set];
  }
  /*
   * Workspaces deleted while the plugin was off. Deletes only after a workspace has been reported
   * missing (a definite false; null means "cannot tell" and keeps the data) for the whole grace
   * period, and NEVER when every workspace TimeTinker knows is missing at once: that is what a
   * plugin-data restore onto the wrong server, or onto a core database restored from an older
   * backup, looks like (finding A2). The workspace.deleted hook still deletes at once.
   */
  const ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
  function sweep(exists, { graceMs = ORPHAN_GRACE_MS } = {}) {
    const t = now();
    const known = knownWorkspaces();
    const verdicts = known.map((ws) => [ws, exists(ws)]);
    const missing = verdicts.filter(([, v]) => v === false).map(([ws]) => ws);
    for (const [ws, v] of verdicts) if (v === true) db.prepare('DELETE FROM orphan_watch WHERE workspace_id = ?').run(ws);
    if (known.length && missing.length === known.length) {
      log(`sweep: all ${known.length} workspace(s) with TimeTinker data are missing from the core database; deleting nothing (restored onto a different server?)`);
      return 0;
    }
    let n = 0;
    for (const ws of missing) {
      const row = db.prepare('SELECT first_missing_at FROM orphan_watch WHERE workspace_id = ?').get(ws);
      if (!row) {
        db.prepare('INSERT INTO orphan_watch (workspace_id, first_missing_at, last_checked_at) VALUES (?, ?, ?)').run(ws, t, t);
        continue;
      }
      db.prepare('UPDATE orphan_watch SET last_checked_at = ? WHERE workspace_id = ?').run(t, ws);
      if (t - row.first_missing_at >= graceMs) {
        deleteWorkspace(ws);
        db.prepare('DELETE FROM orphan_watch WHERE workspace_id = ?').run(ws);
        n++;
      }
    }
    return n;
  }

  return {
    db, codes, now, audit, listAudit, DEFAULT_SETTINGS,
    campaignRow, campaignById, listCampaigns, getCampaign, createCampaign, updateCampaign, deleteCampaign, purgeCampaign,
    transitionCampaign, rotateCodes, campaignCodes, campaignForCode, recordReveal,
    listQuestions, addQuestion, updateQuestion, deleteQuestion,
    participantCampaign, submit, receiptLookup, receiptFor,
    listSubmissions, moderate, moderationHistory, deleteSubmission, displayFeed,
    listPredictions, countPredictions, recordOutcome, vote, leaderboard, voteCandidates,
    listCapsules, getCapsule, createCapsule, updateCapsule, deleteCapsule, addEntry, updateEntry, deleteEntry, transitionCapsule,
    sealCapsulePredictions, afterCapsuleReveal, inbox, ackInbox,
    createArtifactBatch, listArtifacts, getArtifact, claimArtifact, linkArtifact,
    overview, reveals, upcomingReveals, analytics, startDemo,
    deleteWorkspace, sweep, knownWorkspaces, hydrate,
  };
}

module.exports = { createService, DEFAULT_SETTINGS };
