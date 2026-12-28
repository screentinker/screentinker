/*
 * Microsoft 365 and Google Drive (server/routes/m365.js, docs/cloud-documents.md).
 *
 *   mountM365Settings  Settings card: the organization's own Entra app (tenant, client ID, secret).
 *                      Org owners and admins only — the server answers can_manage:false to everyone
 *                      else and the card stays hidden.
 *   mountGoogleDriveSettings  Settings card: the organization's own Google service account (its JSON
 *                      key). Same rules; the key is write-only like the Entra secret.
 *   openCloudFolders   Content library: SharePoint/OneDrive and Google Drive folders synced into this workspace,
 *                      and Server folders (a folder on the server's disk, e.g. a mounted SMB share) when the
 *                      operator enabled them (GET /m365/local answers available:false otherwise, and the
 *                      option is not shown). Folder and file names from a share are untrusted: esc() or
 *                      textContent only.
 *                      Immich albums (provider 'immich') need no org setup: an org owner/admin enters the
 *                      Immich address and an API key, picks an album from the list Immich returns
 *                      (owned and shared, POST /m365/immich/albums) or pastes the album's link, and the
 *                      key is stored with that one sync. Album names come from Immich and are
 *                      untrusted: the picker is built with textContent.
 *                      Any editor can sync, pause or stop one; only org owners/admins (can_manage)
 *                      see the Add form — the server refuses everyone else.
 *
 * ⚠️ THE SECRET IS WRITE-ONLY. The form sends it; nothing the server returns contains it. A save with
 * the secret field left empty keeps the stored one.
 *
 * Escaping follows the SPA rule: values are stored raw and esc()'d where they are rendered.
 */
import { api } from '../api.js';
import { esc } from '../utils.js';
import { showToast } from './toast.js';
import { t, tn } from '../i18n.js';
import { confirmDialog } from './library/dialog.js';

const when = (ts) => (ts ? new Date(ts * 1000).toLocaleString() : t('cloud_app.never'));

