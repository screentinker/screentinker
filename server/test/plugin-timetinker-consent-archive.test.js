'use strict';

/*
 * TimeTinker: display eligibility versus PORTABLE (public archive) eligibility.
 *
 * Finding P1 (independent review, 2026-12-20): an "event screens only" entry, once approved and
 * revealed, was written into the public archive, and from there could be imported elsewhere
 * (HolidayTinker memories) and outlive the event. The fix separates the two questions:
 *   - may a screen at THIS event show it?        feed.isDisplayable (unchanged)
 *   - may it leave the event in a portable file? feed.isPortable: displayable, a public visibility
 *     (not event_display), and the author's separate, explicit consent to reuse.
 * Historical entries are never broadened: they have no reuse consent, so they stay out of public
 * archives while staying on this event's screens. Backups (admin disaster recovery) keep everything.
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

const LIB = path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'lib');
const ttdb = require(path.join(LIB, 'db'));
const { createService } = require(path.join(LIB, 'service'));
const { createScheduler } = require(path.join(LIB, 'scheduler'));
const archive = require(path.join(LIB, 'archive'));
const feed = require(path.join(LIB, 'feed'));

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 20, 15, 0, 0);
const WS = 'ws-consent';

function world(db = ttdb.openMemory()) {
  const clock = { t: T0 };
  let mono = 0;
  const svc = createService({ db, secret: crypto.randomBytes(32), now: () => clock.t });
  const sched = createScheduler(svc, { monotonic: () => mono });
  return { db, svc, sched, clock, advance: (ms) => { clock.t += ms; mono += ms; } };
}
const key = () => crypto.randomBytes(24).toString('base64url');
function openCampaign(w, over = {}) {
  const c = w.svc.createCampaign(WS, 'user:1', { template: 'christmas', opens_at: T0, closes_at: T0 + DAY, reveal_at: T0 + 2 * DAY, ...over });
  w.svc.transitionCampaign(WS, 'user:1', c.id, 'collecting');
  return w.svc.campaignRow(WS, c.id);
}
function send(w, c, over = {}) {
  const q = w.svc.listQuestions(WS, c.id)[0];
  w.advance(6000);
  return w.svc.submit(w.svc.campaignById(c.id), key(), { question_id: q.id, text: 'Merry Christmas ' + crypto.randomBytes(3).toString('hex'), visibility: 'public_anonymous', consent_public: true, ...over });
}
function approveAll(w, c) {
  const ids = w.svc.listSubmissions(WS, c.id, { limit: 200, moderation: 'pending' }, {}).items.filter((i) => i.visibility !== 'private').map((i) => i.id);
  if (ids.length) w.svc.moderate(WS, 'user:1', ids, 'approve');
}
function reveal(w) { w.advance(DAY + MIN); w.sched.tick(); w.advance(DAY); w.sched.tick(); }
const texts = (doc) => doc.campaigns.flatMap((c) => c.entries.map((e) => e.original_text));

describe('P1: event-only entries never leave the event', () => {
  let w, c, ev, anonNoReuse, anonReuse, attrReuse;
  beforeEach(() => {
    w = world();
    c = openCampaign(w);
    ev = { text: 'EVENT-ONLY marker' }; send(w, c, { text: ev.text, visibility: 'event_display' });
    anonNoReuse = { text: 'ANON no reuse marker' }; send(w, c, { text: anonNoReuse.text });
    anonReuse = { text: 'ANON reuse marker' }; send(w, c, { text: anonReuse.text, consent_reuse: true, display_name: 'Aunt Mo' });
    attrReuse = { text: 'ATTRIBUTED reuse marker' }; send(w, c, { text: attrReuse.text, visibility: 'public_attributed', display_name: 'Uncle Bo', consent_reuse: true });
    approveAll(w, c);
    reveal(w);
  });

  test('the reproduction: approved, revealed event_display entry is NOT in the public archive', () => {
    const doc = archive.exportCampaigns(w.svc, WS, { scope: 'public' });
    assert.ok(!texts(doc).includes(ev.text), 'event-only text must not be exported');
    assert.ok(!JSON.stringify(doc).includes('EVENT-ONLY'), 'not anywhere in the file');
  });

  test('event-only entries are still shown on this event\'s screens', () => {
    const cc = w.svc.campaignById(c.id);
    const shown = w.svc.displayFeed(cc, { kind: 'reveal', limit: 100 }).entries.map((e) => e.text);
    assert.ok(shown.includes(ev.text), 'display eligibility unchanged');
    assert.ok(shown.includes(anonNoReuse.text));
  });

  test('public entries need the separate reuse consent to be portable; attribution preserved', () => {
    const doc = archive.exportCampaigns(w.svc, WS, { scope: 'public' });
    const t = texts(doc);
    assert.ok(!t.includes(anonNoReuse.text), 'no reuse consent: stays at the event');
    assert.ok(t.includes(anonReuse.text));
    assert.ok(t.includes(attrReuse.text));
    const entries = doc.campaigns[0].entries;
    const anon = entries.find((e) => e.original_text === anonReuse.text);
    const attr = entries.find((e) => e.original_text === attrReuse.text);
    assert.equal(anon.author.display_name, '', 'an anonymous author\'s handle is never exported');
    assert.equal(anon.author.attributed, false);
    assert.equal(attr.author.display_name, 'Uncle Bo');
    assert.equal(attr.author.attributed, true);
    for (const e of entries) { assert.equal(e.consent_reuse, true); assert.equal(e.consent_public, true); assert.ok(['public_anonymous', 'public_attributed'].includes(e.visibility)); }
    assert.equal(doc.consent_model, 'explicit-reuse-v1');
    assert.equal(doc.campaigns[0].complete, true);
    assert.ok(typeof doc.export_id === 'string' && doc.export_id.length >= 16);
  });

  test('backups (admin disaster recovery) still carry every entry, with its consent, and restore it', () => {
    const doc = archive.exportCampaigns(w.svc, WS, { scope: 'backup' });
    const t = texts(doc);
    for (const x of [ev, anonNoReuse, anonReuse, attrReuse]) assert.ok(t.includes(x.text));
    const reuse = Object.fromEntries(doc.campaigns[0].entries.map((e) => [e.original_text, e.consent_reuse]));
    assert.equal(reuse[ev.text], false); assert.equal(reuse[anonNoReuse.text], false); assert.equal(reuse[anonReuse.text], true);
    const w2 = world();
    w2.clock.t = w.clock.t;   // restored after the reveal (an import never reveals early)
    archive.importCampaigns(w2.svc, WS, 'user:1', doc);
    const again = archive.exportCampaigns(w2.svc, WS, { scope: 'public' });
    assert.deepEqual(texts(again).sort(), [anonReuse.text, attrReuse.text].sort(), 'restored consent is exactly the original');
  });
});

describe('P1: the submission rules for reuse consent', () => {
  let w, c;
  beforeEach(() => { w = world(); c = openCampaign(w); });
  test('reuse consent is refused for event-only, private and unconsented entries', () => {
    assert.throws(() => send(w, c, { visibility: 'event_display', consent_reuse: true }), (e) => e.code === 'reuse_not_allowed');
    assert.throws(() => send(w, c, { visibility: 'private', consent_public: false, consent_reuse: true }), (e) => e.code === 'reuse_not_allowed');
    assert.throws(() => send(w, c, { consent_public: false, consent_reuse: true }), (e) => e.status === 400);
  });
  test('reuse consent defaults to no, and the moderation list shows it', () => {
    send(w, c, {});
    send(w, c, { consent_reuse: true });
    const items = w.svc.listSubmissions(WS, c.id, { limit: 10 }, {}).items;
    assert.deepEqual(items.map((i) => i.consent_reuse).sort(), [false, true]);
  });
  test('excluded whatever the flag: pending, rejected, hidden, sealed, private', () => {
    const pend = send(w, c, { text: 'PENDING reuse', consent_reuse: true });
    send(w, c, { text: 'PRIVATE', visibility: 'private', consent_public: false });
    send(w, c, { text: 'REJECTED reuse', consent_reuse: true });
    send(w, c, { text: 'HIDDEN reuse', consent_reuse: true });
    const all = w.svc.listSubmissions(WS, c.id, { limit: 10 }, {}).items;
    const byText = (t) => all.find((i) => i.text === t).id;
    w.svc.moderate(WS, 'user:1', [byText('REJECTED reuse')], 'reject');
    w.svc.moderate(WS, 'user:1', [byText('HIDDEN reuse')], 'approve');
    w.svc.moderate(WS, 'user:1', [byText('HIDDEN reuse')], 'hide');
    assert.equal(archive.exportCampaigns(w.svc, WS, { scope: 'public' }).campaigns.length, 0, 'sealed: nothing at all');
    reveal(w);
    const t = texts(archive.exportCampaigns(w.svc, WS, { scope: 'public' }));
    assert.deepEqual(t, [], `nothing portable: ${t.join(', ')} (pending ${pend.receipt ? 'yes' : ''})`);
  });
});

describe('P2 support: withdrawals are stated, never inferred', () => {
  test('an entry hidden after an export is listed as withdrawn in the next public archive', () => {
    const w = world();
    const c = openCampaign(w);
    send(w, c, { text: 'KEEP me', consent_reuse: true });
    send(w, c, { text: 'WITHDRAW me', consent_reuse: true });
    approveAll(w, c);
    reveal(w);
    const first = archive.exportCampaigns(w.svc, WS, { scope: 'public' });
    const gone = first.campaigns[0].entries.find((e) => e.original_text === 'WITHDRAW me');
    assert.ok(gone);
    assert.deepEqual(first.campaigns[0].withdrawn, []);
    w.svc.moderate(WS, 'user:1', [gone.id], 'hide');
    const second = archive.exportCampaigns(w.svc, WS, { scope: 'public' });
    assert.deepEqual(texts(second), ['KEEP me']);
    assert.deepEqual(second.campaigns[0].withdrawn, [gone.id]);
    assert.equal(second.campaigns[0].complete, true);
    assert.ok(!JSON.stringify(second).includes('WITHDRAW me'), 'the withdrawn text is not in the file');
  });
  test('an export of chosen campaigns is marked partial at the top level', () => {
    const w = world();
    const c = openCampaign(w);
    send(w, c, { consent_reuse: true }); approveAll(w, c); reveal(w);
    const doc = archive.exportCampaigns(w.svc, WS, { scope: 'public', campaignIds: [c.id] });
    assert.equal(doc.all_campaigns, false);
    assert.equal(archive.exportCampaigns(w.svc, WS, { scope: 'public' }).all_campaigns, true);
  });
});

describe('historical consent is never broadened', () => {
  test('entries from before migration 5 have no reuse consent and stay out of public archives', () => {
    const Database = ttdb.loadDriver();
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    ttdb.migrate(db, { upTo: 4 });
    const w = world(db);
    // Written with the schema-4 code path: no consent_reuse column yet.
    const c = openCampaign(w);
    const q = w.svc.listQuestions(WS, c.id)[0];
    db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_id, question_text, participant_id, kind, text, display_name,
      visibility, consent_public, moderation, receipt_hash, dedupe_hash, request_id, created_at, moderated_at)
      VALUES ('old-1', ?, ?, ?, ?, NULL, 'message', 'OLD public entry', '', 'public_anonymous', 1, 'approved', ?, 'd1', NULL, ?, ?)`)
      .run(c.id, WS, q.id, q.text, crypto.randomBytes(32).toString('hex'), T0 + 1000, T0 + 2000);
    ttdb.migrate(db);
    assert.equal(db.prepare('SELECT consent_reuse FROM submissions WHERE id = ?').get('old-1').consent_reuse, 0);
    reveal(w);
    assert.deepEqual(texts(archive.exportCampaigns(w.svc, WS, { scope: 'public' })), []);
    assert.ok(w.svc.displayFeed(w.svc.campaignById(c.id), { kind: 'reveal', limit: 10 }).entries.some((e) => e.text === 'OLD public entry'), 'still on the event screens');
  });
  test('the database refuses to broaden consent or change visibility, but allows withdrawing it', () => {
    const w = world();
    const c = openCampaign(w);
    send(w, c, { text: 'A' });
    send(w, c, { text: 'B', consent_reuse: true });
    const id = (t) => w.db.prepare('SELECT id FROM submissions WHERE text = ?').get(t).id;
    assert.throws(() => w.db.prepare('UPDATE submissions SET consent_reuse = 1 WHERE id = ?').run(id('A')), /never broadened/);
    assert.throws(() => w.db.prepare("UPDATE submissions SET visibility = 'public_attributed' WHERE id = ?").run(id('A')), /never broadened/);
    w.db.prepare('UPDATE submissions SET consent_reuse = 0 WHERE id = ?').run(id('B'));
    assert.equal(w.db.prepare('SELECT consent_reuse FROM submissions WHERE id = ?').get(id('B')).consent_reuse, 0);
  });
});

describe('archive size limits match what a workspace can hold', () => {
  test('a backup includes every campaign (more than 200), and import accepts it', () => {
    const w = world();
    for (let i = 0; i < 230; i++) w.svc.createCampaign(WS, 'user:1', { template: 'blank', name: 'c' + i });
    const doc = archive.exportCampaigns(w.svc, WS, { scope: 'backup' });
    assert.equal(doc.campaigns.length, 230);
    const w2 = world();
    assert.equal(archive.importCampaigns(w2.svc, WS, 'user:1', doc).campaigns, 230);
  });
});

describe('the display feed filter is unchanged for screens', () => {
  test('isPortable implies isDisplayable, never the reverse for event_display', () => {
    const c = { id: 'c1', status: 'revealed', reveal_at: 1, revealed_at: 1 };
    const base = { campaign_id: 'c1', moderation: 'approved', consent_public: 1 };
    assert.equal(feed.isDisplayable({ ...base, visibility: 'event_display', consent_reuse: 1 }, c, 10), true);
    assert.equal(feed.isPortable({ ...base, visibility: 'event_display', consent_reuse: 1 }, c, 10), false);
    assert.equal(feed.isPortable({ ...base, visibility: 'public_anonymous', consent_reuse: 0 }, c, 10), false);
    assert.equal(feed.isPortable({ ...base, visibility: 'public_anonymous', consent_reuse: 1 }, c, 10), true);
    assert.equal(feed.isPortable({ ...base, visibility: 'public_anonymous', consent_reuse: 1, moderation: 'hidden' }, c, 10), false);
  });
});

describe('erasure on request (an organizer can honour "ask an organizer to remove it")', () => {
  test('deleting one entry removes it, its prediction, votes and coin links, and the participant when nothing else remains', () => {
    const w = world();
    const c = openCampaign(w, { template: 'cyphercon' });
    const pq = w.svc.listQuestions(WS, c.id).find((q) => q.kind === 'prediction');
    w.advance(6000);
    w.svc.submit(w.svc.campaignById(c.id), key(), { question_id: pq.id, text: 'ERASE-ME prediction', visibility: 'public_attributed', consent_public: true, display_name: 'erase_handle' });
    send(w, c, { text: 'KEEP-ME' });
    const sid = w.db.prepare("SELECT id, participant_id FROM submissions WHERE text = 'ERASE-ME prediction'").get();
    assert.ok(w.db.prepare("SELECT 1 FROM predictions WHERE source_id = ?").get(sid.id));
    assert.throws(() => w.svc.deleteSubmission('ws-other', 'user:2', sid.id), (e) => e.status === 404, 'another workspace: 404');
    assert.deepEqual(w.svc.deleteSubmission(WS, 'user:1', sid.id), { deleted: true });
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE id = ?').get(sid.id).n, 0);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM predictions WHERE source_id = ?").get(sid.id).n, 0);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM participants WHERE id = ?').get(sid.participant_id).n, 0, 'the name holder goes too');
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM submissions WHERE text = 'KEEP-ME'").get().n, 1);
    const audit = JSON.stringify(w.db.prepare('SELECT * FROM audit_log').all());
    assert.ok(audit.includes('submission.deleted'));
    assert.ok(!audit.includes('ERASE-ME') && !audit.includes('erase_handle'), 'the audit entry holds no text or name');
    assert.throws(() => w.svc.deleteSubmission(WS, 'user:1', sid.id), (e) => e.status === 404);
  });
  test('the on-disk database overwrites deleted content (secure_delete)', () => {
    const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'tt-sd-'));
    const db = ttdb.open(dir);
    try { assert.equal(Number(Object.values(db.prepare('PRAGMA secure_delete').get())[0]), 1); }
    finally { db.close(); require('node:fs').rmSync(dir, { recursive: true, force: true }); }
  });
});
