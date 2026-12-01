'use strict';

/*
 * #965: changing an account's email address (lib/email-change.js, routes/auth.js /me/email,
 * routes/org-member-email.js). The properties pinned here:
 *
 *  - PROOF OF PRESENCE. A session alone cannot ask for a change: the password (the same rule as
 *    deleting the account), and a wrong one changes nothing.
 *  - NOTHING CHANGES UNTIL THE NEW ADDRESS CONFIRMS. The request only holds it as pending; the link
 *    goes to the new address and a notice to the old one. The link's GET changes nothing (#876).
 *  - SINGLE USE, HASHED. The token is stored only as a SHA-256 hash and works once.
 *  - CLASHES CHECKED TWICE: when asked, and again at confirm (the address may be taken meanwhile).
 *  - SSO ACCOUNTS ARE NOT SELF-SERVICE: their identity provider owns the address.
 *  - AN ORG ADMIN CANNOT CHANGE A PASSWORD ACCOUNT'S ADDRESS: that would be an account takeover
 *    (point it at an inbox you read, reset the password). Only accounts the organization's own SSO
 *    owns, to its verified domains.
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
const DATA_DIR = path.join(os.tmpdir(), 'st-emailchg-' + crypto.randomBytes(4).toString('hex'));
const LOG = path.join(os.tmpdir(), 'st-emailchg-' + crypto.randomBytes(4).toString('hex') + '.log');
// SMTP pointed at a dead port: sendEmail() never throws, and its failure line names each recipient.
const MAIL_ENV = { EMAIL_TRANSPORT: 'smtp', SMTP_HOST: '127.0.0.1', SMTP_PORT: '2', SMTP_FROM: 'noreply@test.local' };
const PW = 'Passw0rd123!';
let ipN = 10;
const nextIp = () => `198.51.100.${ipN++}`;

const jfetch = async (p, { method = 'GET', token, body, ip = '198.51.100.7', form } = {}) => {
  const headers = { 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  let payload;
  if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers, body: payload, redirect: 'manual' });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, body: json, text, headers: res.headers };
};
const register = async (email) => {
  const r = await jfetch('/api/auth/register', { method: 'POST', ip: nextIp(), body: { email, password: PW, name: email.split('@')[0] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token, id: r.body.user.id };
};
const login = (email, password = PW) => jfetch('/api/auth/login', { method: 'POST', ip: nextIp(), body: { email, password } });
const row = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
// The emailed token cannot be read back (only its hash is stored), so a test plants a known one the
// way the route does: the same hash, the same columns.
const plant = (userId, email, token = crypto.randomBytes(32).toString('hex'), expires = Math.floor(Date.now() / 1000) + 3600) => {
  db.prepare('UPDATE users SET pending_email = ?, email_change_hash = ?, email_change_expires = ? WHERE id = ?')
    .run(email, crypto.createHash('sha256').update(token).digest('hex'), expires, userId);
  return token;
};
const mailedTo = (addr) => fs.readFileSync(LOG, 'utf8').includes(`send failed for ${addr}`) || fs.readFileSync(LOG, 'utf8').includes(`sent to ${addr}`);
const waitForMail = async (addr) => { for (let i = 0; i < 40 && !mailedTo(addr); i++) await new Promise((r) => setTimeout(r, 100)); return mailedTo(addr); };

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ...MAIL_ENV, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test', STRIPE_SECRET_KEY: '' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  await register('admin@chg.test'); // the first account is the platform admin; tests use later ones
});
after(() => { try { db && db.close(); } catch { /* */ } try { proc.kill('SIGKILL'); } catch { /* */ } });

test('GET /me/email describes a password account with nothing pending', async () => {
  const u = await register('info@chg.test');
  const r = await jfetch('/api/auth/me/email', { token: u.token });
  assert.equal(r.status, 200);
  assert.equal(r.body.email, 'info@chg.test');
  assert.equal(r.body.blocked, null);
  assert.equal(r.body.pending, null);
  assert.equal(r.body.can_send_mail, true);
  assert.equal(r.body.reauth.method, 'password');
});

test('a request needs the password, and a wrong one changes nothing', async () => {
  const u = await register('pw@chg.test');
  const none = await jfetch('/api/auth/me/email', { method: 'POST', token: u.token, ip: nextIp(), body: { email: 'pw2@chg.test' } });
  assert.equal(none.status, 403);
  assert.equal(none.body.code, 'reauth_failed');
  const wrong = await jfetch('/api/auth/me/email', { method: 'POST', token: u.token, ip: nextIp(), body: { email: 'pw2@chg.test', password: 'nope-nope' } });
  assert.equal(wrong.status, 403);
  assert.equal(row(u.id).pending_email, null);
  assert.equal(row(u.id).email, 'pw@chg.test');
});

