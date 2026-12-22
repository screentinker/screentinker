'use strict';

/*
 * HolidayTinker (plugins/holidaytinker), the parts that need no server: the time rules shared with
 * screens, experience packs, validation, the games, THE display filter (lib/feed.js), codes,
 * storage, backup, the TimeTinker import, photo re-encoding, and the screen engine's ES5 contract.
 * plugin-holidaytinker-e2e.test.js covers the same plugin through real boots of server.js.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const acorn = require('acorn');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'holidaytinker');
const T = require(path.join(PLUG, 'lib', 'timeline'));
const M = require(path.join(PLUG, 'lib', 'model'));
const { loadPack, loadPacks } = require(path.join(PLUG, 'lib', 'pack-loader'));
const A = require(path.join(PLUG, 'lib', 'activities'));
const F = require(path.join(PLUG, 'lib', 'feed'));
const codesLib = require(path.join(PLUG, 'lib', 'codes'));
const { createStore } = require(path.join(PLUG, 'lib', 'storage'));
const { createService, emptyState, normalise } = require(path.join(PLUG, 'lib', 'service'));
const render = require(path.join(PLUG, 'lib', 'render'));
const integrations = require(path.join(PLUG, 'lib', 'integrations'));
const photos = require(path.join(PLUG, 'lib', 'photos'));
const { RESERVED_WIDGET_TYPES } = require('../lib/plugins/reserved');

const PACKS = loadPacks(path.join(PLUG, 'packs'));
const XMAS = PACKS.get('christmas');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const utc = (s) => Date.parse(s);

function harness({ now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-unit-'));
  const store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  const codes = codesLib.createCodes(Buffer.alloc(32, 3));
  let clock = now || Date.now();
  const svc = createService({ store, packs: PACKS, codes, now: () => clock });
  return { dir, store, codes, svc, tick: (ms) => { clock += ms; }, setNow: (ms) => { clock = ms; }, now: () => clock };
}

/* ------------------------------------------------------------------ time */

describe('timeline: the schedule screens and the dashboard share', () => {
  const tz = 'America/Chicago';
  const at = (iso) => { const u = utc(iso); return T.activeScene({ timeline: XMAS.timeline, theme: 'classic' }, u, M.offsetMinutes(tz, u)); };

  test('every Christmas segment, in local time', () => {
    assert.equal(at('2026-12-10T18:00:00Z').scene, 'dashboard');            // Dec 10 noon
    assert.equal(at('2026-12-24T05:59:00Z').segment, 'advent');             // Dec 23 23:59 local
    assert.equal(at('2026-12-24T06:00:00Z').scene, 'fireplace');            // Dec 24 00:00 local
    assert.equal(at('2026-12-24T23:30:00Z').scene, 'northpole');            // 17:30 local
    assert.equal(at('2026-12-25T13:00:00Z').scene, 'morning');              // 07:00 local
    assert.equal(at('2026-12-25T20:00:00Z').scene, 'dashboard');            // 14:00 local
    assert.equal(at('2026-12-28T18:00:00Z').scene, 'memories');
    assert.equal(at('2027-01-03T18:00:00Z').source, 'default');
    assert.equal(at('2026-07-04T18:00:00Z').scene, 'countdown');
  });

  test('the boundary belongs to the next segment ([from, to))', () => {
    assert.equal(at('2026-12-24T22:59:59Z').segment, 'eve-day');            // 16:59:59 local
    assert.equal(at('2026-12-24T23:00:00Z').segment, 'eve-night');          // 17:00 local
  });

  test('a range that ends before it starts runs across New Year', () => {
    const seg = [{ id: 'ny', from: '12-31T20:00', to: '01-01T02:00', scene: 'greeting' }];
    const e = { timeline: seg };
    assert.equal(T.activeScene(e, utc('2026-12-31T21:00:00Z'), 0).scene, 'greeting');
    assert.equal(T.activeScene(e, utc('2027-01-01T01:59:00Z'), 0).scene, 'greeting');
    assert.equal(T.activeScene(e, utc('2027-01-01T02:00:00Z'), 0).source, 'default');
  });

  test('disabled segments are skipped; an override wins until it expires; a demo wins over all', () => {
    const now = utc('2026-12-10T18:00:00Z');
    const tl = XMAS.timeline.map((s) => ({ ...s, disabled: s.id === 'advent' }));
    assert.equal(T.activeScene({ timeline: tl }, now, -360).source, 'default');
    const o = { timeline: XMAS.timeline, override: { scene: 'fireplace', until: now + 60000, set_at: now } };
    assert.equal(T.activeScene(o, now, -360).scene, 'fireplace');
    assert.equal(T.activeScene(o, now + 60001, -360).scene, 'dashboard');
    assert.equal(T.activeScene({ ...o, override: { scene: 'tree', until: null } }, now + 9e9, -360).scene, 'tree');
    assert.equal(T.activeScene({ ...o, demo: { state: 'paused' } }, now, -360).scene, 'demo');
  });

  test('countdown rollover: Christmas Day shows the day, the 26th counts to next year', () => {
    const day = 86400000;
    const on25 = T.toLocal(utc('2026-12-25T15:00:00Z'), -360);
    assert.equal(new Date(T.occurrence('12-25T00:00', on25, day)).toISOString(), '2026-12-25T00:00:00.000Z');
    const on26 = T.toLocal(utc('2026-12-26T07:00:00Z'), -360);
    assert.equal(new Date(T.occurrence('12-25T00:00', on26, day)).toISOString(), '2027-12-25T00:00:00.000Z');
    assert.deepEqual(T.countdown(Date.UTC(2026, 11, 25), Date.UTC(2026, 11, 23, 22, 58, 30)), { total: 90090000, d: 1, h: 1, m: 1, s: 30 });
    assert.equal(T.countdown(1000, 5000).total, 0, 'never negative');
  });

  test('leap years: February 29 falls on the 28th in a common year', () => {
    assert.equal(T.isLeap(2028), true); assert.equal(T.isLeap(2100), false); assert.equal(T.isLeap(2000), true);
    assert.equal(new Date(T.occurrence('02-29T12:00', Date.UTC(2027, 0, 1), 0)).toISOString(), '2027-02-28T12:00:00.000Z');
    assert.equal(new Date(T.occurrence('02-29T12:00', Date.UTC(2028, 0, 1), 0)).toISOString(), '2028-02-29T12:00:00.000Z');
    assert.equal(T.parseMD('02-30'), null); assert.equal(T.parseMD('13-01'), null); assert.equal(T.parseMD('12-25T24:00'), null);
  });

  test('time zones: offsets from the server, including DST and half hours', () => {
    assert.equal(M.offsetMinutes('America/New_York', utc('2026-12-25T12:00:00Z')), -300);
    assert.equal(M.offsetMinutes('America/New_York', utc('2026-07-04T12:00:00Z')), -240);
    assert.equal(M.offsetMinutes('Asia/Kolkata', utc('2026-12-25T12:00:00Z')), 330);
    assert.equal(M.offsetMinutes('Australia/Lord_Howe', utc('2026-12-25T12:00:00Z')), 660);
    assert.equal(M.offsetMinutes('Not/AZone'), 0);
    assert.throws(() => M.cleanTimezone('Mars/Olympus_Mons'), /time zone/);
  });

  test('the demo clock: position, steps, looping, next and previous', () => {
    const seq = XMAS.demo.sequence;
    const total = seq.reduce((a, s) => a + s.seconds * 1000, 0);
    assert.ok(total >= 290000 && total <= 330000, 'about five minutes');
    assert.equal(T.demoPosition({ state: 'running', started_at: 1000 }, 61000), 60000);
    assert.equal(T.demoPosition({ state: 'paused', position_ms: 4242 }, 9e9), 4242);
    assert.equal(T.demoPosition({ state: 'stopped' }, 9e9), 0);
    assert.equal(T.demoStep(seq, 0).step.id, 'intro');
    assert.equal(T.demoStep(seq, total + 1).step.id, 'intro');
    assert.equal(T.demoStep(seq, total + 1).loop, 1);
    assert.equal(T.demoStep(seq, T.demoStepStart(seq, 5)).step.scene, 'northpole');
  });
});

