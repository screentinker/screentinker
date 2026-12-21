'use strict';

/*
 * THE filter. Everything a screen or a guest's phone receives is built here and nowhere else.
 *
 *   display(...)  for screens (display code): approved messages and photos of THIS experience only,
 *                 a nickname only when the guest allowed it and the experience shows nicknames,
 *                 personal first names only when personal greetings are switched on, game state
 *                 without answers until the host reveals them, Secret Santa as "drawn: yes/no".
 *   join(...)     for phones (participation code): even less. No messages, no other guests'
 *                 answers, no names but the guest's own nickname echo.
 *
 * Never included anywhere public: pending, rejected or hidden items, session keys, claim hashes,
 * the Secret Santa assignments, audit entries, codes, base settings of other experiences.
 */

const crypto = require('crypto');
const M = require('./model');
const T = require('./timeline');

// Screens show the newest approved messages (a deliberate window: a guest wants to see what they
// just sent; older messages stay in the dashboard and can be saved as memories). Every approved
// photo fits (an experience holds at most LIMITS.photos). Memories are PAGED so that every one is
// reached, in a fixed order, a bounded page at a time (finding P3).
const MAX_MESSAGES = 60;
const MAX_PHOTOS = 150;

/* Memories in display order: by year (undated first), then when they were added, then id. */
function memCmp(a, b) {
  const ya = a.year || 0, yb = b.year || 0;
  if (ya !== yb) return ya - yb;
  if ((a.created_at || 0) !== (b.created_at || 0)) return (a.created_at || 0) - (b.created_at || 0);
  return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
}
const cursorOf = (m) => `${m.year || 0}.${m.created_at || 0}.${m.id}`;
function parseCursor(v) {
  const m = typeof v === 'string' && v.length <= 120 ? /^(\d{1,4})\.(\d{1,16})\.([A-Za-z0-9-]{8,64})$/.exec(v) : null;
  return m ? { year: Number(m[1]), created_at: Number(m[2]), id: m[3] } : null;
}
/*
 * One page of displayable memories after `after` (exclusive). A cursor past the end, or one that is
 * not valid, starts again from the first memory, so a screen whose memories were removed simply
 * wraps. `years` lists every year that has a memory, so the year strip is right on every page.
 */
function memoryPage(exp, after, size = M.LIMITS.memPage) {
  const list = (exp.memories || []).filter((m) => !m.hold).sort(memCmp);
  const years = [...new Set(list.map((m) => m.year).filter(Boolean))].sort((a, b) => a - b);
  const c = parseCursor(after);
  let start = 0;
  if (c) { start = list.findIndex((m) => memCmp(m, c) > 0); if (start < 0) start = list.length; }
  if (start >= list.length) start = 0;
  const items = list.slice(start, start + size);
  return {
    items: items.map((m) => ({ id: m.id, year: m.year, q: m.q, text: m.text, nick: m.nick })),
    page: { at: start, next: start + size < list.length ? cursorOf(items[items.length - 1]) : null, total: list.length, size, years },
  };
}

function themeOf(pack, id) {
  return (pack && (pack.themes.find((t) => t.id === id) || pack.themes[0])) || null;
}

/* A guest's nickname on the scoreboard only when the experience shows nicknames. */
function playerName(exp, sk, i) {
  const s = exp.sessions && exp.sessions[sk];
  return (exp.guests && exp.guests.attribution && s && s.nick) || `Player ${i + 1}`;
}

function triviaPublic(exp, { forPhone = false } = {}) {
  const s = exp.trivia && exp.trivia.session;
  if (!s) return { state: 'idle' };
  const q = s.questions[s.qi];
  const showAnswer = s.state === 'reveal' || s.state === 'scores' || s.state === 'done';
  const out = {
    state: s.state, qi: s.qi, total: s.questions.length, q: q ? q.q : '', choices: q ? q.choices : [],
    opened_at: s.opened_at, seconds: s.seconds, mode: s.mode, teams: s.teams,
    answer: showAnswer && q ? q.answer : null,
    answered: Object.keys((s.answers && s.answers[s.qi]) || {}).length,
  };
  if (!forPhone) {
    const scores = Object.entries(s.scores || {}).map(([k, v], i) => ({
      name: k.startsWith('team:') ? (s.teams[Number(k.slice(5))] || 'Team') : playerName(exp, k, i), score: v,
    }));
    out.scores = scores.sort((a, b) => b.score - a.score).slice(0, 10);
    if (showAnswer && q) {
      const tally = q.choices.map(() => 0);
      for (const c of Object.values((s.answers && s.answers[s.qi]) || {})) if (tally[c] !== undefined) tally[c]++;
      out.tally = tally;
    }
  }
  return out;
}

function pollPublic(p) {
  return p ? { id: p.id, q: p.q, options: p.options, counts: p.counts, open: p.open, total: p.counts.reduce((a, b) => a + b, 0) } : null;
}

