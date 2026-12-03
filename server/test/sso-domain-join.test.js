'use strict';

/*
 * #998: a first sign-in through an INSTANCE-WIDE provider (the operator's Google / Microsoft /
 * generic OIDC button) joins the organization that has PROVED its domain, instead of minting a
 * personal workspace.
 *
 * Driven end to end through GET /api/auth/oidc/:slug/callback and POST /sso/claim, with a pretend
 * identity provider (real RSA keypair, real JWKS), so every guard in completeFederatedLogin runs in
 * the order it really runs. What is pinned:
 *   - both sides must opt in: the org (organizations.sso_domain_join, Settings) and the operator's
 *     provider (Google via `hd`; generic OIDC only with OIDC_<SLUG>_DOMAIN_JOIN; Microsoft never);
 *   - verified domain + email_verified:true joins as org_member + workspace_viewer, case-insensitive;
 *   - unverified domain, subdomain, public mail domain, disabled provider: personal workspace as before;
 *   - email_verified omitted (an "assume" provider) or false: never joins;
 *   - removed (#970 tombstone), SCIM-managed org, pending invite, existing membership: never joins;
 *   - Google joins only a Workspace-managed account of that very domain (`hd`).
 */

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-sso-domain-join-'));
process.env.JWT_SECRET = 'test-secret-sso-domain-join';
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.AUTO_CREATE_ORG_ON_SIGNUP;
delete process.env.DISABLE_REGISTRATION;
process.env.OIDC_PROVIDERS = 'testidp,assumeidp,plainidp';
process.env.OIDC_TESTIDP_ISSUER = 'https://idp.example.com';
process.env.OIDC_TESTIDP_CLIENT_ID = 'st-test';
process.env.OIDC_TESTIDP_DOMAIN_JOIN = 'true';
process.env.OIDC_ASSUMEIDP_ISSUER = 'https://assume.example.com';
process.env.OIDC_ASSUMEIDP_CLIENT_ID = 'st-assume';
process.env.OIDC_ASSUMEIDP_ASSUME_EMAIL_VERIFIED = 'true';
process.env.OIDC_ASSUMEIDP_DOMAIN_JOIN = 'true';
// No DOMAIN_JOIN: the operator has not said this provider's word decides membership.
process.env.OIDC_PLAINIDP_ISSUER = 'https://plain.example.com';
process.env.OIDC_PLAINIDP_CLIENT_ID = 'st-plain';
process.env.GOOGLE_CLIENT_ID = 'st-google';
const MS_TENANT = '11111111-2222-3333-4444-555555555555';
process.env.MICROSOFT_CLIENT_ID = 'st-ms';
process.env.MICROSOFT_TENANT_ID = MS_TENANT;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { db } = require('../db/database');
const oidc = require('../lib/oidc');
const { domainJoinTarget } = require('../routes/auth');
const oidcProviders = require('../lib/oidc-providers');
const { generateToken } = require('../middleware/auth');

