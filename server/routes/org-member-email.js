'use strict';

/*
 * An organization admin changing a member's email address (#965).
 *
 * PUT /api/organizations/:orgId/members/:userId/email  { email }
 *
 * ⚠️ Only for an account this organization OWNS: it signs in through the organization's own identity
 * provider, and the new address is on one of its verified domains (lib/email-change.js adminCheck,
 * the same rule SCIM provisioning applies). Anyone else changes their own address in Settings: an
 * admin able to point a password account at an inbox they read could reset its password and take it.
 *
 * The change is written straight away: the organization's identity provider already vouches for
 * every address on its verified domains, and sign-in resolves the account by the address that
 * provider asserts, so this is how an admin brings the account in line after renaming someone there.
 * Both addresses are told.
 */

const express = require('express');
const { db } = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { logActivity, getClientIp } = require('../services/activity');
const emailChange = require('../lib/email-change');
const { sendEmailChangedNotice } = require('../services/signupEmails');
const oidcProviders = require('../lib/oidc-providers');

const router = express.Router();

/** An owner/admin of the organization; 404 to anyone else (an outsider learns nothing). */
function requireOrgAdmin(req, res, next) {
  const row = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?')
    .get(req.params.orgId, req.user.id);
  if (!row || (row.role !== 'org_owner' && row.role !== 'org_admin')) return res.status(404).json({ error: 'Not found' });
  next();
}

function copiedHere(orgId) {
  try { return !!db.prepare('SELECT 1 FROM workspaces WHERE organization_id = ? AND origin_node_id IS NOT NULL LIMIT 1').get(orgId); }
  catch { return false; }   // no origin_node_id column: nothing is ever a copy
}

function isMemberOfOrg(orgId, userId) {
  return !!(db.prepare('SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ?').get(orgId, userId)
    || db.prepare('SELECT 1 FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id WHERE w.organization_id = ? AND wm.user_id = ?').get(orgId, userId));
}

/** Does this organization's own single sign-on own how the account signs in? */
function ownsIdentity(orgId, user) {
  const owner = user ? oidcProviders.ownerOf(user.auth_provider) : null;
  return !!(owner && owner.organizationId && owner.organizationId === orgId);
}

/** An enabled provider of this organization with the address's domain verified. */
function providerForEmail(orgId, email) {
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return db.prepare(`SELECT p.id FROM org_sso_domains d JOIN org_sso_providers p ON p.id = d.provider_id
     WHERE d.organization_id = ? AND d.domain = ? AND d.verified_at IS NOT NULL AND p.enabled = 1 LIMIT 1`).get(orgId, domain) || null;
}

// requireAuth per route, never router.use: this router shares the /api/organizations mount.
router.put('/:orgId/members/:userId/email', requireAuth, requireOrgAdmin, (req, res) => {
  const { orgId, userId } = req.params;
  // An organization copied from another node is written on its home server only (scale-out).
  if (copiedHere(orgId)) return res.status(409).json({ error: 'This organization is managed on its home server. Make this change there.', code: 'COPIED_ORGANIZATION' });
  // The admin's own address must be proven: this rests on who they are, like configuring SSO does.
  const admin = db.prepare('SELECT id, email, email_verified FROM users WHERE id = ?').get(req.user.id);
  if (!admin || !admin.email_verified) {
    return res.status(403).json({ error: 'Verify your own email address first.', code: 'email_unverified' });
  }
  const target = isMemberOfOrg(orgId, userId) ? db.prepare('SELECT * FROM users WHERE id = ?').get(userId) : null;
  const email = emailChange.normalise(req.body && req.body.email);
  const bad = emailChange.adminCheck({ orgId, admin, target, email }, { ownsIdentity, providerForEmail });
  if (bad) return res.status(bad.status).json({ error: bad.error, code: bad.code });

  try {
    emailChange.applyAdminChange(target.id, email);
  } catch (e) {
    if (/UNIQUE/i.test(e && e.message)) return res.status(409).json({ error: 'Another account already uses that email address.', code: 'email_taken' });
    throw e;
  }
  const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgId) || { name: '' };
  // ⚠️ Plain on purpose: the person's own auth:email_changed row is how lib/log-privacy.js learns
  // their old address, so that a deletion can still find it elsewhere. Both rows are masked when the
  // account is deleted (the admin's row by text, from the addresses learned from theirs).
  logActivity(req.user.id, 'org:member_email_changed', `${org.name}: ${target.email} to ${email}`, null, getClientIp(req));
  logActivity(target.id, 'auth:email_changed', `from ${target.email} to ${email} by an organization admin`, null, getClientIp(req));
  sendEmailChangedNotice({ name: target.name, oldEmail: target.email, newEmail: email, by: { org: org.name || 'your organization' } })
    .catch((e) => console.warn('[org-member-email] notice failed:', e && e.message));
  emailChange.syncStripeEmail(target.id, email);
  res.json({ ok: true, user_id: target.id, email });
});

module.exports = router;
module.exports._ownsIdentity = ownsIdentity;
