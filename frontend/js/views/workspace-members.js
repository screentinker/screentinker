// Workspace members view. Slice 2A established the read-only listing;
// slice 2B adds the mutation surface (invite modal + per-row role change /
// remove / cancel-invite) gated by can_admin from /me.
//
// Affordance rules (locked from 2A's CSS design, refined during 2B):
//   - direct-member rows: role select + remove button
//   - via_org rows: no actions (server would 403; access lives in org_members)
//   - invited rows: cancel-invite button only (server returns 200)
// Server enforces all three boundaries; UI must match.

import { api } from '../api.js';
import { t, tn } from '../i18n.js';
import { showToast } from '../components/toast.js';
import { openModal } from '../components/corporate-ui.js';
import { confirmDialog } from '../components/library/dialog.js';
import { openInviteMemberModal, openInviteLinkModal } from '../components/workspace-members-invite-modal.js';
import { openAddUserModal, addUserSuccessMessage } from '../components/workspace-members-add-user-modal.js';
import { renderApprovalSettings } from '../components/approval-settings.js';
import { renderLiveVideoSettings } from '../components/live-video-settings.js';
import { renderScreenShareSettings } from '../components/screen-share.js';   // 3.0 screen share
import { renderMemberGroups } from '../components/member-groups.js';   // member groups that hide pages

export async function render(container, workspaceId) {
  container.innerHTML = `
    <div class="page-header">
      <h1>${t('members.title')}</h1>
      <div id="membersHeaderActions"></div>
    </div>
    <div class="members-tabs" id="membersTabs" role="tablist" hidden></div>
    <div id="workspaceMembersContent" style="color:var(--text-muted)">${t('members.loading')}</div>
    <div id="orgMembersContent" hidden></div>
  `;
  const content = document.getElementById('workspaceMembersContent');
  const headerActions = document.getElementById('membersHeaderActions');

  // Fetch members, invites, and /me (for can_admin) in parallel. /me is the
  // source of truth for can_admin in THIS workspace - the same field the
  // switcher uses to gate the members icon.
  let members, meWorkspace, activeWorkspaceId = null;
  try {
    const [m, me] = await Promise.all([
      api.getWorkspaceMembers(workspaceId),
      api.getMe().catch(() => null),
    ]);
    members = m;
    meWorkspace = (me?.accessible_workspaces || []).find(w => w.id === workspaceId) || null;
    activeWorkspaceId = me?.current_workspace_id || null;
  } catch (err) {
    const msg = err.message || '';
    if (/Workspace access required|Workspace not found/.test(msg)) {
      content.innerHTML = renderError(t('members.workspace_not_found'));
    } else {
      content.innerHTML = renderError(t('members.load_error', { error: esc(msg) }));
    }
    return;
  }

  const canAdmin = !!(meWorkspace && meWorkspace.can_admin);
  const workspaceName = meWorkspace?.name || '';
  mountOrgTab(workspaceId, meWorkspace, headerActions);

  // /invites is admin-only. Non-admins get 403; suppress silently. We could
  // skip the call entirely when !canAdmin to save a request, but defending
  // in depth: if /me drift ever leaves can_admin stale, the server still
  // returns the right answer.
  let invites = null;
  if (canAdmin) {
    try {
      invites = await api.getWorkspaceInvites(workspaceId);
    } catch (err) {
      console.warn('getWorkspaceInvites failed:', err.message);
      invites = null;
    }
  }

  // Invite + Add User buttons - admin only. Invite is self-service (emails a
  // link); Add User (#10) provisions an account directly with an admin-set
  // password (for instances with no outbound email). They coexist.
  if (canAdmin) {
    // QA pass 3 (journey-f15): one line each, so the two buttons side by side are not a guess.
    headerActions.innerHTML = `
      <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">
        <div style="display:flex;flex-direction:column;gap:4px;max-width:220px">
          <button class="btn btn-secondary" id="addUserBtn" aria-describedby="addUserHint" title="${esc(t('members.hint.add_user'))}">${t('members.button.add_user')}</button>
          <span id="addUserHint" style="font-size:11px;color:var(--text-muted);line-height:1.3">${esc(t('members.hint.add_user'))}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:4px;max-width:220px">
          <button class="btn btn-primary" id="inviteMemberBtn" aria-describedby="inviteMemberHint" title="${esc(t('members.hint.invite'))}">${t('members.button.invite')}</button>
          <span id="inviteMemberHint" style="font-size:11px;color:var(--text-muted);line-height:1.3">${esc(t('members.hint.invite'))}</span>
        </div>
      </div>
    `;
    headerActions.querySelector('#inviteMemberBtn')?.addEventListener('click', () => {
      openInviteMemberModal({ id: workspaceId, name: workspaceName }, {
        onSuccess: (result) => {
          // "Invite sent" only when an email really went out; otherwise the link to pass on.
          if (result && result.email_sent === false && result.accept_url) openInviteLinkModal({ id: workspaceId, name: workspaceName }, result);
          else showToast(t('members.success.invite_sent', { email: result.email }), 'success');
          render(container, workspaceId);
        },
        mapError: mapMutationError,
      });
    });
    headerActions.querySelector('#addUserBtn')?.addEventListener('click', () => {
      openAddUserModal({ id: workspaceId, name: workspaceName }, {
        onSuccess: (result) => {
          showToast(addUserSuccessMessage(result), 'success');
          render(container, workspaceId);
        },
        mapError: mapMutationError,
      });
    });
  }

  const direct = members.filter(m => !m.via_org);
  const viaOrg = members.filter(m => m.via_org);

  content.innerHTML = `
    ${renderSection({
      titleKey: 'members.section.direct',
      count: direct.length,
      emptyKey: 'members.empty.members',
      rows: direct.map(m => renderMemberRow(m, { showJoined: true, canAdmin })).join(''),
    })}
    ${viaOrg.length > 0 ? renderSection({
      titleKey: 'members.section.via_org',
      count: viaOrg.length,
      emptyKey: null,
      rows: viaOrg.map(m => renderMemberRow(m, { showJoined: false, viaOrg: true, canAdmin })).join(''),
    }) : ''}
    ${invites !== null ? renderSection({
      titleKey: 'members.section.pending',
      count: invites.length,
      emptyKey: 'members.empty.invites',
      rows: invites.map(inv => renderInviteRow(inv, { canAdmin })).join(''),
    }) : ''}
    <div id="memberGroupsCard"></div>
    <div id="approvalSettingsCard"></div>
    <div id="liveVideoSettingsCard"></div>
    <div id="screenShareSettingsCard"></div>
  `;

  if (canAdmin) attachMutationHandlers(container, workspaceId);
  // Member groups act on the ACTIVE workspace (routes/member-groups.js), so the card is shown only on it.
  if (canAdmin && workspaceId === activeWorkspaceId) renderMemberGroups(content.querySelector('#memberGroupsCard'));
  if (canAdmin) renderApprovalSettings(content.querySelector('#approvalSettingsCard'));
  if (canAdmin) renderLiveVideoSettings(content.querySelector('#liveVideoSettingsCard'), { workspaceId, workspace: meWorkspace });
  if (canAdmin) renderScreenShareSettings(content.querySelector('#screenShareSettingsCard'), { workspaceId });
}

