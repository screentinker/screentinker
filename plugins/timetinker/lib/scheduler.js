'use strict';

/*
 * Time-driven transitions: seal at the submission deadline, reveal at the reveal time, archive at
 * expiry, and purge after the retention period. Server clock only.
 *
 * Safe to run any number of times, concurrently or after downtime:
 *   - every transition is a compare-and-set (`UPDATE ... WHERE id = ? AND status = ?`) in a
 *     transaction, so the second runner changes nothing;
 *   - reveal events have a unique key, so a reveal is recorded once;
 *   - a reveal missed while the server was down happens on the first tick after boot, even when
 *     the submission deadline was missed too (seal and reveal in the same pass), with its lateness
 *     recorded (reveal_events.late_ms). Late, never early.
 *
 * Clock jumps: if the wall clock moved forward much more than the monotonic clock between two ticks
 * (a mis-set clock being corrected, or being mis-set), reveals are held for a couple of ticks and the
 * jump is logged. That delays a reveal by a minute at most; it never makes one earlier.
 */

const M = require('./model');

const DAY = 24 * 60 * 60 * 1000;
const JUMP_TOLERANCE_MS = 5 * 60 * 1000;
const HOLD_TICKS = 2;

function createScheduler(svc, { log = () => {}, batch = 200, monotonic = () => Number(process.hrtime.bigint() / 1000000n) } = {}) {
  const db = svc.db;
  let last = null;           // { wall, mono }
  let holdTicks = 0;

  function clockSane(now) {
    const mono = monotonic();
    if (last) {
      const wallDelta = now - last.wall;
      const monoDelta = mono - last.mono;
      if (wallDelta - monoDelta > JUMP_TOLERANCE_MS) {
        holdTicks = HOLD_TICKS;
        log(`wall clock jumped forward by ${Math.round((wallDelta - monoDelta) / 1000)} s; holding reveals for ${HOLD_TICKS} ticks`);
      } else if (monoDelta - wallDelta > JUMP_TOLERANCE_MS) {
        log(`wall clock moved back by ${Math.round((monoDelta - wallDelta) / 1000)} s; nothing reveals early because of it`);
      }
    }
    last = { wall: now, mono };
    if (holdTicks > 0) { holdTicks--; return false; }
    return true;
  }

  function applyCampaign(c, action, now) {
    const to = action === 'seal' ? (c.reveal_at != null ? 'scheduled' : 'sealed') : action === 'reveal' ? 'revealed' : 'archived';
    let changed = false;
    db.transaction(() => {
      const sets = ['status = ?', 'updated_at = ?'];
      const args = [to, now];
      if (action === 'seal') { sets.push('sealed_at = COALESCE(sealed_at, ?)'); args.push(now); }
      if (action === 'reveal') { sets.push('revealed_at = ?'); args.push(now); }
      if (action === 'archive') { sets.push('archived_at = ?'); args.push(now); }
      const r = db.prepare(`UPDATE campaigns SET ${sets.join(', ')} WHERE id = ? AND status = ?`).run(...args, c.id, c.status);
      if (!r.changes) return;
      changed = true;
      if (action === 'reveal') svc.recordReveal(c.workspace_id, 'campaign', c.id, 'reveal', c.reveal_at, now);
      if (action === 'seal') svc.recordReveal(c.workspace_id, 'campaign', c.id, 'seal', c.closes_at, now);
      svc.audit(c.workspace_id, 'scheduler', `campaign.${to}`, 'campaign', c.id, `from=${c.status}`);
    })();
    return changed ? to : null;
  }

  function applyCapsule(cap, action, now) {
    const to = action === 'reveal' ? 'revealed' : 'archived';
    let changed = false;
    db.transaction(() => {
      const r = action === 'reveal'
        ? db.prepare('UPDATE capsules SET status = ?, revealed_at = ?, updated_at = ? WHERE id = ? AND status = ?').run(to, now, now, cap.id, cap.status)
        : db.prepare('UPDATE capsules SET status = ?, archived_at = ?, updated_at = ? WHERE id = ? AND status = ?').run(to, now, now, cap.id, cap.status);
      if (!r.changes) return;
      changed = true;
      if (action === 'reveal') svc.afterCapsuleReveal(cap.workspace_id, cap, cap.reveal_at, now);
      svc.audit(cap.workspace_id, 'scheduler', `capsule.${to}`, 'capsule', cap.id, `from=${cap.status}`);
    })();
    return changed ? to : null;
  }

  /* One pass. Returns what it did, for tests and the log. */
  function tick(now = svc.now()) {
    const done = { sealed: 0, revealed: 0, archived: 0, purged: 0, held: false };
    const revealsAllowed = clockSane(now);
    done.held = !revealsAllowed;

    const due = db.prepare(`SELECT * FROM campaigns WHERE
        (status = 'collecting' AND closes_at IS NOT NULL AND closes_at <= ?)
        OR (status IN ('sealed','scheduled') AND reveal_at IS NOT NULL AND reveal_at <= ?)
        OR (status = 'revealed' AND expires_at IS NOT NULL AND expires_at <= ?)
      ORDER BY COALESCE(reveal_at, closes_at) LIMIT ?`).all(now, now, now, batch);
    // A campaign whose deadlines have ALL passed (after downtime, say) goes through every due step in
    // this one pass: seal, then reveal, then archive, each its own compare-and-set (finding A1).
    for (const first of due) {
      let c = first;
      for (let step = 0; step < 3 && c; step++) {
        const action = M.dueAction(c, now);
        if (!action) break;
        if (action === 'reveal' && !revealsAllowed) break;
        const to = applyCampaign(c, action, now);
        if (!to) break;
        if (to === 'revealed') done.revealed++;
        else if (to === 'archived') done.archived++;
        else done.sealed++;
        c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(c.id);
      }
    }

    const caps = db.prepare(`SELECT * FROM capsules WHERE
        (status IN ('sealed','scheduled') AND reveal_at IS NOT NULL AND reveal_at <= ?)
        OR (status = 'revealed' AND expires_at IS NOT NULL AND expires_at <= ?)
      ORDER BY reveal_at LIMIT ?`).all(now, now, batch);
    for (const first of caps) {
      let cap = first;
      for (let step = 0; step < 2 && cap; step++) {
        const action = M.dueAction(cap, now);
        if (!action || action === 'seal') break;
        if (action === 'reveal' && !revealsAllowed) break;
        const to = applyCapsule(cap, action, now);
        if (!to) break;
        if (to === 'revealed') done.revealed++;
        else done.archived++;
        cap = db.prepare('SELECT * FROM capsules WHERE id = ?').get(cap.id);
      }
    }

    // Retention: an archived campaign with a retention period is deleted once it has passed.
    const old = db.prepare("SELECT id, workspace_id, settings, archived_at FROM campaigns WHERE status = 'archived' AND archived_at IS NOT NULL LIMIT ?").all(batch * 5);
    for (const c of old) {
      const s = M.parseJson(c.settings, {});
      if (!s.retention_days) continue;
      if (now < c.archived_at + s.retention_days * DAY) continue;
      db.transaction(() => {
        svc.purgeCampaign(c.id);
        svc.audit(c.workspace_id, 'scheduler', 'campaign.purged_by_retention', 'campaign', c.id, `days=${s.retention_days}`);
      })();
      done.purged++;
    }

    if (done.sealed || done.revealed || done.archived || done.purged) {
      log(`scheduler: sealed ${done.sealed}, revealed ${done.revealed}, archived ${done.archived}, purged ${done.purged}`);
    }
    return done;
  }

  /* Never throws: a failed tick is logged and the next one tries again. */
  function safeTick() {
    try { return tick(); } catch (e) { log('scheduler tick failed:', e && e.message); return null; }
  }

  return { tick, safeTick };
}

module.exports = { createScheduler };