const KID = 'k1';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWKS = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' }] };
const PROVIDERS = {
  testidp: { issuer: 'https://idp.example.com', clientId: 'st-test' },
  assumeidp: { issuer: 'https://assume.example.com', clientId: 'st-assume' },
  google: { issuer: 'https://accounts.google.com', clientId: 'st-google' },
  plainidp: { issuer: 'https://plain.example.com', clientId: 'st-plain' },
  microsoft: { issuer: `https://login.microsoftonline.com/${MS_TENANT}/v2.0`, clientId: 'st-ms' },
};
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
  app.use('/api/organizations', require('../routes/org-sso'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}/api/auth`;
});
after(() => {
  oidc._setTransport(null);
  return new Promise((r) => server.close(r)).finally(() => {
    try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
  });
});

// ---------------------------------------------------------------------------------------------
// Fixtures: Acme proved acme.test; Pending only claimed pending.test; a (forced) verified gmail.com
// row proves the public-domain floor holds even if a claim ever slipped past org-sso.js.

const run = (sql, ...a) => db.prepare(sql).run(...a);
const get = (sql, ...a) => db.prepare(sql).get(...a);
const now = () => Math.floor(Date.now() / 1000);

function orgWithSso(key, domain, { verified = true, optIn = true } = {}) {
  const owner = `u-own-${key}`, org = `org-${key}`, ws = `ws-${key}`, prov = `p-${key}`;
  run("INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, 'x', 'user')", owner, `owner@${key}.owner.test`);
  run('INSERT INTO organizations (id, name, owner_user_id, sso_domain_join) VALUES (?, ?, ?, ?)', org, `Org ${key}`, owner, optIn ? 1 : 0);
  run("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')", org, owner);
  run("INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, 'Main', ?)", ws, org, owner);
  run("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin')", ws, owner);
  run(`INSERT INTO org_sso_providers (id, organization_id, slug, name, issuer, client_id, enabled, kind)
       VALUES (?, ?, ?, ?, 'https://idp.org.test', 'cid', 1, 'oidc')`, prov, org, `org${crypto.randomBytes(6).toString('hex')}`, `${key} IdP`);
  run('INSERT INTO org_sso_domains (id, organization_id, provider_id, domain, token, verified_at) VALUES (?, ?, ?, ?, ?, ?)',
    `d-${key}`, org, prov, domain, 'tok', verified ? now() : null);
  return { org, ws, prov, owner };
}
const ACME = orgWithSso('acme', 'acme.test');
const PENDING = orgWithSso('pending', 'pending.test', { verified: false });
const GMAIL = orgWithSso('gmailsquat', 'gmail.com');
const SHY = orgWithSso('shy', 'shy.test', { optIn: false });
// A domain row filed under one org (OTHER) but pointing at another org's provider (ACME's): names nobody.
const OTHER = orgWithSso('other', 'other-owned.test');
run('UPDATE org_sso_domains SET provider_id = ? WHERE id = ?', ACME.prov, 'd-other');

// ---------------------------------------------------------------------------------------------

/** One complete sign-in. Returns { error } or { user, workspaceId }. */
async function signIn(slug, claims) {
  const p = PROVIDERS[slug];
  const nonce = crypto.randomBytes(12).toString('hex');
  const state = crypto.randomBytes(12).toString('hex');
  const tx = jwt.sign({ typ: 'oidc-tx', slug, nonce, verifier: 'v'.repeat(43), state }, config.jwtSecret,
    { algorithm: 'HS256', expiresIn: 600 });
  nextIdToken = jwt.sign({ iss: p.issuer, aud: p.clientId, nonce, sub: `sub-${claims.email}`, name: 'Test', ...claims },
    privateKey, { algorithm: 'RS256', keyid: KID, expiresIn: '5m' });
  const cb = await fetch(`${base}/oidc/${slug}/callback?code=c&state=${state}`, {
    redirect: 'manual', headers: { Cookie: `st_oidc_tx=${tx}` },
  });
  assert.equal(cb.status, 302);
  const loc = cb.headers.get('location');
  const err = /sso_error=([a-z_]+)/.exec(loc);
  if (err) return { error: err[1] };
  const claim = /st_sso_claim=([^;]+)/.exec(cb.headers.get('set-cookie') || '');
  assert.ok(claim, `no claim cookie (location ${loc})`);
  const r = await fetch(`${base}/sso/claim`, { method: 'POST', headers: { Cookie: `st_sso_claim=${claim[1]}` } });
  assert.equal(r.status, 200);
  const body = await r.json();
  return { user: body.user, workspaceId: body.current_workspace_id };
}

const memberOf = (orgId, userId) => get('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?', orgId, userId);
const wsRole = (wsId, userId) => get('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?', wsId, userId);
const ownsOrg = (userId) => get('SELECT id FROM organizations WHERE owner_user_id = ?', userId);
const userByEmail = (email) => get('SELECT * FROM users WHERE email = ?', email);

/** Why domainJoinTarget refuses, asked for a probe account with no memberships (or `userId`). */
function reasonFor(slug, claims, userId = `probe-${crypto.randomUUID()}`) {
  const email = String(claims.email).toLowerCase().trim();
  return domainJoinTarget({ user: { id: userId, email }, claims, email, provider: oidcProviders.get(slug) }).reason;
}

/** The old behaviour: a personal organization of their own, and nothing in `orgId`. */
function assertPersonal(r, orgId, msg) {
  assert.ok(r.user, `${msg}: signed in`);
  assert.equal(memberOf(orgId, r.user.id), undefined, `${msg}: not added to the organization`);
  const own = ownsOrg(r.user.id);
  assert.ok(own, `${msg}: got a personal organization, as before`);
  assert.equal(get('SELECT organization_id FROM workspaces WHERE id = ?', r.workspaceId).organization_id, own.id);
}

// ---------------------------------------------------------------------------------------------

test('verified domain + email_verified:true: joins the organization as the least-privileged member', async () => {
  const r = await signIn('testidp', { email: 'alice@acme.test', email_verified: true });
  assert.ok(r.user, r.error);
  assert.equal(r.workspaceId, ACME.ws, 'lands in the organization\'s workspace');
  assert.equal(memberOf(ACME.org, r.user.id).role, 'org_member');
  assert.equal(wsRole(ACME.ws, r.user.id).role, 'workspace_viewer');
  assert.equal(ownsOrg(r.user.id), undefined, 'no personal organization was minted');
  assert.ok(get("SELECT 1 AS x FROM activity_log WHERE user_id = ? AND action = 'org_sso_joined'", r.user.id), 'the join is audited');

  // A second sign-in changes nothing (no duplicate rows, no role change).
  const again = await signIn('testidp', { email: 'alice@acme.test', email_verified: true });
  assert.equal(again.workspaceId, ACME.ws);
  assert.equal(get('SELECT COUNT(*) AS n FROM workspace_members WHERE user_id = ?', r.user.id).n, 1);
});

test('the domain matches case-insensitively', async () => {
  const r = await signIn('testidp', { email: 'Bob.Smith@ACME.Test', email_verified: true });
  assert.ok(r.user, r.error);
  assert.equal(r.workspaceId, ACME.ws);
  assert.equal(memberOf(ACME.org, r.user.id).role, 'org_member');
});

test('an UNVERIFIED domain claim joins nobody: personal workspace as before', async () => {
  assert.equal(reasonFor('testidp', { email: 'carol@pending.test', email_verified: true }), 'no_verified_domain');
  assertPersonal(await signIn('testidp', { email: 'carol@pending.test', email_verified: true }), PENDING.org, 'unverified');
});

test('a subdomain of a verified domain does not match (exact match only)', async () => {
  assert.equal(reasonFor('testidp', { email: 'dan@eng.acme.test', email_verified: true }), 'no_verified_domain');
  assertPersonal(await signIn('testidp', { email: 'dan@eng.acme.test', email_verified: true }), ACME.org, 'subdomain');
});

test('a public mail domain never joins, even with a verified row for it', async () => {
  assert.equal(reasonFor('testidp', { email: 'erin@gmail.com', email_verified: true }), 'public_domain');
  assertPersonal(await signIn('testidp', { email: 'erin@gmail.com', email_verified: true }), GMAIL.org, 'gmail.com');
});

test('a disabled organization provider gathers nobody', async () => {
  run('UPDATE org_sso_providers SET enabled = 0 WHERE id = ?', ACME.prov);
  try {
    assert.equal(reasonFor('testidp', { email: 'frank@acme.test', email_verified: true }), 'no_verified_domain');
    assertPersonal(await signIn('testidp', { email: 'frank@acme.test', email_verified: true }), ACME.org, 'disabled');
  } finally { run('UPDATE org_sso_providers SET enabled = 1 WHERE id = ?', ACME.prov); }
});

test('email_verified:false from the IdP: no join (the sign-in itself is refused)', async () => {
  const r = await signIn('testidp', { email: 'gina@acme.test', email_verified: false });
  assert.equal(r.error, 'email_unverified');
  const u = userByEmail('gina@acme.test');
  assert.ok(!u || !memberOf(ACME.org, u.id), 'not a member');
});

test('email_verified OMITTED by a provider configured to assume it: signs in, but does not join', async () => {
  assert.equal(reasonFor('assumeidp', { email: 'hank@acme.test' }), 'email_not_asserted_verified');
  assertPersonal(await signIn('assumeidp', { email: 'hank@acme.test' }), ACME.org, 'omitted claim');
});

test('removed by an admin (#970): not joined back by signing in', async () => {
  const id = crypto.randomUUID();
  run("INSERT INTO users (id, email, auth_provider, provider_id, role, email_verified) VALUES (?, 'ivy@acme.test', 'testidp', 'sub-ivy@acme.test', 'user', 1)", id);
  run('INSERT INTO org_removed_members (organization_id, user_id) VALUES (?, ?)', ACME.org, id);
  assert.equal(reasonFor('testidp', { email: 'ivy@acme.test', email_verified: true }, id), 'removed');
  const r = await signIn('testidp', { email: 'ivy@acme.test', email_verified: true });
  assertPersonal(r, ACME.org, 'tombstoned');
  assert.ok(get("SELECT 1 AS x FROM activity_log WHERE user_id = ? AND action = 'org_sso_refused_removed'", id), 'the refusal is audited');
});

test('an organization that provisions through SCIM is not joined by an unprovisioned sign-in', async () => {
  run('INSERT INTO org_scim_settings (organization_id, enabled) VALUES (?, 1)', ACME.org);
  try {
    assert.equal(reasonFor('testidp', { email: 'jack@acme.test', email_verified: true }), 'scim_managed');
    assertPersonal(await signIn('testidp', { email: 'jack@acme.test', email_verified: true }), ACME.org, 'scim');
  } finally { run('DELETE FROM org_scim_settings WHERE organization_id = ?', ACME.org); }
});

test('a pending invite decides instead: no domain join, no personal workspace', async () => {
  run("INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by, expires_at) VALUES ('inv-kim', ?, 'kim@acme.test', 'workspace_editor', ?, ?)",
    PENDING.ws, `u-own-pending`, now() + 3600);
  assert.equal(reasonFor('testidp', { email: 'kim@acme.test', email_verified: true }), 'invited');
  const r = await signIn('testidp', { email: 'kim@acme.test', email_verified: true });
  assert.ok(r.user, r.error);
  assert.equal(r.workspaceId, null, 'left for the invite to place');
  assert.equal(memberOf(ACME.org, r.user.id), undefined);
});

test('an existing user with a workspace of their own is left exactly where they are', async () => {
  const first = await signIn('assumeidp', { email: 'liam@acme.test' });   // omitted claim: personal
  const personal = first.workspaceId;
  assertPersonal(first, ACME.org, 'setup');
  assert.equal(reasonFor('assumeidp', { email: 'liam@acme.test', email_verified: true }, first.user.id), 'has_membership');
  const r = await signIn('assumeidp', { email: 'liam@acme.test', email_verified: true });
  assert.equal(r.workspaceId, personal);
  assert.equal(memberOf(ACME.org, r.user.id), undefined, 'not added to a second organization');
});

test('Google: only a Workspace-managed account of that domain (hd) joins', async () => {
  assert.equal(reasonFor('google', { email: 'mia@acme.test', email_verified: true }), 'google_not_workspace_managed');
  assert.equal(reasonFor('google', { email: 'noah@acme.test', email_verified: true, hd: 'other.test' }), 'google_not_workspace_managed');
  assertPersonal(await signIn('google', { email: 'mia@acme.test', email_verified: true }), ACME.org,
    'consumer Google account on a work address');
  assertPersonal(await signIn('google', { email: 'noah@acme.test', email_verified: true, hd: 'other.test' }), ACME.org,
    'hd of a different domain');
  const r = await signIn('google', { email: 'olga@acme.test', email_verified: true, hd: 'acme.test' });
  assert.equal(r.workspaceId, ACME.ws);
  assert.equal(memberOf(ACME.org, r.user.id).role, 'org_member');
});

test('an SSO-only organization is never joined through another provider', async () => {
  run('UPDATE organizations SET sso_only = 1 WHERE id = ?', ACME.org);
  try {
    const r = await signIn('testidp', { email: 'pia@acme.test', email_verified: true });
    assert.equal(r.error, 'sso_required');
    // And the helper says no on its own, so a reorder of the callback cannot open it.
    const u = { id: 'nobody', email: 'pia@acme.test' };
    assert.equal(domainJoinTarget({ user: u, claims: { email_verified: true, email: u.email }, email: u.email, provider: oidcProviders.get('testidp') }).reason, 'sso_only');
  } finally { run('UPDATE organizations SET sso_only = 0 WHERE id = ?', ACME.org); }
});

test('domainJoinTarget refuses malformed and look-alike addresses rather than tidying them', () => {
  const u = { id: 'nobody' };
  const provider = oidcProviders.get('testidp');
  for (const email of ['x@acme.test@evil.test', 'x@acme.test.', 'x@acme..test']) {
    const r = domainJoinTarget({ user: u, claims: { email_verified: true, email }, email, provider });
    assert.equal(r.reason, 'malformed_email', `${JSON.stringify(email)} must be refused as malformed`);
  }
  // Whitespace inside is caught by the ASCII-printable check on the raw claim, before the shape check.
  for (const email of ['x @acme.test', 'x@acme.test\n']) {
    const r = domainJoinTarget({ user: u, claims: { email_verified: true, email }, email, provider });
    assert.ok(['malformed_email', 'non_ascii_email'].includes(r.reason), `${JSON.stringify(email)}: ${r.reason}`);
  }
  // The Kelvin sign lowercases to an ASCII `k`; judged on what the provider sent, it is refused.
  const kelvin = 'x@\u212Acme.test';
  assert.equal(domainJoinTarget({ user: u, claims: { email_verified: true, email: kelvin }, email: kelvin.toLowerCase(), provider }).reason,
    'non_ascii_email');
});

test('an organization that has NOT opted in is not joined through the instance buttons', async () => {
  assert.equal(reasonFor('testidp', { email: 'quinn@shy.test', email_verified: true }), 'org_not_opted_in');
  assertPersonal(await signIn('testidp', { email: 'quinn@shy.test', email_verified: true }), SHY.org, 'not opted in');
});

test('a generic provider the operator did not mark with DOMAIN_JOIN never joins', async () => {
  assert.equal(reasonFor('plainidp', { email: 'rita@acme.test', email_verified: true }), 'provider_not_trusted_for_join');
  assertPersonal(await signIn('plainidp', { email: 'rita@acme.test', email_verified: true }), ACME.org, 'plain provider');
});

test('the instance Microsoft provider never joins, even with email_verified:true', async () => {
  assert.equal(reasonFor('microsoft', { email: 'sam@acme.test', email_verified: true }), 'provider_not_trusted_for_join');
  assertPersonal(await signIn('microsoft', { email: 'sam@acme.test' }), ACME.org, 'microsoft (claim omitted, as Entra does)');
});

test('a domain row whose provider belongs to a DIFFERENT organization names nobody', async () => {
  assert.equal(reasonFor('testidp', { email: 'tom@other-owned.test', email_verified: true }), 'no_verified_domain');
  const r = await signIn('testidp', { email: 'tom@other-owned.test', email_verified: true });
  assertPersonal(r, OTHER.org, 'mismatched row (other)');
  assert.equal(memberOf(ACME.org, r.user.id), undefined, 'and not the provider\'s org either');
});

test('an org provider is never treated as an instance provider by the helper', () => {
  const p = { slug: 'orgx', organizationId: ACME.org, domainJoin: true };
  assert.equal(domainJoinTarget({ user: { id: 'n' }, claims: { email_verified: true, email: 'a@acme.test' }, email: 'a@acme.test', provider: p }).reason,
    'provider_not_trusted_for_join');
});

// ---------------------------------------------------------------------------------------------
// The organization's switch (routes/org-sso.js)

async function api(method, p, userId, body) {
  const u = get('SELECT id, email, role FROM users WHERE id = ?', userId);
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/organizations${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${generateToken(u, null)}` },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