function renderSection({ titleKey, count, emptyKey, rows }) {
  const countLabel = count > 0
    ? `<span style="color:var(--text-muted);font-weight:400;font-size:13px"> (${count})</span>`
    : '';
  const body = (count === 0 && emptyKey)
    ? `<p style="color:var(--text-muted);font-size:13px">${t(emptyKey)}</p>`
    : `<div class="members-list">${rows}</div>`;
  return `
    <div class="settings-section" style="margin-bottom:24px">
      <h3 style="font-size:15px;margin-bottom:12px">${t(titleKey)}${countLabel}</h3>
      ${body}
    </div>
  `;
}

function renderMemberRow(m, opts = {}) {
  const { showJoined = false, viaOrg = false, canAdmin = false } = opts;
  const initial = ((m.name || m.email || '?')[0] || '?').toUpperCase();
  const rightCell = viaOrg
    ? `<span class="member-via-org">${t('members.via_org_label')}</span>`
    : (showJoined ? esc(formatDate(m.joined_at)) : '');

  // Role cell: select for direct-member rows when canAdmin, plain text otherwise.
  const roleCell = (canAdmin && !viaOrg)
    ? `<select class="member-role-select" data-member-id="${esc(m.user_id)}" aria-label="${esc(t('members.col.role'))}">
         ${WORKSPACE_ROLES.map(r => `<option value="${r}"${r === m.role ? ' selected' : ''}>${esc(t('members.role.' + r))}</option>`).join('')}
       </select>`
    : `<div class="member-role">${esc(t('members.role.' + m.role))}</div>`;

  // Actions cell: remove on direct-member rows only when canAdmin.
  const actionsCell = (canAdmin && !viaOrg)
    ? `<div class="member-actions">
         <button class="member-action-btn member-action-btn--danger" type="button"
                 data-remove-member="${esc(m.user_id)}"
                 data-member-name="${esc(m.name || m.email)}"
                 aria-label="${esc(t('members.button.remove'))}"
                 title="${esc(t('members.button.remove'))}">${REMOVE_ICON}</button>
       </div>`
    : '';

  return `
    <div class="member-row${viaOrg ? ' member-row--via-org' : ''}">
      <div class="member-avatar">${esc(initial)}</div>
      <div class="member-meta">
        <div class="member-name">${esc(m.name || m.email)}</div>
        <div class="member-email">${esc(m.email)}</div>
      </div>
      ${roleCell}
      <div class="member-detail">${rightCell}</div>
      ${actionsCell}
    </div>
  `;
}

