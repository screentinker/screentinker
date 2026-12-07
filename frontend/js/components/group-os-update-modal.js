import { t } from '../i18n.js';
import { api } from '../api.js';
import { showToast } from './toast.js';
import { esc } from '../utils.js';

/*
 * OS updates for a GROUP (server lib/device-health.js): the policy and time every member follows
 * when it has no policy of its own. Used by the Screens page's group row and by the OS updates page.
 *
 * The server decides who may save what: turning automatic installs on (or clearing the group's
 * policy, so its screens follow a workspace default that may install) takes a workspace admin, and
 * its error message is shown as it comes back.
 *
 * group: { id, name, os_update_policy, os_update_time }. onSaved(updated) runs after a good save.
 */
export function openGroupOsUpdateModal(group, { onSaved } = {}) {
  const policy = ['notify', 'security', 'all'].includes(group.os_update_policy) ? group.os_update_policy : '';
  const opt = (v, key) => `<option value="${v}" ${policy === v ? 'selected' : ''}>${esc(t(key))}</option>`;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  // security-ok(dom-html-sink): every value is esc()'d; opt() takes only literal values and esc()'d t() labels
  overlay.innerHTML = `
    <div class="modal" style="max-width:460px">
      <div class="modal-header">
        <h3>${esc(t('os_updates.group_modal.title', { name: group.name || '' }))}</h3>
        <button class="btn-icon" type="button" data-osu-close aria-label="${esc(t('common.close'))}">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
      <div class="modal-body">
        <div class="form-group">
          <label for="groupOsPolicy">${esc(t('device.os_update.label'))}</label>
          <select id="groupOsPolicy" class="input" style="background:var(--bg-input)">
            ${opt('', 'os_updates.policy.inherit_workspace')}
            ${opt('notify', 'os_updates.policy.notify')}
            ${opt('security', 'os_updates.policy.security')}
            ${opt('all', 'os_updates.policy.all')}
          </select>
        </div>
        <div class="form-group">
          <label for="groupOsTime">${esc(t('os_updates.time_label'))}</label>
          <input type="time" id="groupOsTime" class="input" style="background:var(--bg-input);max-width:140px" value="${esc(group.os_update_time || '')}">
        </div>
        <div style="font-size:12px;color:var(--text-muted)">${esc(t('os_updates.group_modal.hint'))}</div>
      </div>
      <div class="modal-footer" style="display:flex;justify-content:flex-end;gap:8px">
        <button type="button" class="btn btn-secondary" data-osu-close>${esc(t('common.cancel'))}</button>
        <button type="button" class="btn btn-primary" id="groupOsSave">${esc(t('common.save'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch { /* already gone */ } };
  overlay.querySelectorAll('[data-osu-close]').forEach((b) => b.addEventListener('click', close));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  const saveBtn = overlay.querySelector('#groupOsSave');
  saveBtn.addEventListener('click', async () => {
    const body = {
      os_update_policy: overlay.querySelector('#groupOsPolicy').value || null,
      os_update_time: overlay.querySelector('#groupOsTime').value || null,
    };
    saveBtn.disabled = true;
    try {
      await api.updateGroup(group.id, body);
      showToast(t('os_updates.toast.group_saved'), 'success');
      close();
      if (typeof onSaved === 'function') onSaved({ ...group, ...body });
    } catch (err) {
      // A 403 says who may turn installs on; the server's sentence is the useful one.
      showToast((err && err.message) || t('os_updates.toast.save_failed'), 'error');
      saveBtn.disabled = false;
    }
  });
}