test('switch: an org admin reads and flips it, and the flip is audited', async () => {
  run('UPDATE users SET email_verified = 1 WHERE id = ?', SHY.owner);
  let r = await api('GET', `/${SHY.org}/sso-domain-join`, SHY.owner);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { enabled: false, verified_domains: 1 });
  r = await api('PUT', `/${SHY.org}/sso-domain-join`, SHY.owner, { enabled: true });
  assert.equal(r.status, 200);
  assert.equal(get('SELECT sso_domain_join AS v FROM organizations WHERE id = ?', SHY.org).v, 1);
  assert.ok(get("SELECT 1 AS x FROM activity_log WHERE user_id = ? AND action = 'org_sso_domain_join_enabled'", SHY.owner));
  r = await api('PUT', `/${SHY.org}/sso-domain-join`, SHY.owner, { enabled: 'yes' });
  assert.equal(r.status, 400, 'only a real boolean');
  r = await api('PUT', `/${SHY.org}/sso-domain-join`, SHY.owner, { enabled: false });
  assert.equal(r.status, 200);
  assert.equal(get('SELECT sso_domain_join AS v FROM organizations WHERE id = ?', SHY.org).v, 0);
});

test('switch: an outsider or a plain member cannot see or flip it', async () => {
  const outsider = crypto.randomUUID();
  run("INSERT INTO users (id, email, role, email_verified) VALUES (?, 'outsider@else.test', 'user', 1)", outsider);
  assert.equal((await api('GET', `/${SHY.org}/sso-domain-join`, outsider)).status, 404);
  assert.equal((await api('PUT', `/${SHY.org}/sso-domain-join`, outsider, { enabled: true })).status, 404);
  run("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_member')", SHY.org, outsider);
  assert.equal((await api('PUT', `/${SHY.org}/sso-domain-join`, outsider, { enabled: true })).status, 404);
  assert.equal(get('SELECT sso_domain_join AS v FROM organizations WHERE id = ?', SHY.org).v, 0);
});

test('switch: an admin with an unverified address cannot turn it on', async () => {
  run('UPDATE users SET email_verified = 0 WHERE id = ?', SHY.owner);
  try {
    assert.equal((await api('PUT', `/${SHY.org}/sso-domain-join`, SHY.owner, { enabled: true })).status, 403);
  } finally { run('UPDATE users SET email_verified = 1 WHERE id = ?', SHY.owner); }
});
