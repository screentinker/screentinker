import { api } from '../api.js';
import { t, tn } from '../i18n.js';
import { esc, canWrite } from '../utils.js';
import { openDialog, confirmDialog } from './library/dialog.js';
import { showToast } from './toast.js';
import { isPageHiddenNow } from '../lib/hidden-pages.js';

/*
 * QA pass 3 (journey-f2): "Raise an emergency alert" from the dashboard, and a live alert shown on
 * the Screens page with End now. The server side is the existing emergency hook machinery
 * (routes/automation.js /emergency): a dashboard-made hook on every screen, run for real.
 *
 * Every value from the server reaches the page through esc() or textContent.
 */

/*
 * What each live alert says, for the banner and the Alerts card: its headline, else its message
 * (an alert raised with a message only), trimmed. QA pass 4 (ui4-2).
 */
/*
 * QA pass 6: "live on N screens". An organization-wide drill raised from head office counts the
 * screens in every workspace it is live in (head office itself often has none, and "live on 0
 * screens" read as if the drill had failed). Only an organization admin's answer carries org_live.
 */
export function liveCountText(st) {
  const org = st && st.org_live;
  if (org && org.workspaces > 1) return tn('emergency_now.live_org', org.screens || 0, { workspaces: org.workspaces });
  return tn('emergency_now.live', (st && st.screens) || 0);
}

export function liveSummary(live, max = 3) {
  const short = (s) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > 120 ? s.slice(0, 119).trimEnd() + '\u2026' : s; };
  return (Array.isArray(live) ? live : []).map((a) => short(a && a.headline) || short(a && a.message)).filter(Boolean).slice(0, max).join(' \u00b7 ');
}

export async function fetchEmergency() {
  try { return await api.get('/automation/emergency'); } catch { return null; }
}

/*
 * The Raise dialog. Resolves true when an alert went up.
 *
 * QA pass 5: an organization owner or admin (GET /emergency says can_raise_org) also gets "Every
 * workspace in the organization", which raises the same alert in each workspace at once
 * (organization: true). Off by default: the plain case stays this workspace.
 */
export async function openRaiseEmergencyDialog() {
  const st = await fetchEmergency();
  const orgN = st && st.can_raise_org ? Number(st.org_workspaces) || 0 : 0;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const dlg = openDialog({
      title: t('emergency_now.title'),
      size: 'md',
      initialFocus: '#emNowHeadline',
      onRequestClose: () => { finish(false); return true; },
      html: `<p style="font-size:13px;color:var(--text-secondary);margin:0 0 12px">${esc(t('emergency_now.intro'))}</p>
        <div class="form-group"><label for="emNowHeadline">${esc(t('emergency_now.headline'))}</label>
          <input type="text" id="emNowHeadline" class="input" maxlength="500" placeholder="${esc(t('emergency_now.headline_ph'))}"></div>
        <div class="form-group"><label for="emNowMessage">${esc(t('emergency_now.message'))}</label>
          <textarea id="emNowMessage" class="input" rows="3" maxlength="2000" placeholder="${esc(t('emergency_now.message_ph'))}"></textarea></div>
        <p style="font-size:12px;color:var(--text-muted);margin:0 0 12px">${esc(t('emergency_now.where'))}</p>
        ${orgN > 1 ? `<label style="display:flex;gap:6px;align-items:center;font-size:13px;margin:0 0 12px"><input type="checkbox" id="emNowOrg"> ${esc(t('emergency_now.org_scope', { n: orgN }))}</label>` : ''}
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-secondary" data-em-cancel>${esc(t('common.cancel'))}</button>
          <button type="button" class="btn btn-danger" data-em-raise>${esc(t('emergency_now.raise'))}</button>
        </div>`,
    });
    dlg.body.querySelector('[data-em-cancel]').addEventListener('click', () => { finish(false); dlg.close(); });
    const raiseBtn = dlg.body.querySelector('[data-em-raise]');
    raiseBtn.addEventListener('click', async () => {
      const headline = dlg.body.querySelector('#emNowHeadline').value.trim();
      const message = dlg.body.querySelector('#emNowMessage').value.trim();
      if (!headline && !message) { showToast(t('emergency_now.empty'), 'error'); return; }
      const organization = !!dlg.body.querySelector('#emNowOrg')?.checked;
      raiseBtn.disabled = true;
      try {
        const r = await api.post('/automation/emergency/raise', { headline, message, ...(organization ? { organization: true } : {}) });
        if (organization) {
          const skipped = (r.workspaces || []).filter((w) => !w.ok).map((w) => w.name);
          showToast(tn('emergency_now.raised_org', r.screens || 0, { workspaces: (r.workspaces || []).length - skipped.length })
            + (skipped.length ? ' ' + t('emergency_now.org_skipped', { names: skipped.join(', ') }) : ''), skipped.length ? 'warning' : 'success');
        } else {
          showToast(tn('emergency_now.raised', r.screens || 0), 'success');
        }
        finish(true);
        dlg.close();
      } catch (e) {
        raiseBtn.disabled = false;
        showToast((e && e.message) || t('common.error'), 'error');
      }
    });
  });
}

