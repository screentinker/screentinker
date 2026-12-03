'use strict';

/*
 * #970 / #987 / #1035 review M2: A REMOVAL OUTLIVES THE REMOVED PERSON'S ACCOUNT.
 *
 * The removal record (org_removed_members) was keyed on the account and cascaded with it, so someone
 * an admin took out of an organization could delete their own account, sign up again with the same
 * address, and be let straight back in by single sign-on. The removal is now also held by a keyed
 * hash of the address (org_removed_emails, lib/org-removed.js), which no account deletion touches.
 *
 * Driven end to end: the removal through DELETE /api/organizations/:org/members/:user, the account
 * deletion through lib/user-deletion.js deleteUserCascade (what DELETE /me and the platform admin
 * both run), the sign-ins through GET /api/auth/oidc/:slug/callback + POST /sso/claim against a
 * pretend identity provider, and the way back through POST /api/auth/accept-invite. What is pinned:
 *   - removed, account deleted, signed up again: not re-added by the organization's own SSO, nor by
 *     the instance provider's verified-domain join (#998);
 *   - the address matches whatever its case and surrounding whitespace;
 *   - another address at the same domain is not affected;
 *   - deleting the account keeps the removal, and never as the plain address;
 *   - accepting an invitation clears it by address too, and SSO lets them in again;
 *   - existing removals get their address row at startup (refreshEmailKeys).
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-org-removed-email-'));
process.env.JWT_SECRET = 'test-secret-org-removed-email-0123456789';
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.AUTO_CREATE_ORG_ON_SIGNUP;
delete process.env.DISABLE_REGISTRATION;
process.env.OIDC_PROVIDERS = 'testidp';
process.env.OIDC_TESTIDP_ISSUER = 'https://idp.example.com';
process.env.OIDC_TESTIDP_CLIENT_ID = 'st-test';
process.env.OIDC_TESTIDP_DOMAIN_JOIN = 'true';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

// requireAuth reads the acting user from a header, so the admin and the invitee need no session.
const realAuth = require('../middleware/auth');
let dbRef;
require.cache[require.resolve('../middleware/auth')].exports = {
  ...realAuth,
  requireAuth: (req, res, next) => {
    const u = dbRef.prepare('SELECT * FROM users WHERE id = ?').get(req.headers['x-test-user'] || '');
    if (!u) return res.status(401).json({ error: 'no test user' });
    req.user = u; next();
  },
};

const config = require('../config');
const { db } = require('../db/database');
dbRef = db;
const oidc = require('../lib/oidc');
const orgRemoved = require('../lib/org-removed');
const { deleteUserCascade, deleteOrgCascade } = require('../lib/user-deletion');
try { require('../ws/dashboardSocket').tellAccessChanged = () => {}; } catch { /* no socket stack */ }

const KID = 'k1';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWKS = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' }] };
const ORG_ISSUER = 'https://idp.acme-org.test';
let nextIdToken = null;