/* ------------------------------------------------------------------ packs */

describe('experience packs are declarative and validated', () => {
  test('the Christmas pack loads completely', () => {
    assert.ok(XMAS);
    assert.deepEqual(XMAS.themes.map((t) => t.id), ['classic', 'winter', 'northpole', 'cozy']);
    assert.equal(XMAS.timeline.length, 6);
    assert.ok(XMAS.trivia.length >= 30);
    for (const q of XMAS.trivia) assert.ok(q.answer >= 0 && q.answer < q.choices.length, q.id);
    assert.ok(XMAS.bingo.length >= 24);
    assert.ok(Object.isFrozen(XMAS) && Object.isFrozen(XMAS.themes[0].palette));
  });

  function fakePack(files) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-pack-'));
    for (const [n, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), typeof v === 'string' ? v : JSON.stringify(v)); }
    return d;
  }
  const base = { format: 'holidaytinker-pack', version: 1, id: 'testpack', name: 'Test' };

  test('an unknown renderer falls back to classic; bad colors and scenes are dropped', () => {
    const d = fakePack({ 'manifest.json': { ...base, themes: 'themes.json', timeline: [{ id: 'xx', from: '10-31T00:00', to: '11-01T00:00', scene: 'eval' }, { id: 'yy', from: '10-30T00:00', to: '10-31T00:00', scene: 'countdown' }] },
      'themes.json': [{ id: 'spooky', renderer: '<script>', palette: { bg: 'red; background:url(x)', accent: '#ff7700' } }] });
    const logs = [];
    const p = loadPack(d, { log: (m) => logs.push(m) });
    assert.equal(p.themes[0].renderer, 'classic');
    assert.equal(p.themes[0].palette.bg, '#0b2418');
    assert.equal(p.themes[0].palette.accent, '#ff7700');
    assert.deepEqual(p.timeline.map((s) => s.id), ['yy']);
    assert.ok(logs.some((l) => /unknown renderer/.test(l)));
  });

  test('only .json files inside the pack are read; code is never loaded', () => {
    const d = fakePack({ 'manifest.json': { ...base, content: { strings: '../../../etc/passwd.json', trivia: 'evil.js' } }, 'evil.js': 'throw new Error("ran")' });
    const logs = [];
    const p = loadPack(d, { log: (m) => logs.push(m) });
    assert.deepEqual(p.trivia, []);
    assert.ok(logs.length >= 2, 'both refused with a log line');
  });

  test('a broken pack is skipped, the others load (P3)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-packs-'));
    fs.mkdirSync(path.join(root, 'broken')); fs.writeFileSync(path.join(root, 'broken', 'manifest.json'), '{nope');
    fs.cpSync(path.join(PLUG, 'packs', 'christmas'), path.join(root, 'christmas'), { recursive: true });
    const logs = [];
    const packs = loadPacks(root, { log: (m) => logs.push(m) });
    assert.deepEqual([...packs.keys()], ['christmas']);
    assert.ok(logs.some((l) => /broken/.test(l)));
  });
});

/* ------------------------------------------------------------------ validation */

