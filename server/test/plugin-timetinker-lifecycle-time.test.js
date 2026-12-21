'use strict';

/*
 * TimeTinker review phases 3 and 4: the complete lifecycle for every capsule type, every manual
 * transition, concurrency between administrators and moderators, interrupted operations, repeated
 * imports, settings changed mid-campaign, immutability of what people wrote, and time handling
 * (zones with fractional offsets, DST gaps and overlaps, leap days, year boundaries, far-future dates,
 * forward and backward clock corrections, and restarts around reveals). Injected clocks only.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

const PLUG = path.join(__dirname, '..', '..', 'plugins', 'timetinker');
const ttdb = require(path.join(PLUG, 'lib', 'db'));
const { createService } = require(path.join(PLUG, 'lib', 'service'));
const { createScheduler } = require(path.join(PLUG, 'lib', 'scheduler'));
const archive = require(path.join(PLUG, 'lib', 'archive'));
const templates = require(path.join(PLUG, 'lib', 'templates'));
const M = require(path.join(PLUG, 'lib', 'model'));
const TZ = require(path.join(PLUG, 'public', 'tz.js'));

const MIN = 60000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const T0 = Date.UTC(2027, 3, 15, 15, 0, 0);
const WS = 'ws-life';

function world(t = T0) {
  const clock = { t, mono: 0 };
  const db = ttdb.openMemory();
  const svc = createService({ db, secret: crypto.randomBytes(32), now: () => clock.t });
  const sched = createScheduler(svc, { monotonic: () => clock.mono });
  const advance = (ms) => { clock.t += ms; clock.mono += ms; };
  return { db, svc, sched, clock, advance };
}
const key = () => crypto.randomBytes(24).toString('base64url');
function sendTo(w, id, over = {}) {
  const q = w.svc.listQuestions(WS, id)[0];
  return w.svc.submit(w.svc.campaignById(id), key(), { question_id: q.id, text: 'x ' + crypto.randomBytes(4).toString('hex'), visibility: 'public_anonymous', consent_public: true, ...over });
}

describe('every capsule type through the whole lifecycle', () => {
  for (const kind of ['event', 'group']) {
    test(`${kind} campaign: draft -> collecting -> sealed -> scheduled -> revealed -> archived, by hand`, () => {
      const w = world();
      const c = w.svc.createCampaign(WS, 'admin1', { template: 'blank', reveal_at: T0 + DAY, settings: { kind } });
      assert.equal(c.settings.kind, kind);
      const path_ = ['collecting', 'sealed', 'scheduled'];
      for (const to of path_) assert.equal(w.svc.transitionCampaign(WS, 'admin1', c.id, to).status, to);
      assert.throws(() => w.svc.transitionCampaign(WS, 'admin1', c.id, 'revealed'), (e) => e.code === 'too_early');
      w.advance(DAY);
      assert.equal(w.svc.transitionCampaign(WS, 'admin1', c.id, 'revealed').status, 'revealed');
      assert.equal(w.svc.transitionCampaign(WS, 'admin1', c.id, 'archived').status, 'archived');
      assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM reveal_events WHERE target_id = ?').get(c.id).n, 1);
    });
  }
  for (const type of ['personal', 'prediction', 'memory']) {
    test(`${type} capsule: draft -> collecting -> scheduled -> revealed (scheduler) -> archived (expiry)`, () => {
      const w = world();
      const cap = w.svc.createCapsule(WS, 'u1', { type, title: type, reveal_at: T0 + DAY });
      w.svc.transitionCapsule(WS, 'u1', cap.id, 'collecting');
      w.svc.addEntry(WS, 'u1', cap.id, { text: `${type} entry` });
      w.svc.transitionCapsule(WS, 'u1', cap.id, 'scheduled');
      w.db.prepare('UPDATE capsules SET expires_at = ? WHERE id = ?').run(T0 + 2 * DAY, cap.id);
      w.advance(DAY); w.sched.tick();
      assert.equal(w.svc.getCapsule(WS, 'u1', cap.id).status, 'revealed');
      w.advance(DAY); w.sched.tick();
      assert.equal(w.svc.getCapsule(WS, 'u1', cap.id).status, 'archived');
      assert.equal(w.svc.getCapsule(WS, 'u1', cap.id).entries[0].text, `${type} entry`);
      const preds = w.db.prepare('SELECT COUNT(*) AS n FROM predictions WHERE capsule_id = ?').get(cap.id).n;
      assert.equal(preds, type === 'prediction' ? 1 : 0, 'only prediction entries become predictions');
    });
  }
});

describe('manual transitions', () => {
  test('every from -> to pair follows the table; nothing goes back past revealed', () => {
    for (const from of M.CAMPAIGN_STATUSES) {
      for (const to of M.CAMPAIGN_STATUSES) {
        if (from === to) continue;
        const w = world();
        const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: T0 + HOUR });
        w.db.prepare('UPDATE campaigns SET status = ?, revealed_at = ? WHERE id = ?').run(from, ['revealed', 'archived'].includes(from) ? T0 + HOUR : null, c.id);
        if (['revealed', 'archived'].includes(from)) w.advance(2 * HOUR);
        let ok;
        try { w.svc.transitionCampaign(WS, 'a', c.id, to); ok = true; } catch (e) { ok = false; }
        const allowed = M.canTransition(from, to) && !(to === 'scheduled' && w.clock.t >= T0 + HOUR) && !(to === 'revealed' && w.clock.t < T0 + HOUR);
        assert.equal(ok, allowed, `${from} -> ${to}`);
        if (['revealed', 'archived'].includes(from)) assert.ok(!['draft', 'collecting', 'sealed', 'scheduled'].includes(to) || !ok, `${from} cannot go back to ${to}`);
      }
    }
  });

  test('two administrators at once: the second change is a no-op or a clear conflict, never a skipped state', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: T0 + DAY });
    w.svc.transitionCampaign(WS, 'admin1', c.id, 'collecting');
    // admin2 acts on a stale view (thinks it is still draft) and asks for collecting again: no-op.
    assert.equal(w.svc.transitionCampaign(WS, 'admin2', c.id, 'collecting').status, 'collecting');
    w.svc.transitionCampaign(WS, 'admin1', c.id, 'scheduled');
    assert.throws(() => w.svc.transitionCampaign(WS, 'admin2', c.id, 'sealed'), (e) => e.code === 'bad_transition');
    const ev = w.svc.listAudit(WS).filter((a) => a.action.startsWith('campaign.'));
    assert.deepEqual(ev.map((a) => a.action).reverse(), ['campaign.created', 'campaign.collecting', 'campaign.scheduled']);
  });

  test('two moderators on the same entry: one wins, one is told it was skipped', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: T0 + DAY });
    w.svc.transitionCampaign(WS, 'a', c.id, 'collecting');
    sendTo(w, c.id);
    const id = w.svc.listSubmissions(WS, c.id, {}, {}).items[0].id;
    const a = w.svc.moderate(WS, 'mod1', [id], 'approve');
    const b = w.svc.moderate(WS, 'mod2', [id], 'approve');
    assert.deepEqual([a.changed, b.changed, b.skipped], [1, 0, 1]);
    assert.equal(w.svc.moderationHistory(WS, id).length, 1);
  });
});

describe('interrupted operations', () => {
  test('a failure inside a reveal rolls the whole transition back; the next pass completes it once', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: T0 + HOUR });
    w.svc.transitionCampaign(WS, 'a', c.id, 'scheduled');
    w.db.exec("CREATE TEMP TRIGGER boom BEFORE INSERT ON reveal_events BEGIN SELECT RAISE(ABORT, 'disk hiccup'); END;");
    w.advance(2 * HOUR);
    const r = w.sched.safeTick();
    assert.equal(r, null, 'the pass failed, and safeTick did not throw');
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'scheduled', 'status rolled back with the failed event insert');
    w.db.exec('DROP TRIGGER boom');
    assert.equal(w.sched.tick().revealed, 1);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM reveal_events WHERE target_id = ?').get(c.id).n, 1);
  });

  test('repeated imports make separate copies and never publish early', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: T0 + DAY });
    w.svc.transitionCampaign(WS, 'a', c.id, 'collecting');
    sendTo(w, c.id, { text: 'SEALED-TEXT' });
    w.svc.moderate(WS, 'm', w.svc.listSubmissions(WS, c.id, {}, {}).items.map((x) => x.id), 'approve');
    const doc = archive.exportCampaigns(w.svc, WS, { scope: 'backup' });
    for (let i = 0; i < 3; i++) archive.importCampaigns(w.svc, 'ws-copy', 'a', JSON.parse(JSON.stringify(doc)));
    const copies = w.svc.listCampaigns('ws-copy');
    assert.equal(copies.length, 3);
    for (const cc of copies) {
      assert.notEqual(cc.status, 'revealed');
      assert.ok(!JSON.stringify(w.svc.displayFeed(w.svc.campaignRow('ws-copy', cc.id))).includes('SEALED-TEXT'));
    }
    // A public archive only ever carries displayable entries.
    assert.equal(archive.exportCampaigns(w.svc, WS, { scope: 'public' }).campaigns.length, 0);
  });
});

describe('settings changed during use', () => {
  test('limits apply to new entries; moderation toggles do not auto-approve the waiting queue; visibility options freeze at sealing', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: T0 + DAY });
    w.svc.transitionCampaign(WS, 'a', c.id, 'collecting');
    sendTo(w, c.id, { text: 'a'.repeat(300) });
    w.svc.updateCampaign(WS, 'a', c.id, { settings: { max_chars: 100 } });
    assert.throws(() => sendTo(w, c.id, { text: 'b'.repeat(150) }), /longer than 100/);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE length(text) = 300').get().n, 1, 'existing entries untouched');
    w.svc.updateCampaign(WS, 'a', c.id, { settings: { require_moderation: false } });
    assert.equal(w.db.prepare("SELECT moderation FROM submissions LIMIT 1").get().moderation, 'pending', 'the waiting queue still needs a moderator');
    assert.ok(w.svc.listAudit(WS).some((x) => /require_moderation=false/.test(x.detail)), 'turning moderation off is audited');
    w.svc.transitionCampaign(WS, 'a', c.id, 'scheduled');
    assert.throws(() => w.svc.updateCampaign(WS, 'a', c.id, { settings: { allowed_visibilities: ['private'] } }), (e) => e.code === 'sealed');
  });
});

describe('what people wrote cannot silently change', () => {
  test('database triggers refuse rewriting a submission or an original prediction', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'cyphercon', reveal_at: T0 + DAY });
    w.svc.transitionCampaign(WS, 'a', c.id, 'collecting');
    const q = w.svc.listQuestions(WS, c.id).find((x) => x.kind === 'prediction');
    sendTo(w, c.id, { question_id: q.id, text: 'ORIGINAL' });
    assert.throws(() => w.db.prepare("UPDATE submissions SET text = 'REWRITTEN'").run(), /immutable/);
    assert.throws(() => w.db.prepare("UPDATE predictions SET original_text = 'REWRITTEN'").run(), /immutable/);
    w.db.prepare("UPDATE submissions SET moderation = 'approved'").run();   // other columns still move
    assert.equal(w.db.prepare('SELECT text FROM submissions').get().text, 'ORIGINAL');
  });

  test('a capsule entry stops changing at sealing, and its prediction copy stays the sealed text', () => {
    const w = world();
    const cap = w.svc.createCapsule(WS, 'u', { type: 'prediction', title: 't', reveal_at: T0 + DAY });
    w.svc.addEntry(WS, 'u', cap.id, { text: 'v1' });
    const e = w.svc.getCapsule(WS, 'u', cap.id).entries[0];
    w.svc.updateEntry(WS, 'u', e.id, { text: 'v2' });
    w.svc.transitionCapsule(WS, 'u', cap.id, 'scheduled');
    assert.throws(() => w.svc.updateEntry(WS, 'u', e.id, { text: 'v3' }), (x) => x.code === 'sealed');
    w.advance(DAY); w.sched.tick();
    const open = w.svc.getCapsule(WS, 'u', cap.id);
    assert.equal(open.predictions[0].original_text, 'v2');
    w.svc.recordOutcome(WS, 'u', open.predictions[0].id, { actual_text: 'it did' });
    assert.equal(w.svc.getCapsule(WS, 'u', cap.id).predictions[0].original_text, 'v2');
  });
});

describe('time', () => {
  const ZONES = ['America/Chicago', 'America/New_York', 'Europe/London', 'Asia/Tokyo', 'UTC', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Adelaide', 'Pacific/Chatham'];
  test('wall-clock conversion round-trips in every zone, including fractional offsets', () => {
    for (const tz of ZONES) {
      for (const [y, mo, d, hh, mi] of [[2027, 1, 1, 0, 0], [2027, 6, 15, 10, 30], [2027, 12, 25, 9, 0], [2028, 2, 29, 23, 59], [2035, 7, 4, 12, 0]]) {
        const iso = TZ.fromLocalInput(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`, tz);
        const back = TZ.toLocalInput(Date.parse(iso), tz);
        assert.equal(back, `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`, `${tz} ${y}-${mo}-${d} ${hh}:${mi}`);
      }
    }
    assert.equal(TZ.fromLocalInput('2027-06-01T10:00', 'Asia/Kathmandu'), '2027-06-01T04:15:00.000Z');
    assert.equal(TZ.fromLocalInput('2027-06-01T10:00', 'Asia/Kolkata'), '2027-06-01T04:30:00.000Z');
  });

  test('DST: a skipped wall time moves forward, a repeated one takes the first occurrence', () => {
    assert.equal(TZ.fromLocalInput('2027-03-14T02:30', 'America/New_York'), '2027-03-14T07:30:00.000Z');   // reads 03:30 EDT
    assert.equal(TZ.toLocalInput(Date.parse('2027-03-14T07:30:00.000Z'), 'America/New_York'), '2027-03-14T03:30');
    assert.equal(TZ.fromLocalInput('2027-11-07T01:30', 'America/New_York'), '2027-11-07T05:30:00.000Z');   // first 01:30 (EDT)
    assert.equal(TZ.fromLocalInput('2027-03-28T01:30', 'Europe/London'), '2027-03-28T01:30:00.000Z');      // skipped hour in London
    assert.equal(TZ.fromLocalInput('2027-10-31T01:30', 'Europe/London'), '2027-10-31T00:30:00.000Z');      // first 01:30 (BST)
  });

  test('server-side times: explicit offsets only; impossible dates refused; leap days and year boundaries exact', () => {
    assert.throws(() => M.cleanTime('2027-06-01T10:00', 't'), /zone offset/);
    assert.throws(() => M.cleanTime('2027-02-29T10:00:00Z', 't'), /not a real date/);
    assert.equal(M.cleanTime('2028-02-29T10:00:00Z', 't'), Date.UTC(2028, 1, 29, 10));
    assert.equal(M.cleanTime('2027-12-31T23:59:59.999-06:00', 't'), Date.UTC(2028, 0, 1, 5, 59, 59, 999));
    assert.throws(() => M.cleanTime('2201-01-01T00:00:00Z', 't'), /out of range/);
    const w = world(Date.UTC(2027, 11, 31, 23, 0));
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: Date.UTC(2028, 0, 1, 0, 0) });
    w.svc.transitionCampaign(WS, 'a', c.id, 'scheduled');
    w.clock.t = Date.UTC(2028, 0, 1) - 1; assert.equal(w.sched.tick().revealed, 0, 'one millisecond before the new year: sealed');
    w.clock.t = Date.UTC(2028, 0, 1); assert.equal(w.sched.tick().revealed, 1, 'at the instant: revealed');
  });

  test('Christmas 2026 to Christmas 2027, and multiple years ahead', () => {
    const now = Date.UTC(2026, 11, 24, 18, 0);
    assert.equal(new Date(templates.suggestedReveal(templates.get('christmas'), now)).toISOString(), '2027-12-25T09:00:00.000Z');
    const w = world(now);
    const c = w.svc.createCampaign(WS, 'a', { template: 'christmas' });
    assert.equal(c.reveal_at, Date.UTC(2027, 11, 25, 9));
    w.svc.transitionCampaign(WS, 'a', c.id, 'scheduled');   // a draft never reveals on its own
    const far = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: '2036-12-25T09:00:00-06:00' });
    w.svc.transitionCampaign(WS, 'a', far.id, 'scheduled');
    w.clock.t = Date.UTC(2036, 11, 25, 14, 59);
    assert.equal(w.sched.tick().revealed, 1, 'Christmas 2027, missed long ago, reveals late; 2036 not yet');
    assert.equal(w.svc.campaignRow(WS, far.id).status, 'scheduled');
    w.clock.t = Date.UTC(2036, 11, 25, 15, 0);
    assert.equal(w.sched.tick().revealed, 1, '2036 at its instant (09:00 in UTC-6)');
  });

  test('backward clock correction after sealing: stays sealed, takes no entries, reveals on the real time', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', closes_at: T0 + HOUR, reveal_at: T0 + 3 * HOUR });
    w.svc.transitionCampaign(WS, 'a', c.id, 'collecting');
    w.advance(HOUR + 1); w.sched.tick();
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'scheduled');
    w.clock.t -= 2 * DAY;   // wall clock thrown back two days
    assert.equal(w.sched.tick().revealed, 0);
    assert.throws(() => sendTo(w, c.id), (e) => e.code === 'closed', 'a sealed campaign does not reopen because the clock went back');
    assert.equal(w.svc.displayFeed(w.svc.campaignById(c.id)).revealed, false);
    w.clock.t += 2 * DAY + 2 * HOUR;
    w.sched.tick(); w.sched.tick(); w.sched.tick();
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'revealed');
  });

  test('a large forward wall-clock jump is held for two passes, then honoured (a timer cannot know which clock is right)', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', reveal_at: T0 + 30 * DAY });
    w.svc.transitionCampaign(WS, 'a', c.id, 'scheduled');
    w.sched.tick();
    w.clock.t += 31 * DAY;   // monotonic clock did not move: suspicious
    assert.equal(w.sched.tick().held, true);
    assert.equal(w.sched.tick().held, true);
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'scheduled');
    assert.equal(w.sched.tick().revealed, 1, 'after the hold, the wall clock is trusted');
  });

  test('restart before a reveal does nothing early; restart after both deadlines catches up in one pass', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'a', { template: 'blank', closes_at: T0 + HOUR, reveal_at: T0 + 2 * HOUR });
    w.svc.transitionCampaign(WS, 'a', c.id, 'collecting');
    let s = createScheduler(w.svc, { monotonic: () => 0 });
    w.clock.t = T0 + 2 * HOUR - 1;
    s.tick();
    assert.notEqual(w.svc.campaignRow(WS, c.id).status, 'revealed');
    s = createScheduler(w.svc, { monotonic: () => 0 });   // restart
    w.clock.t = T0 + 9 * DAY;
    const r = s.tick();
    assert.equal(r.revealed, 1);
    assert.equal(w.svc.campaignRow(WS, c.id).status, 'revealed');
  });
});
