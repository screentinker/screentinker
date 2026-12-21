'use strict';

/*
 * Games: trivia, polls, gift-opening roulette, bingo, Guess Who, Secret Santa.
 *
 * Pure functions over an experience object (the caller holds it inside store.mutate). Guests are
 * known only by a session key (lib/codes.js sessionKey: a hash of a random id their browser made)
 * and an optional nickname, so nothing here identifies a person beyond what they typed.
 *
 * Randomness is crypto.randomInt, so a roulette or a Secret Santa draw cannot be predicted.
 */

const crypto = require('crypto');
const M = require('./model');
const { newClaimCode, sha } = require('./codes');

const L = M.LIMITS;
const rnd = (n) => crypto.randomInt(n);
function shuffle(a) { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = rnd(i + 1); [x[i], x[j]] = [x[j], x[i]]; } return x; }
const now = () => Date.now();

function emptyActivities() {
  return {
    activity: { kind: 'none', poll_id: null },
    trivia: { custom: [], use_builtin: true, session: null },
    polls: [],
    roulette: { names: [], remaining: [], history: [], current: null },
    bingo: { phrases: [], called: [], cards: {} },
    guesswho: { rounds: [], current: -1, revealed: false, guesses: {} },
    santa: { participants: [], exclusions: [], assignments: null, drawn_at: null },
    sessions: {},   // sessionKey -> { nick, seen }
  };
}

/* ---------------------------------------------------------------- sessions */

function touchSession(exp, sk, nick) {
  const s = exp.sessions[sk] || { nick: '', seen: 0 };
  if (nick !== undefined) s.nick = M.cleanText(nick, L.nickname, 'nickname', { required: false });
  s.seen = now();
  exp.sessions[sk] = s;
  const keys = Object.keys(exp.sessions);
  if (keys.length > L.sessions) {
    keys.sort((a, b) => exp.sessions[a].seen - exp.sessions[b].seen);
    for (const k of keys.slice(0, keys.length - L.sessions)) delete exp.sessions[k];
  }
  return s;
}

/* ---------------------------------------------------------------- trivia */

function cleanQuestion(q, i) {
  const b = q || {};
  const choices = M.cleanNameList(b.choices, L.choices, L.choice, `question ${i + 1} answers`);
  if (choices.length < 2) throw M.bad(`question ${i + 1} needs at least two answers`);
  const answer = M.cleanInt(b.answer, 0, choices.length - 1, `question ${i + 1} correct answer`);
  return { id: typeof b.id === 'string' && /^c[0-9a-f]{8}$/.test(b.id) ? b.id : 'c' + crypto.randomBytes(4).toString('hex'), q: M.cleanText(b.q, 200, `question ${i + 1}`), choices, answer };
}

function setCustomTrivia(exp, list, useBuiltin) {
  if (!Array.isArray(list)) throw M.bad('questions must be a list');
  if (list.length > L.triviaCustom) throw M.bad(`at most ${L.triviaCustom} questions`);
  exp.trivia.custom = list.map(cleanQuestion);
  if (useBuiltin !== undefined) exp.trivia.use_builtin = M.cleanBool(useBuiltin, 'use built-in questions');
}

function triviaPool(exp, pack) {
  const pool = exp.trivia.custom.slice();
  if (exp.trivia.use_builtin !== false && pack) for (const q of pack.trivia) pool.push(q);
  return pool;
}

/*
 * The host drives the session from the dashboard:
 *   start (count, seconds, mode, teams) -> question 1 open
 *   reveal                              -> correct answer shown, scores added
 *   next                                -> next question open (after the last: scores)
 *   end / reset
 * A phone answers the OPEN question once; a second answer replaces the first until reveal.
 */
