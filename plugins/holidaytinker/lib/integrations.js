'use strict';

/*
 * Optional integrations. HolidayTinker never needs another plugin, and never reads another
 * plugin's storage: the plugin API gives no cross-plugin interface, so each integration goes
 * through something the operator does on purpose.
 *
 *   TimeTinker  An editor exports a PUBLIC archive from TimeTinker (TimeTinker > Export, scope
 *               "public": only revealed, approved, consented entries) and imports the file here.
 *               This file re-checks every entry anyway (format, scope, consent, visibility), keeps
 *               an author's name only when they chose attribution, and stores copies as memories.
 *               Private or sealed TimeTinker entries are never in such a file and are refused if
 *               they appear. See docs/TIMETINKER-INTEGRATION.md for the proposed live interface.
 *
 *   Family apps The dashboard widget's family tile accepts data-source placeholders
 *               ({{ds:family.tonight_dinner}}), which core resolves from the bundled family-apps
 *               data source in the same workspace. Nothing private reaches a guest's phone: the
 *               tile is on screens only, and only the values the operator typed into it.
 */

const crypto = require('crypto');
const M = require('./model');
const A = require('./activities');

/*
 * TimeTinker archive import, with provenance and explicit reconciliation (findings P1 and P2).
 *
 * What HolidayTinker accepts, checked here whatever the file says about itself:
 *   - format timetinker-archive, version 1, scope public, consent_model explicit-reuse-v1 (archives
 *     from before TimeTinker asked authors about reuse are refused as a whole: their entries never
 *     agreed to leave the event);
 *   - per campaign: revealed, with reveal and revealed times not in the future;
 *   - per entry: visibility public_anonymous or public_attributed (never event_display or private),
 *     consent_public === true AND consent_reuse === true, moderation absent or "approved" (a backup
 *     relabelled as public is caught), text present, an id;
 *   - a name only for public_attributed entries whose author chose attribution.
 *
 * Provenance: every imported memory keeps src = { campaign, entry, export_id, exported_at,
 * imported_at, batch, visibility } and the stable key tt:<campaign>:<entry>. A second import of
 * the same entry never duplicates it. Every import is a batch the operator can remove.
 *
 * Revocation without a live API: a file is a copy, so nothing is revoked automatically. The
 * operator runs RECONCILE with a fresh archive. It removes a memory only when the archive states
 * it: the entry id is in its campaign's `withdrawn` list, or its campaign is marked `complete` and
 * the entry is absent, in a file exported no earlier than the newest file that contained it.
 * Absence from a partial file, or from a campaign the file does not include, removes nothing.
 * Memories typed here or saved from messages are never touched.
 *
 * Tombstones keep removals from being undone by an older file: "withdrawn" (reconcile) is lifted
 * only by a file exported after the withdrawal that includes the entry again; "removed" (an
 * operator deleted the memory or its batch) is lifted only on request (include_removed).
 */

const CONSENT_MODEL = 'explicit-reuse-v1';
const PORTABLE = ['public_anonymous', 'public_attributed'];
const MAX_CAMPAIGNS = 500;          // TimeTinker's campaigns per workspace
const MAX_ENTRIES = 100000;         // TimeTinker's entries per campaign
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const keyOf = (campaignId, entryId) => `tt:${campaignId}:${entryId}`;