test('bad, unchanged and taken addresses are refused before the password is checked', async () => {
  const u = await register('val@chg.test');
  const ask = (email) => jfetch('/api/auth/me/email', { method: 'POST', token: u.token, ip: nextIp(), body: { email, password: PW } });
  assert.equal((await ask('not-an-address')).body.code, 'invalid_email');
  assert.equal((await ask('<img src=x>@chg.test')).body.code, 'invalid_email');
  assert.equal((await ask('VAL@chg.test')).body.code, 'same_email');
  const taken = await ask('admin@chg.test');
  assert.equal(taken.status, 409);
  assert.equal(taken.body.code, 'email_taken');
  assert.equal(row(u.id).pending_email, null);
});

test('a request holds the address as pending, hashes the token, and mails both addresses', async () => {
  const u = await register('req@chg.test');
  const r = await jfetch('/api/auth/me/email', { method: 'POST', token: u.token, ip: nextIp(), body: { email: ' New.Req@CHG.test ', password: PW } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.pending.email, 'new.req@chg.test');
  const after = row(u.id);
  assert.equal(after.email, 'req@chg.test', 'nothing changes until the link is confirmed');
  assert.equal(after.pending_email, 'new.req@chg.test');
  assert.match(after.email_change_hash, /^[0-9a-f]{64}$/);
  assert.ok(await waitForMail('new.req@chg.test'), 'the confirm link goes to the NEW address');
  assert.ok(await waitForMail('req@chg.test'), 'a notice goes to the OLD address');
  // Shown to the person, and cancellable.
  assert.equal((await jfetch('/api/auth/me/email', { token: u.token })).body.pending.email, 'new.req@chg.test');
  const c = await jfetch('/api/auth/me/email', { method: 'DELETE', token: u.token });
  assert.equal(c.body.cancelled, true);
  assert.equal(row(u.id).pending_email, null);
  assert.equal(row(u.id).email_change_hash, null);
});

test('the link: GET changes nothing, POST changes the address once, and the session keeps working', async () => {
  const u = await register('conf@chg.test');
  // A reset link that went to the old mailbox must not outlive the change.
  db.prepare("UPDATE users SET password_reset_hash = 'x', password_reset_expires = ? WHERE id = ?").run(Math.floor(Date.now() / 1000) + 3600, u.id);
  const token = plant(u.id, 'conf.new@chg.test');

  const page = await jfetch(`/api/auth/confirm-email-change?token=${token}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /<form method="post" action="\/api\/auth\/confirm-email-change">/);
  assert.equal(row(u.id).email, 'conf@chg.test', 'the GET (a mail scanner) changed nothing');

  const done = await jfetch('/api/auth/confirm-email-change', { method: 'POST', form: { token } });
  assert.equal(done.status, 303);
  assert.equal(done.headers.get('location'), '/app#/login?email_changed=1');
  const r = row(u.id);
  assert.equal(r.email, 'conf.new@chg.test');
  assert.equal(r.email_verified, 1);
  assert.equal(r.email_proven, 1);
  assert.equal(r.pending_email, null);
  assert.equal(r.email_change_hash, null);
  assert.equal(r.password_reset_hash, null);
  assert.ok(await waitForMail('conf@chg.test'));

  const again = await jfetch('/api/auth/confirm-email-change', { method: 'POST', form: { token } });
  assert.equal(again.headers.get('location'), '/app#/login?email_change_error=invalid', 'single use');
  assert.equal((await jfetch(`/api/auth/confirm-email-change?token=${token}`)).status, 400);

  assert.equal((await login('conf@chg.test')).status, 401, 'the old address no longer signs in');
  assert.equal((await login('conf.new@chg.test')).status, 200);
  const me = await jfetch('/api/auth/me', { token: u.token });
  assert.equal(me.status, 200, 'the session it had still works');
  assert.equal(me.body.email, 'conf.new@chg.test');
});

test('an expired link does nothing', async () => {
  const u = await register('exp@chg.test');
  const token = plant(u.id, 'exp.new@chg.test', undefined, Math.floor(Date.now() / 1000) - 5);
  const r = await jfetch('/api/auth/confirm-email-change', { method: 'POST', form: { token } });
  assert.equal(r.headers.get('location'), '/app#/login?email_change_error=invalid');
  assert.equal(row(u.id).email, 'exp@chg.test');
});

test('an address registered while the change was pending is not taken over', async () => {
  const u = await register('race@chg.test');
  const token = plant(u.id, 'race.target@chg.test');
  const other = await register('race.target@chg.test');
  const r = await jfetch('/api/auth/confirm-email-change', { method: 'POST', form: { token } });
  assert.equal(r.headers.get('location'), '/app#/login?email_change_error=taken');
  assert.equal(row(u.id).email, 'race@chg.test');
  assert.equal(row(u.id).pending_email, null, 'the dead change is cleared');
  assert.equal(row(other.id).email, 'race.target@chg.test');
});

test('a single sign-on account cannot change its own address', async () => {
  const u = await register('sso@chg.test');
  db.prepare("UPDATE users SET auth_provider = 'google', password_hash = NULL WHERE id = ?").run(u.id);
  assert.equal((await jfetch('/api/auth/me/email', { token: u.token })).body.blocked, 'sso');
  const r = await jfetch('/api/auth/me/email', { method: 'POST', token: u.token, ip: nextIp(), body: { email: 'sso2@chg.test' } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'sso_managed');
  // Nor can a link planted on it be confirmed.
  const token = plant(u.id, 'sso3@chg.test');
  await jfetch('/api/auth/confirm-email-change', { method: 'POST', form: { token } });
  assert.equal(row(u.id).email, 'sso@chg.test');
});

test('an org admin cannot change the address of a member who signs in with a password', async () => {
  const owner = await register('orgowner@chg.test');
  const member = await register('member@chg.test');
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(owner.id);
  const orgId = db.prepare("SELECT organization_id AS id FROM organization_members WHERE user_id = ? AND role = 'org_owner'").get(owner.id).id;
  const wsId = db.prepare('SELECT id FROM workspaces WHERE organization_id = ? LIMIT 1').get(orgId).id;
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(wsId, member.id);

  const put = (token, userId, email) => jfetch(`/api/organizations/${orgId}/members/${userId}/email`, { method: 'PUT', token, ip: nextIp(), body: { email } });
  const r = await put(owner.token, member.id, 'mine-now@chg.test');
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'not_org_identity');
  assert.equal(row(member.id).email, 'member@chg.test');

  // Not an admin of the organization: it does not exist as far as they know.
  assert.equal((await put(member.token, owner.id, 'x@chg.test')).status, 404);
  // Their own address goes through Settings, with the password.
  assert.equal((await put(owner.token, owner.id, 'x@chg.test')).body.code, 'use_settings');
  // And the members list offers no button for that person.
  const list = await jfetch(`/api/workspaces/${wsId}/organization-members`, { token: owner.token });
  assert.equal(list.status, 200);
  assert.equal(list.body.members.find((m) => m.user_id === member.id).email_editable, false);
});

test('adminCheck: only an account the organization owns, and only to its verified domains', () => {
  process.env.DATA_DIR = DATA_DIR;
  const { adminCheck } = require('../lib/email-change');
  const admin = { id: 'a' };
  const target = { id: 't', email: 'pat@acme.test' };
  const owns = { ownsIdentity: () => true, providerForEmail: (_o, e) => e.endsWith('@acme.test') };
  assert.equal(adminCheck({ orgId: 'o', admin, target, email: 'pat.new@acme.test' }, owns), null);
  assert.equal(adminCheck({ orgId: 'o', admin, target, email: 'pat@evil.test' }, owns).code, 'domain_not_verified');
  assert.equal(adminCheck({ orgId: 'o', admin, target, email: 'pat@acme.test' }, owns).code, 'same_email');
  assert.equal(adminCheck({ orgId: 'o', admin, target, email: null }, owns).code, 'invalid_email');
  assert.equal(adminCheck({ orgId: 'o', admin, target, email: 'pat.new@acme.test' }, { ...owns, ownsIdentity: () => false }).code, 'not_org_identity');
  assert.equal(adminCheck({ orgId: 'o', admin, target: null, email: 'pat.new@acme.test' }, owns).code, 'not_found');
});

test('the dashboard: Settings mounts the change, and the confirm outcome is shown signed in or out', () => {
  const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
  const settings = fs.readFileSync(path.join(FE, 'views', 'settings.js'), 'utf8');
  assert.match(settings, /mountEmailChange\(document\.getElementById\('emailChangeBody'\)\)/);
  assert.match(fs.readFileSync(path.join(FE, 'views', 'login.js'), 'utf8'), /emailChangeToast\(location\.hash\)/);
  assert.match(fs.readFileSync(path.join(FE, 'app.js'), 'utf8'), /emailChangeToast\(hash\)/);
  const comp = fs.readFileSync(path.join(FE, 'components', 'email-change.js'), 'utf8');
  // Every value put into markup is escaped: no bare ${x.email} / ${err.message} anywhere.
  assert.doesNotMatch(comp, /\$\{\s*[\w.]*(email|message)\s*\}/, 'unescaped value interpolated into markup');
  assert.doesNotMatch(comp, /innerHTML\s*=\s*[^`]*\+/, 'no string-concatenated innerHTML');
});
