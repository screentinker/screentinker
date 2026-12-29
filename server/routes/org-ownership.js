'use strict';

/*
 * Handing an organization to someone else.
 *
 * An organization has exactly one owner (organizations.owner_user_id, and the matching
 * 'org_owner' row in organization_members), and until this file nothing could change who that
 * is. The person who signed up for a company and then left it was stuck as its owner: they could
 * not delete their account while it had other members, nobody could remove them, and whoever took
 * over could never hold the owner's powers (billing, single sign-on, deleting the organization).
 *
 *   GET  /api/organizations/:orgId/ownership   who owns it, and who it could be handed to
 *   POST /api/organizations/:orgId/ownership   { user_id, acknowledge_plan_change? }
 *
 * WHO MAY HAND IT OVER: the owner, or the instance operator (for an owner who is gone or
 * unreachable). Not an organization admin: an admin promoting themself over the owner is a
 * takeover, not a hand-over.
 * TO WHOM: someone already in the organization (an organization member, or a member of one of its
 * workspaces). Never an outsider: joining comes first, by invitation.
 *
 * WHAT HAPPENS TO THE PLAN depends on who pays (lib/org-billing.js):
 *   - the ORGANIZATION pays: nothing. Its plan, subscription and Stripe customer stay with it; only
 *     the customer's contact email moves to the new owner.
 *   - the PERSON pays (today): the plan IS the owner's, so the organization takes the new owner's
 *     plan and the subscription stays with the person paying for it. A hand-over that would
 *     change the plan is refused (409 PLAN_FOLLOWS_OWNER) until the caller acknowledges it.
 */

const express = require('express');
const router = express.Router();
const { db } = require('../db/database');
const { requireAuth, isPlatformRole } = require('../middleware/auth');
const { logActivity, getClientIp } = require('../services/activity');
const limits = require('../middleware/subscription');

router.use(require('../lib/backstop-limiter'));

const publicUser = (u) => (u ? { id: u.id, name: u.name || null, email: u.email } : null);

/*
 * Scale-out (docs/scale-out.md): an organization COPIED here from another server is owned by that
 * server. Changing who owns it, or who is in it, on this copy would make this node a second writer
 * for it, and the next sync would silently put it back. Refused, with where to go instead.
 */
function copiedHere(orgId) {
  try { return !!db.prepare('SELECT 1 FROM workspaces WHERE organization_id = ? AND origin_node_id IS NOT NULL LIMIT 1').get(orgId); }
  catch { return false; }   // no origin_node_id column: nothing is ever a copy
}
const COPIED = { error: 'This organization is managed on its home server. Make this change there.', code: 'COPIED_ORGANIZATION' };

/** Everyone in the organization: its members and the members of its workspaces. */
function peopleIn(orgId) {
  return db.prepare(`
    SELECT u.id, u.name, u.email,
           (SELECT om.role FROM organization_members om WHERE om.organization_id = ? AND om.user_id = u.id) AS org_role
      FROM users u
     WHERE u.id IN (SELECT user_id FROM organization_members WHERE organization_id = ?
                    UNION SELECT wm.user_id FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id WHERE w.organization_id = ?)
     ORDER BY LOWER(COALESCE(u.name, u.email))`).all(orgId, orgId, orgId);
}
function isDisabled(userId) {
  try { const r = db.prepare('SELECT disabled_at FROM users WHERE id = ?').get(userId); return !!(r && r.disabled_at); }
  catch { return false; }
}

/** Loads the organization; 404 for anyone who is neither in it nor the operator. */
function loadOrg(req, res, next) {
  const org = db.prepare('SELECT id, name, owner_user_id FROM organizations WHERE id = ?').get(req.params.orgId);
  const operator = isPlatformRole(req.user.role);
  if (!org || (!operator && !peopleIn(org.id).some((p) => p.id === req.user.id))) {
    return res.status(404).json({ error: 'Organization not found' });
  }
  req.org = org;
  req.mayTransfer = operator || org.owner_user_id === req.user.id;
  next();
}

router.get('/:orgId/ownership', requireAuth, loadOrg, (req, res) => {
  const people = peopleIn(req.org.id);
  res.json({
    organization: { id: req.org.id, name: req.org.name },
    owner: publicUser(db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(req.org.owner_user_id)),
    can_transfer: req.mayTransfer,
    // Only the caller who can act on it gets the list of names.
    candidates: req.mayTransfer
      ? people.filter((p) => p.id !== req.org.owner_user_id && !isDisabled(p.id)).map((p) => ({ id: p.id, name: p.name || null, email: p.email, org_role: p.org_role || null }))
      : [],
    plan_follows_owner: limits.billingSource() !== 'org',
  });
});

/**
 * Make `targetId` the owner of `org`. Every rule of a hand-over lives here, for the two routes
 * that can cause one (handing over, and the owner leaving with a successor).
 * Returns { refuse: [status, body] } having changed nothing, or { target, previous, orgPays }.
 */
