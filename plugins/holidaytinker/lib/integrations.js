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

const M = require('./model');
const A = require('./activities');

// TimeTinker's own public visibilities (its lib/model.js PUBLIC_VISIBILITIES).
const PUBLIC_VISIBILITIES = ['public_anonymous', 'public_attributed', 'event_display'];

function importTimeTinker(svc, s, e, archive, yearFrom) {
  const doc = typeof archive === 'string' ? safeParse(archive) : archive;
  if (!doc || doc.format !== 'timetinker-archive' || doc.version !== 1) throw M.bad('not a TimeTinker archive');
  if (doc.scope !== 'public') throw M.bad('export a PUBLIC archive from TimeTinker (only revealed, approved entries people agreed to share)');
  if (!Array.isArray(doc.campaigns)) throw M.bad('the archive has no campaigns');
  const have = new Set(e.memories.map((m) => m.text + '|' + m.year));
  let added = 0, skipped = 0;
  for (const c of doc.campaigns.slice(0, 200)) {
    if (!c || !c.revealed_at) { skipped += Array.isArray(c && c.entries) ? c.entries.length : 0; continue; }
    const year = yearOf(c.revealed_at) || yearOf(c.reveal_at);
    for (const en of Array.isArray(c.entries) ? c.entries.slice(0, 5000) : []) {
      const ok = en && en.consent_public === true && PUBLIC_VISIBILITIES.includes(en.visibility) && typeof en.original_text === 'string';
      if (!ok) { skipped++; continue; }
      const y = yearOf(en.created_at) || year;
      if (yearFrom && y && y < yearFrom) { skipped++; continue; }
      const text = safeText(en.original_text);
      if (!text || have.has(text + '|' + y)) { skipped++; continue; }
      if (e.memories.length >= M.LIMITS.memories) { skipped++; continue; }
      const nick = en.author && en.author.attributed === true && en.visibility === 'public_attributed' ? safeText(en.author.display_name, M.LIMITS.nickname) : '';
      svc.addMemory(s, e, { year: y, q: safeText(en.category, 160), text, nick, source: 'timetinker' });
      have.add(text + '|' + y);
      added++;
    }
  }
  svc.audit(s, 'memory.import_timetinker', e.id, `${added} added, ${skipped} skipped`);
  return { added, skipped };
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

module.exports = { importTimeTinker, printableBingo };