export async function mountM365Settings(host) {
  if (!host) return;
  let app;
  try { app = await api.get('/m365/app'); } catch (_) { host.style.display = 'none'; return; }
  if (!app.can_manage) { host.style.display = 'none'; return; }
  host.style.display = '';
  render();

  function render() {
    const status = !app.configured ? `<span style="color:var(--text-muted)">${esc(t('cloud_app.not_set_up'))}</span>`
      : app.last_test_ok === true ? `<span style="color:var(--success,#15803d)">${esc(t('cloud_app.working', { when: when(app.last_test_at) }))}</span>`
      : app.last_test_ok === false ? `<span style="color:var(--danger,#b91c1c)">${esc(t('cloud_app.test_failed', { error: app.last_error || '' }))}</span>`
      : `<span style="color:var(--text-muted)">${esc(t('cloud_app.saved_untested'))}</span>`;
    host.innerHTML = `
      <h3>Microsoft 365</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">
        ${esc(t('m365.intro'))}
        ${esc(t('m365.intro_perm_1'))} <strong>Files.Read.All</strong> (${esc(t('m365.intro_perm_or'))} <strong>Sites.Selected</strong>) ${esc(t('m365.intro_perm_2'))}
        ${esc(t('cloud_app.see_docs'))}</p>
      <div style="font-size:13px;margin-bottom:10px">${status}</div>
      <div style="display:grid;gap:10px;max-width:560px">
        <div class="form-group"><label>${esc(t('m365.tenant_id'))}</label>
          <input type="text" class="input" data-m="tenant_id" value="${esc(app.tenant_id || '')}" placeholder="00000000-0000-0000-0000-000000000000" spellcheck="false"></div>
        <div class="form-group"><label>${esc(t('m365.client_id'))}</label>
          <input type="text" class="input" data-m="client_id" value="${esc(app.client_id || '')}" placeholder="00000000-0000-0000-0000-000000000000" spellcheck="false"></div>
        <div class="form-group"><label>${esc(t('m365.client_secret'))}</label>
          <input type="password" class="input" data-m="client_secret" autocomplete="new-password" placeholder="${esc(app.has_client_secret ? t('m365.secret_set') : t('m365.secret_paste'))}"></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" data-m-act="save">${esc(t('common.save'))}</button>
          ${app.configured ? `<button class="btn btn-secondary btn-sm" data-m-act="test">${esc(t('cloud_app.test_connection'))}</button><button class="btn btn-danger btn-sm" data-m-act="remove">${esc(t('cloud_app.remove'))}</button>` : ''}
        </div>
      </div>`;
    host.querySelector('[data-m-act="save"]').addEventListener('click', save);
    host.querySelector('[data-m-act="test"]')?.addEventListener('click', test);
    host.querySelector('[data-m-act="remove"]')?.addEventListener('click', remove);
  }

  const field = (k) => host.querySelector(`[data-m="${k}"]`)?.value.trim() || '';

  async function save() {
    const body = { tenant_id: field('tenant_id'), client_id: field('client_id') };
    const secret = host.querySelector('[data-m="client_secret"]').value;
    if (secret) body.client_secret = secret;
    try {
      app = await api.put('/m365/app', body);
      showToast(t('m365.saved'), 'success');
      render();
      await test();
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function test() {
    try {
      const r = await api.post('/m365/app/test', {});
      showToast(r.ok ? t('m365.test_ok') : r.error, r.ok ? 'success' : 'error');
      app = await api.get('/m365/app');
      render();
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function remove() {
    if (!(await confirmDialog({ message: t('m365.confirm_remove'), danger: true }))) return;
    try { await api.delete('/m365/app'); app = { configured: false, can_manage: true }; render(); showToast(t('m365.removed'), 'success'); }
    catch (err) { showToast(err.message, 'error'); }
  }
}

/* ============================== Google Drive ============================== */

export async function mountGoogleDriveSettings(host) {
  if (!host) return;
  let app;
  try { app = await api.get('/m365/google/app'); } catch (_) { host.style.display = 'none'; return; }
  if (!app.can_manage) { host.style.display = 'none'; return; }
  host.style.display = '';
  render();

  function render() {
    const status = !app.configured ? `<span style="color:var(--text-muted)">${esc(t('cloud_app.not_set_up'))}</span>`
      : app.last_test_ok === true ? `<span style="color:var(--success,#15803d)">${esc(t('cloud_app.working', { when: when(app.last_test_at) }))}</span>`
      : app.last_test_ok === false ? `<span style="color:var(--danger,#b91c1c)">${esc(t('cloud_app.test_failed', { error: app.last_error || '' }))}</span>`
      : `<span style="color:var(--text-muted)">${esc(t('cloud_app.saved_untested'))}</span>`;
    host.innerHTML = `
      <h3>Google Drive</h3>
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:8px">
        ${esc(t('gdrive.intro'))}
        ${esc(t('gdrive.intro_steps_1'))} <strong>Google Drive API</strong> ${esc(t('gdrive.intro_steps_2'))}
        ${esc(t('gdrive.intro_share'))} ${esc(t('cloud_app.see_docs'))}</p>
      <div style="font-size:13px;margin-bottom:10px">${status}</div>
      ${app.configured ? `<div style="font-size:13px;margin-bottom:10px">${esc(t('gdrive.share_with'))} <code style="user-select:all">${esc(app.client_email || '')}</code></div>` : ''}
      <div style="display:grid;gap:10px;max-width:560px">
        <div class="form-group"><label>${esc(t('gdrive.json_key'))}</label>
          <textarea class="input" data-g="json" rows="4" spellcheck="false" style="font-family:monospace;font-size:12px" placeholder="${esc(app.has_private_key ? t('gdrive.key_set') : t('gdrive.key_paste'))}"></textarea></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" data-g-act="save">${esc(t('common.save'))}</button>
          ${app.configured ? `<button class="btn btn-secondary btn-sm" data-g-act="test">${esc(t('cloud_app.test_connection'))}</button><button class="btn btn-danger btn-sm" data-g-act="remove">${esc(t('cloud_app.remove'))}</button>` : ''}
        </div>
      </div>`;
    host.querySelector('[data-g-act="save"]').addEventListener('click', save);
    host.querySelector('[data-g-act="test"]')?.addEventListener('click', test);
    host.querySelector('[data-g-act="remove"]')?.addEventListener('click', remove);
  }

  async function save() {
    const key = host.querySelector('[data-g="json"]').value.trim();
    try {
      app = await api.put('/m365/google/app', key ? { service_account_json: key } : {});
      showToast(t('gdrive.saved'), 'success');
      render();
      await test();
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function test() {
    try {
      const r = await api.post('/m365/google/app/test', {});
      showToast(r.ok ? t('gdrive.test_ok') : r.error, r.ok ? 'success' : 'error');
      app = await api.get('/m365/google/app');
      render();
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function remove() {
    if (!(await confirmDialog({ message: t('gdrive.confirm_remove'), danger: true }))) return;
    try { await api.delete('/m365/google/app'); app = { configured: false, can_manage: true }; render(); showToast(t('gdrive.removed'), 'success'); }
    catch (err) { showToast(err.message, 'error'); }
  }
}

/* ============================== folder syncs ============================== */

// This server is self-hosted (from the cached /me answer): only then is the operator's
// OUTBOUND_ALLOW_HOSTS something the person can ask about.
function selfHosted() {
  try { return (JSON.parse(localStorage.getItem('user') || 'null') || {}).self_hosted === true; } catch { return false; }
}

const PROVIDER_NAME = { m365: 'SharePoint / OneDrive', google: 'Google Drive', get local() { return t('cloud_folders.provider_local'); }, get immich() { return t('cloud_folders.provider_immich'); } };

function summaryLine(f) {
  const s = f.last_summary;
  if (!f.last_sync_at) return t('cloud_folders.waiting_first');
  if (f.last_status === 'error') return t('cloud_folders.last_failed', { error: f.last_error || t('cloud_folders.unknown_error') });
  if (!s) return t('cloud_folders.synced', { when: when(f.last_sync_at) });
  const bits = [];
  if (s.added) bits.push(t('cloud_folders.n_added', { n: s.added }));
  if (s.updated) bits.push(t('cloud_folders.n_updated', { n: s.updated }));
  if (s.removed) bits.push(t('cloud_folders.n_removed', { n: s.removed }));
  if (s.skipped_other) bits.push(t('cloud_folders.n_not_media', { n: s.skipped_other }));
  if (s.skipped_too_large) bits.push(t('cloud_folders.n_too_large', { n: s.skipped_too_large }));
  if (s.subfolders_skipped) bits.push(tn('cloud_folders.subfolders_skipped', s.subfolders_skipped));
  if (s.settling) bits.push(t('cloud_folders.settling', { n: s.settling }));
  if (s.subfolder_playlists_created && s.subfolder_playlists_created.length) bits.push(t('cloud_folders.created_playlists', { n: s.subfolder_playlists_created.length }));
  if (s.subfolder_playlists_frozen && s.subfolder_playlists_frozen.length) bits.push(t('cloud_folders.frozen_playlists', { n: s.subfolder_playlists_frozen.length }));
  if (s.waiting_review) bits.push(t('cloud_folders.waiting_review', { n: s.waiting_review }));
  // An incomplete listing removes nothing: say so, the reason is under Details.
  if (s.listing_complete === false) bits.push(t('cloud_folders.removals_paused'));
  if (s.failed) bits.push(t('cloud_folders.n_failed', { n: s.failed }));
  if (s.playlist === 'pending_review') bits.push(t('cloud_folders.playlist_review'));
  return bits.length ? t('cloud_folders.synced_changes', { when: when(f.last_sync_at), changes: bits.join(', ') }) : t('cloud_folders.synced_no_changes', { when: when(f.last_sync_at) });
}

/** The cloud folders panel (SharePoint/OneDrive and Google Drive), as a modal over the content library. `onChange` reloads the library. */
export async function openCloudFolders({ onChange } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px';
  overlay.innerHTML = `<div class="modal" style="width:100%;max-width:760px;max-height:90vh;overflow:auto;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;padding:16px">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
      <h3 style="margin:0">${esc(t('cloud_folders.title'))}</h3>
      <button class="btn btn-secondary btn-sm" data-cf="close">${esc(t('common.close'))}</button>
    </div>
    <p style="color:var(--text-muted);font-size:12px;margin:0 0 12px">${esc(t('cloud_folders.intro_1'))} <strong>${esc(t('cloud_folders.intro_widget'))}</strong> ${esc(t('cloud_folders.intro_2'))} ${esc(t('cloud_folders.immich_intro'))}</p>
    <div data-cf="body">${esc(t('common.loading'))}</div></div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('[data-cf="close"]').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  const body = overlay.querySelector('[data-cf="body"]');

  let app = { configured: false };      // Microsoft 365
  let gapp = { configured: false };     // Google Drive
  let local = { available: false };     // Server folders (SERVER_FOLDER_ROOTS)
  let localPath = '';                   // the picker's current folder ("Label/sub"), '' = the roots
  let list = [];
  async function load() {
    try {
      [app, gapp, local, list] = await Promise.all([api.get('/m365/app'), api.get('/m365/google/app').catch(() => ({ configured: false })),
        api.get('/m365/local').catch(() => ({ available: false })), api.get('/m365/folders')]);
    } catch (err) { body.innerHTML = `<p style="color:var(--danger,#b91c1c)">${esc(err.message)}</p>`; return; }
    render();
  }

  function render() {
    const canManage = !!(app.can_manage || gapp.can_manage || (local.available && local.can_manage));
    const anyConfigured = app.configured || gapp.configured || local.available;
    const setup = anyConfigured ? '' : `<div style="padding:10px;border:1px dashed var(--border);border-radius:6px;margin-bottom:12px;font-size:13px">
      ${esc(t('cloud_folders.none_set_up'))} ${canManage ? `${esc(t('cloud_folders.add_in'))} <strong>${esc(t('cloud_folders.settings_m365'))}</strong> ${esc(t('cloud_folders.or'))} <strong>${esc(t('cloud_folders.settings_gdrive'))}</strong>.` : esc(t('cloud_folders.ask_admin'))}</div>`;
    // Immich needs no organization setup: the address and key are entered with each album.
    const providers = [app.configured && 'm365', gapp.configured && 'google', local.available && local.can_manage && 'local', canManage && 'immich'].filter(Boolean);
    const rows = list.map((f) => `
      <div style="border:1px solid var(--border);border-radius:6px;padding:10px;margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:flex-start">
          <div style="min-width:0;flex:1">
            <strong>${esc(f.name)}</strong> <span style="font-size:11px;color:var(--text-muted)">${esc(PROVIDER_NAME[f.provider] || PROVIDER_NAME.m365)}</span>${f.enabled ? '' : ` <span style="font-size:11px;color:var(--text-muted)">${esc(t('cloud_folders.paused'))}</span>`}
            <div style="font-size:12px;color:var(--text-muted);word-break:break-all">${esc(f.web_url || f.share_url)}</div>
            <div style="font-size:12px;margin-top:4px;color:${f.last_status === 'error' ? 'var(--danger,#b91c1c)' : f.last_status === 'partial' ? 'var(--warning,#b45309)' : 'var(--text-secondary)'}">${esc(summaryLine(f))}</div>
            ${f.last_summary && f.last_summary.errors && f.last_summary.errors.length ? `<details style="font-size:12px;margin-top:4px"><summary>${esc(t('cloud_folders.details'))}</summary>${f.last_summary.errors.map((e) => `<div>${esc(e)}</div>`).join('')}</details>` : ''}
            <div style="font-size:12px;color:var(--text-muted);margin-top:2px">${esc(tn('cloud_folders.files', f.file_count))} · ${esc(t('cloud_folders.every_min', { n: f.interval_min }))}${f.include_subfolders ? ` · ${esc(t('cloud_folders.with_subfolders'))}` : ''}${f.auto_playlist ? ` · ${esc(t('cloud_folders.keeps_playlist'))}` : ''}${f.playlist_per_subfolder ? ` · ${esc(t('cloud_folders.per_subfolder_on'))}` : ''}</div>
            ${f.provider === 'immich' && f.has_api_key === false ? `<div style="font-size:12px;color:var(--danger,#b91c1c);margin-top:4px">${esc(t('cloud_folders.immich_no_key'))}</div>` : ''}
            ${f.provider === 'immich' && canManage ? `<details style="font-size:12px;margin-top:4px"><summary>${esc(t('cloud_folders.immich_change_key'))}</summary>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px"><input type="password" class="input" data-cf-key-input="${esc(f.id)}" autocomplete="new-password" spellcheck="false" style="flex:1;min-width:200px" placeholder="${esc(t('cloud_folders.immich_key_placeholder'))}">
              <button class="btn btn-secondary btn-sm" data-cf-key="${esc(f.id)}">${esc(t('cloud_folders.immich_save_key'))}</button></div></details>` : ''}
            ${f.subfolder_playlists && f.subfolder_playlists.length ? `<details style="font-size:12px;margin-top:4px"><summary>${esc(t('cloud_folders.subfolder_playlists'))} (${f.subfolder_playlists.length})</summary>${f.subfolder_playlists.map((p) => `<div>${esc(p.subfolder)}${p.frozen ? ` <span style="color:var(--text-muted)">${esc(t('cloud_folders.subfolder_frozen'))}</span>` : ''}</div>`).join('')}</details>` : ''}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn btn-secondary btn-sm" data-cf-sync="${esc(f.id)}">${esc(t('cloud_folders.sync_now'))}</button>
            <button class="btn btn-secondary btn-sm" data-cf-toggle="${esc(f.id)}" data-on="${f.enabled ? 1 : 0}">${esc(f.enabled ? t('cloud_folders.pause') : t('cloud_folders.resume'))}</button>
            ${f.provider === 'immich' ? '' : `<button class="btn btn-secondary btn-sm" data-cf-subf="${esc(f.id)}" data-on="${f.include_subfolders ? 1 : 0}">${esc(f.include_subfolders ? t('cloud_folders.top_only') : t('cloud_folders.include_subfolders'))}</button>`}
            <button class="btn btn-danger btn-sm" data-cf-del="${esc(f.id)}">${esc(t('cloud_folders.stop'))}</button>
          </div>
        </div>
      </div>`).join('');
    // security-ok(dom-html-sink): every value is esc()'d (rows, names, links), a number, or a fixed provider id
    body.innerHTML = `${setup}${rows || `<p style="color:var(--text-muted);font-size:13px">${esc(t('cloud_folders.empty'))}</p>`}
      ${anyConfigured && !canManage ? `<p style="color:var(--text-muted);font-size:12px;margin-top:12px">${esc(t('cloud_folders.admin_only'))}</p>` : ''}
      ${providers.length && canManage ? `<details style="margin-top:12px" ${list.length ? '' : 'open'}><summary style="cursor:pointer;font-size:13px">${esc(t('cloud_folders.add_a_folder'))}</summary>
        <div style="display:grid;gap:10px;margin-top:10px">
          ${providers.length > 1 ? `<div class="form-group"><label>${esc(t('cloud_folders.from'))}</label><select class="input" data-cf-f="provider" style="background:var(--bg-input)">
            ${providers.map((p) => `<option value="${p}">${esc(PROVIDER_NAME[p])}</option>`).join('')}</select></div>` : `<input type="hidden" data-cf-f="provider" value="${providers[0]}">`}
          <div class="form-group" data-cf-link><label>${esc(t('cloud_folders.folder_link'))}</label>
            <input type="url" class="input" data-cf-f="share_url" spellcheck="false">
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px" data-cf-hint></div></div>
          <div class="form-group" data-cf-local style="display:none"><label>${esc(t('cloud_folders.local_folder'))}</label>
            <div data-cf-local-path style="font-size:13px;font-weight:600;word-break:break-all"></div>
            <div data-cf-local-list style="border:1px solid var(--border);border-radius:6px;max-height:240px;overflow:auto;margin-top:6px;padding:4px"></div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('cloud_folders.local_hint', { n: local.settle_sec ?? 60 }))}</div></div>
          <div data-cf-immich style="display:none;gap:10px">
            <div class="form-group"><label>${esc(t('cloud_folders.immich_url'))}</label>
              <input type="url" class="input" data-cf-i="base_url" spellcheck="false" placeholder="https://photos.example.com"></div>
            <div class="form-group"><label>${esc(t('cloud_folders.immich_key'))}</label>
              <input type="password" class="input" data-cf-i="api_key" autocomplete="new-password" spellcheck="false">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('cloud_folders.immich_hint'))} ${esc(t(selfHosted() ? 'cloud_folders.immich_hint_self_hosted' : 'cloud_folders.immich_hint_hosted'))}</div></div>
            <div><button type="button" class="btn btn-secondary btn-sm" data-cf="immich-load">${esc(t('cloud_folders.immich_load'))}</button></div>
            <div class="form-group"><label>${esc(t('cloud_folders.immich_album'))}</label>
              <select class="input" data-cf-i="album" style="background:var(--bg-input)" disabled></select></div>
            <div class="form-group"><label>${esc(t('cloud_folders.immich_link'))}</label>
              <input type="url" class="input" data-cf-i="album_link" spellcheck="false" placeholder="https://photos.example.com/albums/…">
              <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${esc(t('cloud_folders.immich_link_hint'))}</div></div>
          </div>
          <div class="form-group"><label>${esc(t('cloud_folders.name_optional'))}</label><input type="text" class="input" data-cf-f="name" placeholder="${esc(t('cloud_folders.name_placeholder'))}"></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <div class="form-group" style="flex:1;min-width:140px"><label>${esc(t('cloud_folders.sync_every'))}</label><input type="number" class="input" data-cf-f="interval_min" min="5" max="1440" value="15"></div>
            <div class="form-group" style="flex:1;min-width:140px"><label>${esc(t('cloud_folders.seconds_per_image'))}</label><input type="number" class="input" data-cf-f="default_duration_sec" min="1" value="10"></div>
          </div>
          <label data-cf-subopt style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" data-cf-f="include_subfolders" checked> ${esc(t('cloud_folders.include_subfolders_opt'))}</label>
          <label style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" data-cf-f="auto_playlist" checked> ${esc(t('cloud_folders.keep_playlist_opt'))}</label>
          <label data-cf-subopt style="display:flex;gap:8px;align-items:flex-start;font-size:13px"><input type="checkbox" data-cf-f="playlist_per_subfolder"> <span>${esc(t('cloud_folders.per_subfolder'))}</span></label>
          <div><button class="btn btn-primary btn-sm" data-cf="add">${esc(t('cloud_folders.add_folder'))}</button></div>
        </div></details>` : ''}`;

    body.querySelector('[data-cf="add"]')?.addEventListener('click', add);
    // The link's placeholder and hint follow the chosen provider.
    const providerEl = body.querySelector('[data-cf-f="provider"]');
    const syncHint = () => {
      const p = providerEl ? providerEl.value : 'm365';
      const input = body.querySelector('[data-cf-f="share_url"]');
      const hint = body.querySelector('[data-cf-hint]');
      if (!input || !hint) return;
      // A server folder is picked, not pasted. An Immich album is picked from the list Immich returns,
      // or its link is pasted in the Immich block's own field (it needs the API key next to it).
      body.querySelector('[data-cf-link]').style.display = p === 'local' || p === 'immich' ? 'none' : '';
      body.querySelector('[data-cf-local]').style.display = p === 'local' ? '' : 'none';
      body.querySelector('[data-cf-immich]').style.display = p === 'immich' ? 'grid' : 'none';
      // An album has no subfolders.
      body.querySelectorAll('[data-cf-subopt]').forEach((el) => { el.style.display = p === 'immich' ? 'none' : 'flex'; });
      if (p === 'local') browseLocal(localPath);
      input.placeholder = p === 'google' ? 'https://drive.google.com/drive/folders/…' : 'https://contoso.sharepoint.com/:f:/s/…';
      hint.textContent = p === 'google'
        ? t('cloud_folders.hint_google', { account: gapp.client_email || t('cloud_folders.the_service_account') })
        : t('cloud_folders.hint_m365');
    };
    providerEl?.addEventListener('change', syncHint);
    syncHint();
    body.querySelector('[data-cf="immich-load"]')?.addEventListener('click', loadImmichAlbums);
    // A changed address or key makes the loaded album list stale: load it again before adding.
    body.querySelectorAll('[data-cf-i="base_url"], [data-cf-i="api_key"]').forEach((el) => el.addEventListener('input', () => {
      immichBase = '';
      const sel = body.querySelector('[data-cf-i="album"]');
      if (sel) { sel.replaceChildren(); sel.disabled = true; }
    }));
    body.querySelectorAll('[data-cf-key]').forEach((b) => b.addEventListener('click', async () => {
      const input = body.querySelector(`[data-cf-key-input="${CSS.escape(b.dataset.cfKey)}"]`);
      const key = input ? input.value.trim() : '';
      if (!key) { showToast(t('cloud_folders.immich_need_key'), 'error'); return; }
      b.disabled = true;
      try {
        await api.put(`/m365/folders/${encodeURIComponent(b.dataset.cfKey)}`, { api_key: key });
        showToast(t('cloud_folders.immich_key_saved'), 'success');
      } catch (err) { showToast(err.message, 'error'); }
      await load();
    }));
    body.querySelectorAll('[data-cf-sync]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = t('cloud_folders.syncing');
      try { await api.post(`/m365/folders/${b.dataset.cfSync}/sync`, {}); if (onChange) onChange(); }
      catch (err) { showToast(err.message, 'error'); }
      await load();
    }));
    body.querySelectorAll('[data-cf-subf]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.put(`/m365/folders/${b.dataset.cfSubf}`, { include_subfolders: b.dataset.on !== '1' });
        // Sync now, in the background (a big tree takes a while); look again shortly for the outcome.
        api.post(`/m365/folders/${b.dataset.cfSubf}/sync`, {}).catch(() => { /* shown on the row */ });
        setTimeout(() => { if (document.body.contains(overlay)) { load(); if (onChange) onChange(); } }, 4000);
      } catch (err) { showToast(err.message, 'error'); }
      await load();
    }));
    body.querySelectorAll('[data-cf-toggle]').forEach((b) => b.addEventListener('click', async () => {
      try { await api.put(`/m365/folders/${b.dataset.cfToggle}`, { enabled: b.dataset.on !== '1' }); } catch (err) { showToast(err.message, 'error'); }
      await load();
    }));
    body.querySelectorAll('[data-cf-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog({ message: t('cloud_folders.confirm_stop'), danger: true }))) return;
      try { await api.delete(`/m365/folders/${b.dataset.cfDel}`); } catch (err) { showToast(err.message, 'error'); }
      await load();
    }));
  }

  /*
   * The server folder picker. Built with textContent: folder names come from the share and are
   * untrusted. The server answers with root labels and paths under them, never a host path.
   */
  async function browseLocal(p) {
    const listEl = body.querySelector('[data-cf-local-list]');
    const pathEl = body.querySelector('[data-cf-local-path]');
    if (!listEl || !pathEl) return;
    let r;
    try { r = await api.get(`/m365/local/browse${p ? `?path=${encodeURIComponent(p)}` : ''}`); }
    catch (err) { pathEl.textContent = ''; listEl.textContent = err.message; return; }
    localPath = r.path || '';
    pathEl.textContent = localPath ? t('cloud_folders.local_selected', { path: localPath }) : t('cloud_folders.local_choose');
    listEl.replaceChildren();
    const row = (label, onClick, { muted = false, disabled = false } = {}) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-secondary btn-sm';
      b.style.cssText = `display:block;width:100%;text-align:start;margin:2px 0;${muted ? 'opacity:.7' : ''}`;
      b.textContent = label;
      b.disabled = disabled;
      if (onClick) b.addEventListener('click', onClick);
      listEl.appendChild(b);
    };
    if (localPath) row(`↑ ${t('cloud_folders.local_up')}`, () => browseLocal(r.parent || ''), { muted: true });
    for (const f of r.folders || []) {
      const off = f.available === false;
      row(off ? `${f.name} (${t('cloud_folders.local_unavailable', { error: f.error || '' })})` : f.name, off ? null : () => browseLocal(f.path), { disabled: off });
    }
    const note = document.createElement('div');
    note.style.cssText = 'font-size:11px;color:var(--text-muted);padding:4px';
    note.textContent = localPath
      ? [(r.folders || []).length ? '' : t('cloud_folders.local_none'), t('cloud_folders.local_counts', { media: r.media || 0, other: r.other || 0 }), r.truncated ? t('cloud_folders.local_truncated') : ''].filter(Boolean).join(' ')
      : '';
    if (note.textContent) listEl.appendChild(note);
  }

  /*
   * The Immich album picker: the server lists the albums the key's user can see (it fetches through
   * the SSRF guard; the browser never talks to Immich). Album names are untrusted: textContent only.
   */
  let immichBase = '';
  async function loadImmichAlbums() {
    const i = (k) => body.querySelector(`[data-cf-i="${k}"]`);
    const sel = i('album');
    const btn = body.querySelector('[data-cf="immich-load"]');
    btn.disabled = true;
    try {
      const r = await api.post('/m365/immich/albums', { base_url: i('base_url').value.trim(), api_key: i('api_key').value.trim() });
      immichBase = r.base_url || '';
      sel.replaceChildren();
      for (const a of r.albums || []) {
        const o = document.createElement('option');
        o.value = a.id;
        o.textContent = a.asset_count == null ? a.name : t('cloud_folders.immich_album_option', { name: a.name, n: a.asset_count });
        sel.appendChild(o);
      }
      sel.disabled = !(r.albums || []).length;
      if (!(r.albums || []).length) showToast(t('cloud_folders.immich_no_albums'), 'error');
    } catch (err) { showToast(err.message, 'error'); }
    btn.disabled = false;
  }

  async function add() {
    const v = (k) => body.querySelector(`[data-cf-f="${k}"]`);
    const provider = v('provider') ? v('provider').value : 'm365';
    if (provider === 'local' && !localPath) { showToast(t('cloud_folders.local_choose'), 'error'); return; }
    const album = body.querySelector('[data-cf-i="album"]');
    // A pasted album link (it carries the server's address) is used instead of the picker.
    const albumLink = provider === 'immich' ? (body.querySelector('[data-cf-i="album_link"]')?.value || '').trim() : '';
    if (provider === 'immich' && !albumLink && (!immichBase || !album || !album.value)) { showToast(t('cloud_folders.immich_choose'), 'error'); return; }
    const payload = {
      provider,
      share_url: provider === 'local' ? localPath : provider === 'immich' ? (albumLink || `${immichBase}/albums/${album.value}`) : v('share_url').value.trim(),
      ...(provider === 'immich' ? { api_key: body.querySelector('[data-cf-i="api_key"]').value.trim() } : {}),
      name: v('name').value.trim() || undefined,
      interval_min: parseInt(v('interval_min').value, 10) || 15,
      default_duration_sec: parseInt(v('default_duration_sec').value, 10) || 10,
      auto_playlist: v('auto_playlist').checked,
      include_subfolders: v('include_subfolders').checked,
      playlist_per_subfolder: v('playlist_per_subfolder').checked,
    };
    // An album has no subfolders.
    if (provider === 'immich') { payload.include_subfolders = false; payload.playlist_per_subfolder = false; }
    if (!payload.share_url) { showToast(t('cloud_folders.need_link'), 'error'); return; }
    const btn = body.querySelector('[data-cf="add"]');
    btn.disabled = true; btn.textContent = t('cloud_folders.checking');
    try {
      await api.post('/m365/folders', payload);
      showToast(t('cloud_folders.added'), 'success');
      await load();
      // The first sync runs in the background; look again shortly so its outcome appears.
      setTimeout(() => { if (document.body.contains(overlay)) { load(); if (onChange) onChange(); } }, 4000);
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false; btn.textContent = t('cloud_folders.add_folder');
    }
  }

  load();
}
