'use strict';

/*
 * TimeTinker domain model: constants, input validation and the pure lifecycle rules. No I/O, no
 * ScreenTinker imports, so it can move to a standalone app unchanged.
 */

const crypto = require('crypto');

const LIMITS = Object.freeze({
  name: 120,
  description: 2000,
  question: 300,
  questionsPerCampaign: 50,
  displayName: 40,
  entryDefault: 500,
  entryMax: 4000,
  outcome: 4000,
  commentary: 1000,
  reason: 300,
  capsuleTitle: 160,
  entriesPerCapsule: 500,
  revisionsPerEntry: 50,
  perParticipantDefault: 5,
  perParticipantMax: 100,
  participantMinIntervalMs: 5000,
  campaignsPerWorkspace: 500,
  capsulesPerWorkspace: 5000,
  submissionsPerCampaign: 100000,
  artifactsPerBatch: 1000,
  artifactsPerWorkspace: 100000,
  listMax: 200,
  retentionMaxDays: 36500,
  auditKeep: 20000,
  importBytes: 8 * 1024 * 1024,
  feedPage: 50,             // entries per display page (keyset-paginated, every entry reachable)
  feedPageMax: 100,
  leaderboardRows: 20,
});

const CAMPAIGN_STATUSES = Object.freeze(['draft', 'collecting', 'sealed', 'scheduled', 'revealed', 'archived']);
const CAPSULE_TYPES = Object.freeze(['personal', 'prediction', 'group', 'event', 'memory']);
const VISIBILITIES = Object.freeze(['private', 'public_anonymous', 'public_attributed', 'event_display']);
const PUBLIC_VISIBILITIES = Object.freeze(['public_anonymous', 'public_attributed', 'event_display']);
// Visibilities that may ever leave the event in a portable file (with the author's reuse consent).
// event_display means THIS event only: shown on its screens, never exported or reused.
const PORTABLE_VISIBILITIES = Object.freeze(['public_anonymous', 'public_attributed']);
const MODERATION = Object.freeze(['pending', 'approved', 'rejected', 'hidden']);
const MOD_ACTIONS = Object.freeze(['approve', 'reject', 'hide', 'restore']);
const VOTE_CATEGORIES = Object.freeze(['correct', 'incorrect', 'partial', 'technically', 'too_early']);
const ENTRY_KINDS = Object.freeze(['message', 'prediction', 'memory']);

/*
 * The lifecycle. Each key is a target state; the value is the set of states it may be reached from
 * by an operator. The scheduler uses the same table. Nothing ever goes backwards past "revealed":
 * a revealed capsule cannot be re-sealed, because people have already read it.
 */
const TRANSITIONS = Object.freeze({
  collecting: ['draft', 'sealed'],          // reopen a sealed (not yet scheduled) campaign
  sealed: ['draft', 'collecting'],
  scheduled: ['sealed', 'collecting', 'draft'],
  revealed: ['scheduled', 'sealed'],        // only when the reveal time has passed (checked in service)
  archived: ['revealed', 'draft', 'collecting', 'sealed', 'scheduled'],
});

/* Moderation, independent of the lifecycle. action -> { from: [...], to } */
const MOD_RULES = Object.freeze({
  approve: { from: ['pending', 'rejected', 'hidden'], to: 'approved' },
  reject: { from: ['pending', 'approved', 'hidden'], to: 'rejected' },
  hide: { from: ['approved', 'pending'], to: 'hidden' },
  restore: { from: ['hidden', 'rejected'], to: null },   // hidden -> approved, rejected -> pending
});

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; if (code) this.code = code; }
}
const bad = (msg, code) => new HttpError(400, msg, code);
const notFound = (what) => new HttpError(404, `${what} not found`);
const conflict = (msg, code) => new HttpError(409, msg, code);
const forbidden = (msg) => new HttpError(403, msg || 'Not allowed');

/* ------------------------------------------------------------------ input */

// Control characters out (newlines kept where allowed), trimmed. Text is stored and shown as text:
// markup is never interpreted anywhere (every output path escapes or uses textContent).
function cleanText(v, max, label, { required = true, multiline = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`${label} must be text`);
  let s = v.normalize('NFC');
  // eslint-disable-next-line no-control-regex
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ')
  // eslint-disable-next-line no-control-regex
    : s.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ');
  if (multiline) s = s.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+/g, ' ');
  s = s.trim();
  if (required && !s) throw bad(`${label} is required`);
  if ([...s].length > max) throw bad(`${label} is longer than ${max} characters`);
  return s;
}