describe('settings validation', () => {
  test('base URL: scheme, host and port only', () => {
    assert.equal(M.cleanBaseUrl('http://192.168.1.20:3001/'), 'http://192.168.1.20:3001');
    assert.equal(M.cleanBaseUrl(''), '');
    for (const bad of ['javascript:alert(1)', 'http://user:pw@host', 'https://h/path', 'https://h/?q=1', 'ftp://h', 'not a url']) assert.throws(() => M.cleanBaseUrl(bad), undefined, bad);
  });
  test('text is cleaned and capped; moments must be real', () => {
    assert.equal(M.cleanText('  a\u0000b\nc  ', 10, 'x'), 'a b c');
    assert.throws(() => M.cleanText('x'.repeat(11), 10, 'x'), /longer/);
    assert.equal(M.cleanText('one\n\n\n\ntwo', 20, 'x', { multiline: true }), 'one\n\ntwo');
    assert.throws(() => M.cleanMoment('12-25', 'x'));
    assert.throws(() => M.cleanMoment('02-30T10:00', 'x'));
    assert.equal(M.cleanMoment('02-29T10:00', 'x'), '02-29T10:00');
  });
  test('an experience refuses bad values and keeps the old ones', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    for (const b of [{ theme: 'neon' }, { quality: 'ultra' }, { timeline: [{ from: '12-01T00:00', to: '12-01T00:00', scene: 'countdown' }] }, { timeline: [{ from: '12-01T00:00', to: '12-02T00:00', scene: 'rm -rf' }] },
      { guests: { retention_days: 0 } }, { morning: { duration_s: 5 } }, { personalization: { names: Array(17).fill('x').map((x, i) => x + i) } }, { base_url: 'javascript:x' }]) {
      assert.throws(() => h.svc.updateExperience('ws1', id, b), undefined, JSON.stringify(b));
    }
    const e = h.store.load('ws1').experiences[0];
    assert.equal(e.theme, 'classic'); assert.equal(e.quality, 'auto'); assert.equal(e.timeline.length, 6);
  });
});

/* ------------------------------------------------------------------ service */

describe('experiences, privacy defaults, isolation', () => {
  test('a new experience is private by default', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    const e = h.store.load('ws1').experiences.find((x) => x.id === id);
    assert.equal(e.guests.enabled, false);
    assert.equal(e.personalization.enabled, false);
    assert.deepEqual(e.personalization.names, []);
    assert.equal(e.dinner.poll, false);
    assert.equal(e.northpole.region, 'Your neighborhood');
  });

  test('workspaces never see each other', () => {
    const h = harness();
    const a = h.svc.createExperience('wsA', { household: 'A family' });
    h.svc.createExperience('wsB', { household: 'B family' });
    assert.throws(() => h.svc.updateExperience('wsB', a, { name: 'stolen' }), (e) => e.status === 404);
    assert.equal(h.store.load('wsB').experiences.some((x) => x.id === a), false);
    assert.equal(h.store.workspaceOfExperience(a), 'wsA');
  });

  test('create, duplicate (games fresh, no draw), delete with messages and photos', async () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    h.svc.updateExperience('ws1', id, { guests: { enabled: true } });
    h.svc.guestMessage('ws1', id, 'g_abcdefghijklmnopqrstu1', { text: 'hi', consent: true });
    h.store.mutate('ws1', (s) => { const e = s.experiences[0]; A.setSanta(e, { names: ['A', 'B', 'C'] }); A.drawSanta(e); });
    const copy = h.svc.duplicateExperience('ws1', id);
    const c = h.store.load('ws1').experiences.find((x) => x.id === copy);
    assert.equal(c.santa.assignments, null);
    assert.notDeepEqual(c.codes, undefined);
    await h.svc.deleteExperience('ws1', id);
    const s = h.store.load('ws1');
    assert.equal(s.messages.length, 0);
    assert.equal(h.store.workspaceOfExperience(id), null);
  });

  test('demo controls: start, pause, resume, next, previous, exit; the real clock is untouched', () => {
    const h = harness({ now: utc('2026-12-01T12:00:00Z') });
    const id = h.svc.createExperience('ws1', {});
    const pos = () => T.demoPosition(h.store.load('ws1').experiences[0].demo, h.now());
    const step = () => T.demoStep(XMAS.demo.sequence, pos()).step.id;
    h.svc.demoControl('ws1', id, 'start'); h.tick(5000);
    assert.equal(step(), 'intro');
    h.svc.demoControl('ws1', id, 'next'); assert.equal(step(), 'countdown');
    h.svc.demoControl('ws1', id, 'pause'); const p = pos(); h.tick(60000); assert.equal(pos(), p, 'paused stays put');
    h.svc.demoControl('ws1', id, 'next'); assert.equal(step(), 'tree', 'next while paused');
    h.svc.demoControl('ws1', id, 'resume'); h.tick(1000);
    h.svc.demoControl('ws1', id, 'prev'); assert.equal(step(), 'countdown', 'in the first 3 s of a scene, previous goes back a scene');
    h.tick(5000);
    h.svc.demoControl('ws1', id, 'prev'); assert.equal(step(), 'countdown', 'later in a scene, previous restarts it');
    h.svc.demoControl('ws1', id, 'exit');
    const e = h.store.load('ws1').experiences[0];
    assert.equal(e.demo.state, 'stopped');
    assert.equal(F.nowShowing(e, h.now()).source, 'timeline', 'back on the real schedule');
  });

  test('guest messages: need guests on, consent, and they always wait for a moderator', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    const sid = 'g_abcdefghijklmnopqrstuv';
    assert.throws(() => h.svc.guestMessage('ws1', id, sid, { text: 'hi', consent: true }), (e) => e.status === 403);
    h.svc.updateExperience('ws1', id, { guests: { enabled: true } });
    assert.throws(() => h.svc.guestMessage('ws1', id, sid, { text: 'hi' }), /confirm/);
    const r = h.svc.guestMessage('ws1', id, sid, { text: 'hi', consent: true, nick: 'Bram' });
    assert.equal(r.status, 'pending');
    for (let i = 0; i < 4; i++) h.svc.guestMessage('ws1', id, sid, { text: 'more ' + i, consent: true });
    assert.throws(() => h.svc.guestMessage('ws1', id, sid, { text: 'six', consent: true }), /waiting/);
    const stored = h.store.load('ws1').messages[0];
    assert.notEqual(stored.session, sid, 'the session id is stored only as a hash');
    assert.equal(stored.consent, true);
  });

  test('retention removes old guest messages, never the household\'s own', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    h.svc.updateExperience('ws1', id, { guests: { enabled: true, retention_days: 2 } });
    h.svc.guestMessage('ws1', id, 'g_abcdefghijklmnopqrstuv', { text: 'old', consent: true });
    h.svc.addAdminMessage('ws1', id, { text: 'ours' });
    h.tick(3 * 86400000);
    const n = h.store.mutate('ws1', (s) => h.svc.pruneGuests(s));
    assert.equal(n, 1);
    assert.deepEqual(h.store.load('ws1').messages.map((m) => m.text), ['ours']);
  });

  test('bulk moderation and photo removal', async () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    h.svc.updateExperience('ws1', id, { guests: { enabled: true } });
    for (let i = 0; i < 3; i++) h.svc.guestMessage('ws1', id, 'g_abcdefghijklmnopqrst' + i + 'x', { text: 'm' + i, consent: true });
    const ids = h.store.load('ws1').messages.map((m) => m.id);
    await h.svc.moderate('ws1', { action: 'approve', ids: ids.slice(0, 2) });
    await h.svc.moderate('ws1', { action: 'hide', ids: [ids[0]] });
    assert.deepEqual(h.store.load('ws1').messages.map((m) => m.status), ['hidden', 'approved', 'pending']);
    await h.svc.moderate('ws1', { action: 'remove', ids: [ids[2]] });
    assert.equal(h.store.load('ws1').messages.length, 2);
    await assert.rejects(Promise.resolve().then(() => h.svc.moderate('ws1', { action: 'approve', ids: [] })), /choose/);
  });
});

