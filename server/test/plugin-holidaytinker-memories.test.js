'use strict';

/*
 * HolidayTinker memories: where they come from, how they leave, and how screens reach all of them.
 *
 *   P1  (importing side) HolidayTinker refuses event-only entries and anything without explicit
 *       reuse consent, whatever the file claims, including files made before TimeTinker asked.
 *   P2  imported memories keep their source identity; repeated imports never duplicate; an operator
 *       can remove one memory or a whole import; RECONCILE removes only what a fresh archive
 *       states (withdrawn ids, or absence from a COMPLETE campaign in a file at least as new);
 *       removals survive stale files; legacy copies without provenance are held off screens.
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
const shownTexts = (h) => { const st = h.store.load('ws1'); return F.display(st, st.experiences[0], XMAS, NOW, h.svc.codesFor).memories.map((m) => m.text).sort(); };

describe('P1, importing side: only explicitly reusable entries', () => {
  test('event-only entries are refused even when the file claims reuse consent', () => {
    const h = harness();
    const out = imp(h, archive([campaign([
      entry({ original_text: 'EVENT-ONLY', visibility: 'event_display' }),
      entry({ original_text: 'OK', visibility: 'public_anonymous' }),
    ])]));
    assert.equal(out.added, 1);
    assert.equal(out.refused.event_only, 1);
    assert.deepEqual(texts(h), ['OK']);
  });
  test('the original reproduction: an archive from before reuse consent (event_display inside) imports nothing', () => {
    const h = harness();
    const old = archive([campaign([entry({ original_text: 'EVENT-ONLY', visibility: 'event_display', consent_reuse: undefined })])]);
    delete old.consent_model;
    assert.throws(() => imp(h, old), (e) => e.code === 'old_archive' && e.status === 400);
    assert.deepEqual(texts(h), []);
  });
  test('no reuse consent, no public consent, private, unapproved (a relabelled backup), future reveal, malformed: all refused', () => {
    const h = harness();
    const out = imp(h, archive([
      campaign([
        entry({ original_text: 'no reuse', consent_reuse: false }),
        entry({ original_text: 'no reuse field', consent_reuse: undefined }),
        entry({ original_text: 'no public consent', consent_public: false }),
        entry({ original_text: 'private', visibility: 'private' }),
        entry({ original_text: 'hidden in a backup', moderation: 'hidden' }),
        entry({ original_text: 'approved in a backup', moderation: 'approved' }),
        entry({ id: 'bad id!' }),
      ]),
      campaign([entry({ original_text: 'not revealed yet' })], { id: ID('camp', 2), reveal_at: '2027-12-25T09:00:00Z', revealed_at: '2027-12-25T09:00:00Z' }),
    ]));
    assert.deepEqual(texts(h), ['approved in a backup']);
    assert.deepEqual(out.refused, { no_reuse_consent: 2, no_consent: 1, not_public: 1, not_approved: 1, malformed: 1, not_revealed: 1 });
  });
  test('names only for public_attributed entries whose author chose attribution', () => {
    const h = harness();
    imp(h, archive([campaign([
      entry({ original_text: 'named', visibility: 'public_attributed', author: { display_name: 'Aunt Mo', attributed: true } }),
      entry({ original_text: 'anon with a name in the file', visibility: 'public_anonymous', author: { display_name: 'Leak', attributed: true } }),
    ])]));
    const by = Object.fromEntries(h.exp().memories.map((m) => [m.text, m.nick]));
    assert.deepEqual(by, { named: 'Aunt Mo', 'anon with a name in the file': '' });
  });
  test('no silent truncation: every campaign and entry is counted (more than the old 200 / 5,000 caps)', () => {
    const h = harness();
    const camps = [];
    for (let i = 0; i < 250; i++) camps.push(campaign([entry({ visibility: 'event_display' })], { id: ID('camp', 1000 + i) }));
    const out = imp(h, archive(camps));
    assert.equal(out.refused.event_only, 250, 'all 250 campaigns were read');
  });
});

describe('P2: provenance, duplicates, removal, reconciliation', () => {
  let h, A1, B1, C1;
  beforeEach(() => {
    h = harness();
    A1 = entry({ original_text: 'Alpha' }); B1 = entry({ original_text: 'Bravo' }); C1 = entry({ original_text: 'Charlie' });
    imp(h, archive([campaign([A1, B1, C1])]));
  });

  test('each imported memory keeps a stable source identity and its import batch', () => {
    const m = h.exp().memories.find((x) => x.text === 'Alpha');
    assert.equal(m.src.key, `tt:${ID('camp', 1)}:${A1.id}`);
    assert.equal(m.src.campaign, ID('camp', 1));
    assert.equal(m.src.entry, A1.id);
    assert.equal(m.src.visibility, 'public_anonymous');
    assert.ok(m.src.batch && m.src.imported_at === NOW && m.src.exported_at === Date.parse('2026-12-01T00:00:00Z'));
    assert.equal(h.exp().mem_imports.length, 1);
    assert.equal(h.exp().mem_imports[0].added, 3);
  });
  test('importing the same archive again, or a newer one, never duplicates', () => {
    const out = imp(h, archive([campaign([A1, B1, C1])], { exported_at: '2026-12-10T00:00:00Z' }));
    assert.equal(out.added, 0);
    assert.equal(out.already, 3);
    assert.equal(h.exp().memories.length, 3);
    assert.equal(h.exp().memories[0].src.exported_at, Date.parse('2026-12-10T00:00:00Z'), 'the newest file that still contains it is remembered');
  });
  test('the reviewer\'s scenario: hide in TimeTinker, export fresh, import, then RECONCILE removes it', () => {
    const fresh = archive([campaign([A1, C1], { withdrawn: [B1.id] })], { exported_at: '2026-12-20T00:00:00Z' });
    const out = imp(h, fresh);
    assert.equal(out.reconcile, 1, 'the import says one memory should be reconciled away');
    assert.deepEqual(texts(h), ['Alpha', 'Bravo', 'Charlie'], 'an import never removes anything by itself');
    const preview = rec(h, fresh, false);
    assert.equal(preview.applied, false);
    assert.deepEqual(preview.remove.map((x) => [x.text, x.reason]), [['Bravo', 'withdrawn']]);
    assert.deepEqual(texts(h), ['Alpha', 'Bravo', 'Charlie'], 'a preview changes nothing');
    rec(h, fresh, true);
    assert.deepEqual(texts(h), ['Alpha', 'Charlie']);
    assert.deepEqual(shownTexts(h), ['Alpha', 'Charlie']);
  });
  test('an older archive cannot bring a withdrawn entry back; a newer one that includes it again can', () => {
    rec(h, archive([campaign([A1, C1], { withdrawn: [B1.id] })], { exported_at: '2026-12-20T00:00:00Z' }), true);
    const stale = imp(h, archive([campaign([A1, B1, C1])], { exported_at: '2026-12-01T00:00:00Z' }));
    assert.equal(stale.withdrawn_earlier, 1);
    assert.ok(!texts(h).includes('Bravo'));
    const reshared = imp(h, archive([campaign([A1, B1, C1])], { exported_at: '2026-12-22T00:00:00Z' }));
    assert.equal(reshared.added, 1, 're-approved in TimeTinker after the withdrawal: it may come back');
    assert.ok(texts(h).includes('Bravo'));
  });
  test('absence counts only in a COMPLETE campaign of a file at least as new', () => {
    const partial = archive([campaign([A1], { complete: false })], { exported_at: '2026-12-20T00:00:00Z' });
    assert.equal(rec(h, partial, true).remove.length, 0, 'a truncated campaign proves nothing');
    const otherCampaignOnly = archive([campaign([entry()], { id: ID('camp', 9) })], { exported_at: '2026-12-20T00:00:00Z', all_campaigns: false });
    assert.equal(rec(h, otherCampaignOnly, true).remove.length, 0, 'campaigns not in the file are not touched');
    const older = archive([campaign([A1])], { exported_at: '2026-11-01T00:00:00Z' });
    assert.equal(rec(h, older, true).remove.length, 0, 'a file older than the one that contained them proves nothing');
    const complete = archive([campaign([A1])], { exported_at: '2026-12-20T00:00:00Z' });
    const r = rec(h, complete, true);
    assert.deepEqual(r.remove.map((x) => x.reason).sort(), ['no_longer_shared', 'no_longer_shared']);
    assert.deepEqual(texts(h), ['Alpha']);
  });
  test('reconcile never touches memories typed here or saved from messages', () => {
    h.svc.memoryAdd('ws1', h.id, { year: 2025, text: 'Typed by Grandma' });
    rec(h, archive([campaign([])], { exported_at: '2026-12-20T00:00:00Z' }), true);
    assert.deepEqual(texts(h), ['Typed by Grandma']);
  });
  test('an operator removes one memory or a whole batch; removals are not undone silently', () => {
    const bravo = h.exp().memories.find((m) => m.text === 'Bravo');
    h.svc.memoryDelete('ws1', h.id, bravo.id);
    const again = imp(h, archive([campaign([A1, B1, C1])], { exported_at: '2026-12-22T00:00:00Z' }));
    assert.equal(again.previously_removed, 1);
    assert.ok(!texts(h).includes('Bravo'));
    const back = imp(h, archive([campaign([A1, B1, C1])], { exported_at: '2026-12-22T00:00:00Z' }), { include_removed: true });
    assert.equal(back.added, 1, 'only when explicitly asked');
    const D1 = entry({ original_text: 'Delta' });
    const second = imp(h, archive([campaign([D1], { id: ID('camp', 2) })]));
    h.svc.memoryAdd('ws1', h.id, { year: 2025, text: 'Local note' });
    assert.equal(h.mut((s, e) => I.removeImported(h.svc, s, e, { batch: second.batch })), 1);
    assert.deepEqual(texts(h), ['Alpha', 'Bravo', 'Charlie', 'Local note'], 'only that batch went; the local memory stays');
  });
  test('backups keep provenance, removal records and batches; restore never invents provenance', () => {
    rec(h, archive([campaign([A1, C1], { withdrawn: [B1.id] })], { exported_at: '2026-12-20T00:00:00Z' }), true);
    const doc = h.svc.exportWorkspace('ws1');
    const h2 = harness();
    h2.svc.importWorkspace('ws1', doc, { replace: true });
    const e2 = h2.store.load('ws1').experiences[0];
    assert.deepEqual(e2.memories.map((m) => m.src && m.src.key).sort(), [`tt:${ID('camp', 1)}:${A1.id}`, `tt:${ID('camp', 1)}:${C1.id}`].sort());
    assert.equal(e2.mem_tombstones.length, 1);
    assert.equal(e2.mem_imports.length, 1);
    const h3 = harness();
    h3.svc.importWorkspace('ws1', doc, { replace: true });
    const stale = h3.mut((s) => I.importTimeTinker(h3.svc, s, s.experiences[0], archive([campaign([A1, B1, C1])])));
    assert.equal(stale.withdrawn_earlier, 1, 'the restored removal record still blocks the stale file');
    const forged = structuredClone(doc);
    forged.experiences[0].memories.push({ year: 2025, text: 'forged import', source: 'timetinker', src: { key: 'tt:x:y' } });
    const h4 = harness();
    h4.svc.importWorkspace('ws1', forged, { replace: true });
    const f = h4.store.load('ws1').experiences[0].memories.find((m) => m.text === 'forged import');
    assert.equal(f.src, undefined);
    assert.equal(f.hold, true, 'a timetinker memory without valid provenance is held off screens');
  });
});

describe('P2: copies made by earlier builds (no provenance) are held off screens', () => {
  test('migration holds them; a current archive with reuse consent confirms them; the rest can be removed', () => {
    const h = harness();
    h.mut((s, e) => {
      e.memories.push({ id: crypto.randomUUID(), year: 2025, q: '', text: 'old import, consent known later', nick: '', source: 'timetinker', created_at: NOW });
      e.memories.push({ id: crypto.randomUUID(), year: 2025, q: '', text: 'old import, event only', nick: '', source: 'timetinker', created_at: NOW });
      e.memories.push({ id: crypto.randomUUID(), year: 2024, q: '', text: 'old save from messages', nick: 'Guest', source: 'messages', created_at: NOW });
    });
    // A reload runs the migration (as a restart would).
    const h2 = { ...h, store: createStore(() => h.dir, { emptyState, normalise, flushDelayMs: 5 }) };
    return h.store.flush().then(() => {
      const e = h2.store.load('ws1').experiences[0];
      assert.deepEqual(e.memories.map((m) => [m.legacy, m.hold]), [['timetinker', true], ['timetinker', true], ['messages', true]]);
      const st0 = h2.store.load('ws1');
      assert.equal(F.display(st0, st0.experiences[0], XMAS, NOW, h.svc.codesFor).memories.length, 0, 'nothing held reaches a screen');
      const svc2 = createService({ store: h2.store, packs: PACKS, codes: codesLib.createCodes(Buffer.alloc(32, 7)), now: () => NOW });
      const out = h2.store.mutate('ws1', (s) => I.importTimeTinker(svc2, s, s.experiences[0], archive([campaign([entry({ original_text: 'old import, consent known later' })])])));
      assert.equal(out.confirmed_legacy, 1);
      const st1 = h2.store.load('ws1');
      assert.deepEqual(F.display(st1, st1.experiences[0], XMAS, NOW, svc2.codesFor).memories.map((m) => m.text), ['old import, consent known later']);
      const n = h2.store.mutate('ws1', (s) => I.removeImported(svc2, s, s.experiences[0], { legacy: true }));
      assert.equal(n, 2);
    });
  });
});

describe('H1 and M4: guest messages, nicknames and the "keep it" consent', () => {
  function guestSetup(attribution = true) {
    const h = harness();
    h.svc.updateExperience('ws1', h.id, { guests: { enabled: true, messages: true, attribution } });
    const send = (text, b = {}) => h.svc.guestMessage('ws1', h.id, 'g_' + crypto.randomBytes(12).toString('hex'), { text, consent: true, nick: 'Cousin Bram', ...b });
    return { h, send };
  }
  test('only messages whose guest ticked "keep it" become memories; demo messages never; host messages may', async () => {
    const { h, send } = guestSetup();
    send('guest, no keep');
    send('guest, keep', { keep_memory: true, show_name: true });
    h.svc.addAdminMessage('ws1', h.id, { text: 'from the hosts', nick: 'Mum' });
    h.svc.loadDemo('ws1', h.id);
    const ids = h.store.load('ws1').messages.filter((m) => m.status === 'pending').map((m) => m.id);
    await h.svc.moderate('ws1', { action: 'approve', ids });
    h.svc.memoryFromMessages('ws1', h.id, 2026);
    const saved = h.exp().memories.filter((m) => m.source === 'messages');
    assert.deepEqual(saved.map((m) => [m.text, m.nick]).sort(), [['from the hosts', 'Mum'], ['guest, keep', 'Cousin Bram']]);
    assert.ok(saved.every((m) => m.msg && m.kept_at));
  });
  test('hiding (or removing) the message removes the memory saved from it', async () => {
    const { h, send } = guestSetup();
    send('keep then hide', { keep_memory: true });
    const id = h.store.load('ws1').messages[0].id;
    await h.svc.moderate('ws1', { action: 'approve', ids: [id] });
    h.svc.memoryFromMessages('ws1', h.id, 2026);
    assert.equal(h.exp().memories.filter((m) => m.source === 'messages').length, 1);
    await h.svc.moderate('ws1', { action: 'hide', ids: [id] });
    assert.equal(h.exp().memories.filter((m) => m.source === 'messages').length, 0);
  });
  test('a guest is named only when they ticked the box, and only while the experience shows nicknames', async () => {
    const { h, send } = guestSetup(true);
    send('no box sent');
    send('box ticked', { show_name: true });
    send('box unticked', { show_name: false });
    const msgs = Object.fromEntries(h.store.load('ws1').messages.map((m) => [m.text, m.attributed]));
    assert.deepEqual(msgs, { 'no box sent': false, 'box ticked': true, 'box unticked': false });
    const off = guestSetup(false);
    off.send('attribution off', { show_name: true });
    assert.equal(off.h.store.load('ws1').messages[0].attributed, false, 'the box is not offered, so nobody chose it');
  });
});

describe('M5: replacing everything from a backup also removes the replaced photos', () => {
  test('photo records and files go', async () => {
    const h = harness();
    const dir = h.store.ensurePhotoDir('ws1');
    const pid = crypto.randomUUID();
    for (const v of ['display', 'thumb']) fs.writeFileSync(path.join(dir, `${pid}.${v}.jpg`), 'x');
    h.svc.addPhotoRecord('ws1', h.id, { id: pid, width: 10, height: 10, bytes: 2 }, { caption: 'c' });
    const doc = h.svc.exportWorkspace('ws1');
    let gone = [];
    const added = h.svc.importWorkspace('ws1', doc, { replace: true, onRemovedPhotos: (ids) => { gone = ids; } });
    assert.equal(added, 1);
    assert.deepEqual(gone, [pid]);
    assert.equal(h.store.load('ws1').photos.length, 0);
    for (const id of gone) await h.store.removePhotoFiles('ws1', id);
    for (const v of ['display', 'thumb']) assert.equal(fs.existsSync(h.store.photoPath('ws1', pid, v)), false);
  });
});
