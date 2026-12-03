'use strict';

/*
 * DELETING AN ACCOUNT TAKES THE PERSON'S ADDRESS OUT OF THE LOGS THAT OUTLIVE IT.
 *
 * deleteUserCascade (lib/user-deletion.js) unlinked the person's activity_log rows (user_id NULL) and
 * kept them for the organizations' audit, but the text still named them: every auth:login_success
 * row WAS their address, and admin actions about them (org:member_role_changed, admin_*, failed
 * logins typed with it, ...) spelled it out. Version history (revisions.actor_label) and the SCIM
 * log (scim_events) did the same. #1039 masked it in org:member_removed only.
 *
 * Pinned here against the real schema (lib/log-privacy.js scrubPerson):
 *   - after the delete no row anywhere spells out any address the person is known to have had (the
 *     current one, a pending change, a SCIM user name, an older one their own rows recorded), in
 *     any letter case;
 *   - the rows are kept, with the masked form (p***@acme.test) in place of the address;
 *   - other people's rows are byte for byte what they were, including an address that merely
 *     CONTAINS the person's (xpam.smith@ vs pam.smith@) or extends it (...acme.test.example);
 *   - the name a platform admin typed when creating the account goes from the generic request row;
 *   - on ~100k rows it stays quick.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

process.env.DATA_DIR = path.join(os.tmpdir(), 'st-logscrub-' + crypto.randomBytes(4).toString('hex'));

const { db } = require('../db/database');
const { deleteUserCascade } = require('../lib/user-deletion');
const { scrubPerson, personRef } = require('../lib/log-privacy');

const PAM = 'pam.smith@acme.test';
const PAM_OLD = 'pam.old@acme.test';
const PAM_PENDING = 'pam.next@acme.test';
const PAM_SCIM = 'psmith@idp.acme.test';
const PAM_CANCELLED = 'pam.cancelled@acme.test';    // a change she asked for and never confirmed
const PAM_ADDRESSES = [PAM, PAM_OLD, PAM_PENDING, PAM_SCIM, PAM_CANCELLED];
const XPAM = 'xpam.smith@acme.test';                // contains PAM: a different person
const LONGER = 'pam.smith@acme.test.example';       // extends PAM: not PAM

const rid = (p) => `${p}-${crypto.randomBytes(4).toString('hex')}`;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The person's address as a whole address, the way the scrub must see it.
const whole = (a) => new RegExp(`(?<![A-Za-z0-9._%+-])${esc(a)}(?![A-Za-z0-9-]|\\.[A-Za-z0-9])`, 'i');
const mentions = (text) => PAM_ADDRESSES.some((a) => whole(a).test(String(text || '')));

function person(name, email, fields = {}) {
  const id = rid(name);
  db.prepare(`INSERT INTO users (id, email, name, password_hash, auth_provider, role, plan_id, email_verified) VALUES (?, ?, ?, 'x', 'local', 'user', 'free', 1)`)
    .run(id, email, name);
  const keys = Object.keys(fields);
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), id);
  return id;
}
function organization(owner, name) {
  const o = rid('org'), w = rid('ws');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(o, name, owner);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(o, owner);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(w, o, name + ' ws');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')").run(w, owner);
  return { o, w };
}
const log = (userId, action, details, ws = null, at = null) => Number(db.prepare(
  'INSERT INTO activity_log (user_id, action, details, workspace_id, created_at) VALUES (?, ?, ?, ?, COALESCE(?, strftime(\'%s\',\'now\')))',
).run(userId, action, details, ws, at).lastInsertRowid);
let revNo = 0;
const revision = (ws, actorId, label) => {
  const id = rid('rev');
  db.prepare(`INSERT INTO revisions (id, workspace_id, resource_type, resource_id, rev_no, created_at, actor_user_id, actor_kind, actor_label, state, state_hash)
              VALUES (?, ?, 'playlist', 'pl-1', ?, strftime('%s','now'), ?, 'user', ?, '{}', 'h')`).run(id, ws, ++revNo, actorId, label);
  return id;
};
const rowsById = (ids) => Object.fromEntries(ids.map((id) => [id, db.prepare('SELECT * FROM activity_log WHERE id = ?').get(id)]));

test('after the delete no kept row spells out any address the person had; the rows stay, masked; nobody else\'s rows change', () => {
  const admin = person('admin', 'admin@acme.test');
  const { o, w } = organization(admin, 'Acme');
  const pam = person('pam', PAM, { pending_email: PAM_PENDING, name: 'Pam Smith' });
  const xpam = person('xpam', XPAM, { name: 'Pam Smith' });
  for (const u of [pam, xpam]) {
    db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_member')").run(o, u);
    db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(w, u);
  }
  db.prepare("INSERT INTO scim_users (id, organization_id, user_id, user_name) VALUES (?, ?, ?, ?)").run(rid('su'), o, pam, PAM_SCIM);
  const pamCreated = db.prepare('SELECT created_at FROM users WHERE id = ?').get(pam).created_at;

  // Rows written the way the code wrote them before (plain addresses).
  const hers = [
    log(pam, 'auth:login_success', PAM, w),
    log(pam, 'auth:login_success', PAM_OLD, w),                      // an older address: only known from here
    log(pam, 'auth:email_changed', `from ${PAM_OLD} to ${PAM}`),
    log(null, 'auth:login_failed', `${PAM.toUpperCase()} - Wrong password`),
    log(null, 'auth:login_failed', `${PAM_OLD} - Wrong password`),
    log(null, 'auth:login_locked', `Pam.Smith@Acme.Test - locked after repeated failures`),
    log(admin, 'org:member_role_changed', `Acme: ${PAM} from org_member to org_admin`),
    log(admin, 'admin_create_user', `target: ${PAM}, role: workspace_editor`, w),
    log(admin, 'cleanup_stale_accounts_warned', `warned=2 skipped=0 notice_days=30 emails=${XPAM},${PAM}`),
    log(pam, 'freshness_digest_unsubscribed', JSON.stringify({ via: 'email_link', email: PAM })),
    log(pam, 'auth:email_change_requested', `to ${PAM_PENDING}`),
    log(null, 'scim_user_updated', JSON.stringify({ organization_id: o, scim_user: PAM_SCIM, user_id: pam })),
    log(admin, 'POST /api/admin/users', 'name: Pam Smith', w, pamCreated),
    log(pam, 'auth:email_change_requested', `to ${PAM_CANCELLED}`),
    log(null, 'auth:login_failed', `${PAM_CANCELLED} - User not found`),
    log(pam, 'PUT /api/auth/me', 'name: Pam Smith'),
  ];
  // Everybody else's, including the near misses.
  const others = [
    log(xpam, 'auth:login_success', XPAM, w),
    log(null, 'auth:login_failed', `${LONGER} - User not found`),
    log(null, 'auth:login_failed', `x${PAM} - User not found`),
    log(admin, 'org:member_role_changed', `Acme: ${XPAM} from org_member to org_admin`),
    log(admin, 'POST /api/admin/users', 'name: Pam Smith', w, pamCreated - 86400),  // a namesake, created a day before
    log(admin, 'POST /api/admin/users', 'name: Pam Smith', w, pamCreated + 60),     // and one a minute after
    log(xpam, 'PUT /api/auth/me', 'name: Pam Smith'),
    log(admin, 'auth:login_success', 'admin@acme.test', w),
  ];
  const revHers = revision(w, pam, PAM);
  const revOther = revision(w, xpam, XPAM);
  const scimHers = Number(db.prepare("INSERT INTO scim_events (organization_id, action, resource, detail, status) VALUES (?, 'user.patch', ?, 'deactivated', 200)").run(o, PAM_SCIM).lastInsertRowid);
  const scimOther = Number(db.prepare("INSERT INTO scim_events (organization_id, action, resource, detail, status) VALUES (?, 'token.created', 'st_abc', ?, 201)").run(o, 'admin@acme.test').lastInsertRowid);

  const before = rowsById(others);
  const total = db.prepare('SELECT COUNT(*) n FROM activity_log').get().n;

  deleteUserCascade(db, { targetId: pam, actingAdminId: admin });

  assert.equal(db.prepare('SELECT 1 FROM users WHERE id = ?').get(pam), undefined, 'the account is gone');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM activity_log').get().n, total, 'no row was removed: retention is unchanged');

  // Not one row in the whole table names her, in any case.
  const leaks = db.prepare('SELECT id, action, details FROM activity_log').all().filter((r) => mentions(r.details));
  assert.deepEqual(leaks, [], 'no activity_log row spells out an address of hers');

  const after = rowsById(hers);
  const d = (i) => after[hers[i]].details;
  assert.equal(d(0), 'p***@acme.test', 'a login row keeps the masked address');
  assert.equal(d(1), 'p***@acme.test', 'an older address of hers, too');
  assert.equal(d(2), 'from p***@acme.test to p***@acme.test');
  assert.equal(d(3), 'p***@acme.test - Wrong password', 'matched whatever the letter case');
  assert.equal(d(5), 'p***@acme.test - locked after repeated failures');
  assert.equal(d(6), 'Acme: p***@acme.test from org_member to org_admin', 'the admin action is kept, with what it did');
  assert.equal(d(8), `warned=2 skipped=0 notice_days=30 emails=${XPAM},p***@acme.test`, 'in a list, only her entry');
  assert.deepEqual(JSON.parse(d(9)), { via: 'email_link', email: 'p***@acme.test' }, 'JSON details stay JSON');
  assert.equal(d(10), 'to p***@acme.test', 'a pending address');
  assert.equal(JSON.parse(d(11)).scim_user, 'p***@idp.acme.test', 'a SCIM user name');
  assert.equal(d(12), 'name: [deleted account]', 'the name typed when an admin created the account');
  assert.equal(d(13), 'to p***@acme.test', 'a change she never confirmed');
  assert.equal(d(14), 'p***@acme.test - User not found', 'and that address wherever it was typed');
  assert.equal(d(15), 'name: [deleted account]', 'her own rename');
  assert.equal(after[hers[0]].user_id, null, 'her own rows are unlinked as before');
  assert.equal(after[hers[6]].user_id, admin, 'the admin\'s row still says who acted');

  assert.deepEqual(rowsById(others), before, 'every other person\'s row is byte for byte unchanged');

  assert.equal(db.prepare('SELECT actor_label FROM revisions WHERE id = ?').get(revHers).actor_label, 'p***@acme.test', 'version history keeps a masked author');
  assert.equal(db.prepare('SELECT actor_label FROM revisions WHERE id = ?').get(revOther).actor_label, XPAM);
  assert.equal(db.prepare('SELECT resource FROM scim_events WHERE id = ?').get(scimHers).resource, 'p***@idp.acme.test');
  assert.equal(db.prepare('SELECT detail FROM scim_events WHERE id = ?').get(scimOther).detail, 'admin@acme.test');
});

test('an address that is someone else\'s NOW is not scrubbed from their rows, even if it was hers once', () => {
  const admin = person('admin2', 'admin2@acme.test');
  organization(admin, 'Beta');
  const gone = person('gone', 'gone.now@beta.test');
  const heir = person('heir', 'shared.once@beta.test');     // took over the address she left
  const hersRow = log(gone, 'auth:email_changed', 'from shared.once@beta.test to gone.now@beta.test');
  const hersLogin = log(gone, 'auth:login_success', 'shared.once@beta.test');
  const heirs = log(heir, 'auth:login_success', 'shared.once@beta.test');
  deleteUserCascade(db, { targetId: gone, actingAdminId: admin });
  assert.equal(db.prepare('SELECT details FROM activity_log WHERE id = ?').get(heirs).details, 'shared.once@beta.test');
  // In HER own rows it is still her old address, and goes masked like the rest.
  assert.equal(db.prepare('SELECT details FROM activity_log WHERE id = ?').get(hersRow).details, 'from s***@beta.test to g***@beta.test');
  assert.equal(db.prepare('SELECT details FROM activity_log WHERE id = ?').get(hersLogin).details, 's***@beta.test');
});

test('personRef names an account by id and masked address', () => {
  assert.equal(personRef('u-1', 'Pam.Smith@Acme.test'), 'user u-1 (p***@acme.test)');
  assert.equal(personRef('u-1', null), 'user u-1');
  assert.equal(personRef(null, 'x@y.test'), 'x***@y.test');
});

test('on a log of ~100k rows the scrub stays quick', () => {
  const admin = person('admin3', 'admin3@gamma.test');
  const { w } = organization(admin, 'Gamma');
  const big = person('big', 'big.user@gamma.test');
  const ins = db.prepare("INSERT INTO activity_log (user_id, action, details, workspace_id) VALUES (?, ?, ?, ?)");
  db.transaction(() => {
    for (let i = 0; i < 100000; i++) {
      const mine = i % 1000 === 0;
      ins.run(mine ? big : admin, mine ? 'auth:login_success' : 'POST /api/playlists',
        mine ? 'big.user@gamma.test' : `name: playlist ${i} by someone${i % 97}@gamma.test`, w);
    }
  })();
  const t0 = process.hrtime.bigint();
  const out = db.transaction(() => scrubPerson(db, big, new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name))))();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`# scrub of ${db.prepare('SELECT COUNT(*) n FROM activity_log').get().n} activity rows: ${ms.toFixed(1)} ms, ${out.activity_log} rewritten`);
  assert.equal(out.activity_log, 100);
  assert.ok(ms < 5000, `took ${ms} ms`);
});
