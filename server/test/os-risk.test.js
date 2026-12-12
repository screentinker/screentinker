'use strict';

/*
 * lib/os-risk.js on an in-memory database: the renewal date arithmetic, the cycle states, how a
 * finding is classified (accepted, snoozed, overdue, pending), and that an acceptance snapshots
 * the whole organization and rolls the open snoozes into itself.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const risk = require('../lib/os-risk');

const DAY = 86400;
const at = (iso) => Date.parse(iso) / 1000;

function fixture() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT, os_risk_renewal_md TEXT, os_snooze_max_days INTEGER);
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, organization_id TEXT, name TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, name TEXT);
    CREATE TABLE devices (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, os_health TEXT, os_health_at INTEGER);
    CREATE TABLE device_groups (id TEXT, os_update_policy TEXT, os_update_time TEXT, created_at INTEGER);
    CREATE TABLE device_group_members (device_id TEXT, group_id TEXT);
    CREATE TABLE os_risk_snoozes (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, workspace_id TEXT, device_id TEXT, code TEXT,
      days INTEGER NOT NULL, reason TEXT NOT NULL, created_by TEXT, created_by_name TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, ended_at INTEGER, ended_reason TEXT, ended_by TEXT, acceptance_id TEXT);
    CREATE TABLE os_risk_acceptances (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, accepted_by TEXT, accepted_by_name TEXT NOT NULL,
      accepted_by_email TEXT, accepted_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, renewal_md TEXT NOT NULL, statement TEXT NOT NULL,
      snapshot TEXT NOT NULL, device_count INTEGER NOT NULL DEFAULT 0, finding_count INTEGER NOT NULL DEFAULT 0,
      rolled_snoozes INTEGER NOT NULL DEFAULT 0, previous_id TEXT);
  `);
  db.prepare("INSERT INTO organizations (id, name) VALUES ('o1', 'Org'), ('o2', 'Other')").run();
  db.prepare("INSERT INTO workspaces VALUES ('w1', 'o1', 'Main'), ('w2', 'o1', 'Second'), ('w3', 'o2', 'Elsewhere')").run();
  db.prepare("INSERT INTO users VALUES ('u1', 'admin@test.local', 'Ada Admin'), ('u2', 'noname@test.local', '')").run();
  return db;
}
const health = (o) => JSON.stringify({ updates: 0, security_updates: 0, power: {}, ...o });
function addDevice(db, id, ws, h, healthAt) {
  db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?)').run(id, ws, id.toUpperCase(), h ? health(h) : null, healthAt);
}

test('validRenewalMd: MM-DD that exists every year', () => {
  for (const ok of ['01-01', '12-31', '02-28', '06-15']) assert.equal(risk.validRenewalMd(ok), true, ok);
  for (const bad of ['02-29', '02-30', '13-01', '00-10', '1-1', '2026-01-01', null, 5, '04-31']) assert.equal(risk.validRenewalMd(bad), false, String(bad));
  assert.equal(risk.mdOf(at('2028-02-29T12:00:00Z')), '02-28', 'a leap day becomes 02-28');
  assert.equal(risk.mdOf(at('2026-12-12T23:59:00Z')), '12-12');
});

test('expiryFor: the fixed renewal date, the first one more than the renewal window away', () => {
  // Accepted on the renewal date itself: one year.
  assert.equal(risk.expiryFor('12-12', at('2026-12-12T10:00:00Z')), at('2027-12-12T00:00:00Z'));
  // Renewed early, inside the 30-day window: covers the next full year, the date does not drift.
  assert.equal(risk.expiryFor('12-12', at('2026-11-20T00:00:00Z')), at('2027-12-12T00:00:00Z'));
  // Renewed late (overdue): still the fixed date, next year.
  assert.equal(risk.expiryFor('12-12', at('2027-01-05T00:00:00Z')), at('2027-12-12T00:00:00Z'));
  // A first acceptance with a renewal date set well ahead runs until that date.
  assert.equal(risk.expiryFor('06-30', at('2026-01-10T00:00:00Z')), at('2026-06-30T00:00:00Z'));
});

test('snoozeMax: 30 unless the organization chose 7 or 90', () => {
  assert.equal(risk.snoozeMax({}), 30);
  assert.equal(risk.snoozeMax({ os_snooze_max_days: 90 }), 90);
  assert.equal(risk.snoozeMax({ os_snooze_max_days: 7 }), 7);
  assert.equal(risk.snoozeMax({ os_snooze_max_days: 45 }), 30);
});

test('findingsOf: only the security finding codes, only from a fresh report', () => {
  const now = at('2026-12-12T00:00:00Z');
  const d = {
    os_health: health({ updates: 4, security_updates: 2, reboot_required: true, power: { undervoltage_now: true }, last_upgrade: { mode: 'security', state: 'failed', exit_code: 100 } }),
    os_health_at: now - 60,
  };
  assert.deepEqual(risk.findingsOf(d, now).map((f) => f.code).sort(), ['os_security_updates', 'os_upgrade_failed', 'reboot_required']);
  assert.equal(risk.findingsOf(d, now).find((f) => f.code === 'os_security_updates').count, 2);
  assert.deepEqual(risk.findingsOf({ ...d, os_health_at: now - 10 * DAY }, now), [], 'a stale report has no findings');
  assert.deepEqual(risk.findingsOf({ os_health: health({ updates: 3 }), os_health_at: now }, now), [], 'plain updates are not a security finding');
});

test('the whole cycle: pending, snoozed, accepted, a mid-cycle finding, renewal window, overdue, renewal rolls snoozes in', () => {
  const db = fixture();
  let now = at('2026-12-12T09:00:00Z');
  addDevice(db, 'pi1', 'w1', { security_updates: 2, updates: 2 }, now);
  addDevice(db, 'pi2', 'w2', { reboot_required: true }, now);
  addDevice(db, 'pi3', 'w3', { security_updates: 1, updates: 1 }, now); // another organization
  addDevice(db, 'quiet', 'w1', { updates: 0 }, now);

  let rk = risk.classifier(db, 'o1', now);
  assert.equal(rk.cycle.status, 'none');
  assert.equal(rk.classify('pi1', 'os_security_updates').state, 'pending');

  // Tier one: snooze one finding on one screen.
  const z = risk.createSnooze(db, { orgId: 'o1', workspaceId: 'w1', deviceId: 'pi1', code: 'os_security_updates', days: 7, reason: 'patch window Friday', userId: 'u1', nowS: now });
  assert.equal(z.expires_at, now + 7 * DAY);
  assert.equal(z.created_by_name, 'Ada Admin');
  rk = risk.classifier(db, 'o1', now);
  const c = rk.classify('pi1', 'os_security_updates');
  assert.equal(c.state, 'snoozed');
  assert.equal(c.until, now + 7 * DAY);
  assert.equal(c.snooze.reason, 'patch window Friday');
  assert.equal(rk.classify('pi2', 'reboot_required').state, 'pending', 'a screen snooze covers only its screen');
  assert.equal(risk.classifier(db, 'o1', now + 7 * DAY).classify('pi1', 'os_security_updates').state, 'pending', 'a snooze always ends');

  // Tier two: the formal acceptance snapshots the whole organization, not the other one.
  const acc = risk.accept(db, { orgId: 'o1', userId: 'u1', statement: risk.CONFIRM_PHRASE, nowS: now });
  assert.equal(acc.accepted_by_name, 'Ada Admin');
  assert.equal(acc.accepted_by_email, 'admin@test.local');
  assert.equal(acc.renewal_md, '12-12', 'the first acceptance fixes the renewal date');
  assert.equal(db.prepare("SELECT os_risk_renewal_md FROM organizations WHERE id = 'o1'").get().os_risk_renewal_md, '12-12');
  assert.equal(acc.expires_at, at('2027-12-12T00:00:00Z'));
  const snap = JSON.parse(acc.snapshot);
  assert.deepEqual(snap.devices.map((d) => d.id).sort(), ['pi1', 'pi2']);
  assert.equal(snap.devices.find((d) => d.id === 'pi2').workspace_name, 'Second');
  assert.equal(acc.finding_count, 2);
  assert.equal(acc.rolled_snoozes, 1);
  const rolled = db.prepare('SELECT * FROM os_risk_snoozes WHERE id = ?').get(z.id);
  assert.equal(rolled.ended_reason, 'rolled');
  assert.equal(rolled.acceptance_id, acc.id);

  rk = risk.classifier(db, 'o1', now + DAY);
  assert.equal(rk.cycle.status, 'current');
  assert.equal(rk.cycle.can_renew, false);
  assert.deepEqual(rk.classify('pi1', 'os_security_updates'), { state: 'accepted', until: acc.expires_at, acceptance_id: acc.id });

  // A finding that appears mid-cycle is pending, not accepted, and can be snoozed.
  const mid = now + 100 * DAY;
  db.prepare("UPDATE devices SET os_health = ?, os_health_at = ? WHERE id = 'quiet'").run(health({ security_updates: 5, updates: 5 }), mid);
  rk = risk.classifier(db, 'o1', mid);
  assert.equal(rk.classify('quiet', 'os_security_updates').state, 'pending');
  assert.equal(rk.classify('pi2', 'reboot_required').state, 'accepted');
  risk.createSnooze(db, { orgId: 'o1', deviceId: null, code: null, days: 90, reason: 'org-wide freeze', userId: 'u2', nowS: mid });
  rk = risk.classifier(db, 'o1', mid);
  const orgZ = rk.classify('quiet', 'os_security_updates');
  assert.equal(orgZ.state, 'snoozed');
  assert.equal(orgZ.snooze.scope, 'organization');
  assert.equal(orgZ.snooze.by, 'noname@test.local', 'no name: the email');

  // 30 days before expiry the renewal opens; the acceptance still holds.
  rk = risk.classifier(db, 'o1', acc.expires_at - 10 * DAY);
  assert.equal(rk.cycle.status, 'renewal_due');
  assert.equal(rk.cycle.can_renew, true);
  assert.equal(rk.classify('pi1', 'os_security_updates').state, 'accepted');

  // Past the renewal date: overdue, unless a snooze still runs.
  const late = acc.expires_at + DAY;
  for (const id of ['pi1', 'pi2', 'quiet']) db.prepare('UPDATE devices SET os_health_at = ? WHERE id = ?').run(late, id);
  rk = risk.classifier(db, 'o1', late);
  assert.equal(rk.cycle.status, 'overdue');
  assert.equal(rk.classify('pi1', 'os_security_updates').state, 'overdue');
  assert.equal(rk.classify('pi1', 'os_security_updates').until, acc.expires_at);
  const z2 = risk.createSnooze(db, { orgId: 'o1', workspaceId: 'w1', deviceId: 'quiet', code: 'os_security_updates', days: 30, reason: 'waiting on vendor', userId: 'u1', nowS: late });
  assert.equal(risk.classifier(db, 'o1', late).classify('quiet', 'os_security_updates').state, 'snoozed');

  // The renewal: fresh snapshot, the snoozes roll in, same fixed date next year.
  const ren = risk.accept(db, { orgId: 'o1', userId: 'u1', statement: risk.CONFIRM_PHRASE, nowS: late });
  assert.equal(ren.previous_id, acc.id);
  assert.equal(ren.expires_at, at('2028-12-12T00:00:00Z'));
  assert.deepEqual(JSON.parse(ren.snapshot).devices.map((d) => d.id).sort(), ['pi1', 'pi2', 'quiet']);
  assert.equal(ren.rolled_snoozes, 1, 'the 90-day org snooze had ended; the screen snooze rolls in');
  assert.equal(db.prepare('SELECT ended_reason FROM os_risk_snoozes WHERE id = ?').get(z2.id).ended_reason, 'rolled');
  assert.equal(risk.classifier(db, 'o1', late).classify('quiet', 'os_security_updates').state, 'accepted');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM os_risk_acceptances').get().n, 2, 'the old record stays');

  // The other organization saw none of it.
  rk = risk.classifier(db, 'o2', late);
  assert.equal(rk.cycle.status, 'none');
  assert.equal(rk.classify('pi3', 'os_security_updates').state, 'pending');
});

test('acceptanceView: a workspace sees only its screens of the snapshot', () => {
  const db = fixture();
  const now = at('2026-12-12T09:00:00Z');
  addDevice(db, 'pi1', 'w1', { security_updates: 2 }, now);
  addDevice(db, 'pi2', 'w2', { reboot_required: true }, now);
  const acc = risk.accept(db, { orgId: 'o1', userId: 'u1', statement: risk.CONFIRM_PHRASE, nowS: now });
  assert.deepEqual(risk.acceptanceView(acc).devices.map((d) => d.id).sort(), ['pi1', 'pi2']);
  assert.deepEqual(risk.acceptanceView(acc, { onlyWorkspace: 'w1' }).devices.map((d) => d.id), ['pi1']);
  assert.equal(risk.acceptanceView(null), null);
});

test('cleanReason: required, trimmed, control characters removed, capped', () => {
  assert.equal(risk.cleanReason('  ok?  '), 'ok?');
  assert.equal(risk.cleanReason('no'), null);
  assert.equal(risk.cleanReason(42), null);
  assert.equal(risk.cleanReason('a\u0000b\nc'), 'a b c');
  assert.equal(risk.cleanReason('x'.repeat(900)).length, 500);
});