function triviaControl(exp, pack, b) {
  const action = M.cleanEnum(b.action, ['start', 'next', 'reveal', 'scores', 'end', 'reset'], 'action');
  const t = exp.trivia;
  if (action === 'reset' || action === 'end') {
    t.session = action === 'end' && t.session ? { ...t.session, state: 'done' } : null;
    return;
  }
  if (action === 'start') {
    const pool = triviaPool(exp, pack);
    if (!pool.length) throw M.conflict('add some questions first');
    const count = Math.min(pool.length, M.cleanInt(b.count === undefined ? 10 : b.count, 1, L.triviaPerSession, 'number of questions'));
    const mode = b.mode === undefined ? 'individual' : M.cleanEnum(b.mode, ['individual', 'teams'], 'mode');
    const teams = mode === 'teams' ? M.cleanNameList(b.teams || ['Team Holly', 'Team Ivy'], 6, 30, 'teams') : [];
    if (mode === 'teams' && teams.length < 2) throw M.bad('name at least two teams');
    const picked = shuffle(pool).slice(0, count);
    t.session = {
      state: 'question', qi: 0, seconds: M.cleanInt(b.seconds === undefined ? 30 : b.seconds, 5, 300, 'seconds per question'),
      opened_at: now(), questions: picked.map((q) => ({ id: q.id, q: q.q, choices: q.choices.slice(), answer: q.answer })),
      answers: {}, scores: {}, mode, teams, team_of: {},
    };
    return;
  }
  const s = t.session;
  if (!s || s.state === 'done') throw M.conflict('start a trivia game first');
  if (action === 'reveal') {
    if (s.state !== 'question') throw M.conflict('no question is open');
    const q = s.questions[s.qi];
    const ans = s.answers[s.qi] || {};
    for (const [sk, choice] of Object.entries(ans)) {
      if (choice === q.answer) {
        const key = s.mode === 'teams' ? `team:${s.team_of[sk] || 0}` : sk;
        s.scores[key] = (s.scores[key] || 0) + 1;
      }
    }
    s.state = 'reveal';
    return;
  }
  if (action === 'scores') { s.state = 'scores'; return; }
  if (action === 'next') {
    if (s.state === 'question') throw M.conflict('reveal the answer first');
    if (s.qi + 1 >= s.questions.length) { s.state = 'scores'; return; }
    s.qi += 1; s.state = 'question'; s.opened_at = now();
  }
}

function triviaAnswer(exp, sk, b) {
  const s = exp.trivia.session;
  if (!s || s.state !== 'question') throw M.conflict('no question is open right now');
  const qi = M.cleanInt(b.qi, 0, s.questions.length - 1, 'question');
  if (qi !== s.qi) throw M.conflict('that question is closed');
  const choice = M.cleanInt(b.choice, 0, s.questions[qi].choices.length - 1, 'answer');
  if (now() > s.opened_at + s.seconds * 1000 + 2000) throw M.conflict('time is up for this question');
  touchSession(exp, sk, b.nick);
  if (s.mode === 'teams' && b.team !== undefined) s.team_of[sk] = M.cleanInt(b.team, 0, s.teams.length - 1, 'team');
  s.answers[qi] = s.answers[qi] || {};
  s.answers[qi][sk] = choice;
}

/* ---------------------------------------------------------------- polls */

function cleanPoll(b, existing) {
  const options = M.cleanNameList(b.options, L.pollOptions, L.choice, 'options');
  if (options.length < 2) throw M.bad('a poll needs at least two options');
  return {
    id: existing ? existing.id : crypto.randomUUID(),
    q: M.cleanText(b.q, 160, 'question'),
    options,
    counts: existing && existing.options.length === options.length ? existing.counts : options.map(() => 0),
    voters: existing && existing.options.length === options.length ? existing.voters : {},
    open: existing ? existing.open : false,
  };
}

function addPoll(exp, b) {
  if (exp.polls.length >= L.polls) throw M.bad(`at most ${L.polls} polls`);
  const p = cleanPoll(b);
  exp.polls.push(p);
  return p;
}

function seedPolls(exp, pack) {
  if (exp.polls.length || !pack) return;
  for (const p of pack.polls.slice(0, 5)) exp.polls.push({ id: crypto.randomUUID(), q: p.q, options: p.options.slice(), counts: p.options.map(() => 0), voters: {}, open: false });
}

function pollVote(exp, sk, b) {
  const p = exp.polls.find((x) => x.id === b.poll_id);
  if (!p) throw M.notFound('Poll');
  if (!p.open) throw M.conflict('this poll is closed');
  const opt = M.cleanInt(b.option, 0, p.options.length - 1, 'option');
  touchSession(exp, sk);
  const prev = p.voters[sk];
  if (prev !== undefined && p.counts[prev] > 0) p.counts[prev] -= 1;   // changing your vote, not adding one
  p.voters[sk] = opt;
  p.counts[opt] += 1;
}

/* ---------------------------------------------------------------- roulette */

function setRouletteNames(exp, names) {
  const list = M.cleanNameList(names, L.rouletteNames, L.nickname, 'names');
  const r = exp.roulette;
  r.names = list;
  r.remaining = list.filter((n) => r.remaining.includes(n) || !r.history.some((h) => h.name === n));
  r.current = r.current && list.includes(r.current) ? r.current : null;
}