function renderInviteRow(inv, opts = {}) {
  const { canAdmin = false } = opts;
  const initial = ((inv.email || '?')[0] || '?').toUpperCase();
  const invitedBy = inv.invited_by_email
    ? t('members.invited_by', { email: inv.invited_by_email })
    : '';
  const expires = t('members.expires_in', { when: formatDate(inv.expires_at) });

  // Refined affordance rule: invited rows DO get one action - cancel.
  const actionsCell = canAdmin
    ? `<div class="member-actions">
         <button class="member-action-btn member-action-btn--danger" type="button"
                 data-cancel-invite="${esc(inv.id)}"
                 data-invite-email="${esc(inv.email)}"
                 aria-label="${esc(t('members.button.cancel_invite'))}"
                 title="${esc(t('members.button.cancel_invite'))}">${REMOVE_ICON}</button>
       </div>`
    : '';

  return `
    <div class="member-row member-row--invited">
      <div class="member-avatar member-avatar--muted">${esc(initial)}</div>
      <div class="member-meta">
        <div class="member-name">
          ${esc(inv.email)}
          <span class="member-badge">${t('members.invited_label')}</span>
        </div>
        <div class="member-email">${esc(invitedBy)}</div>
      </div>
      <div class="member-role">${esc(t('members.role.' + inv.role))}</div>
      <div class="member-detail">${esc(expires)}</div>
      ${actionsCell}
    </div>
  `;
}

// The change left approval on with nobody able to approve (routes/workspaces.js approvalGapNotice).
function warnApprovalBlocked(r) {
  if (r && Array.isArray(r.approval_blocked) && r.approval_blocked.length) showToast(t('approval.toast.left_without_reviewer'), 'error');
}

// Wire all mutation handlers after innerHTML write. Each handler: confirm
// (if destructive), call API, on success toast + re-render, on error toast
// + re-render (to revert UI state in case the failed mutation was an
// optimistic display - belt and suspenders).
function attachMutationHandlers(container, workspaceId) {
  // Role change - fires on <select> change.
  container.querySelectorAll('select[data-member-id]').forEach(sel => {
    sel.addEventListener('change', async () => {
      const userId = sel.dataset.memberId;
      const newRole = sel.value;
      try {
        const r = await api.updateWorkspaceMemberRole(workspaceId, userId, newRole);
        showToast(t('members.success.role_changed'), 'success');
        warnApprovalBlocked(r);
        render(container, workspaceId);
      } catch (err) {
        showToast(mapMutationError(err), 'error');
        render(container, workspaceId);
      }
    });
  });

  // Remove member - confirm then DELETE.
  container.querySelectorAll('[data-remove-member]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const userId = btn.dataset.removeMember;
      const name = btn.dataset.memberName;
      if (!(await confirmDialog({ message: t('members.confirm.remove_member', { name }), danger: true }))) return;
      try {
        const r = await api.removeWorkspaceMember(workspaceId, userId);
        showToast(t('members.success.member_removed', { name }), 'success');
        warnApprovalBlocked(r);
        render(container, workspaceId);
      } catch (err) {
        showToast(mapMutationError(err), 'error');
      }
    });
  });

  // Cancel pending invite - confirm then DELETE.
  container.querySelectorAll('[data-cancel-invite]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const inviteId = btn.dataset.cancelInvite;
      const email = btn.dataset.inviteEmail;
      if (!(await confirmDialog({ message: t('members.confirm.cancel_invite', { email }), danger: true }))) return;
      try {
        await api.cancelWorkspaceInvite(workspaceId, inviteId);
        showToast(t('members.success.invite_cancelled'), 'success');
        render(container, workspaceId);
      } catch (err) {
        showToast(mapMutationError(err), 'error');
      }
    });
  });
}