function readArchive(archive, nowMs) {
  const doc = typeof archive === 'string' ? safeParse(archive) : archive;
  if (!doc || typeof doc !== 'object' || doc.format !== 'timetinker-archive' || doc.version !== 1) throw M.bad('not a TimeTinker archive');
  if (doc.scope !== 'public') throw M.bad('export a PUBLIC archive from TimeTinker (only revealed, approved entries whose authors agreed to keep them)');
  if (doc.consent_model !== CONSENT_MODEL) {
    throw M.bad('this archive was made before TimeTinker asked authors whether their entries may be kept for future memories, so none of it can be imported. Export the public archive again from an up-to-date TimeTinker.', 'old_archive');
  }
  if (!Array.isArray(doc.campaigns)) throw M.bad('the archive has no campaigns');
  if (doc.campaigns.length > MAX_CAMPAIGNS) throw M.bad(`the archive has more than ${MAX_CAMPAIGNS} campaigns`);
  const exportedAt = Date.parse(doc.exported_at);
  if (!Number.isFinite(exportedAt)) throw M.bad('the archive has no export time');
  if (exportedAt > nowMs + 5 * 60 * 1000) throw M.bad('the archive says it was exported in the future; check this server\'s clock');
  return { doc, exportedAt, exportId: typeof doc.export_id === 'string' ? doc.export_id.slice(0, 64) : '' };
}

/* Why an entry is refused, or '' when it may become a memory. */
function refusal(en) {
  if (!en || typeof en !== 'object' || typeof en.id !== 'string' || !ID_RE.test(en.id)) return 'malformed';
  if (en.visibility === 'event_display') return 'event_only';
  if (!PORTABLE.includes(en.visibility)) return 'not_public';
  if (en.consent_public !== true) return 'no_consent';
  if (en.consent_reuse !== true) return 'no_reuse_consent';
  if (en.moderation !== undefined && en.moderation !== 'approved') return 'not_approved';
  if (typeof en.original_text !== 'string' || !en.original_text.trim()) return 'malformed';
  return '';
}
function campaignRefusal(c, nowMs) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !ID_RE.test(c.id) || !Array.isArray(c.entries)) return 'malformed';
  const rv = Date.parse(c.revealed_at), ra = c.reveal_at == null ? rv : Date.parse(c.reveal_at);
  if (!Number.isFinite(rv)) return 'not_revealed';
  if (rv > nowMs || (Number.isFinite(ra) && ra > nowMs)) return 'not_revealed';
  if (c.entries.length > MAX_ENTRIES) return 'too_many_entries';
  return '';
}

function ensureLedger(e) {
  if (!Array.isArray(e.mem_imports)) e.mem_imports = [];
  if (!Array.isArray(e.mem_tombstones)) e.mem_tombstones = [];
}
function tombstone(e, key, kind, sourceExportedAt, t) {
  ensureLedger(e);
  const i = e.mem_tombstones.findIndex((x) => x.key === key);
  const rec = { key, kind, at: t, source_exported_at: sourceExportedAt || null };
  if (i >= 0) {
    // An operator's removal outranks a withdrawal record; never downgrade it.
    if (e.mem_tombstones[i].kind === 'removed' && kind === 'withdrawn') return;
    e.mem_tombstones[i] = rec;
  } else e.mem_tombstones.push(rec);
  if (e.mem_tombstones.length > M.LIMITS.memTombstones) e.mem_tombstones.splice(0, e.mem_tombstones.length - M.LIMITS.memTombstones);
}