export async function endAllEmergency({ organization = false } = {}) {
  if (!(await confirmDialog({ message: t(organization ? 'emergency_now.confirm_end_org' : 'emergency_now.confirm_end'), danger: true, confirmLabel: t(organization ? 'emergency_now.end_org' : 'emergency_now.end') }))) return false;
  try {
    await api.post('/automation/emergency/end', organization ? { organization: true } : {});
    showToast(t('emergency_now.ended'), 'success');
    return true;
  } catch (e) {
    showToast((e && e.message) || t('common.error'), 'error');
    return false;
  }
}

/*
 * The red banner on the Screens page while an emergency alert is live, with End now for admins.
 * `host` is emptied when nothing is live. `onChange` runs after an alert was raised or ended.
 */
function capBanner(st) {
  const box = document.createElement('div');
  box.className = 'emergency-live-banner emergency-cap-banner';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'background:#b45309;color:#fff;border-radius:var(--radius);padding:10px 14px;margin-bottom:16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap';
  const text = document.createElement('div');
  text.style.cssText = 'flex:1;min-width:220px';
  const strong = document.createElement('strong');
  strong.textContent = tn('emergency_now.cap_live', st.cap_screens || 0);
  const what = document.createElement('div');
  what.style.cssText = 'font-size:13px;opacity:.92';
  const feedNames = [...new Set(st.cap_live.map((a) => a && a.feed_name).filter(Boolean))].join(', ');
  what.textContent = [liveSummary(st.cap_live), feedNames].filter(Boolean).join(' \u00b7 ');
  text.append(strong, what);
  box.appendChild(text);
  if (!isPageHiddenNow('emergency-feeds')) {
    const link = document.createElement('a');
    link.href = '#/emergency-feeds';
    link.className = 'btn btn-sm';
    link.style.cssText = 'background:#fff;color:#b45309;font-weight:600;text-decoration:none';
    link.textContent = t('emergency_now.cap_open');
    box.appendChild(link);
  }
  return box;
}

export async function mountEmergencyBanner(host, { onChange } = {}) {
  if (!host) return null;
  const st = await fetchEmergency();
  if (!host.isConnected) return st;
  host.textContent = '';
  if (!st) return st;
  const hookLive = Array.isArray(st.live) && st.live.length > 0;
  const capLive = Array.isArray(st.cap_live) && st.cap_live.length > 0;
  // QA pass 7: an alert an emergency feed (CAP) raised shows here too, without End now (it ends
  // when the feed drops it), with a link to the Emergency feeds page.
  if (capLive) host.appendChild(capBanner(st));
  if (!hookLive) return st;
  const box = document.createElement('div');
  box.className = 'emergency-live-banner';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'background:#b91c1c;color:#fff;border-radius:var(--radius);padding:10px 14px;margin-bottom:16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap';
  const text = document.createElement('div');
  text.style.cssText = 'flex:1;min-width:220px';
  const strong = document.createElement('strong');
  strong.textContent = liveCountText(st);
  const what = document.createElement('div');
  what.style.cssText = 'font-size:13px;opacity:.92';
  what.textContent = liveSummary(st.live);
  text.append(strong, what);
  box.appendChild(text);
  if (st.can_raise && canWrite('admin')) {
    const end = document.createElement('button');
    end.type = 'button';
    end.className = 'btn btn-sm';
    end.style.cssText = 'background:#fff;color:#b91c1c;font-weight:600';
    end.textContent = t('emergency_now.end');
    end.dataset.emEnd = '1';
    end.addEventListener('click', async () => { if (await endAllEmergency()) { mountEmergencyBanner(host, { onChange }); if (onChange) onChange(); } });
    box.appendChild(end);
  }
  // QA pass 5: an organization-wide drill ends everywhere at once, for an organization admin.
  if (st.can_raise_org && st.org_live && st.org_live.workspaces > 1) {
    const endOrg = document.createElement('button');
    endOrg.type = 'button';
    endOrg.className = 'btn btn-sm';
    endOrg.style.cssText = 'background:#fff;color:#b91c1c;font-weight:600';
    endOrg.textContent = t('emergency_now.end_org_n', { n: st.org_live.workspaces });
    endOrg.dataset.emEndOrg = '1';
    endOrg.addEventListener('click', async () => { if (await endAllEmergency({ organization: true })) { mountEmergencyBanner(host, { onChange }); if (onChange) onChange(); } });
    box.appendChild(endOrg);
  }
  host.appendChild(box);
  return st;
}
