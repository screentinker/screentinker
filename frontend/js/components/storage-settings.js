/*
 * "Where media is stored" (server/routes/storage-profiles.js, docs/storage.md). Three levels:
 *
 *   instance      Platform → System (mountInstanceStorage): the profile every organization without
 *                 its own storage uses. Platform admins only. The server's environment wins over it.
 *   organization  Settings (mountStorageSettings): the org's shared profiles and its default. Org
 *                 owners and admins.
 *   workspace     the same Settings card: where THIS workspace's new uploads go (follow the
 *                 organization, or a profile of its own). Org admins always; workspace admins only
 *                 when the organization allows it — otherwise the server answers 403 and the card
 *                 is not shown.
 *
 * ⚠️ SECRETS ARE WRITE-ONLY. The form sends a key; nothing the server returns contains one. An
 * edit with the key fields left blank keeps the stored key. Stored keys are encrypted with this
 * server's JWT secret, so a changed JWT_SECRET means re-entering them — the card says so on any
 * profile whose key no longer decrypts.
 *
 * Escaping follows the SPA rule: values are stored raw and esc()'d where they are rendered.
 */
import { api } from '../api.js';
import { esc } from '../utils.js';
import { showToast } from './toast.js';
import { confirmDialog } from './library/dialog.js';
import { t, tn } from '../i18n.js';

const BASE = '/storage-profiles';
const PROVIDERS = { s3: 'S3 / S3-compatible', azure: 'Azure Blob', get local() { return t('storage.provider_local'); } };
const SCOPE_LABEL = { get instance() { return t('storage.scope_instance'); }, get organization() { return t('storage.scope_organization'); }, get workspace() { return t('storage.scope_workspace'); } };