function importTimeTinker(svc, s, e, archive, opts = {}) {
  const t = svc.now();
  const { doc, exportedAt, exportId } = readArchive(archive, t);
  ensureLedger(e);
  const yearFrom = opts.year_from ? M.cleanInt(opts.year_from, 1900, 2200, 'year') : null;
  const includeRemoved = opts.include_removed === true;
  const byKey = new Map(e.memories.filter((m) => m.src && m.src.key).map((m) => [m.src.key, m]));
  const legacyByText = new Map(e.memories.filter((m) => m.legacy).map((m) => [m.text + '|' + m.year, m]));
  const textYear = new Set(e.memories.filter((m) => !m.legacy).map((m) => m.text + '|' + m.year));
  const stones = new Map(e.mem_tombstones.map((x) => [x.key, x]));
  const batch = crypto.randomUUID();
  const out = { batch, added: 0, already: 0, confirmed_legacy: 0, previously_removed: 0, withdrawn_earlier: 0, full: 0, refused: {}, skipped_campaigns: 0 };
  const refuse = (why) => { out.refused[why] = (out.refused[why] || 0) + 1; };
  for (const c of doc.campaigns) {
    const cr = campaignRefusal(c, t);
    if (cr) { out.skipped_campaigns++; if (c && Array.isArray(c.entries)) for (let i = 0; i < Math.min(c.entries.length, MAX_ENTRIES); i++) refuse(cr); continue; }
    const year = yearOf(c.revealed_at);
    const withdrawn = new Set(Array.isArray(c.withdrawn) ? c.withdrawn.filter((x) => typeof x === 'string') : []);
    for (const en of c.entries) {
      const why = refusal(en);
      if (why) { refuse(why); continue; }
      if (withdrawn.has(en.id)) { refuse('withdrawn'); continue; }
      const key = keyOf(c.id, en.id);
      const y = yearOf(en.created_at) || year;
      if (yearFrom && y && y < yearFrom) { refuse('before_year'); continue; }
      const have = byKey.get(key);
      if (have) {
        out.already++;
        if (exportedAt > (have.src.exported_at || 0)) { have.src.exported_at = exportedAt; have.src.export_id = exportId; }
        continue;
      }
      const stone = stones.get(key);
      if (stone) {
        if (stone.kind === 'removed' && !includeRemoved) { out.previously_removed++; continue; }
        if (stone.kind === 'withdrawn' && !(exportedAt > (stone.source_exported_at || 0))) { out.withdrawn_earlier++; continue; }
        e.mem_tombstones = e.mem_tombstones.filter((x) => x.key !== key);
        stones.delete(key);
      }
      const text = safeText(en.original_text);
      if (!text) { refuse('malformed'); continue; }
      const nick = en.visibility === 'public_attributed' && en.author && en.author.attributed === true ? safeText(en.author.display_name, M.LIMITS.nickname) : '';
      const src = { key, campaign: c.id, entry: en.id, export_id: exportId, exported_at: exportedAt, imported_at: t, batch, visibility: en.visibility };
      const legacy = legacyByText.get(text + '|' + y);
      if (legacy) {
        // A copy imported before provenance existed, now confirmed by an archive with reuse consent.
        legacy.src = src; legacy.nick = nick; delete legacy.legacy; delete legacy.hold;
        legacyByText.delete(text + '|' + y); byKey.set(key, legacy); out.confirmed_legacy++;
        continue;
      }
      if (textYear.has(text + '|' + y)) { out.already++; continue; }
      if (e.memories.length >= M.LIMITS.memories) { out.full++; continue; }
      svc.addMemory(s, e, { year: y, q: safeText(en.category, 160), text, nick, source: 'timetinker', src });
      byKey.set(key, e.memories[e.memories.length - 1]);
      textYear.add(text + '|' + y);
      out.added++;
    }
  }
  if (out.added || out.confirmed_legacy) {
    e.mem_imports.push({ id: batch, at: t, exported_at: exportedAt, export_id: exportId, generator: String(doc.generator || '').slice(0, 40), added: out.added + out.confirmed_legacy });
    if (e.mem_imports.length > 100) e.mem_imports.splice(0, e.mem_imports.length - 100);
  }
  out.reconcile = planReconcile(e, doc, exportedAt).length;
  svc.audit(s, 'memory.import_timetinker', e.id, `${out.added} added, ${out.already} already, ${Object.values(out.refused).reduce((a, b) => a + b, 0)} refused`);
  return out;
}

/* Which imported memories this archive says should go. Pure: nothing changes. */
function planReconcile(e, doc, exportedAt) {
  const plan = [];
  const camps = new Map(doc.campaigns.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.entries)).map((c) => [c.id, c]));
  for (const m of e.memories) {
    if (!m.src || !m.src.key) continue;
    const c = camps.get(m.src.campaign);
    if (!c) continue;                                     // not in this file: nothing is known
    const withdrawn = Array.isArray(c.withdrawn) && c.withdrawn.includes(m.src.entry);
    let reason = withdrawn ? 'withdrawn' : '';
    if (!reason && c.complete === true && exportedAt >= (m.src.exported_at || 0) && !c.entries.some((x) => x && x.id === m.src.entry)) reason = 'no_longer_shared';
    if (reason) plan.push({ id: m.id, key: m.src.key, reason, year: m.year, text: m.text });
  }
  return plan;
}