/* spin: pick at random from those who have not had a turn this round; when everyone has, a new round. */
function rouletteControl(exp, b) {
  const action = M.cleanEnum(b.action, ['spin', 'skip', 'undo', 'reset', 'pick'], 'action');
  const r = exp.roulette;
  if (!r.names.length) throw M.conflict('add the names first');
  if (action === 'reset') { r.remaining = r.names.slice(); r.history = []; r.current = null; return; }
  if (action === 'undo') {
    const last = r.history.pop();
    if (!last) throw M.conflict('nothing to undo');
    if (!r.remaining.includes(last.name) && r.names.includes(last.name)) r.remaining.push(last.name);
    r.current = r.history.length ? r.history[r.history.length - 1].name : null;
    return;
  }
  if (action === 'skip') {
    // The current person passes: they go back into the draw, and the wheel spins again.
    if (r.current && !r.remaining.includes(r.current)) r.remaining.push(r.current);
    const last = r.history[r.history.length - 1];
    if (last && last.name === r.current) last.skipped = true;
  }
  if (!r.remaining.length) r.remaining = r.names.slice();
  let name;
  if (action === 'pick') {
    name = M.cleanText(b.name, L.nickname, 'name');
    if (!r.remaining.includes(name)) throw M.conflict(`${name} is not waiting for a turn`);
  } else {
    const pool = r.remaining.length > 1 && r.current ? r.remaining.filter((n) => n !== r.current) : r.remaining;
    name = pool[rnd(pool.length)];
  }
  r.remaining = r.remaining.filter((n) => n !== name);
  r.current = name;
  r.history.push({ name, at: now() });
  if (r.history.length > 200) r.history.splice(0, r.history.length - 200);
}

/* ---------------------------------------------------------------- bingo */

function setBingoPhrases(exp, list, pack) {
  const phrases = list === null ? (pack ? pack.bingo.slice() : []) : M.cleanNameList(list, L.bingoPhrases, 80, 'phrases');
  if (phrases.length < 24) throw M.bad('bingo needs at least 24 phrases (a 5 x 5 card with a free middle)');
  exp.bingo = { phrases, called: [], cards: {} };
}

function bingoCard(exp, sk) {
  const b = exp.bingo;
  if (!b.phrases.length) throw M.conflict('bingo is not set up');
  if (!b.cards[sk]) {
    if (Object.keys(b.cards).length >= L.bingoCards) throw M.conflict('the bingo game is full');
    b.cards[sk] = shuffle(b.phrases.map((_, i) => i)).slice(0, 24);
  }
  touchSession(exp, sk);
  const idx = b.cards[sk];
  const cells = [];
  for (let i = 0; i < 25; i++) {
    if (i === 12) { cells.push({ text: 'FREE', free: true, called: true }); continue; }
    const p = idx[i < 12 ? i : i - 1];
    cells.push({ text: b.phrases[p], called: b.called.includes(p) });
  }
  return cells;
}

function bingoControl(exp, b) {
  const action = M.cleanEnum(b.action, ['call', 'uncall', 'random', 'reset'], 'action');
  const g = exp.bingo;
  if (!g.phrases.length) throw M.conflict('set up bingo first');
  if (action === 'reset') { g.called = []; g.cards = {}; return; }
  if (action === 'random') {
    const left = g.phrases.map((_, i) => i).filter((i) => !g.called.includes(i));
    if (!left.length) throw M.conflict('every phrase has been called');
    g.called.push(left[rnd(left.length)]);
    return;
  }
  const i = M.cleanInt(b.index, 0, g.phrases.length - 1, 'phrase');
  if (action === 'call' && !g.called.includes(i)) g.called.push(i);
  if (action === 'uncall') g.called = g.called.filter((x) => x !== i);
}

/* ---------------------------------------------------------------- guess who */

/*
 * Rounds the host builds from approved photos: a photo, a few names to choose from, the right one.
 * No face detection or recognition of any kind; the host types the names.
 */
function setGuessRounds(exp, list, photoIds) {
  if (!Array.isArray(list)) throw M.bad('rounds must be a list');
  if (list.length > L.guessRounds) throw M.bad(`at most ${L.guessRounds} rounds`);
  exp.guesswho = {
    rounds: list.map((r, i) => {
      const b = r || {};
      if (!photoIds.includes(b.photo_id)) throw M.bad(`round ${i + 1}: choose one of this experience's approved photos`);
      const choices = M.cleanNameList(b.choices, 6, L.nickname, `round ${i + 1} names`);
      if (choices.length < 2) throw M.bad(`round ${i + 1} needs at least two names`);
      return { photo_id: b.photo_id, choices, answer: M.cleanInt(b.answer, 0, choices.length - 1, `round ${i + 1} answer`) };
    }),
    current: -1, revealed: false, guesses: {},
  };
}