let server, base;
before(async () => {
  oidc._setTransport(async (url) => {
    const u = String(url);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (u.endsWith('/.well-known/openid-configuration')) {
      const issuer = u.slice(0, -'/.well-known/openid-configuration'.length);
      return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` });
    }
    if (u.endsWith('/jwks')) return json(JWKS);
    if (u.endsWith('/token')) return json({ id_token: nextIdToken });
    return { ok: false, status: 404, json: async () => ({}) };
  });
  oidc._resetCaches();
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../routes/auth'));
  app.use('/api/organizations', require('../routes/org-ownership'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  oidc._setTransport(null);
  return new Promise((r) => server.close(r)).finally(() => {
    try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
  });
});

// ---------------------------------------------------------------------------------------------

const run = (sql, ...a) => db.prepare(sql).run(...a);
const get = (sql, ...a) => db.prepare(sql).get(...a);
const now = () => Math.floor(Date.now() / 1000);

/** An organization that proved `domain`, with its own OIDC provider, opted in to the domain join. */
function orgWithSso(key, domain) {
  const owner = `u-own-${key}`, org = `org-${key}`, ws = `ws-${key}`, prov = `p-${key}`;
  const slug = `org${crypto.randomBytes(6).toString('hex')}`;
  run("INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, 'x', 'user')", owner, `owner@${key}.owner.test`);
  run('INSERT INTO organizations (id, name, owner_user_id, sso_domain_join) VALUES (?, ?, ?, 1)', org, `Org ${key}`, owner);
  run("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')", org, owner);
  run("INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, 'Main', ?)", ws, org, owner);
  run("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')", ws, owner);
  run(`INSERT INTO org_sso_providers (id, organization_id, slug, name, issuer, client_id, enabled, kind)
       VALUES (?, ?, ?, ?, ?, 'cid', 1, 'oidc')`, prov, org, slug, `${key} IdP`, ORG_ISSUER);
  run('INSERT INTO org_sso_domains (id, organization_id, provider_id, domain, token, verified_at) VALUES (?, ?, ?, ?, ?, ?)',
    `d-${key}`, org, prov, domain, 'tok', now());
  return { org, ws, prov, owner, slug };
}
const ACME = orgWithSso('acme', 'acme.test');

/** One complete sign-in through `slug` ('testidp' or an org provider's). Returns { error } or { user }. */
async function signIn(slug, claims) {
  const isOrg = slug !== 'testidp';
  const iss = isOrg ? ORG_ISSUER : 'https://idp.example.com';
  const aud = isOrg ? 'cid' : 'st-test';
  const nonce = crypto.randomBytes(12).toString('hex');
  const state = crypto.randomBytes(12).toString('hex');
  const tx = jwt.sign({ typ: 'oidc-tx', slug, nonce, verifier: 'v'.repeat(43), state }, config.jwtSecret,
    { algorithm: 'HS256', expiresIn: 600 });
  nextIdToken = jwt.sign({ iss, aud, nonce, sub: `sub-${slug}-${String(claims.email).trim().toLowerCase()}`, name: 'Test', email_verified: true, ...claims },
    privateKey, { algorithm: 'RS256', keyid: KID, expiresIn: '5m' });
  const cb = await fetch(`${base}/api/auth/oidc/${slug}/callback?code=c&state=${state}`, {
    redirect: 'manual', headers: { Cookie: `st_oidc_tx=${tx}` },
  });
  assert.equal(cb.status, 302);
  const loc = cb.headers.get('location');
  const err = /sso_error=([a-z_]+)/.exec(loc);
  if (err) return { error: err[1] };
  const claim = /st_sso_claim=([^;]+)/.exec(cb.headers.get('set-cookie') || '');
  assert.ok(claim, `no claim cookie (location ${loc})`);
  const r = await fetch(`${base}/api/auth/sso/claim`, { method: 'POST', headers: { Cookie: `st_sso_claim=${claim[1]}` } });
  assert.equal(r.status, 200);
  return { user: (await r.json()).user };
}

async function call(method, p, userId, body) {
  const r = await fetch(base + p, {
    method, headers: { 'Content-Type': 'application/json', 'x-test-user': userId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let b = null; try { b = await r.json(); } catch { /* */ }
  return { status: r.status, body: b };
}

const memberOf = (orgId, userId) => get('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?', orgId, userId);
const userByEmail = (email) => get('SELECT * FROM users WHERE lower(email) = lower(?)', email);
const emailRows = (orgId) => db.prepare('SELECT * FROM org_removed_emails WHERE organization_id = ?').all(orgId);

/** Sign `email` in through the org's own SSO (joins), then have the owner remove them. */
async function joinThenRemove(email) {
  const r = await signIn(ACME.slug, { email });
  assert.ok(r.user, r.error);
  assert.equal(memberOf(ACME.org, r.user.id).role, 'org_member', 'the org SSO joined them');
  const rm = await call('DELETE', `/api/organizations/${ACME.org}/members/${r.user.id}`, ACME.owner);
  assert.equal(rm.status, 200, JSON.stringify(rm.body));
  return r.user.id;
}
function deleteAccount(userId) {
  deleteUserCascade(db, { targetId: userId, actingAdminId: null, unlink: () => {}, revokeCanva: async () => {} });
  assert.equal(get('SELECT 1 AS x FROM users WHERE id = ?', userId), undefined, 'the account is gone');
}

// ---------------------------------------------------------------------------------------------

test('removed, deleted the account, signed up again: the organization\'s own SSO does not re-add them', async () => {
  const oldId = await joinThenRemove('ruth@acme.test');
  assert.equal((await signIn(ACME.slug, { email: 'ruth@acme.test' })).error, 'removed_from_org', 'held while the account exists');

  deleteAccount(oldId);
  assert.equal(get('SELECT 1 AS x FROM org_removed_members WHERE user_id = ?', oldId), undefined, 'the by-account row went with the account');
  assert.equal(emailRows(ACME.org).length >= 1, true, 'the by-address row did not');

  const again = await signIn(ACME.slug, { email: 'ruth@acme.test' });
  assert.equal(again.error, 'removed_from_org');
  const fresh = userByEmail('ruth@acme.test');
  assert.ok(!fresh || !memberOf(ACME.org, fresh.id), 'not a member again');
  if (fresh) assert.ok(get("SELECT 1 AS x FROM activity_log WHERE user_id = ? AND action = 'org_sso_refused_removed'", fresh.id), 'the refusal is audited');
});

test('removed, deleted the account, signed up again: the instance provider\'s domain join (#998) does not re-add them', async () => {
  const oldId = await joinThenRemove('sam@acme.test');
  deleteAccount(oldId);

  const r = await signIn('testidp', { email: 'sam@acme.test' });
  assert.ok(r.user, r.error);
  assert.notEqual(r.user.id, oldId, 'a new account');
  assert.equal(memberOf(ACME.org, r.user.id), undefined, 'not joined to the organization');
  assert.ok(get('SELECT 1 AS x FROM organizations WHERE owner_user_id = ?', r.user.id), 'a personal organization, as for anyone not joined');
  assert.ok(get("SELECT 1 AS x FROM activity_log WHERE user_id = ? AND action = 'org_sso_refused_removed'", r.user.id), 'the refusal is audited');
});

test('the address matches whatever its case and surrounding whitespace', async () => {
  const oldId = await joinThenRemove('tess@acme.test');
  deleteAccount(oldId);
  for (const variant of ['Tess@ACME.test', '  TESS@acme.TEST  ']) {
    assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: variant }), true, variant);
  }
  assert.equal((await signIn(ACME.slug, { email: 'TeSs@Acme.Test' })).error, 'removed_from_org');
  const d = await signIn('testidp', { email: 'TESS@ACME.TEST' });
  assert.ok(d.user, d.error);
  assert.equal(memberOf(ACME.org, d.user.id), undefined);
});

test('another address at the same domain is not affected', async () => {
  const oldId = await joinThenRemove('uma@acme.test');
  deleteAccount(oldId);
  const viaOrg = await signIn(ACME.slug, { email: 'vic@acme.test' });
  assert.ok(viaOrg.user, viaOrg.error);
  assert.equal(memberOf(ACME.org, viaOrg.user.id).role, 'org_member');
  const viaDomain = await signIn('testidp', { email: 'wren@acme.test' });
  assert.ok(viaDomain.user, viaDomain.error);
  assert.equal(memberOf(ACME.org, viaDomain.user.id).role, 'org_member');
});

test('deleting the account keeps the removal, and never as the plain address', async () => {
  const before = emailRows(ACME.org).length;
  const oldId = await joinThenRemove('xena@acme.test');
  const rows = emailRows(ACME.org);
  assert.equal(rows.length, before + 1, 'the removal recorded the address');
  deleteAccount(oldId);
  const after = emailRows(ACME.org);
  assert.equal(after.length, before + 1, 'still there after the account is deleted');
  const key = orgRemoved.emailKey('xena@acme.test');
  const row = after.find((r) => r.email_hash === key);
  assert.ok(row, 'held by the keyed hash');
  assert.match(row.email_hash, /^[0-9a-f]{64}$/);
  assert.notEqual(key, crypto.createHash('sha256').update('xena@acme.test').digest('hex'), 'keyed, not a bare digest anyone could recompute');
  assert.equal(row.removed_by, ACME.owner);
  const dump = JSON.stringify(db.prepare('SELECT * FROM org_removed_emails').all());
  assert.ok(!/xena/i.test(dump), 'the address itself is nowhere in the table');
});

test('an address changed after the removal is kept too, so deleting the account does not lose it', async () => {
  const oldId = await joinThenRemove('yara@acme.test');
  run("UPDATE users SET email = 'yara.new@acme.test' WHERE id = ?", oldId);
  deleteAccount(oldId);
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'yara@acme.test' }), true, 'the address removed');
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'yara.new@acme.test' }), true, 'the address the account had when deleted');
});

test('an invitation accepted clears the removal by address, and SSO lets them in again', async () => {
  const oldId = await joinThenRemove('zoe@acme.test');
  deleteAccount(oldId);
  // Signs up again through the organization's SSO: the account is made, the membership refused.
  assert.equal((await signIn(ACME.slug, { email: 'zoe@acme.test' })).error, 'removed_from_org');
  const fresh = userByEmail('zoe@acme.test');
  assert.ok(fresh && fresh.id !== oldId, 'a new account');
  assert.equal(memberOf(ACME.org, fresh.id), undefined);
  // An admin invites them back (the invite's address in another case), and they accept.
  const inv = `inv-${crypto.randomUUID()}`;
  run("INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, expires_at) VALUES (?, ?, 'Zoe@Acme.test', 'workspace_viewer', ?, ?)",
    inv, ACME.ws, ACME.owner, now() + 3600);
  const acc = await call('POST', `/api/auth/accept-invite/${inv}`, fresh.id, {});
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'zoe@acme.test' }), false, 'cleared by address');
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { userId: fresh.id }), false, 'and by account');
  run('DELETE FROM organization_members WHERE organization_id = ? AND user_id = ?', ACME.org, fresh.id);
  // With the org membership the invite gave taken away again (not by an admin removal), signing in
  // through the organization's SSO adds them as it would anyone: nothing of the removal is left.
  const back = await signIn(ACME.slug, { email: 'zoe@acme.test' });
  assert.ok(back.user, back.error);
  assert.equal(back.user.id, fresh.id);
  assert.equal(memberOf(ACME.org, fresh.id).role, 'org_member', 'the org SSO adds them again');
});

test('a removal from before this change gets its address row at startup (refreshEmailKeys)', () => {
  const id = `u-legacy-${crypto.randomUUID()}`;
  run("INSERT INTO users (id, email, password_hash, role) VALUES (?, ' Old.Timer@ACME.test ', 'x', 'user')", id);
  run('INSERT INTO org_removed_members (organization_id, user_id, removed_by) VALUES (?, ?, ?)', ACME.org, id, ACME.owner);
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'old.timer@acme.test' }), false, 'no address row yet');
  assert.ok(orgRemoved.refreshEmailKeys(db) >= 1, 'rows added');
  const row = get('SELECT user_id, removed_by FROM org_removed_emails WHERE organization_id = ? AND email_hash = ?', ACME.org, orgRemoved.emailKey('old.timer@acme.test'));
  assert.deepEqual({ ...row }, { user_id: id, removed_by: ACME.owner }, 'this removal, under its normalized address');
  assert.equal(orgRemoved.refreshEmailKeys(db), 0, 'and idempotent');
  deleteAccount(id);
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'old.timer@acme.test' }), true, 'held after the account is gone');
});

test('after a JWT_SECRET change, startup re-derives the address rows of removed people who still have accounts', () => {
  const id = `u-rotate-${crypto.randomUUID()}`;
  run("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'rotate@acme.test', 'x', 'user')", id);
  orgRemoved.recordRemoval(db, { orgId: ACME.org, userId: id, email: 'rotate@acme.test', removedBy: ACME.owner });
  const old = config.jwtSecret;
  try {
    config.jwtSecret = 'a-rotated-secret-0123456789abcdef0123';
    assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'rotate@acme.test' }), false, 'the old hash no longer matches');
    orgRemoved.refreshEmailKeys(db);
    deleteAccount(id);
    assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'rotate@acme.test' }), true, 'held under the new key');
  } finally { config.jwtSecret = old; }
});

test('an invitation clears every address the removal was held under (address changed before deletion)', async () => {
  const oldId = await joinThenRemove('abe@acme.test');
  run("UPDATE users SET email = 'abe.new@acme.test' WHERE id = ?", oldId);
  deleteAccount(oldId);
  assert.equal((await signIn(ACME.slug, { email: 'abe.new@acme.test' })).error, 'removed_from_org');
  const fresh = userByEmail('abe.new@acme.test');
  const inv = `inv-${crypto.randomUUID()}`;
  run("INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, expires_at) VALUES (?, ?, 'abe.new@acme.test', 'workspace_viewer', ?, ?)",
    inv, ACME.ws, ACME.owner, now() + 3600);
  assert.equal((await call('POST', `/api/auth/accept-invite/${inv}`, fresh.id, {})).status, 200);
  for (const e of ['abe@acme.test', 'abe.new@acme.test']) {
    assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: e }), false, `${e} cleared`);
  }
  assert.equal(get('SELECT COUNT(*) AS n FROM org_removed_emails WHERE user_id = ?', oldId).n, 0);
});

test('another organization\'s removal of the same address is not cleared by this one\'s invitation', async () => {
  const B = orgWithSso('beta', 'beta.test');
  run("INSERT INTO users (id, email, password_hash, role) VALUES ('u-x', 'cleo@acme.test', 'x', 'user')");
  orgRemoved.recordRemoval(db, { orgId: B.org, userId: 'u-x', email: 'cleo@acme.test', removedBy: B.owner });
  orgRemoved.recordRemoval(db, { orgId: ACME.org, userId: 'u-x', email: 'cleo@acme.test', removedBy: ACME.owner });
  orgRemoved.clearRemoval(db, ACME.org, { emails: ['cleo@acme.test'] });
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'cleo@acme.test' }), false);
  assert.equal(orgRemoved.isRemovedFromOrg(db, B.org, { email: 'cleo@acme.test' }), true, 'still removed from the other one');
});

test('deleting the organization deletes its removals by address too', () => {
  const T = orgWithSso('gone', 'gone.test');
  orgRemoved.recordRemoval(db, { orgId: T.org, userId: T.owner, email: 'a@gone.test', removedBy: T.owner });
  assert.equal(emailRows(T.org).length, 1);
  deleteOrgCascade(db, { orgId: T.org, unlink: () => {}, revokeCanva: async () => {} });
  assert.equal(get('SELECT 1 AS x FROM organizations WHERE id = ?', T.org), undefined, 'the organization is gone');
  assert.equal(emailRows(T.org).length, 0, 'and its removals by address with it');
});

test('the removal\'s activity entry names the person by id and a masked address, never the address', async () => {
  const oldId = await joinThenRemove('dora.long@acme.test');
  const log = get("SELECT details FROM activity_log WHERE action = 'org:member_removed' ORDER BY id DESC LIMIT 1");
  assert.ok(log.details.includes(`user ${oldId} (d***@acme.test)`), log.details);
  assert.ok(!/dora/i.test(log.details), 'the address itself is not in the entry');
  deleteAccount(oldId);
  // Only this entry is pinned: other entries about the person (their own sign-ins) are theirs and
  // outside this change.
  const removals = db.prepare("SELECT details FROM activity_log WHERE action = 'org:member_removed'").all();
  assert.ok(!removals.some((r) => /dora/i.test(r.details)), 'no removal entry spells it out after the account is deleted');
});

test('maskEmail keeps the first character and the domain only', () => {
  assert.equal(orgRemoved.maskEmail(' Zed.Alpha@Acme.Test '), 'z***@acme.test');
  assert.equal(orgRemoved.maskEmail('a@b.test'), 'a***@b.test');
  assert.equal(orgRemoved.maskEmail('no-at-sign'), '***');
  assert.equal(orgRemoved.maskEmail('@acme.test'), '***');
  assert.equal(orgRemoved.maskEmail(null), '***');
});

test('the refusal the login page shows tells them to ask their organization admin for an invitation', () => {
  const en = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'i18n', 'en.js'), 'utf8');
  const m = /'auth\.sso_err_removed_from_org':\s*'([^']+)'/.exec(en);
  assert.ok(m, 'the string exists');
  assert.match(m[1], /ask your organization admin to invite you/i);
  // Rendered through showToast, which escapes (frontend/js/components/toast.js esc(message)).
  const login = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'login.js'), 'utf8');
  assert.match(login, /'removed_from_org'\]/, 'the login page knows the code');
});

test('a +tag on the address does not get a removed person back in, by either join path', async () => {
  // Removed as pam@; the account is NOT deleted: pam+x@ is a different account, and the by-account
  // record alone never matched it.
  await joinThenRemove('pam@acme.test');
  assert.equal((await signIn(ACME.slug, { email: 'pam+x@acme.test' })).error, 'removed_from_org', 'org SSO');
  const viaDomain = await signIn('testidp', { email: 'Pam+Other@Acme.test' });
  assert.ok(viaDomain.user, viaDomain.error);
  assert.equal(memberOf(ACME.org, viaDomain.user.id), undefined, 'domain join');
  assert.ok(get("SELECT 1 AS x FROM activity_log WHERE user_id = ? AND action = 'org_sso_refused_removed'", viaDomain.user.id), 'refusal audited');

  // And the other way round: removed while signed in as a tagged address, back as the plain one.
  const tagged = await joinThenRemove('quinn+work@acme.test');
  deleteAccount(tagged);
  assert.equal((await signIn(ACME.slug, { email: 'quinn@acme.test' })).error, 'removed_from_org');
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'quinn+anything@acme.test' }), true);
});

test('dots are not stripped, and a +tag only matters before the @', async () => {
  await joinThenRemove('rae.lee@acme.test');
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'raelee@acme.test' }), false, 'dots kept');
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'rae.lee+x@acme.test' }), true);
  const other = await signIn(ACME.slug, { email: 'raelee@acme.test' });
  assert.ok(other.user, other.error);
  assert.equal(memberOf(ACME.org, other.user.id).role, 'org_member', 'a different mailbox joins');
  assert.equal(orgRemoved.canonicalEmail(' A.B+c+d@X.Test '), 'a.b@x.test');
  assert.equal(orgRemoved.canonicalEmail('+only@x.test'), '+only@x.test', 'a local part that is only a tag is kept');
  assert.equal(orgRemoved.canonicalEmail('a@x+y.test'), 'a@x+y.test', 'nothing after the @ is touched');
});

test('an invitation to the tagged or plain form clears the removal of the mailbox', async () => {
  const oldId = await joinThenRemove('sid@acme.test');
  deleteAccount(oldId);
  assert.equal((await signIn(ACME.slug, { email: 'sid+new@acme.test' })).error, 'removed_from_org');
  const fresh = userByEmail('sid+new@acme.test');
  const inv = `inv-${crypto.randomUUID()}`;
  run("INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, expires_at) VALUES (?, ?, 'sid+new@acme.test', 'workspace_viewer', ?, ?)",
    inv, ACME.ws, ACME.owner, now() + 3600);
  assert.equal((await call('POST', `/api/auth/accept-invite/${inv}`, fresh.id, {})).status, 200);
  assert.equal(orgRemoved.isRemovedFromOrg(db, ACME.org, { email: 'sid@acme.test' }), false);
});