function handOver(req, org, targetId) {
  if (!targetId) return { refuse: [400, { error: 'user_id required' }] };
  if (targetId === org.owner_user_id) return { refuse: [400, { error: 'That person already owns this organization.' }] };
  const target = peopleIn(org.id).find((p) => p.id === targetId);
  if (!target) return { refuse: [400, { error: 'Choose someone who is already in this organization. Invite them first if they are not.' }] };
  if (isDisabled(targetId)) return { refuse: [400, { error: 'That account is deactivated.' }] };

  const previousId = org.owner_user_id;
  let moved = { devices: 0, content: 0 };
  const orgPays = limits.billingSource() === 'org';
  if (!orgPays) {
    // The plan is the owner's. Say what will change before changing it.
    const from = limits.getUserPlan(previousId), to = limits.getUserPlan(targetId);
    const fromId = from ? from.plan_id : null, toId = to ? to.plan_id : null;
    if (fromId !== toId && !(req.body && req.body.acknowledge_plan_change === true)) {
      return { refuse: [409, {
        error: `This organization runs on its owner's plan. Handing it over moves it, and the screens you added to it, from ${from ? from.plan_display_name : 'no plan'} to ${to ? to.plan_display_name : 'no plan'}; the current subscription stays with the person paying for it.`,
        code: 'PLAN_FOLLOWS_OWNER', from_plan: fromId, to_plan: toId,
      }] };
    }
  }

  db.transaction(() => {
    db.prepare("UPDATE organizations SET owner_user_id = ?, updated_at = strftime('%s','now') WHERE id = ?").run(targetId, org.id);
    // Exactly one org_owner row, the new owner's; the previous owner stays, as an admin.
    db.prepare("UPDATE organization_members SET role = 'org_admin' WHERE organization_id = ? AND role = 'org_owner' AND user_id != ?").run(org.id, targetId);
    const has = db.prepare('SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ?').get(org.id, targetId);
    if (has) db.prepare("UPDATE organization_members SET role = 'org_owner' WHERE organization_id = ? AND user_id = ?").run(org.id, targetId);
    else db.prepare("INSERT INTO organization_members (organization_id, user_id, role, invited_by) VALUES (?, ?, 'org_owner', ?)").run(org.id, targetId, req.user.id);
    const prev = db.prepare('SELECT 1 FROM organization_members WHERE organization_id = ? AND user_id = ?').get(org.id, previousId);
    if (!prev && db.prepare('SELECT 1 FROM users WHERE id = ?').get(previousId)) {
      db.prepare("INSERT INTO organization_members (organization_id, user_id, role, invited_by) VALUES (?, ?, 'org_admin', ?)").run(org.id, previousId, req.user.id);
    }
    // The screens and files the previous owner added here are the new owner's now (lib/user-deletion.js handToOwner).
    moved = require('../lib/user-deletion').handToOwner(db, { userId: previousId, orgId: org.id });
  })();
  if (moved.devices) planToScreens(req, [targetId, previousId]);
  for (const id of [targetId, previousId]) { try { require('../ws/dashboardSocket').tellAccessChanged(id); } catch (_) { /* best effort */ } }
  for (const id of [targetId, previousId]) require('../lib/resource-scope').membershipChanged(id);   // #1192

  const previous = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(previousId);
  const { personRef } = require('../lib/log-privacy');
  logActivity(req.user.id, 'org:ownership_transferred',
    `${org.name}: from ${personRef(previousId, previous && previous.email)} to ${personRef(target.id, target.email)}`, null, getClientIp(req));

  // The organization's Stripe customer writes to its owner. Best effort, after the answer.
  if (orgPays) {
    setImmediate(async () => {
      try {
        const stripe = require('../lib/stripe-client').get();
        const row = db.prepare('SELECT stripe_customer_id FROM organizations WHERE id = ?').get(org.id);
        if (stripe && row && row.stripe_customer_id) await stripe.customers.update(row.stripe_customer_id, { email: target.email });
      } catch (e) { console.warn(`[org-ownership] could not move the Stripe contact for ${org.id}: ${e.message}`); }
    });
  }
  return { target, previous, orgPays, moved };
}

/** Screens just changed whose plan they count against: each of these people's screens learns where it stands now. */
function planToScreens(req, userIds) {
  const io = req.app && req.app.get('io');
  for (const id of new Set(userIds.filter(Boolean))) {
    try { require('../services/trialExpiry').pushDowngradedUserScreens(io, id); } catch (e) { console.warn('[org-ownership] could not tell screens their plan:', e.message); }
  }
}

router.post('/:orgId/ownership', requireAuth, loadOrg, (req, res) => {
  if (copiedHere(req.org.id)) return res.status(409).json(COPIED);
  if (!req.mayTransfer) return res.status(403).json({ error: 'Only the organization\'s owner can hand it to someone else.' });
  const org = req.org;
  const r = handOver(req, org, req.body && typeof req.body.user_id === 'string' ? req.body.user_id : null);
  if (r.refuse) return res.status(r.refuse[0]).json(r.refuse[1]);
  res.json({
    organization: { id: org.id, name: org.name },
    owner: publicUser(r.target),
    previous_owner: publicUser(r.previous),
    plan_follows_owner: !r.orgPays,
    screens_moved: r.moved.devices,
  });
});

