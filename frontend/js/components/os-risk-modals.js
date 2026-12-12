import { t, tn } from '../i18n.js';
import { api } from '../api.js';
import { showToast } from './toast.js';
import { esc } from '../utils.js';

/*
 * Snooze and formal risk acceptance of OS security findings (server lib/os-risk.js,
 * docs/os-update-risk-acceptance.md). Used by the OS updates page and the device page's health card.
 *
 * Snooze: one click, a length and a reason. No typed confirmation, on purpose.
 * Accept: the admin types the server's phrase exactly; the button stays disabled until they do,
 * and the server checks it again. Every value from the server goes through esc().
 */

export const FINDING_STATES = ['accepted', 'snoozed', 'overdue', 'pending'];
export const STATE_COLOR = { accepted: 'success', snoozed: 'text-secondary', overdue: 'danger', pending: 'warning' };

export function riskDate(epochS) {
  return epochS ? new Date(Number(epochS) * 1000).toLocaleDateString() : '';
}

/** A small coloured tag for a finding's state: "Accepted until 12/12/2027" and the like. */
export function riskTag(risk) {
  if (!risk || !FINDING_STATES.includes(risk.state)) return '';
  const label = t('os_risk.state.' + risk.state + (risk.until ? '_until' : ''), { date: riskDate(risk.until) });
  return `<span class="os-risk-tag" style="display:inline-block;font-size:11px;padding:1px 6px;border-radius:8px;border:1px solid var(--${STATE_COLOR[risk.state]});color:var(--${STATE_COLOR[risk.state]});white-space:nowrap">${esc(label)}</span>`;
}

