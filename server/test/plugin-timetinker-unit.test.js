'use strict';

/*
 * TimeTinker (plugins/timetinker) business rules, against its own in-memory database with a fake
 * clock: the full lifecycle, privacy of sealed and private entries, the display filter, moderation,
 * the scheduler's idempotency and restart behaviour, duplicates and limits, predictions, votes,
 * challenge coins, capsules, workspace isolation and deletion, and archive export / import.
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');

const LIB = path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'lib');
const ttdb = require(path.join(LIB, 'db'));
const { createService } = require(path.join(LIB, 'service'));
const { createScheduler } = require(path.join(LIB, 'scheduler'));
const archive = require(path.join(LIB, 'archive'));
const render = require(path.join(LIB, 'render'));
const feed = require(path.join(LIB, 'feed'));
const M = require(path.join(LIB, 'model'));
const acorn = require('acorn');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2027, 3, 15, 15, 0, 0);   // CypherCon 2027-ish

function world() {
  const clock = { t: T0 };
  let mono = 0;
  const db = ttdb.openMemory();
  const secret = crypto.randomBytes(32);
  const svc = createService({ db, secret, now: () => clock.t });
  const sched = createScheduler(svc, { monotonic: () => mono });
  const advance = (ms) => { clock.t += ms; mono += ms; };
  return { db, svc, sched, clock, advance, secret };
}
const key = () => crypto.randomBytes(24).toString('base64url');
const WS = 'ws-aaaa';
const WS2 = 'ws-bbbb';
const ctx = (ws) => ({ escapeHtml: (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), workspaceId: ws });

function openCampaign(w, overrides = {}) {
  const c = w.svc.createCampaign(WS, 'user:1', {
    template: 'cyphercon', opens_at: T0, closes_at: T0 + 2 * DAY, reveal_at: T0 + 365 * DAY, ...overrides,
  });
  w.svc.transitionCampaign(WS, 'user:1', c.id, 'collecting');
  return w.svc.campaignRow(WS, c.id);
}
function send(w, c, k, over = {}) {
  const q = w.svc.listQuestions(c.workspace_id, c.id)[0];
  return w.svc.submit(w.svc.campaignById(c.id), k, { question_id: q.id, text: 'Quantum breaks RSA-2048', visibility: 'public_anonymous', consent_public: true, ...over });
}

describe('lifecycle', () => {
  let w;
  beforeEach(() => { w = world(); });

  test('create, collect, moderate, seal, reveal, vote, outcome, archive, export, restore', () => {
    const c = openCampaign(w, { settings: { voting_enabled: true } });
    const qs = w.svc.listQuestions(WS, c.id);
    assert.equal(qs.length, 6, 'CypherCon template brings its six questions');
    const r1 = send(w, c, key(), { display_name: 'zer0cool', visibility: 'public_attributed' });
    w.advance(10 * 1000);
    const r2 = send(w, c, key(), { text: 'Floppy disks, finally', question_id: qs[1].id });
    const r3 = send(w, c, key(), { text: 'my secret plans', visibility: 'private', consent_public: false });
    assert.match(r1.receipt, /^TT-[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/);
    const list = w.svc.listSubmissions(WS, c.id, {}, {});
    assert.equal(list.total, 3);
    const priv = list.items.find((i) => i.visibility === 'private');
    assert.equal(priv.text, null, 'a private entry is sealed even to moderators');
    const pub = list.items.filter((i) => i.visibility !== 'private');
    w.svc.moderate(WS, 'user:1', pub.map((i) => i.id), 'approve');
    // Sealed: no feed entries, no receipt text
    w.advance(2 * DAY);
    assert.equal(w.sched.tick().sealed, 1);
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'scheduled');
    const sealedFeed = w.svc.displayFeed(w.svc.campaignById(c.id));
    assert.equal(sealedFeed.revealed, false);
    assert.deepEqual(sealedFeed.entries, []);
    assert.equal(w.svc.receiptLookup(w.svc.campaignById(c.id), r1.receipt).text, null);
    assert.throws(() => send(w, c, key()), (e) => e.code === 'closed');
    // Reveal
    w.advance(365 * DAY);
    assert.equal(w.sched.tick().revealed, 1);
    const f = w.svc.displayFeed(w.svc.campaignById(c.id), { kind: 'all' });
    assert.equal(f.revealed, true);
    assert.equal(f.entries.length, 2);
    assert.ok(!JSON.stringify(f).includes('my secret plans'), 'private text never reaches a feed');
    assert.equal(f.entries.find((e) => e.text.includes('RSA')).by, 'zer0cool');
    assert.equal(f.entries.find((e) => e.text.includes('Floppy')).by, '', 'anonymous stays anonymous');
    assert.equal(w.svc.receiptLookup(w.svc.campaignById(c.id), r1.receipt.toLowerCase()).text, 'Quantum breaks RSA-2048');
    assert.equal(w.svc.receiptLookup(w.svc.campaignById(c.id), r3.receipt).shown_publicly, false);
    // Vote + outcome
    const preds = w.svc.listPredictions(WS, c.id, {});
    const p = preds.find((x) => x.prediction && x.prediction.includes('RSA'));
    const voter = key();
    w.svc.vote(w.svc.campaignById(c.id), voter, p.id, 'incorrect');
    w.svc.vote(w.svc.campaignById(c.id), voter, p.id, 'technically');   // changed mind: still one vote
    w.svc.vote(w.svc.campaignById(c.id), key(), p.id, 'correct');
    w.svc.recordOutcome(WS, 'user:1', p.id, { actual_text: 'RSA-2048 still stands', verdict: 'incorrect' });
    const f2 = w.svc.displayFeed(w.svc.campaignById(c.id), { kind: 'then_now' });
    assert.equal(f2.then_now.length, 1);
    assert.equal(f2.then_now[0].prediction, 'Quantum breaks RSA-2048', 'the original prediction is preserved');
    assert.equal(f2.then_now[0].votes.total, 2);
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id), { kind: 'leaderboard' }).leaderboard[0].votes.technically, 1);
    // Archive, export, restore into another workspace
    w.svc.transitionCampaign(WS, 'user:1', c.id, 'archived');
    const doc = archive.exportCampaigns(w.svc, WS, { scope: 'backup' });
    assert.equal(doc.format, 'timetinker-archive');
    assert.equal(doc.version, 1);
    const e = doc.campaigns[0].entries.find((x) => x.original_text.includes('RSA'));
    assert.equal(e.prediction.outcome.actual_text, 'RSA-2048 still stands');
    assert.equal(e.author.display_name, 'zer0cool');
    assert.ok(Array.isArray(e.revisions) && Array.isArray(e.media));
    assert.ok(!JSON.stringify(doc).includes('key_hash'), 'no participant key hashes in an archive');
    const sum = archive.importCampaigns(w.svc, WS2, 'user:9', JSON.parse(JSON.stringify(doc)));
    assert.equal(sum.campaigns, 1);
    assert.equal(sum.entries, 3);
    const restored = w.svc.listCampaigns(WS2)[0];
    assert.notEqual(restored.id, c.id, 'restored as new records');
    assert.equal(restored.status, 'archived');
    assert.equal(w.svc.displayFeed(w.svc.campaignRow(WS2, restored.id)).entries.length, 2);
    const rf = w.svc.displayFeed(w.svc.campaignRow(WS2, restored.id), { kind: 'then_now' });
    assert.equal(rf.then_now[0].votes.total, 2, 'votes travel as counts');
  });

  test('never early: no reveal before reveal_at, by operator, scheduler or update', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR });
    send(w, c, key());
    w.svc.moderate(WS, 'u', w.svc.listSubmissions(WS, c.id, {}, {}).items.map((i) => i.id), 'approve');
    w.svc.transitionCampaign(WS, 'u', c.id, 'sealed');
    assert.throws(() => w.svc.transitionCampaign(WS, 'u', c.id, 'revealed'), (e) => e.code === 'too_early');
    assert.throws(() => w.svc.updateCampaign(WS, 'u', c.id, { reveal_at: T0 - MIN }), /future/);
    w.advance(2 * HOUR - 1);
    assert.equal(w.sched.tick().revealed, 0);
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id)).entries.length, 0);
    // A row forced to "revealed" with a future reveal_at still shows nothing (double check in the feed).
    w.db.prepare("UPDATE campaigns SET status = 'revealed', revealed_at = ? WHERE id = ?").run(w.clock.t, c.id);
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id)).revealed, false);
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id)).entries.length, 0);
    w.advance(1);
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id)).entries.length, 1);
  });

  test('a reveal missed while the server was down happens on the first tick after, once', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR });
    w.advance(30 * DAY);   // "downtime" past the deadline AND the reveal
    const r1 = w.sched.tick();
    assert.equal(r1.sealed, 1);
    assert.equal(r1.revealed, 1, 'sealed and revealed in the FIRST pass (finding A1)');
    assert.equal(w.sched.tick().revealed, 0, 'a second tick changes nothing');
    // A fresh scheduler (a restart) over the same database changes nothing either.
    const again = createScheduler(w.svc, { monotonic: () => 0 });
    assert.deepEqual({ ...again.tick(), held: false }, { sealed: 0, revealed: 0, archived: 0, purged: 0, held: false });
    const ev = w.db.prepare("SELECT * FROM reveal_events WHERE target_id = ? AND action = 'reveal'").all(c.id);
    assert.equal(ev.length, 1);
    assert.ok(ev[0].late_ms >= 29 * DAY, 'lateness is recorded');
  });

  test('two schedulers at once cannot reveal twice', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR });
    w.svc.transitionCampaign(WS, 'u', c.id, 'scheduled');
    w.advance(3 * HOUR);
    const a = createScheduler(w.svc, { monotonic: () => 0 });
    const b = createScheduler(w.svc, { monotonic: () => 0 });
    const n = a.tick().revealed + b.tick().revealed + w.sched.tick().revealed;
    assert.equal(n, 1);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM reveal_events WHERE target_id = ?').get(c.id).n, 1);
  });

  test('a forward wall-clock jump holds reveals for two ticks, then reveals', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR });
    w.svc.transitionCampaign(WS, 'u', c.id, 'scheduled');
    w.sched.tick();
    w.clock.t += 3 * HOUR;   // wall clock only: the monotonic clock did not move
    assert.equal(w.sched.tick().held, true);
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'scheduled');
    w.sched.tick();
    assert.equal(w.sched.tick().revealed, 1);
  });

  test('expired campaign archives; retention purges it', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR, expires_at: T0 + 3 * HOUR, settings: { retention_days: 1 } });
    send(w, c, key());
    w.advance(HOUR); w.sched.tick();
    w.advance(HOUR); w.sched.tick();
    w.advance(HOUR); assert.equal(w.sched.tick().archived, 1);
    w.advance(DAY); assert.equal(w.sched.tick().purged, 1);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM submissions').get().n, 0);
  });

  test('empty campaign: opens only with a question, reveals with an empty feed', () => {
    const c = w.svc.createCampaign(WS, 'u', { template: 'blank', questions: [], reveal_at: T0 + DAY, closes_at: T0 + HOUR });
    assert.throws(() => w.svc.transitionCampaign(WS, 'u', c.id, 'collecting'), /question/);
    w.svc.addQuestion(WS, 'u', c.id, { text: 'Hello?' });
    w.svc.transitionCampaign(WS, 'u', c.id, 'collecting');
    w.advance(DAY); w.sched.tick(); w.sched.tick();
    const f = w.svc.displayFeed(w.svc.campaignById(c.id));
    assert.equal(f.revealed, true);
    assert.deepEqual(f.entries, []);
  });
});

describe('participants', () => {
  let w;
  beforeEach(() => { w = world(); });

  test('consent, visibility, names, duplicates, retries, limits', () => {
    const c = openCampaign(w, { settings: { per_participant: 2 } });
    const k = key();
    assert.throws(() => send(w, c, k, { consent_public: false }), (e) => e.code === 'consent_required');
    assert.throws(() => send(w, c, k, { visibility: 'public_attributed' }), (e) => e.code === 'name_required');
    assert.throws(() => send(w, c, 'short'), (e) => e.code === 'no_participant');
    const a = send(w, c, k, { request_id: 'req-00000001' });
    const replay = send(w, c, k, { request_id: 'req-00000001' });
    assert.equal(replay.receipt, a.receipt, 'a retried request gets the same receipt');
    assert.equal(replay.replay, true);
    assert.throws(() => send(w, c, k, { text: 'b' }), (e) => e.code === 'too_fast');
    w.advance(10 * 1000);
    assert.throws(() => send(w, c, k), (e) => e.code === 'duplicate');
    send(w, c, k, { text: 'second' });
    w.advance(10 * 1000);
    assert.throws(() => send(w, c, k, { text: 'third' }), (e) => e.code === 'participant_limit');
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM submissions').get().n, 2);
  });

  test('text is length-capped, control characters removed, markup kept as inert text', () => {
    const c = openCampaign(w, { settings: { max_chars: 40 } });
    assert.throws(() => send(w, c, key(), { text: 'x'.repeat(41) }), /longer than 40/);
    send(w, c, key(), { text: '<script>alert(1)</script>\u0000‮' });
    const row = w.db.prepare('SELECT text FROM submissions').get();
    assert.equal(row.text, '<script>alert(1)</script>');
    w.svc.moderate(WS, 'u', [w.db.prepare('SELECT id FROM submissions').get().id], 'approve');
  });

  test('simultaneous submissions from many phones all land, each with its own receipt', () => {
    const c = openCampaign(w);
    const receipts = new Set();
    for (let i = 0; i < 300; i++) receipts.add(send(w, c, key(), { text: `prediction ${i}` }).receipt);
    assert.equal(receipts.size, 300);
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id)).stats.entries, 300);
  });

  test('not open yet and closed are refused', () => {
    const c = w.svc.createCampaign(WS, 'u', { template: 'christmas', opens_at: T0 + HOUR, closes_at: T0 + 2 * HOUR, reveal_at: T0 + DAY });
    assert.throws(() => send(w, w.svc.campaignRow(WS, c.id), key()), (e) => e.code === 'not_open');
    w.svc.transitionCampaign(WS, 'u', c.id, 'collecting');
    assert.throws(() => send(w, w.svc.campaignRow(WS, c.id), key()), (e) => e.code === 'not_open');
    w.advance(HOUR);
    send(w, w.svc.campaignRow(WS, c.id), key());
    w.advance(HOUR);
    assert.throws(() => send(w, w.svc.campaignRow(WS, c.id), key()), (e) => e.code === 'closed');
  });
});

describe('moderation', () => {
  let w;
  beforeEach(() => { w = world(); });

  test('unapproved never displays; revoking removes it from the next feed; history is kept', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR });
    send(w, c, key(), { text: 'one' }); send(w, c, key(), { text: 'two' }); send(w, c, key(), { text: 'three' });
    const ids = w.svc.listSubmissions(WS, c.id, {}, {}).items.map((i) => i.id);
    w.svc.moderate(WS, 'mod', [ids[0], ids[1]], 'approve');
    w.svc.moderate(WS, 'mod', [ids[2]], 'reject', 'off topic');
    w.advance(3 * HOUR); w.sched.tick(); w.sched.tick();
    let f = w.svc.displayFeed(w.svc.campaignById(c.id));
    assert.equal(f.entries.length, 2);
    w.svc.moderate(WS, 'mod', [ids[0]], 'hide', 'asked to be removed');
    f = w.svc.displayFeed(w.svc.campaignById(c.id));
    assert.equal(f.entries.length, 1);
    w.svc.moderate(WS, 'mod', [ids[0]], 'restore');
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id)).entries.length, 2);
    const h = w.svc.moderationHistory(WS, ids[0]);
    assert.deepEqual(h.map((x) => x.action), ['approve', 'hide', 'restore']);
    assert.equal(h[1].reason, 'asked to be removed');
    assert.ok(!w.svc.listAudit(WS).some((a) => /one|two|three/.test(a.detail)), 'the audit log holds no message text');
  });

  test('moderation is independent of the lifecycle and of other workspaces', () => {
    const c = openCampaign(w);
    send(w, c, key());
    const id = w.svc.listSubmissions(WS, c.id, {}, {}).items[0].id;
    assert.throws(() => w.svc.moderate(WS2, 'x', [id], 'approve'), (e) => e.status === 404);
    w.svc.moderate(WS, 'm', [id], 'approve');
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'collecting');
  });

  test('moderation can be turned off explicitly; still only consented public entries display', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR, settings: { require_moderation: false } });
    send(w, c, key(), { text: 'auto' });
    send(w, c, key(), { text: 'private one', visibility: 'private', consent_public: false });
    w.advance(3 * HOUR); w.sched.tick(); w.sched.tick();
    assert.deepEqual(w.svc.displayFeed(w.svc.campaignById(c.id)).entries.map((e) => e.text), ['auto']);
  });
});

describe('isolation, codes, widgets', () => {
  let w;
  beforeEach(() => { w = world(); });

  test('another workspace gets 404 for every id', () => {
    const c = openCampaign(w);
    send(w, c, key());
    for (const fn of [
      () => w.svc.getCampaign(WS2, c.id), () => w.svc.updateCampaign(WS2, 'x', c.id, { name: 'pwn' }),
      () => w.svc.deleteCampaign(WS2, 'x', c.id), () => w.svc.transitionCampaign(WS2, 'x', c.id, 'sealed'),
      () => w.svc.listSubmissions(WS2, c.id), () => w.svc.analytics(WS2, c.id), () => w.svc.campaignCodes(WS2, c.id),
      () => w.svc.listQuestions(WS2, c.id),
    ]) assert.throws(fn, (e) => e.status === 404);
    assert.equal(w.svc.listCampaigns(WS2).length, 0);
  });

  test('codes: purpose-bound, MAC-checked, revoked by rotation', () => {
    const c = openCampaign(w);
    const codes = w.svc.campaignCodes(WS, c.id);
    assert.ok(w.svc.campaignForCode(codes.submit_code, 'submit'));
    assert.equal(w.svc.campaignForCode(codes.submit_code, 'display'), null, 'a submit code is not a display code');
    const forged = codes.display_code.slice(0, -2) + (codes.display_code.endsWith('AA') ? 'BB' : 'AA');
    assert.equal(w.svc.campaignForCode(forged, 'display'), null);
    w.svc.rotateCodes(WS, 'u', c.id);
    assert.equal(w.svc.campaignForCode(codes.display_code, 'display'), null, 'rotation revokes old codes');
  });

  test('widget pages carry no entry text, even after the reveal, and refuse another workspace\'s code', () => {
    const c = openCampaign(w, { closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR });
    send(w, c, key(), { text: 'SECRET-PREDICTION-TEXT' });
    w.svc.moderate(WS, 'm', w.svc.listSubmissions(WS, c.id, {}, {}).items.map((i) => i.id), 'approve');
    const code = w.svc.campaignCodes(WS, c.id).display_code;
    for (const phase of ['collecting', 'revealed']) {
      if (phase === 'revealed') { w.advance(3 * HOUR); w.sched.tick(); w.sched.tick(); }
      for (const wd of render.WIDGETS) {
        const html = render.renderWidget(wd.type, { display_code: code }, ctx(WS), w.svc);
        assert.match(html, /<!DOCTYPE html>/);
        assert.ok(!html.includes('SECRET-PREDICTION-TEXT'), `${wd.type} (${phase}) must not bake entries`);
        for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => acorn.parse(m[1], { ecmaVersion: 5 }), `${wd.type}: inline script is ES5 (old Tizen and webOS)`);
      }
    }
    const other = render.renderWidget('timetinker-reveal', { display_code: code }, ctx(WS2), w.svc);
    assert.match(other, /paste a display code/);
    assert.ok(!other.includes(c.name));
  });

  test('the phone pages and the shared time helper are ES5 (kiosks and old tablets)', () => {
    for (const f of ['participant-common.js', 'participant-strings.js', 'submit.js', 'vote.js', 'tz.js']) {
      const src = fs.readFileSync(path.join(LIB, '..', 'public', f), 'utf8');
      assert.doesNotThrow(() => acorn.parse(src, { ecmaVersion: 5 }), f);
    }
  });

  test('participation widget draws a QR code for the submission address', () => {
    const c = openCampaign(w, { base_url: 'http://192.168.1.50:3001' });
    const html = render.renderWidget('timetinker-participate', { display_code: w.svc.campaignCodes(WS, c.id).display_code }, ctx(WS), w.svc);
    assert.match(html, /<svg[^>]+viewBox/);
    assert.match(html, /What will be the biggest cybersecurity story of 2028\?/);
  });

  test('campaign names with markup are escaped in widget pages', () => {
    const c = openCampaign(w, { name: '</script><img src=x onerror=alert(1)>' });
    const html = render.renderWidget('timetinker-countdown', { display_code: w.svc.campaignCodes(WS, c.id).display_code }, ctx(WS), w.svc);
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!/<\/script><img/.test(html));
  });
});

describe('capsules', () => {
  let w;
  beforeEach(() => { w = world(); });

  test('private to the owner, sealed until revealed, original prediction preserved, revisions kept', () => {
    const cap = w.svc.createCapsule(WS, 'alice', { type: 'prediction', title: 'Me in 2028', reveal_at: T0 + DAY });
    assert.equal(cap.visibility, 'private');
    w.svc.addEntry(WS, 'alice', cap.id, { text: 'I will run a marathon' });
    const e = w.svc.getCapsule(WS, 'alice', cap.id).entries[0];
    w.svc.updateEntry(WS, 'alice', e.id, { text: 'I will run a half marathon' });
    assert.throws(() => w.svc.getCapsule(WS, 'bob', cap.id), (x) => x.status === 404);
    assert.throws(() => w.svc.getCapsule(WS2, 'alice', cap.id), (x) => x.status === 404);
    w.svc.transitionCapsule(WS, 'alice', cap.id, 'scheduled');
    const sealed = w.svc.getCapsule(WS, 'alice', cap.id);
    assert.equal(sealed.readable, false);
    assert.deepEqual(sealed.entries, [], 'even the owner cannot read a sealed capsule');
    assert.throws(() => w.svc.addEntry(WS, 'alice', cap.id, { text: 'late' }), (x) => x.code === 'sealed');
    w.advance(DAY);
    w.sched.tick();
    const open = w.svc.getCapsule(WS, 'alice', cap.id);
    assert.equal(open.status, 'revealed');
    assert.equal(open.entries[0].text, 'I will run a half marathon');
    assert.equal(open.predictions[0].original_text, 'I will run a half marathon');
    assert.equal(w.svc.inbox(WS, 'alice').length, 1, 'a "your capsule opened" notice is queued once');
    w.sched.tick();
    assert.equal(w.svc.inbox(WS, 'alice').length, 1);
    const doc = archive.exportCapsules(w.svc, WS, 'alice');
    assert.equal(doc.capsules[0].entries[0].revisions.length, 2);
    assert.equal(archive.exportCapsules(w.svc, WS, 'bob').capsules.length, 0);
  });
});

describe('challenge coins', () => {
  let w;
  beforeEach(() => { w = world(); });

  test('serials are public and grant nothing; claim codes link entries across campaigns', () => {
    const b = w.svc.createArtifactBatch(WS, 'admin', { prefix: 'cc27-fn', count: 50, label: 'Fallen Network' });
    assert.equal(b.items[41].serial, 'CC27-FN-0042');
    assert.match(b.csv, /^serial,claim_code\nCC27-FN-0001,CLAIM-/);
    assert.ok(!w.db.prepare('SELECT * FROM physical_artifacts').all().some((r) => JSON.stringify(r).includes(b.items[0].claim_code)), 'only hashes are stored');
    const c1 = openCampaign(w);
    assert.throws(() => send(w, c1, key(), { artifact: { serial: 'CC27-FN-0042', claim_code: 'CLAIM-WRONG' } }), (e) => e.code === 'bad_claim');
    send(w, c1, key(), { artifact: { serial: 'CC27-FN-0042', claim_code: b.items[41].claim_code.toLowerCase() } });
    const c2 = openCampaign(w);
    send(w, c2, key(), { text: 'next year', artifact: { serial: 'cc27-fn-0042', claim_code: b.items[41].claim_code } });
    const a = w.svc.getArtifact(WS, w.svc.listArtifacts(WS, { q: '0042' }).items[0].id);
    assert.equal(a.links.length, 2);
    assert.ok(a.links.every((l) => l.text === null), 'sealed entries stay sealed on the coin page');
    const more = w.svc.createArtifactBatch(WS, 'admin', { prefix: 'CC27-FN', count: 2 });
    assert.equal(more.items[0].serial, 'CC27-FN-0051', 'numbering continues');
    assert.throws(() => w.svc.claimArtifact(WS2, { serial: 'CC27-FN-0042', claim_code: b.items[41].claim_code }), (e) => e.code === 'bad_claim');
  });
});

describe('workspaces, import validation, demo', () => {
  let w;
  beforeEach(() => { w = world(); });

  test('a workspace that comes back during the grace period keeps its data', () => {
    const c = openCampaign(w);
    w.svc.createCampaign(WS2, 'u', { template: 'blank', reveal_at: T0 + DAY });
    assert.equal(w.svc.sweep((id) => id !== WS), 0);
    w.advance(3 * DAY);
    assert.equal(w.svc.sweep(() => true), 0, 'it exists again (core DB restored too)');
    w.advance(30 * DAY);
    assert.equal(w.svc.sweep((id) => id !== WS), 0, 'a new grace period starts from scratch');
    assert.ok(w.svc.getCampaign(WS, c.id));
  });

  test('deleting a workspace removes everything of it and nothing else; sweep only on definite false', () => {
    const c = openCampaign(w);
    send(w, c, key());
    w.svc.createCapsule(WS, 'alice', { title: 'x' });
    w.svc.createArtifactBatch(WS, 'a', { prefix: 'AB', count: 3 });
    const c2 = w.svc.createCampaign(WS2, 'u', { template: 'blank', reveal_at: T0 + DAY });
    assert.equal(w.svc.sweep(() => null), 0, 'cannot tell: keep');
    assert.equal(w.svc.sweep(() => false), 0, 'every workspace missing (a restore onto the wrong server): keep');
    assert.equal(w.svc.sweep((id) => (id === WS ? false : true)), 0, 'first seen missing: grace period starts');
    w.advance(6 * DAY);
    assert.equal(w.svc.sweep((id) => (id === WS ? false : true)), 0, 'still inside the grace period');
    assert.equal(w.svc.campaignRow(WS, c.id).id, c.id);
    w.advance(DAY);
    assert.equal(w.svc.sweep((id) => (id === WS ? false : true)), 1, 'missing for the whole grace period: deleted');
    for (const t of ['campaigns', 'submissions', 'capsules', 'physical_artifacts', 'questions', 'participants', 'audit_log']) {
      assert.equal(w.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE workspace_id = ?`).get(WS).n, 0, t);
    }
    assert.ok(w.svc.getCampaign(WS2, c2.id));
  });

  test('malformed archives are refused whole; imports never reveal early or reopen collection', () => {
    for (const bad of [null, [], { format: 'x' }, { format: 'timetinker-archive', version: 99, scope: 'backup' },
      { format: 'timetinker-archive', version: 1, scope: 'backup', campaigns: [{ name: '' }] },
      { format: 'timetinker-archive', version: 1, scope: 'backup', campaigns: [{ name: 'a', timezone: 'Mars/Olympus' }] },
      { format: 'timetinker-archive', version: 1, scope: 'backup', campaigns: [{ name: 'a', questions: [{ text: 'q' }], entries: [{ original_text: 'x'.repeat(5000) }] }] },
    ]) {
      assert.throws(() => archive.importCampaigns(w.svc, WS, 'u', bad), (e) => e.status === 400);
    }
    assert.equal(w.svc.listCampaigns(WS).length, 0, 'nothing half-imported');
    const doc = { format: 'timetinker-archive', version: 1, scope: 'backup', campaigns: [
      { name: 'Future', status: 'revealed', reveal_at: new Date(T0 + 10 * DAY).toISOString(), revealed_at: new Date(T0).toISOString(),
        questions: [{ id: 'q', text: 'q?' }], entries: [{ question_id: 'q', original_text: 'early?', visibility: 'public_anonymous', consent_public: true, moderation: 'approved' }] },
      { name: 'Open', status: 'collecting', reveal_at: new Date(T0 + 10 * DAY).toISOString(), questions: [{ text: 'q?' }] },
    ] };
    archive.importCampaigns(w.svc, WS, 'u', doc);
    const [a, b] = w.svc.listCampaigns(WS).sort((x, y) => x.name.localeCompare(y.name));
    assert.equal(a.name, 'Future');
    assert.equal(a.status, 'scheduled', 'a future reveal stays sealed');
    assert.equal(w.svc.displayFeed(w.svc.campaignRow(WS, a.id)).entries.length, 0);
    assert.equal(b.status, 'draft', 'collection is never reopened by an import');
  });

  test('demo mode is a separate, flagged campaign on the real clock', () => {
    const real = openCampaign(w);
    const d = w.svc.startDemo(WS, 'u', { collect_seconds: 60, reveal_after_seconds: 30 });
    assert.equal(d.demo, true);
    assert.equal(d.status, 'collecting');
    assert.match(d.name, /^DEMO: /);
    send(w, w.svc.campaignRow(WS, d.id), key());
    w.svc.moderate(WS, 'm', w.svc.listSubmissions(WS, d.id, {}, {}).items.map((i) => i.id), 'approve');
    w.advance(61 * 1000); w.sched.tick();
    w.advance(30 * 1000); w.sched.tick();
    assert.equal(w.svc.campaignRow(WS, d.id).status, 'revealed');
    assert.equal(w.svc.displayFeed(w.svc.campaignById(d.id)).entries.length, 1);
    assert.equal(w.svc.campaignRow(WS, real.id).status, 'collecting', 'the real campaign is untouched');
    assert.equal(w.clock.t, T0 + 91 * 1000, 'no clock was altered (only our test clock moved)');
  });
});

describe('storage', () => {
  test('file database migrates once, snapshots, and refuses a newer schema', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-db-'));
    try {
      const a = ttdb.open(dir);
      assert.equal(a.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, String(ttdb.SCHEMA_VERSION));
      const snap = ttdb.snapshotSync(a, dir, { now: T0 });
      assert.ok(snap && fs.existsSync(snap));
      a.close();
      const b = ttdb.open(dir);
      b.prepare("UPDATE meta SET value = '999' WHERE key = 'schema_version'").run();
      b.close();
      assert.throws(() => ttdb.open(dir), /newer than this plugin/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('feed filter: all four conditions are required', () => {
    const c = { id: 'c', status: 'revealed', reveal_at: 1, revealed_at: 1 };
    const ok = { campaign_id: 'c', moderation: 'approved', consent_public: 1, visibility: 'public_anonymous' };
    assert.equal(feed.isDisplayable(ok, c, 2), true);
    assert.equal(feed.isDisplayable({ ...ok, moderation: 'pending' }, c, 2), false);
    assert.equal(feed.isDisplayable({ ...ok, consent_public: 0 }, c, 2), false);
    assert.equal(feed.isDisplayable({ ...ok, visibility: 'private' }, c, 2), false);
    assert.equal(feed.isDisplayable(ok, { ...c, reveal_at: 3 }, 2), false);
    assert.equal(feed.isDisplayable({ ...ok, campaign_id: 'other' }, c, 2), false);
    assert.equal(M.isRevealed({ status: 'sealed', reveal_at: 1, revealed_at: 1 }, 2), false);
  });
});

describe('Christmas release regressions', () => {
  test('a reveal without a separate close time rejects late entries and catches up exactly once', () => {
    const w = world();
    const c = openCampaign(w, { template: 'christmas', closes_at: null, reveal_at: T0 + MIN });
    w.advance(MIN - 1);
    send(w, c, key());
    w.advance(1);
    assert.throws(() => send(w, c, key()), (e) => e.code === 'closed');
    assert.equal(w.sched.tick().revealed, 1);
    assert.equal(w.sched.tick().revealed, 0);
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'revealed');
  });

  test('an unscheduled campaign stays open', () => {
    const w = world();
    const c = openCampaign(w, { closes_at: null, reveal_at: null });
    w.advance(365 * DAY);
    assert.equal(w.sched.tick().sealed, 0);
    assert.equal(M.submissionBlocker(w.svc.campaignRow(WS, c.id), w.clock.t), null);
  });

  test('Christmas follows the local year even near UTC midnight', () => {
    const w = world();
    w.clock.t = Date.UTC(2030, 0, 1, 2);
    const c = w.svc.createCampaign(WS, 'user:1', { template: 'christmas', timezone: 'America/Chicago' });
    assert.match(c.name, /2029$/);
    assert.equal(c.reveal_at, Date.UTC(2030, 11, 25, 15));
  });

  test('the default demo is festive and explicit conference campaigns retain their controls', () => {
    const w = world();
    for (const template of [undefined, 'cyphercon']) {
      const demo = w.svc.startDemo(WS, 'user:1', { template });
      const c = w.svc.campaignRow(WS, demo.id);
      assert.equal(c.template, template || 'christmas');
      assert.equal(w.svc.participantCampaign(c).challenge_coins, !!template);
    }
  });
});