/*
 * RENAMING (#951).
 *
 * An organization kept the name it was created with: "<name>'s organization" at signup, and
 * nothing could change it after that. Workspaces could be renamed; their organization could not.
 *
 *   PUT /api/organizations/:orgId/name   { name }
 *
 * WHO: the owner or an organization admin (the people who already run its settings: single sign-on,
 * billing), or the instance operator. Not a workspace member: the name is the organization's.
 * The name is what an admin types when creating one (routes/admin.js POST /orgs): trimmed, 1-120
 * characters. Inner whitespace runs are collapsed and control characters refused, because the name
 * is shown in the switcher, in emails and on the Stripe customer.
 * A copy of an organization owned by another server (scale-out) refuses, as a hand-over does.
 */
const MAX_ORG_NAME = 120;
function cleanOrgName(raw) {
  if (typeof raw !== 'string') return { error: 'name required' };
  // A tab is folded into a space below; any other control character (line breaks included) is refused.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/.test(raw)) return { error: 'The name cannot contain line breaks or control characters.' };
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return { error: 'The name cannot be empty.' };
  if (name.length > MAX_ORG_NAME) return { error: `The name must be ${MAX_ORG_NAME} characters or fewer.` };
  return { name };
}
function mayRename(req, orgId) {
  if (isPlatformRole(req.user.role)) return true;
  const m = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(orgId, req.user.id);
  return !!m && (m.role === 'org_owner' || m.role === 'org_admin');
}

router.put('/:orgId/name', requireAuth, loadOrg, (req, res) => {
  const org = req.org;
  if (!mayRename(req, org.id)) return res.status(403).json({ error: 'Only the organization\'s owner or an organization admin can rename it.' });
  if (copiedHere(org.id)) return res.status(409).json(COPIED);
  const c = cleanOrgName(req.body && req.body.name);
  if (c.error) return res.status(400).json({ error: c.error });
  if (c.name === org.name) return res.json({ organization: { id: org.id, name: org.name }, changed: false });

  db.prepare("UPDATE organizations SET name = ?, updated_at = strftime('%s','now') WHERE id = ?").run(c.name, org.id);
  logActivity(req.user.id, 'org:renamed', `${org.id}: "${org.name}" -> "${c.name}"`, null, getClientIp(req));
  // ⚠️ Deliberately NO tellAccessChanged to the other members: that makes every open dashboard re-route,
  // which re-renders whatever they are editing (a playlist, a slide) and can lose unsaved work. A name
  // is not worth that; they see it on their next page load. The person renaming reloads themselves.

  // The organization's Stripe customer carries its name (routes/stripe.js), and so do its invoices.
  // Best effort, after the answer, like the contact email on a hand-over.
  setImmediate(async () => {
    try {
      const row = db.prepare('SELECT stripe_customer_id FROM organizations WHERE id = ?').get(org.id);
      if (!row || !row.stripe_customer_id) return;
      const stripe = require('../lib/stripe-client').get();
      if (stripe) await stripe.customers.update(row.stripe_customer_id, { name: c.name });
    } catch (e) { console.warn(`[org-ownership] could not rename the Stripe customer of ${org.id}: ${e.message}`); }
  });
  res.json({ organization: { id: org.id, name: c.name }, changed: true });
});

/*
 * LEAVING.
 *
 * Membership could only be ended by an administrator, so a member who wanted out had to ask and
 * the owner could not go at all. Leaving is the person's own decision:
 *
 *   GET  /api/organizations/mine          the organizations I am in, and what leaving each needs
 *   POST /api/organizations/:orgId/leave  { new_owner_id?, acknowledge_plan_change? }
 *
 * THE OWNER leaves only by naming a successor in the same request (409 OWNER_MUST_HAND_OVER
 * otherwise): the hand-over happens first, by every rule above, and if it is refused nothing has
 * changed and they are still the owner and still a member.
 * A WORKSPACE IS NOT LEFT HEADLESS: someone who is the only administrator of a workspace other
 * people are still in has to make one of them an administrator first (409 LAST_WORKSPACE_ADMIN).
 * What they made stays: screens, content and playlists belong to the workspace.
 */
const candidatesFor = (org) => peopleIn(org.id).filter((p) => p.id !== org.owner_user_id && !isDisabled(p.id))
  .map((p) => ({ id: p.id, name: p.name || null, email: p.email, org_role: p.org_role || null }));

/** Workspaces of this organization where `userId` is the ONLY administrator and others remain. */
function headlessIfGone(orgId, userId) {
  return db.prepare(`
    SELECT w.id, w.name FROM workspaces w
      JOIN workspace_members me ON me.workspace_id = w.id AND me.user_id = ? AND me.role = 'workspace_admin'
     WHERE w.organization_id = ?
       AND NOT EXISTS (SELECT 1 FROM workspace_members a WHERE a.workspace_id = w.id AND a.role = 'workspace_admin' AND a.user_id != ?)
       AND EXISTS (SELECT 1 FROM workspace_members o WHERE o.workspace_id = w.id AND o.user_id != ?)`).all(userId, orgId, userId, userId);
}

