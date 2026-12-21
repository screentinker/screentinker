'use strict';

/*
 * A Christmas 2026 family capsule on a simulated clock (the host clock is never touched): sealed
 * on Christmas Eve evening, revealed at midnight on December 25 in America/Chicago, and the same in
 * other zones. Checks the exact reveal instant, no early reveal, exactly one reveal however often
 * the scheduler runs, the catch-up after the server was down across midnight, the phases a screen
 * is told, and that December 26 and New Year change nothing.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

const LIB = path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'lib');
const ttdb = require(path.join(LIB, 'db'));
const { createService } = require(path.join(LIB, 'service'));
const { createScheduler } = require(path.join(LIB, 'scheduler'));
const feed = require(path.join(LIB, 'feed'));
const TZ = require(path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'public', 'tz.js'));
/* Wall-clock 'YYYY-MM-DDTHH:MM' in a zone -> UTC ms (the helper screens and the dashboard share). */
const tz = { zonedUtc: (w, zone) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(w); return TZ.zonedUtc(+m[1], +m[2], +m[3], +m[4], +m[5], zone); } };

const MIN = 60000, HOUR = 60 * MIN;
const WS = 'ws-family';

function family(zone) {
  const clock = { t: tz.zonedUtc('2026-12-20T09:00', zone) };
  let mono = 0;
  const db = ttdb.openMemory();
  const svc = createService({ db, secret: crypto.randomBytes(32), now: () => clock.t });
  const sched = createScheduler(svc, { monotonic: () => mono });
  const c = svc.createCampaign(WS, 'user:mum', { template: 'christmas', name: 'Family capsule 2026 (synthetic)', timezone: zone,
    opens_at: tz.zonedUtc('2026-12-20T09:00', zone), closes_at: tz.zonedUtc('2026-12-24T20:00', zone), reveal_at: tz.zonedUtc('2026-12-25T00:00', zone) });
  svc.transitionCampaign(WS, 'user:mum', c.id, 'collecting');
  const q = svc.listQuestions(WS, c.id)[0];
  svc.submit(svc.campaignById(c.id), crypto.randomBytes(24).toString('base64url'), { question_id: q.id, text: 'Dear future us: the snowman fell over', visibility: 'public_anonymous', consent_public: true });
  const ids = svc.listSubmissions(WS, c.id, { limit: 10 }, {}).items.map((x) => x.id);
  svc.moderate(WS, 'user:mum', ids, 'approve');
  const setTo = (ms) => { mono += Math.max(0, ms - clock.t); clock.t = ms; };
  const reveals = () => db.prepare("SELECT COUNT(*) AS n FROM reveal_events WHERE target_id = ? AND action = 'reveal'").get(c.id).n;
  const phase = () => feed.phaseOf(svc.campaignRow(WS, c.id), clock.t);
  const shown = () => svc.displayFeed(svc.campaignById(c.id), { kind: 'reveal' }).entries.length;
  return { svc, sched, c, setTo, reveals, phase, shown, at: (w) => tz.zonedUtc(w, zone) };
}

for (const zone of ['America/Chicago', 'Europe/London', 'Australia/Sydney', 'Asia/Kolkata', 'Pacific/Kiritimati']) {
  describe(`Christmas capsule in ${zone}`, () => {
    test('sealed on Christmas Eve evening, revealed at midnight exactly once, nothing early', () => {
      const f = family(zone);
      f.setTo(f.at('2026-12-23T12:00')); f.sched.tick();
      assert.equal(f.phase(), 'collecting');
      f.setTo(f.at('2026-12-24T20:00') + 1000);
      assert.equal(f.phase(), 'sealed', 'closed: screens stop inviting entries even before the scheduler runs');
      f.sched.tick();
      assert.ok(['sealed', 'scheduled'].includes(f.phase()), `sealed after closing: ${f.phase()}`);
      f.setTo(f.at('2026-12-24T23:59') + 59000); f.sched.tick();
      assert.equal(f.shown(), 0, 'one second before midnight: nothing on screens');
      assert.equal(f.reveals(), 0);
      f.setTo(f.at('2026-12-25T00:00')); f.sched.tick();
      assert.equal(f.phase(), 'revealed', 'revealed at 00:00:00 local');
      assert.equal(f.shown(), 1);
      for (let i = 0; i < 20; i++) { f.setTo(f.at('2026-12-25T00:00') + (i + 1) * 15000); f.sched.tick(); }
      f.setTo(f.at('2026-12-26T00:00')); f.sched.tick();
      f.setTo(f.at('2026-12-31T23:59')); f.sched.tick();
      f.setTo(f.at('2027-01-01T00:00')); f.sched.tick();
      assert.equal(f.reveals(), 1, 'exactly one reveal through New Year');
      assert.equal(f.phase(), 'revealed');
    });
    test('server down from 23:00 on the 24th until 08:00 on the 25th: one catch-up pass reveals once', () => {
      const f = family(zone);
      f.setTo(f.at('2026-12-24T19:00')); f.sched.tick();
      f.setTo(f.at('2026-12-25T08:00'));   // no ticks while down; both deadlines passed
      assert.equal(f.phase(), 'opening', 'screens say "opening" until the scheduler runs, never "take part"');
      assert.equal(f.shown(), 0, 'and show no text until the reveal is recorded');
      f.sched.tick();
      assert.equal(f.phase(), 'revealed');
      assert.equal(f.shown(), 1);
      f.sched.tick();
      assert.equal(f.reveals(), 1);
    });
  });
}

test('the reveal instant is midnight local, not UTC (America/Chicago is UTC-6 at Christmas)', () => {
  const f = family('America/Chicago');
  assert.equal(new Date(f.c.reveal_at).toISOString(), '2026-12-25T06:00:00.000Z');
});
