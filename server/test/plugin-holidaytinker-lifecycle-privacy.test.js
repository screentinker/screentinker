'use strict';

/*
 * HolidayTinker data lifecycle and privacy corrections found in the 2026-12-20 review:
 *   - the orphan sweep (a backstop for the workspace.deleted hook) waits a grace period and does
 *     nothing when core says every workspace is gone (a restore next to the wrong database), the
 *     same protection TimeTinker has (its finding A2);
 *   - leftover temporary files, including a photo original with its EXIF and location data from an
 *     upload interrupted by a crash, are removed at start-up;
 *   - guest sessions (a nickname) follow the experience's retention period like guest messages;
 *   - the trivia scoreboard shows guests' nicknames only when the experience shows nicknames;
 *   - the page a player caches for a year carries no personal names.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'holidaytinker');
const { loadPacks } = require(path.join(PLUG, 'lib', 'pack-loader'));
const F = require(path.join(PLUG, 'lib', 'feed'));
const A = require(path.join(PLUG, 'lib', 'activities'));
const codesLib = require(path.join(PLUG, 'lib', 'codes'));
const { createStore } = require(path.join(PLUG, 'lib', 'storage'));
const { createService, emptyState, normalise } = require(path.join(PLUG, 'lib', 'service'));
const render = require(path.join(PLUG, 'lib', 'render'));

const PACKS = loadPacks(path.join(PLUG, 'packs'));
const XMAS = PACKS.get('christmas');
const DAY = 86400000;
const T0 = Date.parse('2026-12-20T12:00:00Z');

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-life-'));
  const store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  const codes = codesLib.createCodes(Buffer.alloc(32, 5));
  let clock = T0;
  const svc = createService({ store, packs: PACKS, codes, now: () => clock });
  return { dir, store, codes, svc, tick: (ms) => { clock += ms; }, now: () => clock };
}

describe('orphan sweep', () => {
  test('nothing is deleted when core says every workspace is gone (wrong or older ScreenTinker database)', async () => {
    const h = harness();
    h.svc.createExperience('a', {}); h.svc.createExperience('b', {});
    await h.store.flush();
    for (const d of [0, 8, 30]) assert.equal(h.store.sweep(() => false, { now: T0 + d * DAY }), 0);
    assert.deepEqual(h.store.workspaces().sort(), ['a', 'b']);
  });
  test('a workspace that comes back within the grace period is kept', async () => {
    const h = harness();
    h.svc.createExperience('a', {}); h.svc.createExperience('b', {});
    await h.store.flush();
    h.store.sweep((ws) => ws === 'a', { now: T0 });
    h.store.sweep(() => true, { now: T0 + 2 * DAY });       // b is back (the right database was restored)
    assert.equal(h.store.sweep((ws) => ws === 'a', { now: T0 + 9 * DAY }), 0, 'the clock started again');
    assert.deepEqual(h.store.workspaces().sort(), ['a', 'b']);
  });
});

describe('temporary files', () => {
  test('an interrupted upload\'s original (EXIF, location) and half-written files are removed at start-up', () => {
    const h = harness();
    const pdir = h.store.ensurePhotoDir('ws1');
    fs.writeFileSync(path.join(pdir, '0b7c6f2e-1111-4222-8333-944455556666.upload.tmp'), 'original with GPS');
    fs.writeFileSync(path.join(pdir, '0b7c6f2e-1111-4222-8333-944455556666.display.jpg'), 'kept');
    fs.writeFileSync(path.join(h.dir, 'ws-abc.json.123.deadbeef.tmp'), '{');
    assert.equal(h.store.sweepTemps(), 2);
    assert.deepEqual(fs.readdirSync(pdir), ['0b7c6f2e-1111-4222-8333-944455556666.display.jpg']);
  });
});

describe('guest data', () => {
  test('guest sessions (nicknames) are removed after the retention period', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    h.svc.updateExperience('ws1', id, { guests: { enabled: true, messages: true, retention_days: 7 } });
    h.store.mutate('ws1', (s) => { s.experiences[0].sessions = { 'sess-old': { nick: 'Cousin Bram', seen: T0 }, 'sess-new': { nick: 'Aunt Mo', seen: T0 + 8 * DAY } }; });
    h.tick(8 * DAY);
    h.store.mutate('ws1', (s) => { h.svc.pruneGuests(s, h.now()); });
    assert.deepEqual(Object.keys(h.store.load('ws1').experiences[0].sessions), ['sess-new']);
  });
  test('the trivia scoreboard names guests only when the experience shows nicknames', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    h.svc.updateExperience('ws1', id, { guests: { enabled: true, attribution: false } });
    h.store.mutate('ws1', (s) => {
      const e = s.experiences[0];
      A.touchSession(e, 'sk1', 'Cousin Bram');
      e.trivia.session = { state: 'scores', qi: 0, questions: [{ q: 'q', choices: ['a', 'b'], answer: 0 }], answers: { 0: { sk1: 0 } }, scores: { sk1: 3 }, teams: [], mode: 'solo', opened_at: T0, seconds: 20 };
    });
    let s = h.store.load('ws1');
    let d = F.display(s, s.experiences[0], XMAS, h.now(), h.svc.codesFor);
    assert.deepEqual(d.trivia.scores.map((x) => x.name), ['Player 1']);
    h.svc.updateExperience('ws1', id, { guests: { attribution: true } });
    s = h.store.load('ws1');
    d = F.display(s, s.experiences[0], XMAS, h.now(), h.svc.codesFor);
    assert.deepEqual(d.trivia.scores.map((x) => x.name), ['Cousin Bram']);
  });
});

describe('cached pages', () => {
  test('a rendered widget page holds no personal names (first names, roulette, Secret Santa)', () => {
    const h = harness();
    const id = h.svc.createExperience('ws1', {});
    h.svc.updateExperience('ws1', id, { enabled: true, personalization: { enabled: true, names: ['Zebedee'] } });
    h.store.mutate('ws1', (s) => { A.setRouletteNames(s.experiences[0], ['Quentin Roulette', 'Xanthe Roulette']); });
    const e = h.store.load('ws1').experiences[0];
    const html = render.renderPage({ type: 'holidaytinker-experience', config: { display_code: h.svc.codesFor(e).display_code }, svc: h.svc, codes: h.codes, packs: PACKS,
      ctx: { escapeHtml: (x) => String(x), workspaceId: 'ws1', now: new Date(h.now()), interpolate: (x) => x, resolveImage: () => '' } });
    for (const name of ['Zebedee', 'Quentin Roulette', 'Xanthe Roulette']) assert.ok(!html.includes(name), `no ${name} in the cached page`);
  });
});