router.get('/mine', requireAuth, (req, res) => {
  const orgs = db.prepare(`
    SELECT o.id, o.name, o.owner_user_id FROM organizations o
     WHERE o.id IN (SELECT organization_id FROM organization_members WHERE user_id = ?
                    UNION SELECT w.organization_id FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = ?)
     ORDER BY LOWER(o.name)`).all(req.user.id, req.user.id);
  res.json({ organizations: orgs.map((o) => {
    const isOwner = o.owner_user_id === req.user.id;
    const blocking = isOwner ? [] : headlessIfGone(o.id, req.user.id);
    const candidates = isOwner ? candidatesFor(o) : [];
    const role = (db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(o.id, req.user.id) || {}).role;
    return {
      id: o.id, name: o.name, is_owner: isOwner,
      // #951: the owner and organization admins may rename it (PUT /:orgId/name); a copy from another server may not.
      can_rename: (isOwner || role === 'org_admin' || isPlatformRole(req.user.role)) && !copiedHere(o.id),
      needs_new_owner: isOwner,
      // fresh7-1: leaving stops the API tokens they made here (tokens follow their creator); the dialog says so first.
      api_tokens: liveTokensOf(req.user.id, db.prepare('SELECT id FROM workspaces WHERE organization_id = ?').all(o.id).map((w) => w.id)).length,
      candidates,
      last_admin_of: blocking,
      // The owner can leave once they pick someone; a sole owner has nobody to pick.
      can_leave: isOwner ? candidates.length > 0 : blocking.length === 0,
      plan_follows_owner: limits.billingSource() !== 'org',
    };
  }) });
});

/**
 * Take `userId` out of `org`: their organization membership, every workspace membership in it, and
 * what they set up there under their own name. Shared by leaving and by an admin removing someone (#970).
 * The caller has already applied every rule; this only does it.
 *
 * ⚠️ RELEASED IN EVERY WORKSPACE OF THE ORGANIZATION, not only the ones they were a member of: an org
 * admin reaches all of them without a workspace_members row, and the screens and files they added
 * there (and their folder syncs, Canva links, REST-hook subscriptions) used to stay theirs, counting
 * against their plan and running under their name after they were gone (lib/user-deletion.js
 * releaseWorkspaceMember hands them to the owner). Pending invites to them in this organization are
 * cancelled too. Returns { wsIds (the workspaces they were a member of), released, invites }.
 */
function takeOutOf(req, org, userId) {
  const wsIds = db.prepare(`SELECT wm.workspace_id AS id FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id
                             WHERE w.organization_id = ? AND wm.user_id = ?`).all(org.id, userId).map((r) => r.id);
  const allWs = db.prepare('SELECT id FROM workspaces WHERE organization_id = ?').all(org.id).map((r) => r.id);
  let released = null, invites = 0, tokens = [];
  db.transaction(() => {
    // Membership first: releaseWorkspaceMember leaves an org owner/admin's rows alone.
    db.prepare('DELETE FROM organization_members WHERE organization_id = ? AND user_id = ?').run(org.id, userId);
    if (wsIds.length) {
      db.prepare(`DELETE FROM workspace_members WHERE user_id = ? AND workspace_id IN (${wsIds.map(() => '?').join(',')})`).run(userId, ...wsIds);
    }
    if (allWs.length) {
      released = require('../lib/user-deletion').releaseWorkspaceMember(db, { userId, workspaceIds: allWs });
      invites = cancelInvites(allWs, userId);
      tokens = stopTokens(userId, allWs);
    }
  })();
  if (released && released.devices_moved) planToScreens(req, [...released.owners, userId]);
  leaveRooms(org.id, userId);
  try { require('../ws/dashboardSocket').tellAccessChanged(userId); } catch (_) { /* best effort */ }
  require('../lib/resource-scope').membershipChanged(userId);   // #1192
  return { wsIds, released: { ...(released || emptyRelease()), api_tokens: tokens }, invites };
}
const emptyRelease = () => ({ canva_links: 0, cloud_folders_paused: 0, subscriptions: 0, devices_moved: 0, content_moved: 0, owners: [], api_tokens: [] });

/** The API tokens `userId` created in these workspaces and has not revoked: [{ id, name, workspace_id, workspace }]. */
function liveTokensOf(userId, wsIds) {
  if (!wsIds.length) return [];
  return db.prepare(`SELECT t.id, t.name, t.workspace_id, w.name AS workspace FROM api_tokens t JOIN workspaces w ON w.id = t.workspace_id
                      WHERE t.user_id = ? AND t.revoked_at IS NULL AND t.workspace_id IN (${wsIds.map(() => '?').join(',')})
                      ORDER BY LOWER(w.name), LOWER(t.name)`).all(userId, ...wsIds);
}

/*
 * fresh7-1: TOKENS FOLLOW THEIR CREATOR (lib/tenancy.js refuses a token whose creator lost its
 * workspace; the owner decided that, and it stays). Leaving, or being removed, therefore stops every
 * token the person made in this organization. It used to happen silently: the agency feeding three
 * stores got 403s, the answer and the activity log said nothing, and nobody else could see the
 * tokens. They are revoked here, explicitly (a later invitation back does not bring them back to
 * life), their REST-hook subscriptions go, and the caller names them in the answer and the log.
 * The organization's owner and admins see every token of its workspaces (GET /:orgId/tokens).
 * Runs inside the caller's transaction.
 */