function guessControl(exp, b) {
  const action = M.cleanEnum(b.action, ['next', 'reveal', 'reset'], 'action');
  const g = exp.guesswho;
  if (!g.rounds.length) throw M.conflict('add some rounds first');
  if (action === 'reset') { g.current = -1; g.revealed = false; g.guesses = {}; return; }
  if (action === 'reveal') { if (g.current < 0) throw M.conflict('start a round first'); g.revealed = true; return; }
  if (g.current + 1 >= g.rounds.length) throw M.conflict('that was the last round');
  g.current += 1; g.revealed = false; g.guesses = {};
}

function guess(exp, sk, b) {
  const g = exp.guesswho;
  if (g.current < 0 || g.revealed) throw M.conflict('no round is open');
  const r = g.rounds[g.current];
  if (M.cleanInt(b.round, 0, g.rounds.length - 1, 'round') !== g.current) throw M.conflict('that round is closed');
  g.guesses[sk] = M.cleanInt(b.choice, 0, r.choices.length - 1, 'choice');
  touchSession(exp, sk, b.nick);
}

/* ---------------------------------------------------------------- secret santa */

function setSanta(exp, b) {
  const names = M.cleanNameList(b.names, L.santa, L.nickname, 'names');
  const s = exp.santa;
  const keep = new Map(s.participants.map((p) => [p.name, p]));
  s.participants = names.map((n) => keep.get(n) || { id: crypto.randomUUID(), name: n, claim_hash: null, claimed_at: null });
  const ex = Array.isArray(b.exclusions) ? b.exclusions : [];
  if (ex.length > L.santaExclusions) throw M.bad(`at most ${L.santaExclusions} exclusions`);
  s.exclusions = [];
  for (const pair of ex) {
    if (!Array.isArray(pair) || pair.length !== 2) throw M.bad('each exclusion is a pair of names');
    const [a, c] = pair.map((x) => M.cleanText(x, L.nickname, 'name'));
    if (!names.includes(a) || !names.includes(c) || a === c) throw M.bad(`exclusion ${a} / ${c} must name two different people on the list`);
    s.exclusions.push([a, c]);
  }
  // Changing the list invalidates a draw.
  s.assignments = null; s.drawn_at = null;
  for (const p of s.participants) { p.claim_hash = null; p.claimed_at = null; }
}

/*
 * Draw: a derangement (nobody draws themselves) that respects the exclusions both ways (a couple
 * excluded from each other). Random restarts; a list with no valid draw is refused, not forced.
 * Returns each person's claim code ONCE, for the organizer to hand out; only hashes are kept. The
 * organizer never sees who drew whom unless they claim someone else's code.
 */
function drawSanta(exp) {
  const s = exp.santa;
  const people = s.participants;
  if (people.length < 3) throw M.conflict('Secret Santa needs at least three people');
  const blocked = new Set();
  for (const [a, c] of s.exclusions) { blocked.add(`${a}|${c}`); blocked.add(`${c}|${a}`); }
  const ok = (g, r) => g.id !== r.id && !blocked.has(`${g.name}|${r.name}`);
  let result = null;
  for (let attempt = 0; attempt < 2000 && !result; attempt++) {
    const recv = shuffle(people);
    if (people.every((g, i) => ok(g, recv[i]))) result = recv;
  }
  if (!result) throw M.conflict('no draw is possible with these exclusions; remove one and try again');
  s.assignments = {};
  const codes = [];
  people.forEach((g, i) => {
    s.assignments[g.id] = result[i].id;
    const code = newClaimCode();
    g.claim_hash = sha('santa|' + code);
    g.claimed_at = null;
    codes.push({ name: g.name, code });
  });
  s.drawn_at = now();
  return codes;
}

function claimSanta(exp, code) {
  const s = exp.santa;
  if (!s.assignments) throw M.conflict('names have not been drawn yet');
  const h = sha('santa|' + code);
  const g = s.participants.find((p) => p.claim_hash === h);
  if (!g) throw new M.HttpError(404, 'That Secret Santa code is not valid');
  const r = s.participants.find((p) => p.id === s.assignments[g.id]);
  if (!r) throw M.conflict('the draw changed; ask the organizer for a new code');
  if (!g.claimed_at) g.claimed_at = now();
  return { you: g.name, recipient: r.name };
}

module.exports = {
  emptyActivities, touchSession,
  setCustomTrivia, triviaPool, triviaControl, triviaAnswer,
  addPoll, cleanPoll, seedPolls, pollVote,
  setRouletteNames, rouletteControl,
  setBingoPhrases, bingoCard, bingoControl,
  setGuessRounds, guessControl, guess,
  setSanta, drawSanta, claimSanta,
  shuffle,
};