/* ------------------------------------------------------------------ games */

describe('games', () => {
  function exp() { const h = harness(); const id = h.svc.createExperience('ws1', {}); return h.store.load('ws1').experiences.find((e) => e.id === id); }

  test('trivia: one answer per phone (changeable), scored at reveal, answers hidden until then', () => {
    const e = exp();
    A.triviaControl(e, XMAS, { action: 'start', count: 2, seconds: 30 });
    const q = e.trivia.session.questions[0];
    const wrong = (q.answer + 1) % q.choices.length;
    A.triviaAnswer(e, 'skA', { qi: 0, choice: wrong, nick: 'Ann' });
    A.triviaAnswer(e, 'skA', { qi: 0, choice: q.answer });        // changed: still one answer
    A.triviaAnswer(e, 'skB', { qi: 0, choice: wrong, nick: 'Ben' });
    assert.equal(Object.keys(e.trivia.session.answers[0]).length, 2);
    assert.equal(F.display({ messages: [], photos: [] }, e, XMAS, Date.now()).trivia.answer, null, 'no answer before reveal');
    assert.throws(() => A.triviaControl(e, XMAS, { action: 'next' }), /reveal/);
    A.triviaControl(e, XMAS, { action: 'reveal' });
    assert.throws(() => A.triviaAnswer(e, 'skC', { qi: 0, choice: 0 }), /no question/);
    const d = F.display({ messages: [], photos: [] }, e, XMAS, Date.now());
    assert.equal(d.trivia.answer, q.answer);
    assert.deepEqual(d.trivia.scores, [{ name: 'Ann', score: 1 }]);
    A.triviaControl(e, XMAS, { action: 'next' });
    assert.throws(() => A.triviaAnswer(e, 'skA', { qi: 0, choice: 0 }), /closed/);
    A.triviaControl(e, XMAS, { action: 'reveal' }); A.triviaControl(e, XMAS, { action: 'next' });
    assert.equal(e.trivia.session.state, 'scores');
  });

  test('trivia teams score per team; custom questions validate', () => {
    const e = exp();
    assert.throws(() => A.setCustomTrivia(e, [{ q: 'x', choices: ['only one'], answer: 0 }]), /two answers/);
    A.setCustomTrivia(e, [{ q: 'Two plus two?', choices: ['3', '4'], answer: 1 }], false);
    A.triviaControl(e, XMAS, { action: 'start', count: 5, mode: 'teams', teams: ['Red', 'Green'] });
    assert.equal(e.trivia.session.questions.length, 1, 'built-ins off: only ours');
    A.triviaAnswer(e, 'a', { qi: 0, choice: 1, team: 1 }); A.triviaAnswer(e, 'b', { qi: 0, choice: 1, team: 1 });
    A.triviaControl(e, XMAS, { action: 'reveal' });
    assert.deepEqual(F.display({ messages: [], photos: [] }, e, XMAS, Date.now()).trivia.scores, [{ name: 'Green', score: 2 }]);
  });

  test('polls: changing a vote moves it, never doubles it; closed polls refuse', () => {
    const e = exp();
    const p = e.polls[0];
    assert.throws(() => A.pollVote(e, 's1', { poll_id: p.id, option: 0 }), /closed/);
    p.open = true;
    A.pollVote(e, 's1', { poll_id: p.id, option: 0 });
    A.pollVote(e, 's1', { poll_id: p.id, option: 2 });
    A.pollVote(e, 's2', { poll_id: p.id, option: 2 });
    assert.deepEqual(p.counts, [0, 0, 2, 0]);
  });

  test('gift roulette: nobody twice until everyone has had a turn; skip, undo, reset', () => {
    const e = exp();
    A.setRouletteNames(e, ['A', 'B', 'C', 'D']);
    const seen = new Set();
    for (let i = 0; i < 4; i++) { A.rouletteControl(e, { action: 'spin' }); assert.ok(!seen.has(e.roulette.current), 'no repeat'); seen.add(e.roulette.current); }
    assert.equal(e.roulette.remaining.length, 0);
    A.rouletteControl(e, { action: 'spin' });
    assert.equal(e.roulette.remaining.length, 3, 'a new round');
    const cur = e.roulette.current;
    A.rouletteControl(e, { action: 'undo' });
    assert.ok(e.roulette.remaining.includes(cur), 'undo puts them back');
    A.rouletteControl(e, { action: 'pick', name: 'B' });
    A.rouletteControl(e, { action: 'skip' });
    assert.notEqual(e.roulette.current, 'B');
    assert.ok(e.roulette.remaining.includes('B'));
    A.rouletteControl(e, { action: 'reset' });
    assert.equal(e.roulette.remaining.length, 4);
  });

  test('bingo: 24 phrases and a free middle, one card per phone, bounded', () => {
    const e = exp();
    e.activity.kind = 'bingo';
    const c1 = A.bingoCard(e, 's1');
    assert.equal(c1.length, 25); assert.equal(c1[12].free, true);
    assert.deepEqual(A.bingoCard(e, 's1'), c1, 'same card on reload');
    assert.equal(new Set(c1.map((c) => c.text)).size, 25);
    A.bingoControl(e, { action: 'call', index: e.bingo.phrases.indexOf(c1[0].text) });
    assert.equal(A.bingoCard(e, 's1')[0].called, true);
    assert.throws(() => A.setBingoPhrases(e, ['too', 'few'], XMAS), /24/);
  });

  // window.open(url, name, 'noopener') returns null by specification, so a page that writes into
  // the window it opened never can (the printable bingo cards always said "Allow pop-ups").
  // plugin-holidaytinker-admin-browser.test.js clicks the real button in Chrome.
  test('dashboard pages never use the window they open with noopener', () => {
    const dir = path.join(PLUG, 'public');
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      const re = /=\s*window\.open\(([^)]*)\)/g;
      let m;
      while ((m = re.exec(src))) assert.ok(!/noopener|noreferrer/.test(m[1]), `${f}: window.open(${m[1]}) returns null, its result is unusable`);
    }
  });

  test('Guess Who uses only this experience\'s approved photos, and keeps answers until reveal', () => {
    const e = exp();
    assert.throws(() => A.setGuessRounds(e, [{ photo_id: 'x', choices: ['A', 'B'], answer: 0 }], ['p1']), /approved photos/);
    A.setGuessRounds(e, [{ photo_id: 'p1', choices: ['Holly', 'Pip'], answer: 1 }], ['p1']);
    A.guessControl(e, { action: 'next' });
    A.guess(e, 's1', { round: 0, choice: 0 });
    assert.equal(F.display({ messages: [], photos: [] }, e, XMAS, Date.now()).guesswho.answer, null);
    A.guessControl(e, { action: 'reveal' });
    assert.equal(F.display({ messages: [], photos: [] }, e, XMAS, Date.now()).guesswho.answer, 1);
  });

  test('Secret Santa: no self-draw, exclusions both ways, impossible draws refused, private claims', () => {
    const e = exp();
    A.setSanta(e, { names: ['Ann', 'Ben', 'Cat', 'Dan'], exclusions: [['Ann', 'Ben']] });
    for (let i = 0; i < 40; i++) {
      const codes = A.drawSanta(e);
      const byId = new Map(e.santa.participants.map((p) => [p.id, p.name]));
      for (const [g, r] of Object.entries(e.santa.assignments)) {
        assert.notEqual(g, r);
        const pair = [byId.get(g), byId.get(r)].sort().join('/');
        assert.notEqual(pair, 'Ann/Ben');
      }
      assert.equal(codes.length, 4);
    }
    const codes = A.drawSanta(e);
    const mine = A.claimSanta(e, codes[0].code);
    assert.equal(mine.you, codes[0].name);
    assert.throws(() => A.claimSanta(e, 'hts_' + 'x'.repeat(22)), (er) => er.status === 404);
    assert.ok(!JSON.stringify(e.santa.participants).includes(codes[0].code), 'only hashes are kept');
    A.setSanta(e, { names: ['A', 'B', 'C'], exclusions: [['A', 'B'], ['B', 'C']] });
    assert.throws(() => A.drawSanta(e), /no draw is possible/);
    const d = F.display({ messages: [], photos: [] }, e, XMAS, Date.now());
    assert.deepEqual(d.santa, { drawn: false, people: 3 });
  });
});