function stopTokens(userId, wsIds) {
  const tokens = liveTokensOf(userId, wsIds);
  if (!tokens.length) return [];
  const ids = tokens.map((t) => t.id);
  db.prepare(`UPDATE api_tokens SET revoked_at = strftime('%s','now') WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids);
  require('../lib/user-deletion').dropTokenSubscriptions(db, ids);
  return tokens.map((t) => ({ id: t.id, name: t.name, workspace_id: t.workspace_id, workspace: t.workspace }));
}

/** Pending invites to this person's address in these workspaces: a removed person does not walk back in on one. */
function cancelInvites(wsIds, userId) {
  const u = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
  if (!u || !u.email || !wsIds.length) return 0;
  return db.prepare(`DELETE FROM workspace_invites WHERE lower(email) = lower(?) AND workspace_id IN (${wsIds.map(() => '?').join(',')})`)
    .run(u.email, ...wsIds).changes;
}

/** "3 screens and 2 files moved to the owner, 1 folder sync paused": for the activity log. */
function describeRelease(r) {
  const parts = [];
  if (r.devices_moved) parts.push(`${r.devices_moved} screen${r.devices_moved === 1 ? '' : 's'}`);
  if (r.content_moved) parts.push(`${r.content_moved} file${r.content_moved === 1 ? '' : 's'}`);
  const out = [];
  if (parts.length) out.push(`${parts.join(' and ')} moved to the owner`);
  if (r.cloud_folders_paused) out.push(`${r.cloud_folders_paused} folder sync${r.cloud_folders_paused === 1 ? '' : 's'} paused`);
  if (r.canva_links) out.push(`${r.canva_links} Canva link${r.canva_links === 1 ? '' : 's'} removed`);
  if (r.subscriptions) out.push(`${r.subscriptions} subscription${r.subscriptions === 1 ? '' : 's'} removed`);
  const toks = r.api_tokens || [];
  if (toks.length) {
    const named = toks.slice(0, 5).map((t) => `${t.name} (${t.workspace})`).join(', ');
    out.push(`${toks.length} API token${toks.length === 1 ? '' : 's'} stopped: ${named}${toks.length > 5 ? `, and ${toks.length - 5} more` : ''}`);
  }
  return out.length ? `; ${out.join(', ')}` : '';
}
const releaseCounts = (r) => ({ devices_moved: r.devices_moved, content_moved: r.content_moved, cloud_folders_paused: r.cloud_folders_paused, canva_links: r.canva_links, subscriptions: r.subscriptions, api_tokens_stopped: (r.api_tokens || []).length });

/** Their open dashboards leave the rooms of this organization's workspaces they can no longer reach. */
function leaveRooms(orgId, userId) {
  const sock = require('../ws/dashboardSocket');
  for (const w of db.prepare('SELECT id FROM workspaces WHERE organization_id = ?').all(orgId)) {
    // dropUserFromWorkspace re-checks access first, so a workspace they still reach keeps them.
    try { sock.dropUserFromWorkspace(userId, w.id); } catch (_) { /* best effort: writes are re-checked live anyway */ }
  }
}

router.post('/:orgId/leave', requireAuth, (req, res) => {
  const org = db.prepare('SELECT id, name, owner_user_id FROM organizations WHERE id = ?').get(req.params.orgId);
  if (!org || !peopleIn(org.id).some((p) => p.id === req.user.id)) return res.status(404).json({ error: 'Organization not found' });
  if (copiedHere(org.id)) return res.status(409).json(COPIED);
  const me = req.user.id;

  if (org.owner_user_id === me) {
    const successor = req.body && typeof req.body.new_owner_id === 'string' ? req.body.new_owner_id : null;
    if (!successor) {
      const candidates = candidatesFor(org);
      return res.status(409).json({
        error: candidates.length
          ? 'You own this organization. Choose who takes it over, then you can leave.'
          : 'You own this organization and nobody else is in it. Invite someone to take it over, or delete it.',
        code: 'OWNER_MUST_HAND_OVER', candidates,
      });
    }
    const r = handOver(req, org, successor);
    if (r.refuse) return res.status(r.refuse[0]).json(r.refuse[1]);
  } else {
    const blocking = headlessIfGone(org.id, me);
    if (blocking.length) {
      return res.status(409).json({
        error: `You are the only administrator of ${blocking.map((w) => w.name).join(', ')}. Make someone else an administrator there first.`,
        code: 'LAST_WORKSPACE_ADMIN', workspaces: blocking,
      });
    }
  }

  const { wsIds, released } = takeOutOf(req, org, me);
  logActivity(me, 'org:member_left', `${org.name} (${wsIds.length} workspace${wsIds.length === 1 ? '' : 's'})${describeRelease(released)}`, null, getClientIp(req));
  const now = db.prepare('SELECT owner_user_id FROM organizations WHERE id = ?').get(org.id);
  res.json({ success: true, organization: { id: org.id, name: org.name }, left_workspaces: wsIds.length,
    owner: publicUser(db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(now.owner_user_id)),
    released: releaseCounts(released), api_tokens_stopped: released.api_tokens });
});

/*
 * ORGANIZATION ROLES (#970).
 *
 * Someone's organization role (org_member or org_admin) could be read in Members > Whole
 * organization but changed nowhere, and only an owner or org admin can create a workspace, so a
 * self-hosted team whose owner was not around had no way to give anyone that power.
 *
 *   PUT    /api/organizations/:orgId/members/:userId/role  { role: 'org_member' | 'org_admin' }
 *   DELETE /api/organizations/:orgId/members/:userId       take them out of the organization
 *
 * WHO: the owner, an org admin, or the instance operator (a platform admin). The same people who
 * run its other settings. An org admin may promote and demote other org admins, and themself: the
 * same rule a workspace admin has over workspace admins (routes/workspaces.js PUT /:id/members/:userId).
 * The owner cannot be outranked by it, because:
 * NEVER THE OWNER. Their role is not changed and they are not removed here; handing the organization
 * over (POST /:orgId/ownership) is the only way the owner's role moves.
 * NEVER HEADLESS. A change that would leave the organization with no owner or admin is refused
 * (409 LAST_ORG_ADMIN). With an owner row present that cannot happen; it guards an organization
 * whose owner row was lost.
 * TO WHOM: a role is changed only for someone who already has an organization membership (the
 * role endpoint never creates one; an invitation does). Removal is for anyone in the organization (an
 * org member, or a member of one of its workspaces). Anyone else, a made-up id or a person in ANOTHER
 * organization, is the same 404.
 * A caller outside the organization gets the organization's 404 (loadOrg).
 * Removing yourself is leaving (POST /:orgId/leave), refused here so it has one set of rules.
 * Removing someone who is the only administrator of a workspace others are still in is refused
 * (409 LAST_WORKSPACE_ADMIN), as leaving is.
 * A copy of an organization owned by another server (scale-out) refuses, as a hand-over does.
 *
 * WHAT GOES WITH THE ACCESS. Demoting an org admin takes away every workspace they reached only as an
 * admin; removing someone takes away all of them. In each of those workspaces the screens and files
 * they added move to the owner and their integrations are paused or removed (takeOutOf / releaseLost,
 * lib/user-deletion.js releaseWorkspaceMember), with the counts in the answer and the activity log.
 * IT STAYS DONE. A person their organization's identity provider manages (SCIM on, an active
 * provisioned account) is refused with 409 SCIM_MANAGED: provisioning would put them straight back,
 * so the change belongs in the identity provider. A removed person is recorded in
 * org_removed_members and, by a keyed hash of their address, org_removed_emails (which outlives their
 * account), so signing in through the organization's single sign-on does not re-add them
 * (routes/auth.js) until an admin invites them again; their pending invites here are cancelled.
 */
const ORG_ROLES = ['org_member', 'org_admin'];
function mayManageMembers(req, orgId) {
  if (isPlatformRole(req.user.role)) return true;
  const m = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(orgId, req.user.id);
  return !!m && (m.role === 'org_owner' || m.role === 'org_admin');
}
/** The target, if they are in this organization; null for anyone else (the caller answers 404). */
function memberOf(org, userId) {
  const p = peopleIn(org.id).find((x) => x.id === userId);
  return p ? { ...p, org_role: p.org_role || null } : null;
}
const isOwner = (org, target) => target.id === org.owner_user_id || target.org_role === 'org_owner';
const NOT_A_MEMBER = { error: 'Member not found' };

/** Provisioning (SCIM) is on for this organization and manages this person: changes belong in the identity provider. */
function scimManaged(orgId, userId) {
  try {
    const on = db.prepare('SELECT enabled FROM org_scim_settings WHERE organization_id = ?').get(orgId);
    if (!on || !on.enabled) return false;
    return !!db.prepare('SELECT 1 FROM scim_users WHERE organization_id = ? AND user_id = ? AND active = 1').get(orgId, userId);
  } catch { return false; }   // no SCIM tables: nobody is provisioned
}
const SCIM_MANAGED = (target, what) => ({
  error: `${target.name || target.email} is managed by your identity provider (user provisioning). ${what} there, and it will be applied here.`,
  code: 'SCIM_MANAGED',
});

/**
 * After a demotion: in every workspace of the organization they are not a member of themselves,
 * what they added moves to the owner and their integrations stop (lib/user-deletion.js). Runs inside
 * the caller's transaction, after the role is already org_member (releaseWorkspaceMember skips admins).
 */
function releaseLost(orgId, userId) {
  const lost = db.prepare(`SELECT w.id FROM workspaces w WHERE w.organization_id = ?
      AND NOT EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = w.id AND wm.user_id = ?)`).all(orgId, userId).map((r) => r.id);
  return lost.length ? require('../lib/user-deletion').releaseWorkspaceMember(db, { userId, workspaceIds: lost }) : emptyRelease();
}

router.put('/:orgId/members/:userId/role', requireAuth, loadOrg, (req, res) => {
  const org = req.org;
  if (!mayManageMembers(req, org.id)) return res.status(403).json({ error: 'Only the organization\'s owner or an organization admin can change organization roles.' });
  if (copiedHere(org.id)) return res.status(409).json(COPIED);
  const role = req.body && typeof req.body.role === 'string' ? req.body.role : '';
  if (!ORG_ROLES.includes(role)) return res.status(400).json({ error: 'Role must be org_member or org_admin' });
  const target = memberOf(org, req.params.userId);
  // Someone in the organization (peopleIn: an organization membership, or a member of one of its
  // workspaces). A workspace member invited the ordinary way has no organization membership yet:
  // giving them an org role creates it, so "ask an org admin to make you an org admin"
  // (routes/workspaces.js ORG_ADMIN_NEEDED_TO_CREATE) can be done.
  if (!target) return res.status(404).json(NOT_A_MEMBER);
  if (isOwner(org, target)) {
    return res.status(403).json({ error: 'The owner\'s role cannot be changed. Hand the organization to someone else first (Settings).', code: 'ORG_OWNER' });
  }
  const creating = !target.org_role;
  if (target.org_role === role) return res.json({ user_id: target.id, role, changed: false });
  if (scimManaged(org.id, target.id)) return res.status(409).json(SCIM_MANAGED(target, 'Change their access'));
  if (role === 'org_member' && !creating) {
    const leaders = db.prepare("SELECT COUNT(*) AS c FROM organization_members WHERE organization_id = ? AND role IN ('org_owner','org_admin') AND user_id != ?").get(org.id, target.id).c;
    if (leaders === 0) return res.status(409).json({ error: 'This organization would have no owner or admin left. Make someone else an org admin first.', code: 'LAST_ORG_ADMIN' });
  }

  let released = emptyRelease();
  db.transaction(() => {
    if (creating) {
      db.prepare('INSERT INTO organization_members (organization_id, user_id, role, invited_by) VALUES (?, ?, ?, ?)').run(org.id, target.id, role, req.user.id);
    } else {
      db.prepare('UPDATE organization_members SET role = ? WHERE organization_id = ? AND user_id = ?').run(role, org.id, target.id);
      // Only a demotion loses anything; someone given their first org role had no reach to lose.
      if (role === 'org_member') released = releaseLost(org.id, target.id);
    }
  })();
  if (released.devices_moved) planToScreens(req, [...released.owners, target.id]);
  // An org admin reaches every workspace; one who is not any more leaves the rooms of those they no longer reach.
  if (role === 'org_member' && !creating) leaveRooms(org.id, target.id);
  try { require('../ws/dashboardSocket').tellAccessChanged(target.id); } catch (_) { /* best effort */ }
  // #1192: an org admin demoted to member is no longer exempt, so a member group may limit them now.
  require('../lib/resource-scope').membershipChanged(target.id);
  logActivity(req.user.id, 'org:member_role_changed', `${org.name}: ${require('../lib/log-privacy').personRef(target.id, target.email)} from ${target.org_role || 'no org role'} to ${role}${describeRelease(released)}`, null, getClientIp(req));
  res.json({ user_id: target.id, role, changed: true, released: releaseCounts(released) });
});

router.delete('/:orgId/members/:userId', requireAuth, loadOrg, (req, res) => {
  const org = req.org;
  if (!mayManageMembers(req, org.id)) return res.status(403).json({ error: 'Only the organization\'s owner or an organization admin can remove someone from it.' });
  if (copiedHere(org.id)) return res.status(409).json(COPIED);
  const target = memberOf(org, req.params.userId);
  if (!target) return res.status(404).json(NOT_A_MEMBER);
  if (isOwner(org, target)) {
    return res.status(403).json({ error: 'Cannot remove the organization owner. Hand the organization to someone else first (Settings).', code: 'ORG_OWNER' });
  }
  if (target.id === req.user.id) return res.status(400).json({ error: 'To leave this organization yourself, use Leave in Settings > Your organizations.', code: 'USE_LEAVE' });
  if (scimManaged(org.id, target.id)) return res.status(409).json(SCIM_MANAGED(target, 'Remove them'));
  if (target.org_role === 'org_admin') {
    const leaders = db.prepare("SELECT COUNT(*) AS c FROM organization_members WHERE organization_id = ? AND role IN ('org_owner','org_admin') AND user_id != ?").get(org.id, target.id).c;
    if (leaders === 0) return res.status(409).json({ error: 'This organization would have no owner or admin left. Make someone else an org admin first.', code: 'LAST_ORG_ADMIN' });
  }
  const blocking = headlessIfGone(org.id, target.id);
  if (blocking.length) {
    return res.status(409).json({
      error: `${target.name || target.email} is the only administrator of ${blocking.map((w) => w.name).join(', ')}. Make someone else an administrator there first.`,
      code: 'LAST_WORKSPACE_ADMIN', workspaces: blocking,
    });
  }
  const { wsIds, released, invites } = takeOutOf(req, org, target.id);
  // Signing in through the organization's single sign-on does not put them back; an invitation does.
  // By the account and by the address, so deleting the account and signing up again does not undo it
  // (lib/org-removed.js; the address is kept only as a keyed hash).
  const orgRemoved = require('../lib/org-removed');
  orgRemoved.recordRemoval(db, { orgId: org.id, userId: target.id, email: target.email, removedBy: req.user.id });
  // The person by id and a masked address, never the address itself: this entry outlives their
  // account, and deleting the account must not leave the address readable here.
  logActivity(req.user.id, 'org:member_removed',
    `${org.name}: user ${target.id} (${orgRemoved.maskEmail(target.email)}) (${wsIds.length} workspace${wsIds.length === 1 ? '' : 's'})${describeRelease(released)}${invites ? `; ${invites} pending invite${invites === 1 ? '' : 's'} cancelled` : ''}`,
    null, getClientIp(req));
  res.json({ success: true, user_id: target.id, left_workspaces: wsIds.length, released: releaseCounts(released), invites_cancelled: invites,
    api_tokens_stopped: released.api_tokens });
});

/*
 * fresh7-1: THE ORGANIZATION'S TOKENS.
 *
 *   GET    /api/organizations/:orgId/tokens            every API token created in its workspaces
 *   DELETE /api/organizations/:orgId/tokens/:tokenId   revoke one
 *
 * A token is listed only to the person who made it (routes/tokens.js), so when that person left, the
 * organization had no way to see, revoke or replace what was feeding its screens. Its owner and admins
 * (and the instance operator) can now read every token of its workspaces and revoke any of them.
 * Read and revoke only: never the secret or its hash, and no re-pointing or minting for someone else
 * (a token stays its creator's, and runs with their access).
 * status: 'revoked'; 'stopped' (its creator no longer reaches its workspace, so lib/tenancy.js refuses
 * it); or 'active'.
 */
function orgTokenRows(orgId) {
  const { tokenCreatorReaches } = require('../lib/tenancy');
  const rows = db.prepare(`
    SELECT t.id, t.prefix, t.name, t.scope, t.auto_publish, t.workspace_id, w.name AS workspace_name, t.created_at, t.last_used_at, t.revoked_at,
           t.user_id AS creator_id, u.name AS creator_name, u.email AS creator_email
      FROM api_tokens t JOIN workspaces w ON w.id = t.workspace_id LEFT JOIN users u ON u.id = t.user_id
     WHERE w.organization_id = ?
     ORDER BY (t.revoked_at IS NOT NULL), LOWER(w.name), t.created_at DESC`).all(orgId);
  const wsCache = new Map();
  const wsOf = (id) => { if (!wsCache.has(id)) wsCache.set(id, db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id)); return wsCache.get(id); };
  return rows.map((r) => {
    let status = 'active';
    if (r.revoked_at) status = 'revoked';
    else if (!r.creator_email || !tokenCreatorReaches(r.creator_id, wsOf(r.workspace_id))) status = 'stopped';
    return {
      id: r.id, prefix: r.prefix, name: r.name, scope: r.scope, auto_publish: !!r.auto_publish,
      workspace: { id: r.workspace_id, name: r.workspace_name },
      created_by: r.creator_email ? { id: r.creator_id, name: r.creator_name || null, email: r.creator_email } : null,
      created_at: r.created_at, last_used_at: r.last_used_at, revoked_at: r.revoked_at, status,
    };
  });
}

router.get('/:orgId/tokens', requireAuth, loadOrg, (req, res) => {
  if (!mayManageMembers(req, req.org.id)) return res.status(403).json({ error: 'Only the organization\'s owner or an organization admin can see its API tokens.' });
  res.json({ organization: { id: req.org.id, name: req.org.name }, tokens: orgTokenRows(req.org.id) });
});

router.delete('/:orgId/tokens/:tokenId', requireAuth, loadOrg, (req, res) => {
  if (!mayManageMembers(req, req.org.id)) return res.status(403).json({ error: 'Only the organization\'s owner or an organization admin can revoke its API tokens.' });
  const tok = db.prepare(`SELECT t.id, t.name, t.revoked_at, t.user_id, t.token_hash, w.name AS workspace FROM api_tokens t JOIN workspaces w ON w.id = t.workspace_id
                           WHERE t.id = ? AND w.organization_id = ?`).get(req.params.tokenId, req.org.id);
  if (!tok) return res.status(404).json({ error: 'Token not found' });
  db.transaction(() => {
    if (!tok.revoked_at) db.prepare("UPDATE api_tokens SET revoked_at = strftime('%s','now') WHERE id = ?").run(tok.id);
    require('../lib/user-deletion').dropTokenSubscriptions(db, [tok.id]);
  })();
  if (!tok.revoked_at) {
    logActivity(req.user.id, 'org:token_revoked', `${req.org.name}: API token "${tok.name}" (${tok.workspace}) made by user ${tok.user_id}`, null, getClientIp(req));
  }
  res.json({ success: true, id: tok.id, already_revoked: !!tok.revoked_at, ...(process.env.SIGNER_SOCKET ? { gone: tok.token_hash } : {}) });
});

module.exports = router;
