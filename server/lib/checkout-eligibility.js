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

/*
 * WHICH ORGANIZATION IS THE PLAN FOR? Only asked where the answer changes who is covered.
 *
 *   billing_source 'org'                 the subscription belongs to an ORGANIZATION. Someone in two
 *                                        or more that could buy one is asked which; the workspace that
 *                                        happens to be current is never assumed. Eligible: every
 *                                        organization they belong to (a workspace membership, or
 *                                        org_owner / org_admin) that has a workspace they can reach,
 *                                        where checkoutRefusal passes, and that has no subscription
 *                                        yet (one that has is changed in the portal instead).
 *   billing_source 'user', scope 'org'   the subscription lands on the PERSON and the limits of every
 *                                        organization they own are read through them
 *                                        (middleware/subscription.js subjectPlan -> getUserPlan of the
 *                                        owner; lib/org-billing.js mirrors the plan to all of them).
 *                                        One plan covers all of them, so there is nothing to choose.
 *   billing_source 'user', scope 'user'  the plan is the person's and follows them into every
 *                                        organization. Nothing to choose.
 *
 * Membership is what counts here, never platform staff's act-as reach: staff choose for the
 * organizations they are in, like anyone else.
 */
const { accessContext } = require('./tenancy');

/**
 * Organizations this person belongs to and could work in, oldest first: [{ id, name }], plus
 * stripe_subscription_id once the organization pays (the column is only meaningful then).
 */
function memberOrganizations(userId) {
  const sub = subscriptions.billingSource() === 'org' ? ', o.stripe_subscription_id' : '';
  try {
    return db.prepare(`
      SELECT o.id, o.name${sub} FROM organizations o
       WHERE EXISTS (SELECT 1 FROM workspaces w JOIN workspace_members wm ON wm.workspace_id = w.id
                      WHERE w.organization_id = o.id AND wm.user_id = ?)
          OR (EXISTS (SELECT 1 FROM organization_members om
                       WHERE om.organization_id = o.id AND om.user_id = ? AND om.role IN ('org_owner', 'org_admin'))
              AND EXISTS (SELECT 1 FROM workspaces w WHERE w.organization_id = o.id))
       ORDER BY o.created_at ASC, o.id ASC`).all(userId, userId);
  } catch { return []; }
}

/** What resolveTenancy would set for this person in `ws`, through membership only (no staff act-as). */
function membershipContext(user, ws) {
  const ctx = accessContext(user.id, 'user', ws);
  if (!ctx) return null;
  let orgRole = null;
  try {
    const om = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(ws.organization_id, user.id);
    orgRole = om ? om.role : null;
  } catch { /* */ }
  return { user, workspaceId: ws.id, organizationId: ws.organization_id, workspaceRole: ctx.workspaceRole,
    actingAs: ctx.actingAs, orgRole, isPlatformStaff: false };
}

/**
 * A workspace of organization `orgId` in which this person may start a checkout: they belong to the
 * organization and checkoutRefusal passes there. `preferWs` (the current workspace) wins when it
 * qualifies. null when there is none, which callers answer exactly like an organization that does
 * not exist. `mine` is memberOrganizations(user.id) when the caller already has it.
 */
function workspaceForPurchase(user, orgId, preferWs, mine) {
  if (!user || typeof orgId !== 'string' || !orgId) return null;
  if (!(mine || memberOrganizations(user.id)).some((o) => o.id === orgId)) return null;
  let wss = [];
  try { wss = db.prepare('SELECT * FROM workspaces WHERE organization_id = ? ORDER BY created_at ASC, id ASC').all(orgId); } catch { return null; }
  wss.sort((a, b) => (b.id === preferWs) - (a.id === preferWs));
  for (const ws of wss) {
    const ctx = membershipContext(user, ws);
    if (ctx && !checkoutRefusal(ctx)) return ws;
  }
  return null;
}

/**
 * What a plan bought now would cover, and the organizations to choose from when that is a choice.
 *   { plan_covers: 'organization' | 'owned_organizations' | 'person',
 *     organizations: [{ id, name }] | null,          set only when there are two or more to choose from
 *     organizations_with_plan: [{ id, name }] | null, set with it: theirs, already subscribed
 *     owned_organizations: n | null }                 user-pays + org scope: how many they own
 * Only ids and names: the reader may be any member.
 */
/**
 * Platform staff in a workspace they reach only by acting-as (no membership of their own there):
 * a checkout from it is for that organization, as it always was, so their own organizations are
 * not offered as a choice. The same test checkoutRefusal uses.
 */
const reachedOnlyByActAs = (req) => !!(req.actingAs && req.isPlatformStaff && !req.orgRole && !req.workspaceRole);

function purchaseChoice(req) {
  const out = { plan_covers: 'person', organizations: null, organizations_with_plan: null, owned_organizations: null };
  if (!req || !req.user) return out;
  if (subscriptions.billingSource() === 'org') {
    out.plan_covers = 'organization';
    if (reachedOnlyByActAs(req)) return out;
    const mine = memberOrganizations(req.user.id);
    const eligible = mine.filter((o) => !o.stripe_subscription_id && workspaceForPurchase(req.user, o.id, req.workspaceId, mine));
    if (eligible.length >= 2) {
      out.organizations = eligible.map((o) => ({ id: o.id, name: o.name || '' }));
      out.organizations_with_plan = mine.filter((o) => o.stripe_subscription_id).map((o) => ({ id: o.id, name: o.name || '' }));
    }
    return out;
  }
  if (subscriptions.limitsScope() === 'org') {
    out.plan_covers = 'owned_organizations';
    try { out.owned_organizations = db.prepare('SELECT COUNT(*) AS n FROM organizations WHERE owner_user_id = ?').get(req.user.id).n; } catch { out.owned_organizations = 0; }
  }
  return out;
}

module.exports = { checkoutRefusal, purchaseChoice, workspaceForPurchase };
