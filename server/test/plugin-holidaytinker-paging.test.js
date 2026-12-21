'use strict';

/*
 * HolidayTinker memory paging (finding P3): the screen feed used to send only the newest 100 of up
 * to 500 memories, so the oldest never reached a screen. The feed now pages them: every memory is
 * reached, in a fixed order (year, then when it was added), a bounded page at a time. The screen
 * engine walks the pages (plugin-holidaytinker-client-browser.test.js renders it).
 *
 * Background on the other memory findings, for context:
 *
 *   P1  (importing side) HolidayTinker refuses event-only entries and anything without explicit
 *       reuse consent, whatever the file claims, including files made before TimeTinker asked.
 *   P2  imported memories keep their source identity; repeated imports never duplicate; an operator
 *       can remove one memory or a whole import; RECONCILE removes only what a fresh archive
 *       states (withdrawn ids, or absence from a COMPLETE campaign in a file at least as new);
 *       removals survive stale files; legacy copies without provenance are held off screens.
 *   P3  the screen feed pages memories so every one is reached, in a fixed order, 100 at a time.
 *   H1  a guest's message becomes a memory only with the guest's own "keep it" consent, names follow
 *       the experience's setting, and hiding the message removes the memory made from it.
 *   M4  a guest is named only when they ticked "show my nickname".
 *   M5  "replace everything" restores also remove the replaced photos (records and files).
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'holidaytinker');
const M = require(path.join(PLUG, 'lib', 'model'));
const { loadPacks } = require(path.join(PLUG, 'lib', 'pack-loader'));
const F = require(path.join(PLUG, 'lib', 'feed'));
const codesLib = require(path.join(PLUG, 'lib', 'codes'));
const { createStore } = require(path.join(PLUG, 'lib', 'storage'));
const { createService, emptyState, normalise } = require(path.join(PLUG, 'lib', 'service'));
const I = require(path.join(PLUG, 'lib', 'integrations'));

const PACKS = loadPacks(path.join(PLUG, 'packs'));
const XMAS = PACKS.get('christmas');
const NOW = Date.parse('2026-12-24T18:00:00Z');

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-mem-'));
  const store = createStore(() => dir, { emptyState, normalise, flushDelayMs: 5 });
  const codes = codesLib.createCodes(Buffer.alloc(32, 7));
  let clock = NOW;
  const svc = createService({ store, packs: PACKS, codes, now: () => clock });
  const id = svc.createExperience('ws1', {});
  const exp = () => store.load('ws1').experiences.find((e) => e.id === id);
  const mut = (fn) => store.mutate('ws1', (s) => fn(s, s.experiences.find((e) => e.id === id)));
  return { dir, store, svc, id, exp, mut, tick: (ms) => { clock += ms; }, now: () => clock };
}
const ID = (p, n) => `${p}-${String(n).padStart(6, '0')}-x`;
let seq = 0;
function entry(o = {}) {
  seq++;
  return { id: ID('entry', seq), original_text: `Memory number ${seq}`, consent_public: true, consent_reuse: true, visibility: 'public_anonymous',
    author: { display_name: '', attributed: false }, created_at: '2025-12-25T10:00:00Z', category: 'What are you thankful for?', ...o };
}
function campaign(entries, o = {}) {
  return { id: ID('camp', 1), name: 'Family Christmas 2025', reveal_at: '2025-12-25T09:00:00Z', revealed_at: '2025-12-25T09:00:05Z', complete: true, withdrawn: [], entries, ...o };
}
function archive(campaigns, o = {}) {
  return { format: 'timetinker-archive', version: 1, scope: 'public', consent_model: 'explicit-reuse-v1', export_id: crypto.randomUUID(),
    exported_at: '2026-12-01T00:00:00Z', all_campaigns: true, campaigns, ...o };
}
const imp = (h, doc, opts) => h.mut((s, e) => I.importTimeTinker(h.svc, s, e, doc, opts));
const rec = (h, doc, apply) => h.mut((s, e) => I.reconcileTimeTinker(h.svc, s, e, doc, { apply }));
const texts = (h) => h.exp().memories.map((m) => m.text).sort();
const shownTexts = (h) => F.memoryPage(h.exp(), null, 1000).items.map((m) => m.text).sort();

describe('P3: every memory reaches the screens, page by page', () => {
  for (const n of [0, 1, 99, 100, 101, 199, 200, 201, 499, 500]) {
    test(`${n} memories: one full cycle shows each exactly once, in year order, pages of at most 100`, () => {
      const h = harness();
      h.mut((s, e) => { for (let i = 0; i < n; i++) h.svc.addMemory(s, e, { year: 1990 + (i * 7919) % 35, text: `m${i}`, source: 'admin', created_at: NOW + i }); });
      const e = h.exp();
      const seen = [];
      let after = null, pages = 0;
      do {
        const p = F.memoryPage(e, after);
        assert.ok(p.items.length <= 100);
        assert.equal(p.page.total, n);
        seen.push(...p.items);
        after = p.page.next;
        pages++;
        assert.ok(pages <= 6, 'terminates');
      } while (after);
      assert.equal(seen.length, n);
      assert.equal(new Set(seen.map((m) => m.id)).size, n, 'no memory twice');
      for (let i = 1; i < seen.length; i++) assert.ok(seen[i - 1].year <= seen[i].year, 'year order across pages');
      assert.equal(pages, Math.max(1, Math.ceil(n / 100)));
      if (n) assert.deepEqual(F.memoryPage(e, null).page.years, [...new Set(seen.map((m) => m.year))].sort((a, b) => a - b), 'every year, on every page');
    });
  }
  test('501: the store refuses the 501st memory (the limit is explicit, not a silent drop)', () => {
    const h = harness();
    assert.throws(() => h.mut((s, e) => { for (let i = 0; i < 501; i++) h.svc.addMemory(s, e, { year: 2000, text: `m${i}`, source: 'admin' }); }), /at most 500/);
  });
  test('removals and additions between pages: the walk continues, and a cursor past the end wraps', () => {
    const h = harness();
    h.mut((s, e) => { for (let i = 0; i < 250; i++) h.svc.addMemory(s, e, { year: 2000, text: `m${i}`, source: 'admin', created_at: NOW + i }); });
    const p1 = F.memoryPage(h.exp(), null);
    const cur = p1.items[99];
    h.svc.memoryDelete('ws1', h.id, cur.id);   // the very item the cursor points at
    const p2 = F.memoryPage(h.exp(), p1.page.next);
    assert.equal(p2.items[0].text, 'm100', 'continues after the removed item');
    assert.equal(F.memoryPage(h.exp(), '2000.99999999999999.zzzzzzzz-zzzz').page.at, 0, 'past the end: start again');
    assert.equal(F.memoryPage(h.exp(), 'not a cursor').page.at, 0);
  });
  test('the screen feed carries the page and accepts the cursor from the kiosk door', () => {
    const h = harness();
    h.mut((s, e) => { for (let i = 0; i < 150; i++) h.svc.addMemory(s, e, { year: 2001, text: `m${i}`, source: 'admin', created_at: NOW + i }); });
    const s = h.store.load('ws1');
    const e = s.experiences[0];
    const d1 = F.display(s, e, XMAS, NOW, h.svc.codesFor);
    assert.equal(d1.memories.length, 100);
    assert.equal(d1.mem_page.total, 150);
    const d2 = F.display(s, e, XMAS, NOW, h.svc.codesFor, { memAfter: d1.mem_page.next });
    assert.equal(d2.memories.length, 50);
    assert.equal(d2.mem_page.next, null);
    assert.equal(d2.memories[0].text, 'm100', 'the first memory of page two');
  });
});