/* ------------------------------------------------------------------ the display filter */

describe('lib/feed.js: what screens and phones may receive', () => {
  test('only approved items of this experience; nicknames and first names only when allowed', async () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    const other = h.svc.createExperience('ws1', {});
    h.svc.updateExperience('ws1', id, { guests: { enabled: true }, personalization: { names: ['Holly'] } });
    h.svc.updateExperience('ws1', other, { guests: { enabled: true } });
    const sid = 'g_abcdefghijklmnopqrstuv';
    for (const t of ['pending one', 'approved one', 'rejected one', 'hidden one']) h.svc.guestMessage('ws1', id, sid + t.length, { text: t, consent: true, nick: 'Bram', show_name: true });
    h.svc.guestMessage('ws1', other, sid, { text: 'other experience', consent: true });
    const s0 = h.store.load('ws1');
    const by = (t) => s0.messages.find((m) => m.text === t).id;
    await h.svc.moderate('ws1', { action: 'approve', ids: [by('approved one'), by('other experience')] });
    await h.svc.moderate('ws1', { action: 'reject', ids: [by('rejected one')] });
    await h.svc.moderate('ws1', { action: 'hide', ids: [by('hidden one')] });
    let s = h.store.load('ws1');
    let e = s.experiences.find((x) => x.id === id);
    let d = F.display(s, e, XMAS, h.now(), h.svc.codesFor);
    assert.deepEqual(d.messages.map((m) => m.text), ['approved one']);
    assert.equal(d.messages[0].nick, 'Bram');
    assert.deepEqual(d.exp.names, [], 'personal greetings are off');
    h.svc.updateExperience('ws1', id, { guests: { attribution: false }, personalization: { enabled: true } });
    s = h.store.load('ws1'); e = s.experiences.find((x) => x.id === id);
    d = F.display(s, e, XMAS, h.now(), h.svc.codesFor);
    assert.equal(d.messages[0].nick, '', 'nicknames hidden when the experience says so');
    assert.deepEqual(d.exp.names, ['Holly']);
    const json = JSON.stringify(d);
    for (const secret of ['pending one', 'rejected one', 'hidden one', 'other experience', 'session', 'claim_hash', 'display_code', 'join_code', 'audit']) assert.ok(!json.includes(secret), secret);
    const j = JSON.stringify(F.join(s, e, XMAS, h.now()));
    assert.ok(!j.includes('approved one'), 'phones get no messages');
  });
});