function reconcileTimeTinker(svc, s, e, archive, { apply = false } = {}) {
  const t = svc.now();
  const { doc, exportedAt } = readArchive(archive, t);
  ensureLedger(e);
  const plan = planReconcile(e, doc, exportedAt);
  if (apply && plan.length) {
    const ids = new Set(plan.map((x) => x.id));
    e.memories = e.memories.filter((m) => !ids.has(m.id));
    for (const x of plan) tombstone(e, x.key, 'withdrawn', exportedAt, t);
    svc.audit(s, 'memory.reconcile', e.id, `${plan.length} removed`);
  }
  return { applied: !!apply, remove: plan.map((x) => ({ id: x.id, reason: x.reason, year: x.year, text: x.text })) };
}

/* Operator removals: one memory, one import batch, or every unconfirmed legacy import. */
function removeImported(svc, s, e, { memory = null, batch = null, legacy = false }) {
  ensureLedger(e);
  const t = svc.now();
  const gone = e.memories.filter((m) => (memory && m.id === memory) || (batch && m.src && m.src.batch === batch) || (legacy && m.legacy));
  if (!gone.length) throw M.notFound(memory ? 'Memory' : 'Imported memories');
  const ids = new Set(gone.map((m) => m.id));
  e.memories = e.memories.filter((m) => !ids.has(m.id));
  for (const m of gone) if (m.src && m.src.key) tombstone(e, m.src.key, 'removed', null, t);
  if (batch) e.mem_imports = e.mem_imports.filter((b) => b.id !== batch);
  svc.audit(s, 'memory.remove_imported', e.id, String(gone.length));
  return gone.length;
}

function safeParse(t) { try { return JSON.parse(t); } catch { return null; } }
function yearOf(v) { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).getUTCFullYear() : null; }
function safeText(v, max = M.LIMITS.message) {
  try { return M.cleanText(String(v || '').slice(0, max * 4), max * 4, 'text', { required: false, multiline: true }).slice(0, max); } catch { return ''; }
}

/* Printable bingo cards for people without a phone. Plain HTML, every phrase escaped. */
function printableBingo(e, n, esc) {
  if (e.bingo.phrases.length < 24) throw M.conflict('set up bingo first');
  const cards = [];
  for (let i = 0; i < n; i++) {
    const pick = A.shuffle(e.bingo.phrases.map((_, k) => k)).slice(0, 24);
    let cells = '';
    for (let c = 0; c < 25; c++) {
      cells += c === 12 ? '<td class="free">FREE</td>' : `<td>${esc(e.bingo.phrases[pick[c < 12 ? c : c - 1]])}</td>`;
      if (c % 5 === 4 && c < 24) cells += '</tr><tr>';
    }
    cards.push(`<section><h2>${esc(e.name)}: bingo</h2><table><tr>${cells}</tr></table></section>`);
  }
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bingo cards</title><style>'
    + 'body{font-family:Georgia,serif;margin:0}section{page-break-after:always;padding:12mm}h2{text-align:center;color:#8c1c2b}'
    + 'table{width:100%;border-collapse:collapse;table-layout:fixed}td{border:2px solid #14402b;height:30mm;text-align:center;vertical-align:middle;padding:2mm;font-size:11pt}'
    + 'td.free{background:#14402b;color:#fbf4e4;font-weight:bold}</style></head><body>' + cards.join('') + '</body></html>';
  return { raw: html, type: 'text/html; charset=utf-8' };
}

module.exports = { importTimeTinker, reconcileTimeTinker, removeImported, tombstone, keyOf, CONSENT_MODEL, printableBingo };
