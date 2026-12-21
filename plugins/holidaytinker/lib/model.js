'use strict';

/*
 * Validation, limits and constants. Pure: no I/O, no ScreenTinker modules.
 *
 * Every value that reaches storage passes one of the clean* functions here, and every one of them
 * either returns a value of the right shape or throws an HttpError(400). Text is text: control
 * characters out, whitespace collapsed, capped, and always drawn with textContent or escaped.
 */

const T = require('./timeline');

const LIMITS = Object.freeze({
  experiences: 12,
  name: 60,
  title: 120,
  household: 60,
  nickname: 30,
  message: 280,
  caption: 120,
  greeting: 160,
  meal: 40,
  region: 60,
  firstNames: 16,
  timeline: 24,
  messages: 500,             // per experience, every state
  messagesPending: 200,      // waiting for moderation, per experience
  photos: 150,               // per experience
  photoBytes: 8 * 1024 * 1024,        // one upload, before re-encoding
  photoStoreBytes: 300 * 1024 * 1024, // all photos of one workspace, after re-encoding
  photoMaxPixels: 40 * 1000 * 1000,   // decoded width x height
  photoDisplayWidth: 1920,
  photoThumbWidth: 480,
  triviaCustom: 100,
  triviaPerSession: 30,
  choices: 4,
  choice: 80,
  polls: 30,
  pollOptions: 6,
  rouletteNames: 40,
  bingoPhrases: 75,
  bingoCards: 200,
  guessRounds: 40,
  santa: 40,
  santaExclusions: 200,
  memories: 500,
  memPage: 100,              // memories per screen feed page (every memory is reached, page by page)
  memTombstones: 5000,       // removed or withdrawn imported memories remembered, so an old file cannot bring them back
  sessions: 400,             // guest sessions remembered per experience (votes, scores)
  audit: 300,
  checklist: 12,
  humor: 12,
  baseUrl: 200,
});

const SCENES = Object.freeze(['countdown', 'dashboard', 'fireplace', 'tree', 'photos', 'messages', 'dinner', 'trivia',
  'activities', 'memories', 'northpole', 'morning', 'greeting']);
const DEMO_SCENES = Object.freeze(['intro', 'countdown', 'tree', 'photos', 'trivia', 'northpole', 'arrival', 'delivery',
  'reveal', 'messages', 'memories', 'closing']);
const SECTIONS = Object.freeze(['clock', 'countdown', 'dinner', 'greeting', 'messages', 'photos', 'activities', 'qr', 'family']);
const QUALITY = Object.freeze(['auto', 'high', 'standard', 'low', 'static']);
const ACTIVITIES = Object.freeze(['none', 'trivia', 'poll', 'roulette', 'bingo', 'guesswho']);
const MOD_STATES = Object.freeze(['pending', 'approved', 'rejected', 'hidden']);

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHORT_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; if (code) this.code = code; }
}
const bad = (msg, code) => new HttpError(400, msg, code);
const notFound = (what) => new HttpError(404, `${what} not found`);
const conflict = (msg) => new HttpError(409, msg);

/* ------------------------------------------------------------------ text */

function cleanText(v, max, label, { required = true, multiline = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`${label} must be text`);
  let s;
  if (multiline) {
    // eslint-disable-next-line no-control-regex
    s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, ' ')
      .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  } else {
    // eslint-disable-next-line no-control-regex
    s = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (required && !s) throw bad(`${label} is required`);
  if ([...s].length > max) throw bad(`${label} is longer than ${max} characters`);
  return s;
}

const optText = (v, max, label) => cleanText(v, max, label, { required: false });

function cleanInt(v, min, max, label) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw bad(`${label} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

function cleanBool(v, label) {
  if (v === true || v === false) return v;
  throw bad(`${label} must be true or false`);
}

function cleanEnum(v, list, label) {
  if (typeof v !== 'string' || !list.includes(v)) throw bad(`${label} must be one of ${list.join(', ')}`);
  return v;
}

function cleanColor(v, label) {
  if (typeof v !== 'string' || !COLOR_RE.test(v)) throw bad(`${label} must be a color like #1a2b3c`);
  return v.toLowerCase();
}