/* ------------------------------------------------------------------ codes */

describe('codes', () => {
  const c = codesLib.createCodes(Buffer.alloc(32, 9));
  const id = '0b6c0c8e-3b4f-4b4c-9f19-2a1f8d8e7a11';
  test('display and join codes differ, parse back, and die on rotation', () => {
    const d = c.make('display', id, 1), j = c.make('join', id, 1);
    assert.match(d, /^htd_[0-9a-f]{32}_[A-Za-z0-9_-]{24}$/);
    assert.notEqual(d.split('_')[2], j.split('_')[2]);
    const p = c.parse(d);
    assert.deepEqual([p.purpose, p.expId], ['display', id]);
    assert.equal(c.verify(p, 1), true);
    assert.equal(c.verify(p, 2), false, 'rotated');
    assert.equal(c.verify(c.parse(d.slice(0, -1) + (d.endsWith('A') ? 'B' : 'A')), 1), false, 'tampered');
    assert.equal(c.parse('htd_../../etc'), null);
    const other = codesLib.createCodes(Buffer.alloc(32, 1));
    assert.equal(other.verify(p, 1), false, 'another server\'s secret');
  });
  test('the secret file is created once, 0600', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-sec-'));
    const a = codesLib.loadOrCreateSecret(d), b = codesLib.loadOrCreateSecret(d);
    assert.ok(a.equals(b));
    assert.equal(fs.statSync(path.join(d, 'secret.key')).mode & 0o777, 0o600);
  });
});

/* ------------------------------------------------------------------ storage and backup */

describe('storage, backup and restore', () => {
  test('writes reach the disk atomically and survive a restart', async () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', { household: 'Persisted' });
    h.svc.demoControl('ws1', id, 'start');
    await h.store.flush();
    const again = createStore(() => h.dir, { emptyState, normalise });
    const e = again.load('ws1').experiences[0];
    assert.equal(e.household, 'Persisted');
    assert.equal(e.demo.state, 'running', 'restart reconciliation: the demo picks up where it was');
    assert.equal(again.workspaceOfExperience(id), 'ws1');
    assert.deepEqual(fs.readdirSync(h.dir).filter((f) => f.endsWith('.tmp')), []);
  });

  test('close() waits for a write already in flight (a SIGTERM right after a change keeps it)', async () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', { household: 'Before' });
    await h.store.flush();
    // Slow the disk: hold every rename until released, so the timer's write is mid-flight.
    const realRename = fs.promises.rename;
    let release;
    const gate = new Promise((r) => { release = r; });
    fs.promises.rename = async (...a) => { await gate; return realRename.apply(fs.promises, a); };
    try {
      h.svc.demoControl('ws1', id, 'start');
      await new Promise((r) => setTimeout(r, 40));          // the 5 ms timer has started the write
      let closed = false;
      const done = h.store.close().then(() => { closed = true; });
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(closed, false, 'close() must not resolve while a write is still in flight');
      release();
      await done;
    } finally {
      fs.promises.rename = realRename;
      release();
    }
    const again = createStore(() => h.dir, { emptyState, normalise });
    assert.equal(again.load('ws1').experiences[0].demo.state, 'running', 'the change made just before close() is on disk');
  });

  test('a damaged workspace file fails closed and is not overwritten', async () => {
    const h = harness();
    h.svc.createExperience('ws1', {});
    await h.store.flush();
    const file = h.store.fileOf('ws1');
    fs.writeFileSync(file, '{"broken":');
    const fresh = createStore(() => h.dir, { emptyState, normalise });
    assert.throws(() => fresh.load('ws1'), (e) => e.status === 500);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"broken":');
  });

  test('a damaged index rebuilds from the workspace files', async () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    await h.store.flush();
    fs.writeFileSync(h.store.indexFile(), '[]');
    try { fs.rmSync(h.store.indexFile() + '.bak'); } catch { /* none */ }
    const fresh = createStore(() => h.dir, { emptyState, normalise });
    assert.equal(fresh.workspaceOfExperience(id), 'ws1');
  });

  test('backup leaves out sessions, votes, the draw and codes; restore validates everything', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', { household: 'Original' });
    const mantel = { count: 0, stitch: 'blank', intensity: 1, caption: false };
    h.svc.updateExperience('ws1', id, { mantel });
    h.svc.updateExperience('ws1', id, { guests: { enabled: true } });
    h.svc.guestMessage('ws1', id, 'g_abcdefghijklmnopqrstuv', { text: 'kept', consent: true });
    h.store.mutate('ws1', (s) => { const e = s.experiences[0]; A.setSanta(e, { names: ['A', 'B', 'C'] }); A.drawSanta(e); e.polls[0].open = true; A.pollVote(e, 'sk', { poll_id: e.polls[0].id, option: 1 }); });
    const doc = h.svc.exportWorkspace('ws1');
    const text = JSON.stringify(doc);
    for (const k of ['"sessions"', 'claim_hash', 'assignments']) assert.ok(!text.includes(k), k);
    assert.ok(doc.messages.every((m) => !('session' in m)), 'no guest session keys');
    assert.deepEqual(doc.experiences[0].polls[0].voters, {});
    doc.experiences[0].theme = 'evil';
    assert.throws(() => h.svc.importWorkspace('ws2', doc), /theme/);
    doc.experiences[0].theme = 'winter';
    assert.equal(h.svc.importWorkspace('ws2', doc), 1);
    const r = h.store.load('ws2');
    assert.equal(r.experiences[0].household, 'Original');
    assert.deepEqual(r.experiences[0].mantel, mantel);
    assert.equal(r.experiences[0].theme, 'winter');
    assert.equal(r.messages[0].text, 'kept');
    assert.notEqual(r.experiences[0].id, id, 'new ids, new codes');
    assert.throws(() => h.svc.importWorkspace('ws2', { format: 'something-else' }), /not a HolidayTinker backup/);
  });

  test('delete all data leaves the workspace able to start over', async () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    await h.svc.deleteAllData('ws1');
    assert.equal(h.store.load('ws1').experiences.length, 0);
    assert.equal(h.store.workspaceOfExperience(id), null);
    assert.ok(h.svc.createExperience('ws1', {}));
  });

  test('the orphan sweep removes only a definitely deleted workspace', async () => {
    const h = harness();
    h.svc.createExperience('gone', {}); h.svc.createExperience('kept', {}); h.svc.createExperience('unknown', {});
    await h.store.flush();
    const answer = (ws) => (ws === 'gone' ? false : ws === 'kept' ? true : null);
    const t0 = Date.parse('2026-12-20T00:00:00Z');
    assert.equal(h.store.sweep(answer, { now: t0 }), 0, 'first noticed: nothing is deleted yet (a restore may be in progress)');
    const n = h.store.sweep(answer, { now: t0 + 8 * 86400000 });
    assert.equal(n, 1, 'still gone after the grace period: deleted');
    await h.store.flush();
    assert.deepEqual(h.store.workspaces().sort(), ['kept', 'unknown']);
  });
});