function modalShell(title, body, footer) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  // security-ok(dom-html-sink): title, body and footer are built by the callers below from esc()'d values
  overlay.innerHTML = `
    <div class="modal" style="max-width:520px">
      <div class="modal-header">
        <h3>${esc(title)}</h3>
        <button class="btn-icon" type="button" data-risk-close aria-label="${esc(t('common.close'))}">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-footer" style="display:flex;justify-content:flex-end;gap:8px">${footer}</div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch { /* already gone */ } };
  overlay.querySelectorAll('[data-risk-close]').forEach((b) => b.addEventListener('click', close));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  return { overlay, close };
}

/**
 * Snooze one finding (or every finding) on one screen, or across the organization.
 * opts: { scope: 'device'|'organization', deviceId, deviceName, code, days: [7, 30], onDone }
 */
export function openSnoozeModal({ scope, deviceId, deviceName, code, days, onDone }) {
  const choices = (Array.isArray(days) && days.length ? days : [7, 30]).map(Number);
  const deflt = choices.includes(30) ? 30 : choices[choices.length - 1];
  const what = code ? t('os_risk.code.' + code) : t('os_risk.code.all');
  const where = scope === 'organization' ? t('os_risk.snooze.where_org') : t('os_risk.snooze.where_device', { name: deviceName || '' });
  const body = `
    <p style="margin-top:0">${esc(t('os_risk.snooze.what', { what, where }))}</p>
    <div class="form-group">
      <label>${esc(t('os_risk.snooze.for'))}</label>
      <div style="display:flex;gap:12px;flex-wrap:wrap">
        ${choices.map((n) => `<label style="display:flex;gap:4px;align-items:center;font-weight:normal"><input type="radio" name="riskDays" value="${Number(n)}" ${n === deflt ? 'checked' : ''}> ${esc(tn('os_risk.days', Number(n)))}</label>`).join('')}
      </div>
    </div>
    <div class="form-group">
      <label for="riskReason">${esc(t('os_risk.snooze.reason'))}</label>
      <textarea id="riskReason" class="input" rows="3" maxlength="500" style="background:var(--bg-input);width:100%" placeholder="${esc(t('os_risk.snooze.reason_ph'))}"></textarea>
    </div>
    <div style="font-size:12px;color:var(--text-muted)">${esc(t('os_risk.snooze.hint'))}</div>`;
  const footer = `
    <button type="button" class="btn btn-secondary" data-risk-close>${esc(t('common.cancel'))}</button>
    <button type="button" class="btn btn-primary" id="riskSnoozeSave">${esc(t('os_risk.snooze.button'))}</button>`;
  const { overlay, close } = modalShell(t('os_risk.snooze.title'), body, footer);
  const save = overlay.querySelector('#riskSnoozeSave');
  save.addEventListener('click', async () => {
    const reason = overlay.querySelector('#riskReason').value.trim();
    if (reason.length < 3) { showToast(t('os_risk.snooze.need_reason'), 'error'); return; }
    const picked = overlay.querySelector('input[name="riskDays"]:checked');
    save.disabled = true;
    try {
      await api.snoozeOsFinding({ scope, device_id: deviceId || undefined, code: code || null, days: Number(picked ? picked.value : deflt), reason });
      showToast(t('os_risk.toast.snoozed'), 'success');
      close();
      if (typeof onDone === 'function') onDone();
    } catch (err) {
      showToast((err && err.message) || t('os_updates.toast.save_failed'), 'error');
      save.disabled = false;
    }
  });
}

/**
 * The formal acceptance (or renewal). Reads the organization's open findings from the risk block's
 * caller (`preview`: [{ name, workspace_name, findings: [{code}] }]) only to show what will be
 * covered; the server takes its own snapshot at the moment of acceptance.
 * opts: { phrase, status, preview, onDone }
 */
export function openAcceptModal({ phrase, status, preview, onDone }) {
  const list = Array.isArray(preview) ? preview : [];
  const findings = list.reduce((n, d) => n + (d.findings || []).length, 0);
  const body = `
    <p style="margin-top:0">${esc(t(status === 'none' ? 'os_risk.accept.intro' : 'os_risk.accept.intro_renew'))}</p>
    <p><strong>${esc(t('os_risk.accept.covers', { findings, screens: list.length }))}</strong></p>
    ${list.length ? `<div style="max-height:180px;overflow:auto;font-size:12px;border:1px solid var(--border);border-radius:6px;padding:6px 10px;margin-bottom:12px">
      ${list.map((d) => `<div>${esc(d.name)}${d.workspace_name ? ` <span style="color:var(--text-muted)">(${esc(d.workspace_name)})</span>` : ''}: ${(d.findings || []).map((f) => esc(t('os_risk.code.' + f.code))).join(', ')}</div>`).join('')}
    </div>` : ''}
    <div class="form-group">
      <label for="riskPhrase">${esc(t('os_risk.accept.type', { phrase }))}</label>
      <input id="riskPhrase" class="input" autocomplete="off" spellcheck="false" style="background:var(--bg-input);width:100%">
    </div>
    <div style="font-size:12px;color:var(--text-muted)">${esc(t('os_risk.accept.hint'))}</div>`;
  const footer = `
    <button type="button" class="btn btn-secondary" data-risk-close>${esc(t('common.cancel'))}</button>
    <button type="button" class="btn btn-danger" id="riskAcceptSave" disabled>${esc(t(status === 'none' ? 'os_risk.accept.button' : 'os_risk.accept.button_renew'))}</button>`;
  const { overlay, close } = modalShell(t('os_risk.accept.title'), body, footer);
  const input = overlay.querySelector('#riskPhrase');
  const save = overlay.querySelector('#riskAcceptSave');
  input.addEventListener('input', () => { save.disabled = input.value.trim() !== phrase; });
  input.focus();
  save.addEventListener('click', async () => {
    if (input.value.trim() !== phrase) return;
    save.disabled = true;
    try {
      const rec = await api.acceptOsRisk(input.value.trim());
      showToast(t('os_risk.toast.accepted', { date: riskDate(rec && rec.expires_at) }), 'success');
      close();
      if (typeof onDone === 'function') onDone();
    } catch (err) {
      showToast((err && err.message) || t('os_updates.toast.save_failed'), 'error');
      save.disabled = false;
    }
  });
}
