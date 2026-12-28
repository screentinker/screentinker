/*
 * Changing the account's email address (#965): the line under the address in Settings, Account,
 * and its dialog.
 *
 * The server decides everything (routes/auth.js GET/POST/DELETE /auth/me/email, rules in
 * server/lib/email-change.js). A password account types its password (and two-factor code); an
 * account with no password must have signed in during the last few minutes. The new address gets a
 * link and only changes once that link is confirmed; until then this shows the pending address with
 * a way to cancel it. A single sign-on account is told its address comes from its identity provider.
 */
import { api } from '../api.js';
import { t } from '../i18n.js';
import { esc } from '../utils.js';
import { openModal } from './corporate-ui.js';
import { showToast } from './toast.js';

/** The outcome flags the confirm link redirects with (#/login?email_changed=1 etc.). */
export function emailChangeToast(hash) {
  const q = new URLSearchParams(String(hash || '').split('?')[1] || '');
  if (q.get('email_changed') === '1') showToast(t('email_change.toast_done'), 'success');
  else if (q.get('email_change_error') === 'taken') showToast(t('email_change.toast_taken'), 'error');
  else if (q.get('email_change_error')) showToast(t('email_change.toast_invalid'), 'error');
}

/** Fill `el` (under the email field) with the pending notice and the Change button. */
export async function mountEmailChange(el) {
  if (!el) return;
  let info;
  try { info = await api.emailChangeInfo(); } catch { el.innerHTML = ''; return; }
  if (!document.contains(el)) return;
  if (info.blocked === 'sso') {
    el.innerHTML = `<p style="color:var(--text-muted);font-size:12px;margin:4px 0 0">${esc(t('email_change.sso_note'))}</p>`;
    return;
  }
  if (info.blocked) { el.innerHTML = ''; return; }
  const pending = info.pending;
  el.innerHTML = `
    ${pending ? `<p role="status" data-email-pending style="font-size:12px;margin:4px 0 6px;color:var(--text-secondary)">
      ${esc(t('email_change.pending', { email: pending.email }))}
      <button type="button" class="btn btn-secondary btn-sm" data-email-cancel style="margin-inline-start:6px">${esc(t('email_change.cancel'))}</button>
    </p>` : ''}
    <button type="button" class="btn btn-secondary btn-sm" data-email-change style="margin-top:4px">${esc(t('email_change.button'))}</button>`;
  el.querySelector('[data-email-change]').addEventListener('click', () => openEmailChangeDialog(info, () => mountEmailChange(el)));
  el.querySelector('[data-email-cancel]')?.addEventListener('click', async () => {
    try {
      await api.cancelEmailChange();
      showToast(t('email_change.cancelled'), 'success');
    } catch (err) { showToast(err.message, 'error'); }
    mountEmailChange(el);
  });
}

export function openEmailChangeDialog(info, onDone) {
  const minutes = Math.round(((info.reauth && info.reauth.window_seconds) || 600) / 60);
  const password = info.reauth && info.reauth.method === 'password';
  const needsSignIn = !password && !(info.reauth && info.reauth.recent_sign_in);
  const noMail = info.can_send_mail === false;
  const m = openModal({
    title: t('email_change.dialog_title'),
    body: `
      <p style="font-size:13px;margin-bottom:12px">${esc(t('email_change.intro', { email: info.email }))}</p>
      ${noMail ? `<p role="alert" style="font-size:13px;color:var(--danger, #e05252);margin-bottom:12px">${esc(t('email_change.no_mail'))}</p>` : ''}
      <div class="form-group">
        <label for="emailChangeNew">${esc(t('email_change.new_label'))}</label>
        <input id="emailChangeNew" class="input" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254">
      </div>
      ${password ? `
      <div class="form-group">
        <label for="emailChangePassword">${esc(t('settings.current_password'))}</label>
        <input id="emailChangePassword" class="input" type="password" autocomplete="current-password">
      </div>
      ${info.reauth.totp_required ? `
      <div class="form-group">
        <label for="emailChangeCode">${esc(t('account_delete.code_label'))}</label>
        <input id="emailChangeCode" class="input" inputmode="numeric" autocomplete="one-time-code" maxlength="20">
      </div>` : ''}` : `
      <p style="font-size:13px;color:var(--text-secondary)" data-reauth-note>${esc(needsSignIn ? t('email_change.reauth_needed', { minutes }) : t('email_change.reauth_recent', { minutes }))}</p>`}
      <div data-status role="status" style="font-size:13px;color:var(--danger, #e05252);margin-top:8px;min-height:1em"></div>`,
    footer: `<button type="button" class="btn btn-secondary" data-corp-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" data-submit ${needsSignIn || noMail ? 'disabled' : ''}>${esc(t('email_change.submit'))}</button>`,
  });
  const status = m.q('[data-status]');
  const submit = m.q('[data-submit]');
  m.q('#emailChangeNew').focus();
  submit.addEventListener('click', async () => {
    status.textContent = '';
    const email = m.q('#emailChangeNew').value.trim();
    if (!email || !email.includes('@')) { status.textContent = t('email_change.err_email'); return; }
    const body = { email };
    if (password) {
      body.password = m.q('#emailChangePassword').value;
      if (!body.password) { status.textContent = t('account_delete.err_password'); return; }
      const code = m.q('#emailChangeCode');
      if (code) body.code = code.value.trim();
    }
    submit.disabled = true;
    try {
      await api.requestEmailChange(body);
    } catch (err) {
      submit.disabled = !!(err.code === 'reauth_recent_sign_in_required');
      status.textContent = err.message;
      return;
    }
    m.close();
    showToast(t('email_change.sent', { email }), 'success');
    if (typeof onDone === 'function') onDone();
  });
}