function cleanId(v, what) {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw notFound(what);
  return v;
}

function cleanShortId(v, label) {
  if (typeof v !== 'string' || !SHORT_ID_RE.test(v)) throw bad(`${label} must be lowercase letters, digits and dashes`);
  return v;
}

function cleanTimezone(v) {
  const s = cleanText(v, 64, 'time zone');
  try { new Intl.DateTimeFormat('en-US', { timeZone: s }); } catch { throw bad('time zone is not a known time zone'); }
  return s;
}

/** "12-24T18:00" (yearly) */
function cleanMoment(v, label) {
  if (!T.parseMD(v) || !/T/.test(v)) throw bad(`${label} must look like 12-24T18:00 (month-day, then 24-hour time)`);
  return v;
}

/** "12-25" or "12-25T00:00" (yearly) */
function cleanMonthDay(v, label) {
  if (!T.parseMD(v)) throw bad(`${label} must look like 12-25`);
  return v;
}

function cleanClock(v, label) {
  if (typeof v !== 'string' || !TIME_RE.test(v)) throw bad(`${label} must be a 24-hour time like 17:30`);
  return v;
}

/** A calendar date YYYY-MM-DD that exists. */
function cleanDate(v, label) {
  const m = typeof v === 'string' ? DATE_RE.exec(v) : null;
  if (!m) throw bad(`${label} must be a date like 2026-12-25`);
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > T.daysIn(y, mo)) throw bad(`${label} is not a real date`);
  return v;
}

/*
 * An address phones use to reach this server, for QR codes. http or https, a host, an optional
 * port, nothing else: no path, query, credentials or fragment. It is printed on a screen, so a
 * typo is the worst it can do; it is never fetched by the server.
 */
function cleanBaseUrl(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string' || v.length > LIMITS.baseUrl) throw bad('address is too long');
  let u;
  try { u = new URL(v.trim()); } catch { throw bad('address must look like http://192.168.1.20:3001'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw bad('address must start with http:// or https://');
  if (u.username || u.password || (u.pathname && u.pathname !== '/') || u.search || u.hash) {
    throw bad('address must be just the scheme, host and port, like http://192.168.1.20:3001');
  }
  return `${u.protocol}//${u.host}`;
}

function cleanNameList(v, max, each, label) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad(`${label} must be a list`);
  const out = [];
  for (const x of v) {
    const s = cleanText(x, each, label, { required: false });
    if (s && !out.includes(s)) out.push(s);
  }
  if (out.length > max) throw bad(`${label}: at most ${max}`);
  return out;
}

function bodyOf(req) {
  const b = req && req.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? b : {};
}

function defaultTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** Minutes east of UTC for `tz` at `ms` (negative west). Uses Intl on the server only. */
function offsetMinutes(tz, ms = Date.now()) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = {};
    for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
  } catch {
    return 0;
  }
}

/* Local moment "12-24T18:00" of the year containing localMs -> UTC ms. Exact across DST. */
function localToUtc(tz, y, md) {
  const local = T.at(y, md);
  // Two passes: the offset at the guess, then at the corrected instant (DST edges).
  let utc = local - offsetMinutes(tz, local) * 60000;
  utc = local - offsetMinutes(tz, utc) * 60000;
  return utc;
}

module.exports = {
  LIMITS, SCENES, DEMO_SCENES, SECTIONS, QUALITY, ACTIVITIES, MOD_STATES,
  HttpError, bad, notFound, conflict,
  cleanText, optText, cleanInt, cleanBool, cleanEnum, cleanColor, cleanId, cleanShortId, cleanTimezone,
  cleanMoment, cleanMonthDay, cleanClock, cleanDate, cleanBaseUrl, cleanNameList, bodyOf,
  defaultTimezone, offsetMinutes, localToUtc, ID_RE,
};