// Map a backend mutation-error message to a translated user-facing string.
// Exported so the invite modal can reuse the same mapper (single source of
// truth - the "third regex mapper" per the slice 2A follow-up note;
// cumulative-debt cleanup tracked there).
//
// Order matters - most specific patterns first. Server message stability is
// the implicit contract; if the regex chain ever produces wrong matches,
// it's because server wording changed without updating this mapper.
export function mapMutationError(err) {
  const msg = err?.message || '';
  if (/rate limit/i.test(msg)) return t('members.error.rate_limit');
  if (/already pending/i.test(msg)) return t('members.error.invite_exists');
  if (/Cannot demote the last admin/i.test(msg)) return t('members.error.last_admin_demote');
  if (/Cannot remove the last admin/i.test(msg)) return t('members.error.last_admin_remove');
  if (/already a member/i.test(msg)) return t('members.error.already_member');
  // #10 Add User: duplicate email + weak password.
  if (/user with that email already exists/i.test(msg)) return t('members.error.user_exists');
  if (/at least 8 characters/i.test(msg)) return t('members.error.password_min_8');
  if (/Valid email required/i.test(msg)) return t('members.error.invalid_email');
  if (/Cannot remove the organization owner/i.test(msg)) return t('members.error.org_owner_remove');
  if (/Email send failed/i.test(msg)) return t('members.error.email_send_failed');
  return t('members.error.mutation_generic', { error: msg });
}

function renderError(message) {
  return `<div style="color:var(--danger);font-size:14px;padding:16px;background:var(--bg-input);border-radius:6px">${esc(message)}</div>`;
}