/* ------------------------------------------------------------------ TimeTinker import */

describe('TimeTinker import (optional, file based)', () => {
  // Current TimeTinker public archives (consent_model explicit-reuse-v1, entries with ids and reuse consent).
  let n = 0;
  const archive = (scope, entries) => ({ format: 'timetinker-archive', version: 1, scope, consent_model: 'explicit-reuse-v1', exported_at: '2026-12-01T00:00:00Z',
    campaigns: [{ id: 'camp-0001-aaaa', name: 'CypherCon', reveal_at: '2026-04-01T00:00:00Z', revealed_at: '2026-04-01T00:00:00Z', complete: true, withdrawn: [], entries }] });
  const entry = (o) => ({ id: `entry-${String(++n).padStart(4, '0')}-bbbb`, original_text: 'text', consent_public: true, consent_reuse: true, visibility: 'public_attributed', author: { display_name: 'Ada', attributed: true }, created_at: '2026-12-25T00:00:00Z', category: 'What are you thankful for?', ...o });

  test('only a PUBLIC archive, only consented public entries, names only when attributed', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    assert.throws(() => h.store.mutate('ws1', (s) => integrations.importTimeTinker(h.svc, s, s.experiences[0], archive('backup', [entry()]))), /PUBLIC/);
    const out = h.store.mutate('ws1', (s) => integrations.importTimeTinker(h.svc, s, s.experiences.find((e) => e.id === id), JSON.stringify(archive('public', [
      entry({ original_text: 'shared and named' }),
      entry({ original_text: 'anonymous', visibility: 'public_anonymous', author: { display_name: 'Bob', attributed: false } }),
      entry({ original_text: 'private', visibility: 'private' }),
      entry({ original_text: 'no consent', consent_public: false }),
      entry({ original_text: 'shared and named' }),
    ]))));
    assert.equal(out.added, 2);
    assert.equal(out.already, 1, 'the same text and year again is not a second memory');
    assert.deepEqual(out.refused, { not_public: 1, no_consent: 1 });
    const mem = h.store.load('ws1').experiences[0].memories;
    assert.deepEqual(mem.map((m) => [m.text, m.nick, m.year, m.source]), [['shared and named', 'Ada', 2026, 'timetinker'], ['anonymous', '', 2026, 'timetinker']]);
    // An archive from before TimeTinker asked about reuse is refused as a whole.
    const old = archive('public', [entry({ original_text: 'old format' })]);
    delete old.consent_model;
    assert.throws(() => h.store.mutate('ws1', (s) => integrations.importTimeTinker(h.svc, s, s.experiences[0], old)), (e) => e.code === 'old_archive');
  });
});

/* ------------------------------------------------------------------ screens */

