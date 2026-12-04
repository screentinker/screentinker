'use strict';

/*
 * #1095: WOULD A PLAN BOUGHT HERE COVER ANY SCREENS?
 *
 * While the PERSON pays (app_settings.billing_source unset or 'user'), a subscription is written to
 * the buyer's own user row. Whether that helps the workspace they are in depends on whose limits
 * apply (middleware/subscription.js limitsScope):
 *
 *   limits_scope 'user' (the default)  limits follow the ACTING person: the screens they pair and the
 *                                      files they upload count against their own plan. A plan helps
 *                                      anyone who can add screens here (editors, admins, org admins
 *                                      acting-as). A workspace_viewer cannot pair or upload (the same
 *                                      rule as tenancy.denyReadOnly, which the pair and upload routes
 *                                      use), so a plan on their account covers nothing here. That is
 *                                      the case that was seen: a viewer paid and nothing changed.
 *   limits_scope 'org'                 limits follow the OWNER of the workspace's organization. Only
 *                                      the owner's plan counts; anyone else's covers nothing here.
 *
 * Once the organization pays (billing_source 'org') checkout is for the organization itself and is
 * never refused here.
 *
 * Not refused: a request with no workspace (a brand new account), the owner, platform staff who
 * reach the workspace only by acting-as (the resolver may hand them an arbitrary workspace), and a
 * person who already has a subscription of their own (/checkout sends them to the portal, where
 * they can change or cancel it).
 *
 * Needs req.organizationId / req.workspaceRole / req.actingAs from resolveTenancy. Returns null, or
 * { code, reason, owner_name, error } where owner_name is a DISPLAY NAME (never an email: the
 * reader may be a viewer) or null.
 */

const { db } = require('../db/database');
const subscriptions = require('../middleware/subscription');

function ownerDisplayName(ownerId) {
  try {
    const u = db.prepare('SELECT name FROM users WHERE id = ?').get(ownerId);
    const name = u && typeof u.name === 'string' ? u.name.trim() : '';
    return name || null;
  } catch { return null; }
}

// The same sentences as the billing page's billing.pay_refused.* strings (frontend/js/i18n/en.js).
function messageFor(reason, ownerName) {
  const owner = ownerName || 'its owner';
  if (reason === 'own_other_org') {
    return `This organization's plan comes from ${owner}, so a plan bought here would not cover its screens. To buy a plan for the organization you own, switch to one of its workspaces first.`;
  }
  if (reason === 'cannot_add_screens') {
    return `Plans follow the person who adds the screens. Your role in this workspace cannot add screens, so a plan on your account would not cover any of them. Ask ${owner} or whoever adds the screens here to upgrade.`;
  }
  return `This organization's plan comes from ${owner}. A plan bought here would cover only your own account, not this organization's screens. Ask ${owner} to upgrade.`;
}

function checkoutRefusal(req) {
  if (!req || !req.user) return null;
  if (subscriptions.billingSource() === 'org') return null;
  if (!req.organizationId) return null;
  let org;
  try { org = db.prepare('SELECT owner_user_id FROM organizations WHERE id = ?').get(req.organizationId); } catch { return null; }
  if (!org || !org.owner_user_id || org.owner_user_id === req.user.id) return null;
  if (req.actingAs && req.isPlatformStaff && !req.orgRole && !req.workspaceRole) return null;
  // An existing subscriber goes on to the portal (to change or cancel), never to a new charge.
  try {
    const me = db.prepare('SELECT stripe_subscription_id FROM users WHERE id = ?').get(req.user.id);
    if (me && me.stripe_subscription_id) return null;
  } catch { /* fall through: refusing is the safe answer */ }

  let reason;
  if (subscriptions.limitsScope() === 'org') {
    let ownsOther = false;
    try { ownsOther = !!db.prepare('SELECT 1 FROM organizations WHERE owner_user_id = ? LIMIT 1').get(req.user.id); } catch { /* */ }
    reason = ownsOther ? 'own_other_org' : 'owner_only';
  } else {
    // Limits are the acting person's: only someone who cannot add screens here gains nothing.
    if (req.actingAs || req.workspaceRole !== 'workspace_viewer') return null;
    reason = 'cannot_add_screens';
  }
  const ownerName = ownerDisplayName(org.owner_user_id);
  return { code: 'BILLING_OWNER_ONLY', reason, owner_name: ownerName, error: messageFor(reason, ownerName) };
}

module.exports = { checkoutRefusal };