function experiencePublic(exp, pack, nowMs) {
  const theme = themeOf(pack, exp.theme);
  const guestsOn = !!(exp.enabled && exp.guests.enabled);
  // No participation code here: screens show the QR as an image from the door (/qr.svg), so the
  // code is never part of a feed or a cached page.
  return {
    id: exp.id, pack: exp.pack, name: exp.name, household: exp.household, enabled: exp.enabled,
    theme: exp.theme, themes: pack ? pack.themes : [], palette: theme ? theme.palette : null, renderer: theme ? theme.renderer : 'classic', font: theme ? theme.font : 'serif',
    quality: exp.quality, reduced_motion: exp.reduced_motion,
    target: exp.target, target_label: exp.target_label, hold_hours: exp.hold_hours,
    timeline: exp.timeline, default_scene: exp.default_scene, sections: exp.sections, greeting: exp.greeting,
    mantel: exp.mantel || null,
    names: exp.personalization.enabled ? exp.personalization.names : [],
    dinner: { meal: exp.dinner.meal, at: exp.dinner.at, state: exp.dinner.state, poll: exp.dinner.poll,
      yes: Object.values(exp.dinner.votes || {}).filter((v) => v === 'yes').length, no: Object.values(exp.dinner.votes || {}).filter((v) => v === 'no').length },
    morning: { duration_s: exp.morning.duration_s, title: exp.morning.title, checklist: exp.morning.checklist,
      humor: exp.morning.humor_enabled ? exp.morning.humor : [], greeting: exp.morning.greeting, subgreeting: exp.morning.subgreeting, replay_at: exp.morning.replay_at },
    northpole: { norad_embed: exp.northpole.norad_embed === true, departure: exp.northpole.departure, arrival: exp.northpole.arrival, region: exp.northpole.region, details: exp.northpole.details, greeting: exp.northpole.greeting },
    override: exp.override && (exp.override.until === null || exp.override.until > nowMs) ? exp.override : null,
    demo: { state: exp.demo.state, started_at: exp.demo.started_at, position_ms: exp.demo.position_ms },
    demo_data: !!exp.demo_data,
    activity: exp.activity,
    // A cache revision only. The address and participation credential stay out of the feed.
    qr_revision: guestsOn && exp.base_url && exp.codes
      ? crypto.createHash('sha256').update(JSON.stringify([exp.base_url, exp.codes.join])).digest('hex').slice(0, 16) : '',
    guests: { enabled: guestsOn, messages: guestsOn && exp.guests.messages },
  };
}

function display(state, exp, pack, nowMs, codesFor, { memAfter = null } = {}) {
  const approved = (x) => x.exp === exp.id && x.status === 'approved';
  const showNick = exp.guests.attribution;
  const messages = state.messages.filter(approved).slice(-MAX_MESSAGES).map((m) => ({
    id: m.id, text: m.text, nick: m.source === 'guest' ? (showNick && m.attributed ? m.nick : '') : m.nick,
  }));
  const photos = state.photos.filter(approved).slice(-MAX_PHOTOS).map((p) => ({ id: p.id, caption: p.caption, w: p.width, h: p.height, year: p.year, memory: !!p.memory }));
  const poll = exp.activity && exp.activity.poll_id ? exp.polls.find((p) => p.id === exp.activity.poll_id) : exp.polls.find((p) => p.open);
  const gw = exp.guesswho;
  const round = gw.current >= 0 ? gw.rounds[gw.current] : null;
  const bingoCalled = exp.bingo.called.map((i) => exp.bingo.phrases[i]).filter(Boolean);
  const mem = memoryPage(exp, memAfter);
  return {
    v: 1,
    server_now: nowMs,
    offset_min: M.offsetMinutes(exp.timezone, nowMs),
    exp: experiencePublic(exp, pack, nowMs),
    messages,
    photos,
    memories: mem.items,
    mem_page: mem.page,
    trivia: triviaPublic(exp),
    poll: pollPublic(poll),
    roulette: { names: exp.roulette.names, current: exp.roulette.current, remaining: exp.roulette.remaining.length, turns: exp.roulette.history.length },
    bingo: { phrases: exp.bingo.phrases.length, called: bingoCalled.slice(-12), called_count: bingoCalled.length, players: Object.keys(exp.bingo.cards).length },
    guesswho: round ? { round: gw.current, total: gw.rounds.length, photo_id: round.photo_id, choices: round.choices, answer: gw.revealed ? round.answer : null, guesses: Object.keys(gw.guesses).length } : null,
    santa: { drawn: !!exp.santa.assignments, people: exp.santa.participants.length },
  };
}

function join(state, exp, pack, nowMs) {
  const theme = themeOf(pack, exp.theme);
  const gw = exp.guesswho;
  const round = gw.current >= 0 && !gw.revealed ? gw.rounds[gw.current] : null;
  return {
    v: 1,
    server_now: nowMs,
    exp: {
      name: exp.name, household: exp.household, notice: exp.guests.notice, enabled: !!(exp.enabled && exp.guests.enabled),
      messages: !!(exp.enabled && exp.guests.enabled && exp.guests.messages), attribution: exp.guests.attribution,
      palette: theme ? theme.palette : null, theme: exp.theme, dinner: exp.dinner.poll ? { meal: exp.dinner.meal } : null,
    },
    trivia: triviaPublic(exp, { forPhone: true }),
    polls: exp.polls.filter((p) => p.open).map((p) => ({ id: p.id, q: p.q, options: p.options })),
    bingo: { active: exp.bingo.phrases.length >= 24 && exp.activity.kind === 'bingo' },
    guesswho: round ? { round: gw.current, choices: round.choices, photo_id: round.photo_id } : null,
    santa: { drawn: !!exp.santa.assignments },
  };
}

/* What the scene engine would show now, for the dashboard's "on screen now" line. */
function nowShowing(exp, nowMs) {
  return T.activeScene(exp, nowMs, M.offsetMinutes(exp.timezone, nowMs));
}

module.exports = { display, join, nowShowing, experiencePublic, themeOf, memoryPage, memCmp };