describe('widget pages', () => {
  test('the engine and the time rules are ES5 (old Tizen and webOS engines run them)', () => {
    const { engine, timeline } = render.engineSource();
    for (const [n, src] of [['engine', engine], ['timeline', timeline]]) {
      assert.doesNotThrow(() => acorn.parse(src, { ecmaVersion: 5 }), n);
    }
  });

  test('widget types are namespaced and never collide with core types (P5)', () => {
    for (const w of render.WIDGETS) {
      assert.match(w.type, /^holidaytinker-/);
      assert.equal(RESERVED_WIDGET_TYPES.has(w.type), false);
    }
  });

  function page(h, ws, cfg, type = 'holidaytinker-experience') {
    return render.renderPage({ type, config: cfg, svc: h.svc, codes: h.codes, packs: PACKS,
      ctx: { escapeHtml: esc, workspaceId: ws, now: new Date(h.now()), interpolate: (x) => x, resolveImage: () => '/uploads/content/crackle.mp3' } });
  }

  test('a code from another workspace, a rotated code, or none renders the quiet "not configured" page', () => {
    const h = harness();
    const id = h.svc.createExperience('wsA', {});
    const code = h.svc.codesFor(h.store.load('wsA').experiences[0]).display_code;
    const live = (html) => /var HT_CFG=/.test(html);
    assert.equal(live(page(h, 'wsB', { display_code: code })), false, 'another workspace');
    assert.equal(live(page(h, 'wsA', {})), false, 'no code');
    assert.equal(live(page(h, 'wsA', { display_code: code })), true);
    h.svc.rotateCodes('wsA', id, 'display');
    assert.equal(live(page(h, 'wsA', { display_code: code })), false, 'rotated');
    assert.equal(live(page(h, 'wsA', {}, 'holidaytinker-demo')), true, 'the demo plays without a code');
    h.svc.updateExperience('wsA', id, { enabled: false });
    const fresh = h.svc.codesFor(h.store.load('wsA').experiences[0]).display_code;
    assert.equal(live(page(h, 'wsA', { display_code: fresh })), false, 'a disabled experience shows nothing');
  });

  test('no guest content is baked into a page players cache for a year', async () => {
    const h = harness();
    const id = h.svc.createExperience('wsA', {});
    h.svc.updateExperience('wsA', id, { guests: { enabled: true } });
    h.svc.guestMessage('wsA', id, 'g_abcdefghijklmnopqrstuv', { text: 'SECRET-GUEST-TEXT', consent: true });
    await h.svc.moderate('wsA', { action: 'approve', ids: [h.store.load('wsA').messages[0].id] });
    h.svc.memoryAdd('wsA', id, { year: 2025, text: 'SECRET-MEMORY' });
    const code = h.svc.codesFor(h.store.load('wsA').experiences[0]).display_code;
    const html = page(h, 'wsA', { display_code: code });
    assert.ok(!html.includes('SECRET-GUEST-TEXT'));
    assert.ok(!html.includes('SECRET-MEMORY'));
    assert.ok(!html.includes(h.svc.codesFor(h.store.load('wsA').experiences[0]).join_code), 'never the participation code');
  });

  test('config is escaped into the page: no way out of the script element', () => {
    const h = harness();
    const id = h.svc.createExperience('wsA', { household: '</script><script>alert(1)</script>' });
    void id;
    const code = h.svc.codesFor(h.store.load('wsA').experiences[0]).display_code;
    const html = page(h, 'wsA', { display_code: code, family_text: '</script><img src=x onerror=alert(1)>' }, 'holidaytinker-dashboard');
    const scripts = html.split('<script>').length - 1;
    assert.equal(scripts, 3, 'exactly the three scripts the page is made of');
    assert.ok(!/<\/script><script>alert/.test(html));
    assert.match(render.scriptJson('a b</script>'), /\\u2028/);
  });

  test('audio is silent unless a content item is chosen, and only fireplace widgets play it', () => {
    const h = harness();
    h.svc.createExperience('wsA', {});
    const code = h.svc.codesFor(h.store.load('wsA').experiences[0]).display_code;
    assert.match(page(h, 'wsA', { display_code: code }, 'holidaytinker-fireplace'), /"audio_url":""/);
    assert.match(page(h, 'wsA', { display_code: code, audio_content_id: 'abcdef12-3456' }, 'holidaytinker-fireplace'), /"audio_url":"\/uploads\/content\/crackle.mp3"/);
    assert.match(page(h, 'wsA', { display_code: code, audio_content_id: 'abcdef12-3456' }, 'holidaytinker-tree'), /"audio_url":""/);
  });
});

/* ------------------------------------------------------------------ photos */

describe('photos', () => {
  test('content sniffing ignores names and declared types', () => {
    assert.equal(photos.sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'image/jpeg');
    assert.equal(photos.sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
    assert.equal(photos.sniff(Buffer.from('GIF89a......')), null);
    assert.throws(() => photos.decodeBase64('data:image/png;base64,' + 'A'.repeat(12 * 1024 * 1024)), /larger than/);
    assert.throws(() => photos.decodeBase64('not base64 at all!'), /could not be read/);
  });

  test('re-encoding strips EXIF, including GPS, and refuses non-images', async () => {
    const { Jimp } = require('jimp');
    const img = new Jimp({ width: 320, height: 240, color: 0x2f6b4fff });
    const jpeg = await img.getBuffer('image/jpeg', { quality: 80 });
    // Insert an APP1 Exif segment carrying a fake GPS IFD tag right after SOI.
    const exifBody = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from('MM\0*\0\0\0\x08\0\x01\x88\x25\0\x04\0\0\0\x01\0\0\0\x1a\0\0\0\0GPS-SECRET-LOCATION', 'latin1')]);
    const seg = Buffer.alloc(4); seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(exifBody.length + 2, 2);
    const withExif = Buffer.concat([jpeg.slice(0, 2), seg, exifBody, jpeg.slice(2)]);
    assert.equal(photos.hasExif(withExif), true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-ph-'));
    const rec = await photos.ingest(withExif, dir);
    const out = fs.readFileSync(path.join(dir, rec.id + '.display.jpg'));
    assert.equal(photos.hasExif(out), false);
    assert.ok(!out.includes(Buffer.from('GPS-SECRET-LOCATION')));
    assert.ok(fs.existsSync(path.join(dir, rec.id + '.thumb.jpg')));
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'the original is gone');
    await assert.rejects(photos.ingest(Buffer.from('<?php system($_GET[1]); ?>'), dir), /JPEG, PNG or WebP/);
    await require('../lib/image-ops').shutdown();
  });
});
