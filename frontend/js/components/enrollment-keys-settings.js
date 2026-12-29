/*
 * Settings > Zero-touch enrollment (#1194): server/routes/enrollment-keys.js, docs/zero-touch-enrollment.md.
 *
 * Workspace admins (and org owners/admins) only; the server answers 403 to anyone else and this card
 * then stays hidden. An admin makes a key with a name, optional limits (uses, expiry) and optional
 * defaults (group, playlist, name prefix), sees it ONCE with ready-made snippets for the web player
 * and the Raspberry Pi installer, and can revoke it.
 *
 * ⚠️ THE KEY IS SHOWN ONCE. It is in the create response and nowhere else (the server keeps only its
 * hash), so the box that shows it says so and is gone on the next reload of the card.
 *
 * Escaping follows the SPA rule: every value from the server goes through esc() (names are typed by
 * admins and may hold anything), and the snippets are built from window.location.origin, a fixed
 * path and the key's fixed alphabet, then escaped as well.
 */
import { api } from '../api.js';
import { esc } from '../utils.js';
import { t } from '../i18n.js';
import { showToast } from './toast.js';
import { confirmDialog } from './library/dialog.js';

const muted = 'color:var(--text-muted);font-size:12px';
const fmtDate = (s) => (s ? new Date(s * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
// Literal keys (the i18n-keys-exist test reads them).
const STATE_LABEL = {
  active: () => t('enroll.state_active'),
  revoked: () => t('enroll.state_revoked'),
  expired: () => t('enroll.state_expired'),
  used_up: () => t('enroll.state_used_up'),
};
const EXPIRY_CHOICES = [
  { days: 1, label: () => t('enroll.expiry_1d') },
  { days: 7, label: () => t('enroll.expiry_7d') },
  { days: 30, label: () => t('enroll.expiry_30d') },
  { days: 90, label: () => t('enroll.expiry_90d') },
  { days: 365, label: () => t('enroll.expiry_365d') },
  { days: '', label: () => t('enroll.expiry_never') },
];

const asList = (v, k) => (Array.isArray(v) ? v : (v && Array.isArray(v[k]) ? v[k] : []));

export async function mountEnrollmentKeys(host) {
  if (!host) return;
  let rows;
  try { rows = await api.get('/enrollment-keys'); } catch (_) { host.style.display = 'none'; return; }
  host.style.display = '';
  const [groupsRaw, playlistsRaw] = await Promise.all([
    api.get('/groups').catch(() => []),
    api.get('/playlists').catch(() => []),
  ]);
  // Rules-based groups fill themselves; the server refuses them as a default, so they are not offered.
  const groups = asList(groupsRaw, 'groups').filter((g) => g && g.id && !g.rules);
  const playlists = asList(playlistsRaw, 'playlists').filter((p) => p && p.id);
  let fresh = null;   // { key } of the key just made, held only until the card reloads

  async function reload() {
    try { rows = await api.get('/enrollment-keys'); } catch (err) { showToast(err.message, 'error'); return; }
    render();
  }

  function usesText(k) {
    return k.max_uses == null ? t('enroll.uses_unlimited', { n: k.use_count }) : t('enroll.uses_of', { n: k.use_count, max: k.max_uses });
  }

  function freshBox() {
    if (!fresh) return '';
    const origin = window.location.origin;
    const webUrl = `${origin}/player#enroll=${fresh.key}`;
    const piCmd = `curl -sSL ${origin}/scripts/raspberry-pi-setup.sh | sudo bash -s -- --native ${origin} --enroll ${fresh.key}`;
    return `
      <div style="background:var(--bg-secondary);border:1px solid var(--accent);border-radius:var(--radius);padding:16px;margin-bottom:16px">
        <h4 style="font-size:14px;margin-bottom:8px">${esc(t('enroll.secret_title'))}</h4>
        <p style="color:var(--danger);font-size:12px;margin-bottom:12px"><strong>${esc(t('enroll.secret_warning'))}</strong></p>
        <div style="display:flex;gap:8px;align-items:center">
          <input type="text" class="input" readonly value="${esc(fresh.key)}" style="font-family:monospace;flex:1" data-select-on-click>
          <button class="btn btn-secondary btn-sm" data-copy="key">${esc(t('enroll.copy'))}</button>
        </div>
        <label style="${muted};display:block;margin-top:12px">${esc(t('enroll.web_url_label'))}</label>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px">
          <input type="text" class="input" readonly value="${esc(webUrl)}" style="font-family:monospace;flex:1" data-select-on-click>
          <button class="btn btn-secondary btn-sm" data-copy="web">${esc(t('enroll.copy'))}</button>
        </div>
        <p style="${muted};margin-top:4px">${esc(t('enroll.web_url_hint'))}</p>
        <label style="${muted};display:block;margin-top:12px">${esc(t('enroll.pi_cmd_label'))}</label>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px">
          <input type="text" class="input" readonly value="${esc(piCmd)}" style="font-family:monospace;flex:1" data-select-on-click>
          <button class="btn btn-secondary btn-sm" data-copy="pi">${esc(t('enroll.copy'))}</button>
        </div>
        <p style="${muted};margin-top:4px">${esc(t('enroll.pi_cmd_hint'))}</p>
      </div>`;
  }

  function render() {
    const list = rows.length ? `
      <div class="table-wrap">
      <table style="width:100%;border-collapse:collapse;font-size:13px;min-width:640px">
        <thead><tr style="border-bottom:1px solid var(--border);text-align:left">
          <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${esc(t('enroll.col_key'))}</th>
          <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${esc(t('enroll.col_name'))}</th>
          <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${esc(t('enroll.col_defaults'))}</th>
          <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${esc(t('enroll.col_uses'))}</th>
          <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${esc(t('enroll.col_expires'))}</th>
          <th style="padding:8px 12px;color:var(--text-muted);font-weight:500">${esc(t('enroll.col_state'))}</th>
          <th></th>
        </tr></thead>
        <tbody>
          ${rows.map((k) => `
            <tr style="border-bottom:1px solid var(--border)${k.state === 'active' ? '' : ';opacity:0.55'}">
              <td style="padding:10px 12px;font-family:monospace">${esc(k.prefix)}&hellip;</td>
              <td style="padding:10px 12px">${esc(k.name)}</td>
              <td style="padding:10px 12px;${muted}">${esc([
                k.default_group_name ? t('enroll.default_group_is', { name: k.default_group_name }) : '',
                k.default_playlist_name ? t('enroll.default_playlist_is', { name: k.default_playlist_name }) : '',
                k.name_prefix ? t('enroll.name_prefix_is', { prefix: k.name_prefix }) : '',
              ].filter(Boolean).join(' · ') || t('enroll.no_defaults'))}</td>
              <td style="padding:10px 12px">${esc(usesText(k))}</td>
              <td style="padding:10px 12px">${esc(k.expires_at ? fmtDate(k.expires_at) : t('enroll.expiry_never'))}</td>
              <td style="padding:10px 12px">${esc((STATE_LABEL[k.state] || (() => k.state))())}</td>
              <td style="padding:10px 12px;text-align:right">${k.revoked_at ? '' : `<button class="btn btn-secondary btn-sm" data-revoke="${esc(String(k.id))}">${esc(t('enroll.revoke'))}</button>`}</td>
            </tr>`).join('')}
        </tbody>
      </table>
      </div>` : `<p style="${muted}">${esc(t('enroll.none'))}</p>`;

    host.innerHTML = `
      <h3>${esc(t('enroll.title'))}</h3>
      <p style="${muted};margin-bottom:8px">${esc(t('enroll.desc'))}</p>
      <p style="${muted};margin-bottom:16px">${esc(t('enroll.security_note'))}</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;align-items:end;margin-bottom:12px">
        <div class="form-group" style="margin-bottom:0"><label>${esc(t('enroll.f_name'))}</label>
          <input type="text" class="input" id="enrollName" maxlength="100" placeholder="${esc(t('enroll.f_name_placeholder'))}"></div>
        <div class="form-group" style="margin-bottom:0"><label>${esc(t('enroll.f_max_uses'))}</label>
          <input type="number" class="input" id="enrollMaxUses" min="1" max="100000" placeholder="${esc(t('enroll.f_max_uses_placeholder'))}"></div>
        <div class="form-group" style="margin-bottom:0"><label>${esc(t('enroll.f_expiry'))}</label>
          <select class="input" id="enrollExpiry">${EXPIRY_CHOICES.map((c) => `<option value="${esc(String(c.days))}" ${c.days === 30 ? 'selected' : ''}>${esc(c.label())}</option>`).join('')}</select></div>
        <div class="form-group" style="margin-bottom:0"><label>${esc(t('enroll.f_group'))}</label>
          <select class="input" id="enrollGroup"><option value="">${esc(t('enroll.none_option'))}</option>${groups.map((g) => `<option value="${esc(String(g.id))}">${esc(g.name)}</option>`).join('')}</select></div>
        <div class="form-group" style="margin-bottom:0"><label>${esc(t('enroll.f_playlist'))}</label>
          <select class="input" id="enrollPlaylist"><option value="">${esc(t('enroll.none_option'))}</option>${playlists.map((p) => `<option value="${esc(String(p.id))}">${esc(p.name)}</option>`).join('')}</select></div>
        <div class="form-group" style="margin-bottom:0"><label>${esc(t('enroll.f_name_prefix'))}</label>
          <input type="text" class="input" id="enrollNamePrefix" maxlength="60" placeholder="${esc(t('enroll.f_name_prefix_placeholder'))}"></div>
      </div>
      <div style="margin-bottom:16px"><button class="btn btn-primary btn-sm" id="enrollCreateBtn">${esc(t('enroll.create'))}</button></div>
      ${freshBox()}
      ${list}`;

    host.querySelectorAll('[data-select-on-click]').forEach((el) => el.addEventListener('click', () => el.select()));
    host.querySelectorAll('[data-copy]').forEach((btn) => btn.addEventListener('click', async () => {
      const input = btn.parentElement && btn.parentElement.querySelector('input');
      if (!input) return;
      try { await navigator.clipboard.writeText(input.value); showToast(t('enroll.copied'), 'success'); }
      catch (_) { input.select(); }
    }));
    host.querySelector('#enrollCreateBtn').addEventListener('click', create);
    host.querySelectorAll('[data-revoke]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!(await confirmDialog({ message: t('enroll.revoke_confirm'), danger: true }))) return;
      try {
        await api.delete('/enrollment-keys/' + encodeURIComponent(btn.dataset.revoke));
        showToast(t('enroll.revoked_toast'), 'success');
        fresh = null;
        reload();
      } catch (err) { showToast(err.message, 'error'); }
    }));
  }

  async function create() {
    const name = host.querySelector('#enrollName').value.trim();
    if (!name) { showToast(t('enroll.name_required'), 'error'); return; }
    const maxRaw = host.querySelector('#enrollMaxUses').value.trim();
    const expRaw = host.querySelector('#enrollExpiry').value;
    const body = {
      name,
      max_uses: maxRaw ? Number(maxRaw) : null,
      expires_in_days: expRaw ? Number(expRaw) : null,
      default_group_id: host.querySelector('#enrollGroup').value || null,
      default_playlist_id: host.querySelector('#enrollPlaylist').value || null,
      name_prefix: host.querySelector('#enrollNamePrefix').value.trim() || null,
    };
    const btn = host.querySelector('#enrollCreateBtn');
    btn.disabled = true;
    try {
      const r = await api.post('/enrollment-keys', body);
      fresh = { key: r.key };
      showToast(t('enroll.created_toast'), 'success');
      try { rows = await api.get('/enrollment-keys'); } catch (_) { /* the list refreshes on the next load */ }
      render();
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  }

  render();
}