function formatDate(ts) {
  if (!ts) return '';
  return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

const WORKSPACE_ROLES = ['workspace_admin', 'workspace_editor', 'workspace_viewer'];
const ORG_ROLES = ['org_member', 'org_admin'];   // #970: the organization roles that can be set (never org_owner)
const REMOVE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';


/*
 * "This workspace" | "Whole organization".
 *
 * The workspace tab is the list above (direct members + the org's owners/admins). The organization
 * tab is everyone in the organization — across all of its workspaces — with where each person has
 * access. Shown to org owners/admins and platform staff only; the server enforces the same rule
 * (GET /workspaces/:id/organization-members), so the tab is a convenience, not the gate.
 */
function mountOrgTab(workspaceId, meWorkspace, headerActions) {
  // Computed by /me with the same rule the endpoint enforces (org owner/admin, or platform staff).
  if (!meWorkspace || !meWorkspace.can_view_org_members) return;
  const tabs = document.getElementById('membersTabs');
  const wsPane = document.getElementById('workspaceMembersContent');
  const orgPane = document.getElementById('orgMembersContent');
  if (!tabs || !wsPane || !orgPane) return;
  const orgName = meWorkspace?.organization_name || '';
  tabs.hidden = false;
  tabs.innerHTML = `
    <button type="button" role="tab" class="members-tab active" aria-selected="true" data-pane="ws">${esc(t('members.tab.workspace', { name: meWorkspace?.name || '' }))}</button>
    <button type="button" role="tab" class="members-tab" aria-selected="false" data-pane="org">${esc(t('members.tab.org', { name: orgName }))}</button>`;
  let loaded = false;
  tabs.querySelectorAll('.members-tab').forEach((b) => {
    b.onclick = async () => {
      const org = b.dataset.pane === 'org';
      tabs.querySelectorAll('.members-tab').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', String(x === b)); });
      wsPane.hidden = org;
      orgPane.hidden = !org;
      // The invite / add-user buttons act on THIS workspace; hide them on the org view so it is
      // never ambiguous which workspace a new person would land in.
      if (headerActions) headerActions.style.visibility = org ? 'hidden' : '';
      if (org && !loaded) { loaded = true; await renderOrgMembers(orgPane, workspaceId); }
    };
  });
}

async function renderOrgMembers(el, workspaceId) {
  el.innerHTML = `<p style="color:var(--text-muted)">${esc(t('members.loading'))}</p>`;
  let data;
  try {
    data = await api.getOrganizationMembers(workspaceId);
  } catch (err) {
    el.innerHTML = renderError(t('members.load_error', { error: esc(err.message || '') }));
    return;
  }
  const roleLabel = (r) => esc(t('members.role.' + String(r || '')));
  const rows = data.members.map((m) => `
    <tr data-filter-text="${esc([m.name, m.email, ...m.workspaces.map((w) => w.name)].filter(Boolean).join(' ').toLowerCase())}">
      <td><div style="font-weight:500">${esc(m.name || m.email)}</div><div style="font-size:11px;color:var(--text-muted)">${esc(m.email)}</div></td>
      <td>${orgRoleCell(m, roleLabel, !!data.can_manage_roles)}</td>
      <td>${m.org_role === 'org_owner' || m.org_role === 'org_admin'
        ? `<span style="color:var(--text-secondary);font-size:12px">${esc(tn('members.org.all_workspaces', data.workspaces.length))}</span>`
        : m.workspaces.map((w) => `<span class="ws-chip">${esc(w.name)} <em>${roleLabel(w.role)}</em></span>`).join(' ') || `<span style="color:var(--text-muted);font-size:12px">—</span>`}</td>
      <td class="org-member-actions">${m.email_editable ? `<button type="button" class="btn btn-secondary btn-sm" data-org-email="${esc(m.user_id)}" data-name="${esc(m.name || m.email)}">${esc(t('members.org.change_email'))}</button>` : ''}${m.removable
        ? `<button type="button" class="btn btn-secondary btn-sm" data-org-remove="${esc(m.user_id)}" data-name="${esc(m.name || m.email)}">${esc(t('members.org.remove'))}</button>` : ''}</td>
    </tr>`).join('');
  el.innerHTML = `
    <p class="org-members-intro">${esc(tn('members.org.people', data.members.length, { org: data.organization.name }))} ${esc(tn('members.org.across', data.workspaces.length))} ${esc(t('members.org.intro_rule'))}</p>
    <div class="platform-filters"><input type="search" class="input" id="orgMemberSearch" placeholder="${esc(t('members.org.search'))}" aria-label="${esc(t('members.org.search'))}"></div>
    <div class="table-wrap"><table class="org-members-table">
      <thead><tr><th>${esc(t('members.org.col_person'))}</th><th>${esc(t('members.org.col_org_role'))}</th><th>${esc(t('members.org.col_access'))}</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  const search = el.querySelector('#orgMemberSearch');
  const trs = [...el.querySelectorAll('tr[data-filter-text]')];
  search.oninput = () => { const q = search.value.trim().toLowerCase(); trs.forEach((r) => { r.hidden = !!q && !r.dataset.filterText.includes(q); }); };
  const reload = () => renderOrgMembers(el, workspaceId);
  el.querySelectorAll('select[data-org-role]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const m = data.members.find((x) => x.user_id === sel.dataset.orgRole);
      if (!m || !sel.value) return;
      const self = m.user_id === data.viewer_user_id;
      // Demoting an admin takes away every workspace they reach through the organization: say so first.
      if (m.org_role === 'org_admin' && sel.value === 'org_member'
        && !(await confirmDialog({ message: self ? t('members.org.confirm_demote_self') : t('members.org.confirm_demote', { name: m.name || m.email }), danger: true }))) {
        sel.value = m.org_role;
        return;
      }
      sel.disabled = true;
      try {
        await api.setOrganizationMemberRole(data.organization.id, m.user_id, sel.value);
      } catch (err) {
        showToast(err.message || t('members.org.role_failed'), 'error');
        reload();
        return;
      }
      showToast(t('members.org.role_changed', { name: m.name || m.email }), 'success');
      // Someone who just stopped being an org admin cannot see this list any more; start over.
      if (self && sel.value === 'org_member') { window.location.reload(); return; }
      reload();
    });
  });
  el.querySelectorAll('[data-org-remove]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.name;
      if (!(await confirmDialog({ message: t('members.org.confirm_remove', { name, org: data.organization.name }), danger: true }))) return;
      btn.disabled = true;
      let out;
      try {
        out = await api.removeOrganizationMember(data.organization.id, btn.dataset.orgRemove);
      } catch (err) {
        btn.disabled = false;
        showToast(err.message || t('members.org.remove_failed'), 'error');
        return;
      }
      showToast(t('members.org.removed', { name }), 'success');
      // fresh7-1: their API tokens stopped with their access (tokens follow their creator); say which.
      const stopped = (out && out.api_tokens_stopped) || [];
      if (stopped.length) {
        showToast(t(stopped.length === 1 ? 'members.org.tokens_stopped_one' : 'members.org.tokens_stopped_other',
          { n: stopped.length, names: stopped.slice(0, 3).map((tk) => `${tk.name} (${tk.workspace})`).join(', ') }), 'warning');
      }
      reload();
    });
  });
  el.querySelectorAll('[data-org-email]').forEach((btn) => {
    btn.addEventListener('click', () => openMemberEmailDialog(data.organization.id, btn.dataset.orgEmail, btn.dataset.name, reload));
  });
}

/*
 * #970: the organization role, changeable (Org member / Org admin) for the rows the server marked
 * role_editable: the viewer is the owner, an org admin or a platform admin, and the row is not the
 * owner. The owner's row says so and points at where ownership moves (handing it over, Settings).
 * Names and emails never reach markup unescaped: everything here goes through esc().
 */
function orgRoleCell(m, roleLabel, canManage) {
  if (m.org_role === 'org_owner') {
    return `<span class="org-role-pill">${roleLabel('org_owner')}</span>`
      + (canManage ? `<div class="org-owner-note"><a href="#/settings">${esc(t('members.org.owner_hint'))}</a></div>` : '');
  }
  if (m.role_editable) {
    // No org role yet (a workspace member invited the ordinary way): an empty first choice says so;
    // picking a role creates their organization membership.
    return `<select class="member-role-select" data-org-role="${esc(m.user_id)}" aria-label="${esc(t('members.org.role_for', { name: m.name || m.email }))}">
      ${m.org_role ? '' : `<option value="" selected disabled>${esc(t('members.org.no_org_role'))}</option>`}
      ${ORG_ROLES.map((r) => `<option value="${esc(r)}"${r === m.org_role ? ' selected' : ''}>${esc(t('members.role.' + r))}</option>`).join('')}
    </select>`;
  }
  const pill = m.org_role
    ? `<span class="org-role-pill">${roleLabel(m.org_role)}</span>`
    : `<span style="color:var(--text-muted);font-size:12px">${esc(t('members.org.no_org_role'))}</span>`;
  // Provisioned by the organization's identity provider: changed and removed there (the server refuses here).
  return pill + (canManage && m.scim_managed ? `<div class="org-owner-note">${esc(t('members.org.scim_managed'))}</div>` : '');
}

/*
 * #965: an org admin changing the address of someone who signs in through the organization's own
 * single sign-on (server/routes/org-member-email.js). The button only appears for those people
 * (email_editable); the server checks again, including that the new domain is a verified one.
 */
function openMemberEmailDialog(orgId, userId, name, onDone) {
  const m = openModal({
    title: t('members.org.change_email_title', { name }),
    body: `
      <p style="font-size:13px;margin-bottom:12px">${esc(t('members.org.change_email_intro'))}</p>
      <div class="form-group">
        <label for="orgMemberNewEmail">${esc(t('email_change.new_label'))}</label>
        <input id="orgMemberNewEmail" class="input" type="email" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="254">
      </div>
      <div data-status role="status" style="font-size:13px;color:var(--danger, #e05252);min-height:1em"></div>`,
    footer: `<button type="button" class="btn btn-secondary" data-corp-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" data-submit>${esc(t('members.org.change_email'))}</button>`,
  });
  const status = m.q('[data-status]');
  const submit = m.q('[data-submit]');
  m.q('#orgMemberNewEmail').focus();
  submit.addEventListener('click', async () => {
    status.textContent = '';
    const email = m.q('#orgMemberNewEmail').value.trim();
    if (!email || !email.includes('@')) { status.textContent = t('email_change.err_email'); return; }
    submit.disabled = true;
    try {
      await api.changeMemberEmail(orgId, userId, email);
    } catch (err) {
      submit.disabled = false;
      status.textContent = err.message;
      return;
    }
    m.close();
    showToast(t('members.org.change_email_done'), 'success');
    onDone();
  });
}
