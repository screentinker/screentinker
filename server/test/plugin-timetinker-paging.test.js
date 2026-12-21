'use strict';

/*
 * TimeTinker review finding F2: the display feed, vote candidates and leaderboard used a fixed
 * 200-row LIMIT, so entry 201 onward was never shown. Now keyset-paginated on (created_at, id):
 * every eligible entry is reached by walking pages, with bounded page sizes, identical timestamps,
 * entries approved or hidden mid-walk, and nothing private, rejected, hidden or unreleased on any
 * page. The leaderboard ranks the whole population before limiting.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

const LIB = path.join(__dirname, '..', '..', 'plugins', 'timetinker', 'lib');
const ttdb = require(path.join(LIB, 'db'));
const { createService } = require(path.join(LIB, 'service'));
const { createScheduler } = require(path.join(LIB, 'scheduler'));
const M = require(path.join(LIB, 'model'));

const T0 = Date.UTC(2027, 3, 15, 15, 0, 0);
const WS = 'ws-paging';

function world() {
  const clock = { t: T0 };
  const db = ttdb.openMemory();
  const svc = createService({ db, secret: crypto.randomBytes(32), now: () => clock.t });
  const sched = createScheduler(svc, { monotonic: () => clock.t });
  return { db, svc, sched, clock };
}

/*
 * A revealed campaign with `n` approved public predictions, inserted directly (fast) with a few
 * private / rejected / hidden / unconsented rows mixed in that must never surface.
 */
