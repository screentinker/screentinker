'use strict';

/*
 * Campaign templates. Plain data: a template fills in a new campaign's name, wording, questions,
 * colors and suggested dates; the operator changes anything before opening it. Applying one never
 * touches an existing campaign.
 */

const DAY = 24 * 60 * 60 * 1000;

const TEMPLATES = Object.freeze({
  blank: {
    label: 'Blank campaign',
    name: 'New time capsule',
    description: '',
    instructions: 'Write a message for the future. It stays sealed until the reveal.',
    branding: { theme: 'classic', accent: '#4f7cff', background: '#0b1220', text: '#f5f7ff' },
    questions: [{ text: 'What would you like to say to the future?', kind: 'message' }],
  },
  cyphercon: {
    label: 'CypherCon (hacker conference)',
    name: 'HACK THE FUTURE — CypherCon 2027',
    description: 'Predictions and warnings from CypherCon 2027, sealed until CypherCon 2028.',
    instructions: 'Tell CypherCon 2028 what is coming. Everything is sealed until next year. Pick a handle or stay anonymous.',
    branding: { theme: 'terminal', accent: '#39ff14', background: '#050805', text: '#d7ffd0' },
    timezone: 'America/Chicago',
    suggest: { revealYear: 2028, revealMonth: 3, revealDay: 15, revealHour: 10 },
    questions: [
      { text: 'What will be the biggest cybersecurity story of 2028?', kind: 'prediction' },
      { text: 'What technology will disappear?', kind: 'prediction' },
      { text: 'What will AI accomplish?', kind: 'prediction' },
      { text: 'What will you personally accomplish?', kind: 'prediction' },
      { text: 'What will you be completely wrong about?', kind: 'prediction' },
      { text: 'What warning would you give Future You?', kind: 'message' },
    ],
  },
  christmas: {
    label: 'Christmas: Dear Future Me',
    name: 'Dear Future Me — Christmas 2026',
    description: 'A note to yourself, opened next Christmas.',
    instructions: 'Write to yourself. It stays sealed until Christmas Day next year.',
    branding: { theme: 'festive', accent: '#e23b3b', background: '#0d2416', text: '#fff8ec' },
    suggest: { revealYear: 2027, revealMonth: 11, revealDay: 25, revealHour: 9 },
    questions: [
      { text: 'What are you most proud of this year?', kind: 'memory' },
      { text: 'What do you hope changes next year?', kind: 'prediction' },
      { text: 'What do you think you will be doing next Christmas?', kind: 'prediction' },
      { text: 'What advice would you give your future self?', kind: 'message' },
      { text: 'What are you grateful for today?', kind: 'memory' },
    ],
  },
  new_years_eve: {
    label: "New Year's Eve",
    name: 'Next Year, Predicted',
    description: 'Predictions for the year ahead, revealed next New Year\'s Eve.',
    instructions: 'What will happen this year? We open these at midnight next year.',
    branding: { theme: 'gold', accent: '#f2c14e', background: '#0c0a1d', text: '#fdf6e3' },
    suggest: { revealYearOffset: 1, revealMonth: 11, revealDay: 31, revealHour: 23 },
    questions: [
      { text: 'What will be the biggest news story of the year?', kind: 'prediction' },
      { text: 'What is your resolution, honestly?', kind: 'message' },
      { text: 'What will you remember most about tonight?', kind: 'memory' },
    ],
  },
  graduation: {
    label: 'School graduation',
    name: 'Class Time Capsule',
    description: 'Messages from the graduating class, opened at the five-year reunion.',
    instructions: 'Write to your classmates five years from now.',
    branding: { theme: 'classic', accent: '#3b82f6', background: '#0f172a', text: '#f8fafc' },
    suggest: { revealYearOffset: 5, revealMonth: 5, revealDay: 15, revealHour: 18 },
    questions: [
      { text: 'Where will you be in five years?', kind: 'prediction' },
      { text: 'What will you miss most?', kind: 'memory' },
      { text: 'Advice for your future self?', kind: 'message' },
    ],
  },
  corporate: {
    label: 'Corporate annual review',
    name: 'Our Year Ahead',
    description: 'Team predictions and goals, opened at next year\'s review.',
    instructions: 'Share a prediction or a goal for the team. Revealed at next year\'s review.',
    branding: { theme: 'classic', accent: '#14b8a6', background: '#0b1324', text: '#eef6ff' },
    suggest: { revealYearOffset: 1 },
    questions: [
      { text: 'What will our biggest win be next year?', kind: 'prediction' },
      { text: 'What should we stop doing?', kind: 'message' },
      { text: 'What are you proud of this year?', kind: 'memory' },
    ],
  },
  anniversary: {
    label: 'Wedding anniversary',
    name: 'Open on Our Anniversary',
    description: 'Wishes from family and friends, opened on the first anniversary.',
    instructions: 'Leave a wish for the couple. They read them on their first anniversary.',
    branding: { theme: 'romance', accent: '#e8a0bf', background: '#1f1520', text: '#fff5fa' },
    suggest: { revealYearOffset: 1 },
    questions: [
      { text: 'Your wish for their first year?', kind: 'message' },
      { text: 'Predict something about their year together.', kind: 'prediction' },
    ],
  },
  family: {
    label: 'Family memories',
    name: 'Family Memories',
    description: 'Stories and memories for the family to read together later.',
    instructions: 'Share a memory. We will read them together at the next reunion.',
    branding: { theme: 'warm', accent: '#f59e0b', background: '#1c1410', text: '#fff7ed' },
    suggest: { revealYearOffset: 1 },
    questions: [
      { text: 'A memory you never want to forget?', kind: 'memory' },
      { text: 'What do you hope the family is doing next year?', kind: 'prediction' },
    ],
  },
});

/* Wall-clock time in a zone -> UTC ms (Intl only, no dependency). */
function zonedUtc(y, mo, d, hh, tz) {
  const want = Date.UTC(y, mo, d, hh, 0);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess))) p[x.type] = x.value;
    const diff = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - want;
    if (!diff) break;
    guess -= diff;
  }
  return guess;
}

/* A suggested reveal time in UTC ms, at the template's local wall time (null when it suggests none). */
function suggestedReveal(tpl, now = Date.now()) {
  const s = tpl.suggest;
  if (!s) return null;
  const tz = tpl.timezone || 'UTC';
  const d = new Date(now);
  const year = s.revealYear || (d.getUTCFullYear() + (s.revealYearOffset || 1));
  const at = (y) => zonedUtc(y, s.revealMonth == null ? d.getUTCMonth() : s.revealMonth, s.revealDay == null ? d.getUTCDate() : s.revealDay, s.revealHour == null ? 12 : s.revealHour, tz);
  const t = at(year);
  return t > now ? t : at(year + 1);
}

function list() {
  return Object.entries(TEMPLATES).map(([id, t]) => ({
    id, label: t.label, name: t.name, description: t.description, questions: t.questions.length,
    branding: t.branding,
  }));
}

function get(id) { return Object.prototype.hasOwnProperty.call(TEMPLATES, id) ? TEMPLATES[id] : null; }

module.exports = { TEMPLATES, list, get, suggestedReveal };
