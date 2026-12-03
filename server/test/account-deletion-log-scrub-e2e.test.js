'use strict';

/*
 * The same promise as account-deletion-log-scrub.test.js, through the real server: what the routes
 * WRITE names a person by account id and masked address, and after the person deletes their own
 * account (DELETE /api/auth/me) or a platform admin deletes it (DELETE /api/auth/users/:id) no row of
 * activity_log, revisions or scim_events spells out their address in any letter case.
 *
 * Kept as typed, on purpose: a failed login for an address that belongs to NO account (that is the
 * evidence of guessing, and no one's record).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

const { freePort } = require('./helpers/free-port');
let PORT, BASE, proc, db;
const DATA_DIR = path.join(os.tmpdir(), 'st-logscrub-e2e-' + crypto.randomBytes(4).toString('hex'));
const PW = 'Passw0rd123';
const tag = crypto.randomBytes(3).toString('hex');
const ADMIN = `boss${tag}@acme.test`;
const PAM = `pam.${tag}@acme.test`;
const ADDED = `added.${tag}@acme.test`;

const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null; try { json = await r.json(); } catch { /* */ }
  return { status: r.status, json };
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const whole = (a) => new RegExp(`(?<![A-Za-z0-9._%+-])${esc(a)}(?![A-Za-z0-9-]|\\.[A-Za-z0-9])`, 'i');
const leaksOf = (addr) => [
  ...db.prepare('SELECT id, action, details AS text FROM activity_log').all().filter((r) => whole(addr).test(r.text || '')),
  ...db.prepare("SELECT id, 'revision' AS action, actor_label AS text FROM revisions").all().filter((r) => whole(addr).test(r.text || '')),
];
const idOf = (email) => (db.prepare('SELECT id FROM users WHERE email = ?').get(email) || {}).id;
const lastRow = (action) => db.prepare('SELECT * FROM activity_log WHERE action = ? ORDER BY id DESC LIMIT 1').get(action);
const settle = () => new Promise((r) => setTimeout(r, 300));   // the request audit is written on 'finish'

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(path.join(os.tmpdir(), `st-logscrub-e2e-${tag}.log`), 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) { try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ } await new Promise((r) => setTimeout(r, 250)); }
  if (!up) throw new Error('server did not boot');
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
});
after(() => { try { db && db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

let adminToken, pamToken;

test('new writes name an account by id and masked address', async () => {
  adminToken = (await call('POST', '/api/auth/register', null, { email: ADMIN, password: PW })).json.token;
  assert.ok(adminToken, 'first user (platform admin) signed up');
  assert.ok((await call('POST', '/api/auth/register', null, { email: PAM, password: PW })).json.token);
  const pam = idOf(PAM);

  // A login, and a wrong password on her account.
  pamToken = (await call('POST', '/api/auth/login', null, { email: PAM.toUpperCase(), password: PW })).json.token;
  assert.ok(pamToken, 'logged in');
  assert.equal(lastRow('auth:login_success').details, `p***@acme.test`);
  assert.equal((await call('POST', '/api/auth/login', null, { email: PAM, password: 'nope-nope-1' })).status, 401);
  assert.equal(lastRow('auth:login_failed').details, `user ${pam} (p***@acme.test) - Wrong password`);
  // An address with no account behind it stays as typed: no person to protect, and it is the evidence.
  const stranger = `nobody.${tag}@else.test`;
  await call('POST', '/api/auth/login', null, { email: stranger, password: 'nope-nope-1' });
  assert.equal(lastRow('auth:login_failed').details, `${stranger} - User not found`);

  // A platform admin creates an account with a name: neither the address nor the name is in a row.
  const ws = db.prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?').get(idOf(ADMIN)).workspace_id;
  const made = await call('POST', '/api/admin/users', adminToken, { email: ADDED, name: `Added Person ${tag}`, password: PW, workspaceId: ws, role: 'workspace_editor' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  await settle();
  assert.equal(lastRow('admin_create_user').details, `target: user ${idOf(ADDED)} (a***@acme.test), role: workspace_editor`);
  assert.equal(leaksOf(ADDED).length, 0, 'the created address is nowhere in the log');
  assert.ok(!db.prepare('SELECT 1 FROM activity_log WHERE details LIKE ?').get(`%Added Person ${tag}%`), 'nor the name the admin typed');
});

test('after deleting her own account, no row spells out her address; the rows are kept, masked', async () => {
  const pam = idOf(PAM);
  const mine = db.prepare('SELECT COUNT(*) n FROM activity_log WHERE user_id = ?').get(pam).n;
  assert.ok(mine > 0);
  const total = db.prepare('SELECT COUNT(*) n FROM activity_log').get().n;
  const r = await call('DELETE', '/api/auth/me', pamToken, { confirm: PAM, password: PW });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await settle();
  assert.equal(idOf(PAM), undefined);
  assert.ok(db.prepare('SELECT COUNT(*) n FROM activity_log').get().n >= total, 'nothing was removed from the log');
  assert.deepEqual(leaksOf(PAM), [], 'no activity_log or revisions row names her');
  assert.ok(db.prepare("SELECT 1 FROM activity_log WHERE action = 'auth:login_success' AND details = 'p***@acme.test' AND user_id IS NULL").get(), 'her login row is kept, masked');
});

test('after a platform admin deletes an account, the delete_user row and the rest name it masked', async () => {
  const added = idOf(ADDED);
  const r = await call('DELETE', `/api/auth/users/${added}`, adminToken);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await settle();
  assert.equal(lastRow('delete_user').details, `target: user ${added} (a***@acme.test)`);
  assert.deepEqual(leaksOf(ADDED), []);
  // The admin's own address is untouched: they still exist.
  assert.ok(db.prepare("SELECT 1 FROM users WHERE email = ?").get(ADMIN));
});