function cleanInt(v, min, max, label) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw bad(`${label} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

function cleanBool(v) { return v === true || v === 1 || v === '1' || v === 'true'; }

function cleanEnum(v, list, label, dflt) {
  if ((v === undefined || v === null || v === '') && dflt !== undefined) return dflt;
  if (typeof v !== 'string' || !list.includes(v)) throw bad(`${label} must be one of ${list.join(', ')}`);
  return v;
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
function cleanColor(v, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  if (typeof v !== 'string' || !COLOR_RE.test(v)) throw bad('colors must look like #12ab9f');
  return v.toLowerCase();
}

function cleanTimezone(v) {
  if (v === undefined || v === null || v === '') return 'UTC';
  if (typeof v !== 'string' || v.length > 64) throw bad('time zone is not valid');
  try { new Intl.DateTimeFormat('en-US', { timeZone: v }); } catch { throw bad('time zone is not a known time zone'); }
  return v;
}

/*
 * A time: an ISO 8601 string WITH an explicit offset or Z, or UTC milliseconds. A bare local time
 * ("2028-05-01T10:00") is refused on purpose: the dashboard converts from the campaign's zone, and
 * the server never guesses which zone a string meant.
 */
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
function cleanTime(v, label, { required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${label} is required`);
    return null;
  }
  let ms;
  if (typeof v === 'number') ms = v;
  else if (typeof v === 'string' && ISO_RE.test(v)) {
    // Reject impossible calendar values instead of letting them roll over (2027-02-29, 24:00, +15:00).
    const m = ISO_RE.exec(v);
    const [y, mo, d, hh, mi, ss] = [m[1], m[2], m[3], m[4], m[5], m[6] || '0'].map(Number);
    const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    if (mo < 1 || mo > 12 || d < 1 || d > dim || hh > 23 || mi > 59 || ss > 59) throw bad(`${label} is not a real date and time`);
    if (m[8] && m[8] !== 'Z') { const [oh, om] = m[8].slice(1).split(':').map(Number); if (oh > 14 || om > 59) throw bad(`${label} has an impossible zone offset`); }
    ms = Date.parse(v);
  } else throw bad(`${label} must be an ISO time with a zone offset (for example 2028-05-01T17:00:00Z)`);
  if (!Number.isFinite(ms) || !Number.isInteger(ms)) throw bad(`${label} is not a valid time`);
  if (ms < Date.UTC(2000, 0, 1) || ms > Date.UTC(2200, 0, 1)) throw bad(`${label} is out of range`);
  return ms;
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function cleanId(v, what) {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw notFound(what);
  return v;
}
const newId = () => crypto.randomUUID();

function cleanIdList(v, what, max = LIMITS.listMax) {
  if (!Array.isArray(v) || !v.length) throw bad(`${what} list is required`);
  if (v.length > max) throw bad(`at most ${max} at a time`);
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string' || !ID_RE.test(x)) throw bad(`${what} id is not valid`);
    if (!out.includes(x)) out.push(x);
  }
  return out;
}

/* Normalised text used for duplicate detection only (never shown). */
function dedupeKey(s) {
  return crypto.createHash('sha256').update(String(s).toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');
}
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/* ------------------------------------------------------------------ lifecycle */

function canTransition(from, to) {
  const allowed = TRANSITIONS[to];
  return !!(allowed && allowed.includes(from));
}

/*
 * May a participant submit right now? A pure function of the stored row and the server clock.
 * Returns null when yes, or the reason code.
 */
// An omitted submission deadline follows the reveal, including after rescheduling.
function collectionEnded(c, now) {
  return (c.closes_at != null && now >= c.closes_at) ||
    (c.reveal_at != null && now >= c.reveal_at);
}

function submissionBlocker(c, now) {
  if (c.status !== 'collecting') return c.status === 'draft' ? 'not_open' : 'closed';
  if (c.opens_at != null && now < c.opens_at) return 'not_open';
  if (collectionEnded(c, now)) return 'closed';
  return null;
}

/*
 * What the scheduler should do with a campaign or capsule now, if anything:
 * 'seal' (submission window ended), 'reveal' (reveal time passed), 'archive' (expiry passed).
 */
function dueAction(c, now) {
  if (c.status === 'collecting' && collectionEnded(c, now)) return 'seal';
  if ((c.status === 'sealed' || c.status === 'scheduled') && c.reveal_at != null && now >= c.reveal_at) return 'reveal';
  if (c.status === 'revealed' && c.expires_at != null && now >= c.expires_at) return 'archive';
  return null;
}

/* A revealed campaign whose clock check also passes: the double check the feed uses. */
function isRevealed(c, now) {
  return (c.status === 'revealed' || c.status === 'archived') && c.revealed_at != null
    && c.reveal_at != null && now >= c.reveal_at && now >= c.revealed_at;
}

function parseJson(s, dflt) {
  if (s === null || s === undefined || s === '') return dflt;
  try { const v = JSON.parse(s); return v === null || v === undefined ? dflt : v; } catch { return dflt; }
}

module.exports = {
  collectionEnded,
  LIMITS, CAMPAIGN_STATUSES, CAPSULE_TYPES, VISIBILITIES, PUBLIC_VISIBILITIES, PORTABLE_VISIBILITIES, MODERATION, MOD_ACTIONS,
  MOD_RULES, VOTE_CATEGORIES, ENTRY_KINDS, TRANSITIONS,
  HttpError, bad, notFound, conflict, forbidden,
  cleanText, cleanInt, cleanBool, cleanEnum, cleanColor, cleanTimezone, cleanTime, cleanId, cleanIdList,
  newId, dedupeKey, sha256, ID_RE,
  canTransition, submissionBlocker, dueAction, isRevealed, parseJson,
};