function seeded(n, { sameTime = false, extra = true } = {}) {
  const w = world();
  const c = w.svc.createCampaign(WS, 'u', { template: 'cyphercon', closes_at: T0 + 1000, reveal_at: T0 + 2000, settings: { voting_enabled: true } });
  const q = w.svc.listQuestions(WS, c.id).find((x) => x.kind === 'prediction');
  const ins = w.db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_id, question_text, kind, text, display_name, visibility,
    consent_public, moderation, receipt_hash, dedupe_hash, created_at) VALUES (?, ?, ?, ?, ?, 'prediction', ?, '', ?, ?, ?, ?, ?, ?)`);
  const pred = w.db.prepare(`INSERT INTO predictions (id, workspace_id, campaign_id, source_type, source_id, original_text, created_at) VALUES (?, ?, ?, 'submission', ?, ?, ?)`);
  w.db.transaction(() => {
    const add = (i, text, vis, consent, mod) => {
      const id = crypto.randomUUID();
      const at = sameTime ? T0 + 10 : T0 + 10 + i;
      ins.run(id, c.id, WS, q.id, q.text, text, vis, consent, mod, crypto.randomBytes(32).toString('hex'), crypto.randomBytes(8).toString('hex'), at);
      pred.run(crypto.randomUUID(), WS, c.id, id, text, at);
    };
    for (let i = 0; i < n; i++) add(i, `OK-${i}`, 'public_anonymous', 1, 'approved');
    if (extra) {
      for (let i = 0; i < 7; i++) {
        add(n + i, `BAD-private-${i}`, 'private', 0, 'approved');
        add(n + i, `BAD-rejected-${i}`, 'public_anonymous', 1, 'rejected');
        add(n + i, `BAD-hidden-${i}`, 'public_anonymous', 1, 'hidden');
        add(n + i, `BAD-pending-${i}`, 'public_anonymous', 1, 'pending');
        add(n + i, `BAD-noconsent-${i}`, 'public_anonymous', 0, 'approved');
      }
    }
  })();
  w.svc.transitionCampaign(WS, 'u', c.id, 'scheduled');
  w.clock.t = T0 + 3000;
  w.sched.tick();
  assert.equal(w.svc.campaignRow(WS, c.id).status, 'revealed');
  return { ...w, c: w.svc.campaignById(c.id) };
}

function walk(fetchPage, { limit } = {}) {
  const seen = [];
  let after = null;
  let pages = 0;
  for (;;) {
    const pg = fetchPage(after, limit);
    pages++;
    assert.ok(pg.items.length <= (limit || M.LIMITS.feedPage), 'pages stay bounded');
    seen.push(...pg.items);
    if (!pg.next) break;
    after = pg.next;
    assert.ok(pages < 100000);
  }
  return { seen, pages };
}
const entryPages = (w) => (after, limit) => {
  const f = w.svc.displayFeed(w.svc.campaignById(w.c.id), { kind: 'reveal', after, limit });
  return { items: f.entries, next: f.page.next, total: f.page.total };
};
const votePages = (w) => (after, limit) => w.svc.voteCandidates(w.svc.campaignById(w.c.id), { after, limit });

describe('every eligible entry is reachable', () => {
  for (const n of [0, 1, 199, 200, 201, 205, 1000, 10000]) {
    test(`${n} entries: display and voting walk all of them, nothing else`, () => {
      const w = seeded(n);
      const d = walk(entryPages(w));
      assert.equal(d.seen.length, n);
      assert.equal(new Set(d.seen.map((e) => e.id)).size, n, 'no entry twice in one cycle');
      assert.ok(d.seen.every((e) => e.text.startsWith('OK-')), 'nothing private, rejected, hidden, pending or unconsented on any page');
      const v = walk(votePages(w));
      assert.equal(v.seen.length, n);
      assert.ok(v.seen.every((e) => e.prediction.startsWith('OK-')));
      const first = w.svc.displayFeed(w.c, { kind: 'reveal' });
      assert.equal(first.page.total, n, 'total counts only eligible entries');
      assert.ok(JSON.stringify(first).length < 64 * 1024, 'a page is bounded in bytes');
    });
  }

  test('identical timestamps: the id breaks the tie, nothing skipped or repeated', () => {
    const w = seeded(237, { sameTime: true });
    const { seen } = walk(entryPages(w), { limit: 10 });
    assert.equal(seen.length, 237);
    assert.equal(new Set(seen.map((e) => e.id)).size, 237);
  });

  test('a large population walks in bounded pages', () => {
    const w = seeded(25000, { extra: false });
    const t0 = process.hrtime.bigint();
    const { seen, pages } = walk(entryPages(w), { limit: 100 });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.equal(seen.length, 25000);
    assert.equal(pages, 250);
    assert.ok(ms / pages < 50, `page fetch ${(ms / pages).toFixed(2)} ms`);
  });

  test('approvals, hides and new entries during a walk', () => {
    const w = seeded(120, { extra: false });
    const fetch = entryPages(w);
    const p1 = fetch(null, 50);
    // Hide an entry not yet reached, approve a pending one later in order, add a new one at the end.
    const later = w.db.prepare("SELECT id FROM submissions WHERE text = 'OK-100'").get().id;
    w.svc.moderate(WS, 'm', [later], 'hide');
    const pid = crypto.randomUUID();
    w.db.prepare(`INSERT INTO submissions (id, campaign_id, workspace_id, question_text, kind, text, visibility, consent_public, moderation, receipt_hash, dedupe_hash, created_at)
      VALUES (?, ?, ?, 'q', 'message', 'LATE-APPROVED', 'public_anonymous', 1, 'pending', ?, 'x', ?)`).run(pid, w.c.id, WS, crypto.randomBytes(32).toString('hex'), T0 + 5000);
    w.svc.moderate(WS, 'm', [pid], 'approve');
    const rest = [];
    let after = p1.next;
    while (after) { const pg = fetch(after, 50); rest.push(...pg.items); after = pg.next; }
    const all = [...p1.items, ...rest].map((e) => e.text);
    assert.ok(!all.includes('OK-100'), 'hidden mid-walk: gone from the pages not yet fetched');
    assert.ok(all.includes('LATE-APPROVED'), 'approved mid-walk: reached in the same cycle');
    assert.equal(new Set(all).size, all.length);
  });

  test('a stale or malformed cursor is refused, not trusted', () => {
    const w = seeded(3);
    for (const bad of ['x', '1_2', "1_' OR 1=1 --", `${T0}_not-a-uuid`, '9'.repeat(20) + '_' + crypto.randomUUID()]) {
      assert.throws(() => w.svc.displayFeed(w.c, { after: bad }), (e) => e.code === 'bad_cursor');
    }
    // A well-formed cursor past the end is just an empty last page.
    const f = w.svc.displayFeed(w.c, { after: `${T0 + 10 ** 9}_${crypto.randomUUID()}` });
    assert.deepEqual(f.entries, []);
    assert.equal(f.page.next, null);
  });

  test('nothing pages before the reveal', () => {
    const w = world();
    const c = w.svc.createCampaign(WS, 'u', { template: 'cyphercon', reveal_at: T0 + 10000 });
    const f = w.svc.displayFeed(w.svc.campaignById(c.id), { kind: 'reveal' });
    assert.equal(f.page.total, 0);
    assert.deepEqual(w.svc.voteCandidates(w.svc.campaignById(c.id)), { items: [], next: null, total: 0 });
  });
});

describe('leaderboard over the whole population', () => {
  test('the best-voted prediction wins even when it is the last of 1,000', () => {
    const w = seeded(1000, { extra: false });
    const rows = w.db.prepare("SELECT p.id, s.text FROM predictions p JOIN submissions s ON s.id = p.source_id ORDER BY s.created_at").all();
    const lastId = rows[999].id;
    const voteN = (pid, cat, n) => { for (let i = 0; i < n; i++) w.svc.vote(w.c, crypto.randomBytes(24).toString('base64url'), pid, cat); };
    voteN(rows[0].id, 'correct', 3);
    voteN(rows[500].id, 'partial', 4);   // score 2
    voteN(lastId, 'correct', 9);
    const lb = w.svc.displayFeed(w.c, { kind: 'leaderboard' }).leaderboard;
    assert.equal(lb[0].id, lastId);
    assert.equal(lb[0].votes.correct, 9);
    assert.deepEqual(lb.map((r) => r.rank), [1, 2, 3]);
    assert.equal(lb[1].score, 3);
    assert.equal(lb[2].score, 2);
  });

  test('hidden or private predictions never rank, whatever their votes', () => {
    const w = seeded(5, { extra: false });
    const rows = w.db.prepare("SELECT p.id, p.source_id FROM predictions p").all();
    for (let i = 0; i < 4; i++) w.svc.vote(w.c, crypto.randomBytes(24).toString('base64url'), rows[0].id, 'correct');
    w.svc.vote(w.c, crypto.randomBytes(24).toString('base64url'), rows[1].id, 'correct');
    w.svc.moderate(WS, 'm', [rows[0].source_id], 'hide');
    const lb = w.svc.displayFeed(w.c, { kind: 'leaderboard' }).leaderboard;
    assert.deepEqual(lb.map((r) => r.id), [rows[1].id]);
  });
});