export async function mountStorageSettings(host) {
  if (!host) return;
  let data;
  try { data = await api.get(BASE); } catch (_) { host.style.display = 'none'; return; }
  host.style.display = '';
  host.innerHTML = `<h3>${esc(t('storage.title'))}</h3><div data-st="body"></div>`;
  const body = host.querySelector('[data-st="body"]');
  render();

  async function reload() {
    try { data = await api.get(BASE); } catch (err) { showToast(err.message, 'error'); return; }
    render();
  }

  function render() {
    const { profiles, settings } = data;
    const orgAdmin = !!settings.can_manage_org;
    const ws = settings.workspace;
    const writable = profiles.filter((p) => p.mode === 'rw' && !p.credentials_unreadable);
    // The org default may only be an org-wide profile; a workspace's own profile is never an option there.
    const orgChoices = writable.filter((p) => p.scope !== 'workspace');
    const wsChoices = writable.filter((p) => p.usable_here);
    const m = settings.migration && ['copying', 'ready_to_commit', 'committed', 'draining'].includes(settings.migration.state) ? settings.migration : null;
    // Choices lock only while a copy is in flight — the same rule the server applies. After the
    // switch, old copies awaiting removal do not stop anyone changing where NEW uploads go.
    const locked = !!(m && ['copying', 'ready_to_commit'].includes(m.state));
    body.innerHTML = `
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:12px">${esc(t('storage.intro_1'))} <em>${esc(t('storage.intro_move'))}</em> ${esc(t('storage.intro_2'))}</p>

      ${orgAdmin ? `
      <div class="form-group">
        <label for="stDefault">${esc(t('storage.org_uploads_go_to'))}</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <select id="stDefault" class="input" style="min-width:240px" ${locked ? 'disabled' : ''}>
            <option value="">${esc(t('storage.instance_default_opt', { name: nameOf(settings.instance_default_id) }))}</option>
            ${orgChoices.map((p) => `<option value="${esc(p.id)}" ${settings.org_override === p.id ? 'selected' : ''}>${esc(p.name)} — ${esc(PROVIDERS[p.provider] || p.provider)}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-secondary btn-sm" id="stSaveDefault" ${locked ? 'disabled' : ''}>${esc(t('common.save'))}</button>
        </div>
        ${locked ? `<div style="font-size:12px;color:var(--text-muted)">${esc(t('storage.locked_copying'))}</div>` : ''}
        <label style="display:block;margin-top:8px;font-size:13px"><input type="checkbox" id="stWsChoice" ${settings.workspace_choice ? 'checked' : ''}> ${esc(t('storage.ws_choice'))}</label>
        <div style="font-size:12px;color:var(--text-muted)">${esc(t('storage.ws_choice_hint'))}</div>
      </div>` : ''}

      ${ws ? `
      <div class="form-group">
        <label for="stWsDefault">${esc(ws.name ? t('storage.ws_uploads_go_to_named', { name: ws.name }) : t('storage.ws_uploads_go_to'))}</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <select id="stWsDefault" class="input" style="min-width:240px" ${locked ? 'disabled' : ''}>
            <option value="">${esc(t('storage.follow_org_opt', { name: nameOf(settings.default_profile_id) }))}</option>
            ${wsChoices.map((p) => `<option value="${esc(p.id)}" ${ws.override === p.id ? 'selected' : ''}>${esc(p.name)} — ${esc(SCOPE_LABEL[p.scope] || '')} ${esc(PROVIDERS[p.provider] || p.provider)}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-secondary btn-sm" id="stSaveWs" ${locked ? 'disabled' : ''}>${esc(t('common.save'))}</button>
        </div>
        ${ws.override_unusable ? `<div style="font-size:12px;color:var(--danger, #e05252)">${esc(t('storage.ws_override_unusable', { name: nameOf(ws.effective_profile_id) }))}</div>` : ''}
        ${ws.override && !ws.override_unusable ? `<div style="font-size:12px;color:var(--text-muted)">${esc(t('storage.ws_own_storage'))}</div>` : ''}
      </div>` : ''}

      <div class="form-group">
        <label for="stDirect">${esc(t('storage.direct_label'))}</label>
        <select id="stDirect" class="input" style="width:240px">
          <option value="" ${settings.workspace_direct_fetch == null ? 'selected' : ''}>${esc(t('storage.direct_default'))}</option>
          <option value="1" ${settings.workspace_direct_fetch === true ? 'selected' : ''}>${esc(t('storage.yes'))}</option>
          <option value="0" ${settings.workspace_direct_fetch === false ? 'selected' : ''}>${esc(t('storage.direct_no'))}</option>
        </select>
        <div style="font-size:12px;color:var(--text-muted)">${esc(t('storage.direct_hint'))}</div>
      </div>

      ${m ? migrationPanel(m) : ''}

      <div class="table-wrap" style="margin-top:8px"><table class="corp-table">
        <thead><tr><th>${esc(t('storage.col_name'))}</th><th>${esc(t('storage.col_level'))}</th><th>${esc(t('storage.col_type'))}</th><th>${esc(t('storage.col_bucket'))}</th><th>${esc(t('storage.col_mode'))}</th><th>${esc(t('storage.col_files'))}</th><th></th></tr></thead>
        <tbody>${profiles.map((p) => row(p, orgAdmin, !!ws)).join('')}</tbody>
      </table></div>
      <div style="margin-top:10px"><button type="button" class="btn btn-secondary btn-sm" id="stAdd">${esc(t('storage.add_profile'))}</button></div>
      <div id="stForm"></div>
      <div id="stBrowse"></div>`;

    const on = (sel, ev, fn) => { const el = body.querySelector(sel); if (el) el.addEventListener(ev, fn); };
    on('#stSaveDefault', 'click', async () => {
      const v = body.querySelector('#stDefault').value || null;
      try { await api.put(`${BASE}/settings/current`, { default_profile_id: v }); showToast(t('storage.saved_new_only'), 'success'); reload(); }
      catch (err) { showToast(err.message, 'error'); }
    });
    on('#stWsChoice', 'change', async (e) => {
      try { await api.put(`${BASE}/settings/current`, { workspace_choice: e.target.checked }); showToast(t('storage.saved'), 'success'); reload(); }
      catch (err) { showToast(err.message, 'error'); e.target.checked = !e.target.checked; }
    });
    on('#stSaveWs', 'click', async () => {
      const v = body.querySelector('#stWsDefault').value || null;
      try { await api.put(`${BASE}/settings/current`, { workspace_profile_id: v }); showToast(t('storage.saved_new_only'), 'success'); reload(); }
      catch (err) { showToast(err.message, 'error'); }
    });
    on('#stDirect', 'change', async (e) => {
      const v = e.target.value === '' ? null : e.target.value === '1';
      try { await api.put(`${BASE}/settings/current`, { workspace_direct_fetch: v }); showToast(t('storage.saved'), 'success'); }
      catch (err) { showToast(err.message, 'error'); }
    });
    on('#stAdd', 'click', () => openForm(body.querySelector('#stForm'), null, {
      canPrivate: settings.can_allow_private,
      scopes: orgAdmin
        ? [{ value: 'organization', label: t('storage.scope_opt_org') }, ...(ws ? [{ value: 'workspace', label: ws.name ? t('storage.scope_opt_ws_named', { name: ws.name }) : t('storage.scope_opt_ws') }] : [])]
        : [{ value: 'workspace', label: ws && ws.name ? t('storage.scope_opt_ws_named', { name: ws.name }) : t('storage.scope_opt_ws') }],
      onSaved: reload,
    }));
    body.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => act(b.dataset.act, b.dataset.id)));
  }

  function nameOf(id) { const p = data.profiles.find((x) => x.id === id); return p ? p.name : id; }

  function row(p, orgAdmin, inWorkspace) {
    const btn = (act, label, cls = 'btn-secondary') => `<button type="button" class="btn ${cls} btn-sm" data-act="${act}" data-id="${esc(p.id)}">${esc(label)}</button>`;
    const where = p.provider === 'local' ? '—' : `${esc(p.bucket || '')}${p.prefix ? `/<span style="color:var(--text-muted)">${esc(p.prefix)}</span>` : ''}${p.endpoint ? `<div style="font-size:11px;color:var(--text-muted)">${esc(p.endpoint)}</div>` : ''}`;
    const warn = p.credentials_unreadable ? `<div style="font-size:11px;color:var(--danger, #e05252)">${esc(t('storage.key_unreadable_jwt'))}</div>` : '';
    const key = p.provider !== 'local' && p.hint ? `<div style="font-size:11px;color:var(--text-muted)">${esc(t('storage.key_hint', { hint: p.hint }))}</div>` : '';
    const level = p.scope === 'workspace' ? esc(p.workspace_name ? t('storage.level_workspace_named', { name: p.workspace_name }) : SCOPE_LABEL.workspace) : esc(SCOPE_LABEL[p.scope] || '');
    const movable = p.mode === 'rw' && !p.credentials_unreadable;
    return `<tr>
      <td>${esc(p.name)}${p.from_env ? ` <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.server_config'))}</span>` : ''}${key}${warn}</td>
      <td style="font-size:12px">${level}</td>
      <td>${esc(PROVIDERS[p.provider] || p.provider)}</td>
      <td>${where}</td>
      <td>${esc(p.mode === 'ro' ? t('storage.mode_ro') : t('storage.mode_rw'))}</td>
      <td>${esc(String(p.in_use || 0))}</td>
      <td><div class="storage-row-actions">
        ${p.provider !== 'local' ? btn('test', t('storage.test')) : ''}
        ${p.provider !== 'local' && (orgAdmin || p.usable_here) ? btn('browse', t('storage.browse')) : ''}
        ${movable && orgAdmin && p.scope !== 'workspace' ? btn('migrate', t('storage.move_org_here')) : ''}
        ${movable && inWorkspace && p.usable_here ? btn('migrate-ws', t('storage.move_ws_here')) : ''}
        ${p.editable ? btn('edit', t('common.edit')) : ''}
        ${p.editable ? btn('delete', t('common.delete'), 'btn-danger') : ''}
      </div></td></tr>`;
  }

  function migrationPanel(m) {
    const pct = m.total ? Math.round(((m.verified + m.failed) / m.total) * 100) : 100;
    const label = { copying: t('storage.mig.copying'), ready_to_commit: t('storage.mig.ready'), committed: t('storage.mig.committed'), draining: t('storage.mig.draining') }[m.state] || m.state;
    const scope = m.workspace_id ? (data.settings.workspace && data.settings.workspace.id === m.workspace_id ? t('storage.mig.scope_this_ws') : t('storage.mig.scope_one_ws')) : t('storage.mig.scope_org');
    return `<div class="settings-subsection" style="border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin:8px 0">
      <div style="font-weight:500">${esc(t('storage.mig.heading', { label, scope, target: nameOf(m.target_profile_id) }))}</div>
      <div style="font-size:12px;color:var(--text-muted);margin:4px 0">${esc(t('storage.mig.verified', { verified: m.verified, total: m.total, pct }))}${m.failed ? `, <span style="color:var(--danger, #e05252)">${esc(t('storage.mig.failed', { n: m.failed }))}</span>` : ''}${m.last_error ? `. ${esc(t('storage.mig.last_error', { error: m.last_error }))}` : ''}</div>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">${m.state === 'copying' || m.state === 'ready_to_commit'
        ? `${esc(t('storage.mig.copying_hint_1'))} <em>${esc(t('storage.mig.switch_word'))}</em> ${esc(t('storage.mig.copying_hint_2'))}`
        : esc(t('storage.mig.committed_hint'))}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${m.state === 'ready_to_commit' ? `<button type="button" class="btn btn-primary btn-sm" data-act="commit" data-id="${esc(m.target_profile_id)}">${esc(t('storage.mig.switch_btn'))}</button>` : ''}
        ${m.state === 'committed' || m.state === 'draining' ? `<button type="button" class="btn btn-danger btn-sm" data-act="drain" data-id="${esc(m.target_profile_id)}">${esc(t('storage.mig.remove_btn'))}</button>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-act="abort" data-id="${esc(m.target_profile_id)}">${esc(t('storage.mig.abort_btn'))}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-act="refresh" data-id="">${esc(t('storage.refresh'))}</button>
      </div></div>`;
  }

  async function act(what, id) {
    const p = data.profiles.find((x) => x.id === id);
    try {
      if (what === 'refresh') return reload();
      if (what === 'test') return testProfile(id);
      if (what === 'edit') return openForm(body.querySelector('#stForm'), p, { canPrivate: data.settings.can_allow_private, onSaved: reload });
      if (what === 'browse') return openBrowser(p, '');
      if (what === 'delete') {
        if (!(await confirmDialog({ message: t('storage.confirm_delete', { name: p.name }), danger: true }))) return;
        await api.delete(`${BASE}/${encodeURIComponent(id)}`); showToast(t('storage.deleted'), 'success'); return reload();
      }
      if (what === 'migrate' || what === 'migrate-ws') {
        const wsMove = what === 'migrate-ws';
        if (!(await confirmDialog({ message: wsMove ? t('storage.confirm_migrate_ws', { name: p.name }) : t('storage.confirm_migrate_org', { name: p.name }) }))) return;
        await api.post(`${BASE}/${encodeURIComponent(id)}/migrate`, wsMove ? { scope: 'workspace' } : {}); showToast(t('storage.copy_started'), 'success'); return reload();
      }
      if (what === 'commit') { await api.post(`${BASE}/${encodeURIComponent(id)}/migrate/commit`, {}); showToast(t('storage.switched'), 'success'); return reload(); }
      if (what === 'drain') {
        if (!(await confirmDialog({ message: t('storage.confirm_drain'), danger: true }))) return;
        const r = await api.post(`${BASE}/${encodeURIComponent(id)}/migrate/drain`, {});
        showToast(tn('storage.removed_copies', r.drained.deleted), 'success'); return reload();
      }
      if (what === 'abort') { await api.post(`${BASE}/${encodeURIComponent(id)}/migrate/abort`, {}); showToast(t('storage.stopped'), 'success'); return reload(); }
    } catch (err) { showToast(err.message, 'error'); }
  }

  async function openBrowser(p, prefix, cursor = null) {
    const box = body.querySelector('#stBrowse');
    box.innerHTML = `<p style="font-size:13px;color:var(--text-muted)">${esc(t('storage.listing'))}</p>`;
    let page;
    try { page = await api.get(`${BASE}/${encodeURIComponent(p.id)}/objects?prefix=${encodeURIComponent(prefix)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`); }
    catch (err) { box.innerHTML = `<p style="color:var(--danger);font-size:13px">${esc(err.message)}</p>`; return; }
    // The server opens the caller's own folder when asked for one above it, and says where that is.
    prefix = page.prefix;
    const up = prefix.replace(/[^/]+\/$/, '');
    box.innerHTML = `<div style="border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-top:12px">
      <h4 style="margin-bottom:8px">${esc(p.name)}: /${esc(prefix)}</h4>
      ${prefix && prefix !== page.root ? `<button type="button" class="btn btn-secondary btn-sm" data-dir="${esc(up)}">↑ ${esc(t('storage.up'))}</button>` : ''}
      <div class="table-wrap" style="margin-top:6px"><table class="corp-table"><tbody>
        ${page.folders.map((f) => `<tr><td colspan="3"><a href="#" data-dir="${esc(f)}">📁 ${esc(f.slice(prefix.length))}</a></td></tr>`).join('')}
        ${page.objects.map((o) => `<tr><td><label><input type="checkbox" data-key="${esc(o.key)}" ${o.importable ? '' : 'disabled'}> ${esc(o.key.slice(prefix.length))}</label>${o.st_internal ? ' <span style="font-size:11px;color:var(--text-muted)">(ScreenTinker)</span>' : ''}</td><td style="font-size:12px">${esc(fmtSize(o.size))}</td><td style="font-size:11px;color:var(--text-muted)">${o.importable ? '' : esc(t('storage.not_media'))}</td></tr>`).join('')}
        ${!page.folders.length && !page.objects.length ? `<tr><td style="color:var(--text-muted);font-size:13px">${esc(t('storage.empty'))}</td></tr>` : ''}
      </tbody></table></div>
      ${page.cursor ? `<button type="button" class="btn btn-secondary btn-sm" data-next="1">${esc(t('storage.next_page'))}</button>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px">
        <select id="sbMode" class="input" style="width:auto">
          <option value="reference">${esc(t('storage.import_reference'))}</option>
          <option value="copy">${esc(t('storage.import_copy'))}</option>
        </select>
        <button type="button" class="btn btn-primary btn-sm" id="sbImport">${esc(t('storage.import_selected'))}</button>
        <button type="button" class="btn btn-secondary btn-sm" id="sbClose">${esc(t('common.close'))}</button>
      </div></div>`;
    box.querySelectorAll('[data-dir]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); openBrowser(p, a.dataset.dir); }));
    const next = box.querySelector('[data-next]');
    if (next) next.addEventListener('click', () => openBrowser(p, prefix, page.cursor));
    box.querySelector('#sbClose').addEventListener('click', () => { box.innerHTML = ''; });
    box.querySelector('#sbImport').addEventListener('click', async () => {
      const keys = [...box.querySelectorAll('input[data-key]:checked')].map((el) => el.dataset.key);
      if (!keys.length) return showToast(t('storage.select_one'), 'error');
      try {
        const r = await api.post(`${BASE}/${encodeURIComponent(p.id)}/import`, { keys, mode: box.querySelector('#sbMode').value });
        showToast(r.errors.length ? t('storage.imported_refused', { n: r.imported.length, refused: r.errors.length, error: r.errors[0].error }) : t('storage.imported', { n: r.imported.length }), r.errors.length ? 'error' : 'success');
        reload();
      } catch (err) { showToast(err.message, 'error'); }
    });
  }
}

/*
 * Platform → System: the instance level. One profile at most (the server enforces it). When the
 * server's environment sets STORAGE_PROVIDER that wins, and the card says the stored profile is
 * inactive rather than letting anyone edit it believing it applies.
 */
export async function mountInstanceStorage(host) {
  if (!host) return;
  let data;
  const load = async () => {
    try { data = await api.get(`${BASE}/instance`); } catch (err) { host.innerHTML = `<p style="color:var(--text-muted);font-size:13px">${esc(err.message)}</p>`; return false; }
    return true;
  };
  if (!(await load())) return;
  const render = () => {
    const p = data.profile;
    const env = data.env;
    host.innerHTML = `
      <p style="color:var(--text-muted);font-size:12px;margin-bottom:10px">${esc(tn('storage.instance_intro', data.orgs_following))}</p>
      ${env ? `<div style="border:1px solid var(--border);border-radius:var(--radius);padding:10px;margin-bottom:10px;font-size:13px">
        <strong>${esc(t('storage.env_set_by'))}</strong> ${esc(PROVIDERS[env.provider] || env.provider)}${env.bucket ? `, ${esc(env.bucket)}` : ''}${env.endpoint ? ` <span style="color:var(--text-muted)">(${esc(env.endpoint)})</span>` : ''}.
        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${p ? `${esc(t('storage.env_hint_with_profile'))} <strong>${esc(t('storage.env_not_in_effect'))}</strong>. ` : `${esc(t('storage.env_hint'))} `}${esc(t('storage.env_hint_unset'))}</div></div>` : ''}
      ${p ? `<div class="table-wrap"><table class="corp-table"><thead><tr><th>${esc(t('storage.col_name'))}</th><th>${esc(t('storage.col_type'))}</th><th>${esc(t('storage.col_bucket'))}</th><th>${esc(t('storage.col_files'))}</th><th></th></tr></thead><tbody><tr>
          <td>${esc(p.name)}${p.active ? ` <span style="font-size:11px;color:var(--success)">${esc(t('storage.in_effect'))}</span>` : ''}${p.hint ? `<div style="font-size:11px;color:var(--text-muted)">${esc(t('storage.key_hint', { hint: p.hint }))}</div>` : ''}${p.credentials_unreadable ? `<div style="font-size:11px;color:var(--danger, #e05252)">${esc(t('storage.key_unreadable'))}</div>` : ''}</td>
          <td>${esc(PROVIDERS[p.provider] || p.provider)}</td>
          <td>${esc(p.bucket || '')}${p.endpoint ? `<div style="font-size:11px;color:var(--text-muted)">${esc(p.endpoint)}</div>` : ''}</td>
          <td>${esc(String(p.in_use || 0))}</td>
          <td style="white-space:nowrap">
            <button type="button" class="btn btn-secondary btn-sm" data-iact="test">${esc(t('storage.test'))}</button>
            <button type="button" class="btn btn-secondary btn-sm" data-iact="edit">${esc(t('common.edit'))}</button>
            <button type="button" class="btn btn-danger btn-sm" data-iact="delete">${esc(t('common.delete'))}</button>
          </td></tr></tbody></table></div>`
        : `<p style="font-size:13px">${env ? '' : esc(t('storage.no_instance_profile'))}</p>
           <button type="button" class="btn btn-secondary btn-sm" data-iact="add">${esc(t('storage.add_instance'))}</button>`}
      <div data-iform></div>`;
    host.querySelectorAll('[data-iact]').forEach((b) => b.addEventListener('click', async () => {
      const box = host.querySelector('[data-iform]');
      const refresh = async () => { if (await load()) render(); };
      try {
        if (b.dataset.iact === 'add') return openForm(box, null, { canPrivate: true, extraPayload: { scope: 'instance' }, onSaved: refresh });
        if (b.dataset.iact === 'edit') return openForm(box, p, { canPrivate: true, onSaved: refresh });
        if (b.dataset.iact === 'test') return testProfile(p.id);
        if (b.dataset.iact === 'delete') {
          if (!(await confirmDialog({ message: t('storage.confirm_delete_instance', { name: p.name }), danger: true }))) return;
          await api.delete(`${BASE}/${encodeURIComponent(p.id)}`); showToast(t('storage.deleted'), 'success'); return refresh();
        }
      } catch (err) { showToast(err.message, 'error'); }
    }));
  };
  render();
}

async function testProfile(id) {
  try {
    const r = await api.post(`${BASE}/${encodeURIComponent(id)}/test`, {});
    showToast(r.ok ? t('common.connected') : `${r.message} (${r.code})`, r.ok ? 'success' : 'error');
  } catch (err) { showToast(err.message, 'error'); }
}

/**
 * The add/edit form. `scopes` (add only) offers where the new profile belongs; `extraPayload` is
 * merged into the request (the instance card passes { scope: 'instance' }).
 */
function openForm(box, p, { canPrivate = false, scopes = null, extraPayload = null, onSaved } = {}) {
  const provider = p ? p.provider : 's3';
  const v = (k) => esc(p && p[k] != null ? p[k] : '');
  box.innerHTML = `<div style="border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-top:12px">
    <h4 style="margin-bottom:8px">${esc(p ? t('storage.form.edit_title', { name: p.name }) : t('storage.add_profile'))}</h4>
    ${!p && scopes && scopes.length > 1 ? `<div class="form-group"><label>${esc(t('storage.form.belongs_to'))}</label>
      <select id="sfScope" class="input" style="width:auto">${scopes.map((s) => `<option value="${esc(s.value)}">${esc(s.label)}</option>`).join('')}</select></div>` : ''}
    <div class="form-group"><label>${esc(t('storage.col_type'))}</label>
      <select id="sfProvider" class="input" style="width:240px" ${p ? 'disabled' : ''}>
        <option value="s3" ${provider === 's3' ? 'selected' : ''}>${esc(t('storage.form.s3_opt'))}</option>
        <option value="azure" ${provider === 'azure' ? 'selected' : ''}>Azure Blob</option>
      </select></div>
    <div class="form-group"><label>${esc(t('storage.col_name'))}</label><input id="sfName" class="input" value="${esc(p ? p.name : '')}" maxlength="80"></div>
    <div class="form-group"><label data-only="s3">${esc(t('storage.col_bucket'))}</label><label data-only="azure">${esc(t('storage.form.container'))}</label><input id="sfBucket" class="input" value="${v('bucket')}"></div>
    <div class="form-group"><label>${esc(t('storage.form.endpoint'))} <span style="font-size:11px;color:var(--text-muted)" data-only="s3">${esc(t('storage.form.endpoint_s3_hint'))}</span><span style="font-size:11px;color:var(--text-muted)" data-only="azure">${esc(t('storage.form.endpoint_azure_hint'))}</span></label><input id="sfEndpoint" class="input" value="${v('endpoint')}" placeholder="https://minio.example.com:9000"></div>
    <div class="form-group"><label>${esc(t('storage.form.public_endpoint'))} <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.public_endpoint_hint'))}</span></label><input id="sfPublic" class="input" value="${v('public_endpoint')}"></div>
    <div class="form-group" data-only="s3"><label>${esc(t('storage.form.public_base'))} <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.public_base_hint'))}</span></label><input id="sfPublicBase" class="input" value="${v('public_base_url')}"></div>
    <div class="form-group" data-only="s3"><label>${esc(t('storage.form.region'))} <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.region_hint'))}</span></label><input id="sfRegion" class="input" value="${v('region')}" style="width:180px"></div>
    <div class="form-group" data-only="s3"><label>${esc(t('storage.form.addressing'))}</label>
      <select id="sfPathStyle" class="input" style="width:240px">
        <option value="" ${p && p.force_path_style != null ? '' : 'selected'}>${esc(t('storage.form.addr_auto'))}</option>
        <option value="1" ${p && p.force_path_style === true ? 'selected' : ''}>${esc(t('storage.form.addr_path'))}</option>
        <option value="0" ${p && p.force_path_style === false ? 'selected' : ''}>${esc(t('storage.form.addr_virtual'))}</option>
      </select></div>
    <div class="form-group"><label>${esc(t('storage.form.prefix'))} <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.prefix_hint'))}</span></label><input id="sfPrefix" class="input" value="${v('prefix')}"></div>
    <div class="form-group"><label>${esc(t('storage.col_mode'))}</label>
      <select id="sfMode" class="input" style="width:240px">
        <option value="rw" ${!p || p.mode === 'rw' ? 'selected' : ''}>${esc(t('storage.form.mode_rw'))}</option>
        <option value="ro" ${p && p.mode === 'ro' ? 'selected' : ''}>${esc(t('storage.form.mode_ro'))}</option>
      </select></div>
    <div class="form-group"><label>${esc(t('storage.form.priority'))} <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.priority_hint'))}</span></label><input id="sfPriority" class="input" type="number" value="${p ? esc(String(p.read_priority)) : '100'}" style="width:100px"></div>
    <label style="display:block;margin-bottom:6px"><input type="checkbox" id="sfPresign" ${!p || p.presign ? 'checked' : ''}> ${esc(t('storage.form.presign'))}</label>
    ${canPrivate ? `<label style="display:block;margin-bottom:6px"><input type="checkbox" id="sfPrivate" ${p && p.allow_private ? 'checked' : ''}> ${esc(t('storage.form.private'))}</label>` : ''}
    <div data-only="s3">
      <div class="form-group"><label>${esc(t('storage.form.access_key_id'))}</label><input id="sfKeyId" class="input" autocomplete="off" placeholder="${p ? esc(t('storage.form.unchanged')) : ''}"></div>
      <div class="form-group"><label>${esc(t('storage.form.secret_key'))}</label><input id="sfSecret" class="input" type="password" autocomplete="new-password" placeholder="${p ? esc(t('storage.form.unchanged')) : ''}"></div>
    </div>
    <div data-only="azure">
      <div class="form-group"><label>${esc(t('storage.form.conn_string'))} <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.conn_string_hint'))}</span></label><input id="sfConn" class="input" type="password" autocomplete="new-password" placeholder="${p ? esc(t('storage.form.unchanged')) : ''}"></div>
      <div class="form-group"><label>${esc(t('storage.form.account_name'))}</label><input id="sfAccount" class="input" autocomplete="off"></div>
      <div class="form-group"><label>${esc(t('storage.form.account_key'))}</label><input id="sfAccountKey" class="input" type="password" autocomplete="new-password"></div>
      <div class="form-group"><label>${esc(t('storage.form.sas'))} <span style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.sas_hint'))}</span></label><input id="sfSas" class="input" type="password" autocomplete="new-password"></div>
    </div>
    <p style="font-size:11px;color:var(--text-muted)">${esc(t('storage.form.keys_note'))}</p>
    <div style="display:flex;gap:8px"><button type="button" class="btn btn-primary btn-sm" id="sfSave">${esc(p ? t('common.save') : t('storage.form.add'))}</button><button type="button" class="btn btn-secondary btn-sm" id="sfCancel">${esc(t('common.cancel'))}</button></div>
  </div>`;
  const showFor = () => {
    const prov = box.querySelector('#sfProvider').value;
    box.querySelectorAll('[data-only]').forEach((el) => { el.style.display = el.dataset.only === prov ? '' : 'none'; });
  };
  showFor();
  box.querySelector('#sfProvider').addEventListener('change', showFor);
  box.querySelector('#sfCancel').addEventListener('click', () => { box.innerHTML = ''; });
  box.querySelector('#sfSave').addEventListener('click', async () => {
    const val = (sel) => { const el = box.querySelector(sel); return el ? el.value.trim() : ''; };
    const prov = box.querySelector('#sfProvider').value;
    const payload = {
      provider: prov, name: val('#sfName'), bucket: val('#sfBucket'), endpoint: val('#sfEndpoint'), public_endpoint: val('#sfPublic'),
      prefix: val('#sfPrefix'), mode: val('#sfMode'), read_priority: Number(val('#sfPriority') || 0),
      presign: box.querySelector('#sfPresign').checked,
      ...(extraPayload || {}),
    };
    if (!p && scopes && scopes.length) payload.scope = (box.querySelector('#sfScope') || {}).value || scopes[0].value;
    const priv = box.querySelector('#sfPrivate');
    if (priv) payload.allow_private = priv.checked;
    if (prov === 's3') {
      payload.public_base_url = val('#sfPublicBase'); payload.region = val('#sfRegion');
      const ps = val('#sfPathStyle'); payload.force_path_style = ps === '' ? null : ps === '1';
      if (val('#sfKeyId') || val('#sfSecret')) payload.credentials = { accessKeyId: val('#sfKeyId'), secretAccessKey: val('#sfSecret') };
    } else {
      const c = { connectionString: val('#sfConn'), accountName: val('#sfAccount'), accountKey: val('#sfAccountKey'), sasToken: val('#sfSas') };
      if (Object.values(c).some(Boolean)) payload.credentials = c;
    }
    try {
      if (p) await api.put(`${BASE}/${encodeURIComponent(p.id)}`, payload);
      else await api.post(BASE, payload);
      showToast(t('storage.saved'), 'success');
      box.innerHTML = '';
      if (onSaved) onSaved();
    } catch (err) { showToast(err.message, 'error'); }
  });
}

function fmtSize(n) {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}
