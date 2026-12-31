import { t, tn } from '../i18n.js';
import { api } from '../api.js';
import { showToast } from './toast.js';
import { esc } from '../utils.js';
import { confirmDialog } from './library/dialog.js';
import { dismissable } from './transient-overlay.js';

/*
 * Member groups that hide dashboard pages (server lib/page-access.js, routes/member-groups.js,
 * docs/member-groups.md). A card on the Members page, for workspace admins.
 *
 * Page names and their sidebar sections are read from the sidebar itself (.nav-link[data-view]), so
 * this file keeps no second list of labels. Plugin pages come from the server: every page of every
 * plugin it knows, loaded or not. A group can also keep rules for plugin pages that are not
 * installed now; they are listed as such and kept unless removed.
 *
 * Each core page is Can edit (the default), View only (#1153: the member sees it, the server refuses
 * every write to its API with 403 area_read_only) or Hidden. Hidden wins when a page is in both
 * lists. Plugin pages keep show/hide only: view only does not cover them yet.
 *
 * #1192 scope: "What they can reach" limits the group's members to some content folders (and the
 * folders below them) and playlists (server lib/resource-scope.js, docs/scoped-roles.md). Out-of-scope
 * items answer like ones that do not exist, and every page but Content and Playlists is hidden for them.
 * Workspace admins in the group are not limited; the editor names them.
 *
 * Every server value reaches the page through esc() or textContent.
 */

/* The presets only fill the form; the admin still reviews and saves. */
const CONTENT_EDITOR_PAGES = { dashboard: 'readonly', content: 'edit', playlists: 'edit', slides: 'edit' };
const PRESETS = {
  content_editor: (id) => CONTENT_EDITOR_PAGES[id] || 'hidden',
  viewer: () => 'readonly',
};

/* The state of one core page in a group: 'edit', 'readonly' or 'hidden'. */
function coreState(g, id) {
  if (g && g.hidden_pages.includes(id)) return 'hidden';
  if (g && (g.readonly_pages || []).includes(id)) return 'readonly';
  return 'edit';
}

function navInfo(id) {
  const link = document.querySelector(`.nav-link[data-view="${CSS.escape(id)}"]`);
  // The label is the link's first plain <span>; the ones after it are badges and "New" pills.
  const span = link && [...link.querySelectorAll(':scope > span')].find((el) => !el.className);
  const label = ((span || link || {}).textContent || '').replace(/\s+/g, ' ').trim();
  const group = link && link.closest('.nav-group');
  const groupLabel = group ? ((group.querySelector('.nav-group-label') || {}).textContent || '').trim() : '';
  return { label: label || id, section: groupLabel || t('member_groups.section_other') };
}

async function load() {
  return api.getMemberGroups();
}

export async function renderMemberGroups(el) {
  if (!el) return;
  el.innerHTML = `<div class="settings-section" style="margin-bottom:24px"><p style="color:var(--text-muted)">${esc(t('common.loading'))}</p></div>`;
  let data;
  try { data = await load(); } catch (err) {
    el.textContent = (err && err.message) || t('member_groups.load_failed');
    return;
  }
  const byId = new Map((data.members || []).map((m) => [m.id, m]));
  const rows = (data.groups || []).map((g) => {
    const ro = (g.readonly_pages || []).filter((p) => !(g.hidden_pages || []).includes(p));
    const who = g.everyone ? t('member_groups.everyone') : tn('member_groups.n_members', (g.members || []).filter((id) => byId.has(id)).length);
    return `<tr>
      <td><strong>${esc(g.name)}</strong>${g.description ? `<div style="font-size:12px;color:var(--text-muted)">${esc(g.description)}</div>` : ''}${g.scope && g.scope.mode === 'limited' ? `<div style="font-size:12px;color:var(--text-muted)">${esc(t('member_groups.scope.summary', { folders: tn('member_groups.scope.n_folders', (g.scope.content_folders || []).length), playlists: tn('member_groups.scope.n_playlists', (g.scope.playlists || []).length) }))}${(g.scope.slide_decks || []).length ? `, ${esc(tn('member_groups.scope.n_slide_decks', g.scope.slide_decks.length))}` : ''}${(g.scope.screens || []).length ? `, ${esc(tn('member_groups.scope.n_screens', g.scope.screens.length))}` : ''}</div>` : ''}</td>
      <td>${esc(who)}</td>
      <td>${ro.length ? esc(tn('member_groups.n_hidden', ro.length)) : ''}</td>
      <td>${esc(tn('member_groups.n_hidden', g.hidden_pages.filter((p) => !p.startsWith('plugin:')).length))}${g.hidden_pages.some((p) => p.startsWith('plugin:')) ? `<div style="font-size:12px;color:var(--text-muted)">${esc(tn('member_groups.n_plugin_rules', g.hidden_pages.filter((p) => p.startsWith('plugin:')).length))}</div>` : ''}${g.plugin_pages_default === 'hide' ? `<div style="font-size:12px;color:var(--text-muted)">${esc(t('member_groups.plus_unlisted_plugins'))}</div>` : ''}</td>
      <td style="white-space:nowrap;text-align:end">
        <button type="button" class="btn btn-secondary btn-sm" data-mg-edit="${esc(g.id)}">${esc(t('common.edit'))}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-mg-del="${esc(g.id)}">${esc(t('common.delete'))}</button>
      </td>
    </tr>`;
  }).join('');
  // security-ok(dom-html-sink): every server value is esc()'d, counts go through tn()
  el.innerHTML = `
    <div class="settings-section" style="margin-bottom:24px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <h3 style="margin:0">${esc(t('member_groups.title'))}</h3>
        <button type="button" class="btn btn-secondary btn-sm" id="mgNew">${esc(t('member_groups.new'))}</button>
      </div>
      <p style="font-size:13px;color:var(--text-muted);margin:6px 0 10px">${esc(t('member_groups.intro'))} ${esc(t('member_groups.intro_view_only'))}</p>
      ${rows ? `<div class="table-wrap"><table class="corp-table"><thead><tr>
        <th>${esc(t('member_groups.col.group'))}</th><th>${esc(t('member_groups.col.applies'))}</th><th>${esc(t('member_groups.col.view_only'))}</th><th>${esc(t('member_groups.col.hides'))}</th><th></th>
      </tr></thead><tbody>${rows}</tbody></table></div>` : `<p style="color:var(--text-muted)">${esc(t('member_groups.none'))}</p>`}
    </div>`;
  el.querySelector('#mgNew').addEventListener('click', () => openEditor(data, null, () => renderMemberGroups(el)));
  el.querySelectorAll('[data-mg-edit]').forEach((b) => b.addEventListener('click', () => {
    const g = data.groups.find((x) => x.id === b.getAttribute('data-mg-edit'));
    if (g) openEditor(data, g, () => renderMemberGroups(el));
  }));
  el.querySelectorAll('[data-mg-del]').forEach((b) => b.addEventListener('click', async () => {
    const g = data.groups.find((x) => x.id === b.getAttribute('data-mg-del'));
    if (!g || !(await confirmDialog({ message: t('member_groups.confirm_delete', { name: g.name }), danger: true }))) return;
    try {
      await api.deleteMemberGroup(g.id);
      showToast(t('member_groups.toast.deleted'), 'success');
      renderMemberGroups(el);
    } catch (err) { showToast((err && err.message) || t('member_groups.save_failed'), 'error'); }
  }));
}

/* The state of one plugin page id in a group: 'default', 'show' or 'hide'. */
function pluginState(g, id) {
  if (g && g.hidden_pages.includes(id)) return 'hide';
  if (g && g.plugin_pages_shown.includes(id)) return 'show';
  return 'default';
}

function openEditor(data, group, onSaved) {
  const g = group || { name: '', description: '', everyone: false, hidden_pages: [], readonly_pages: [], plugin_pages_default: 'show', plugin_pages_shown: [], members: [], scope: { mode: 'all', content_folders: [], playlists: [], slide_decks: [], screens: [] } };
  const scope = g.scope || { mode: 'all', content_folders: [], playlists: [], slide_decks: [], screens: [] };
  const opts = data.scope_options || { content_folders: [], playlists: [] };
  const grantedFolders = new Set((scope.content_folders || []).map((f) => f.id));
  const grantedPlaylists = new Set((scope.playlists || []).map((p) => p.id));
  const grantedScreens = new Set((scope.screens || []).map((d) => d.id));
  const grantedDecks = new Set((scope.slide_decks || []).map((d) => d.id));
  // Folders as a tree (each indented under its parent), so "a folder includes the ones below it" reads.
  const kids = new Map();
  for (const f of opts.content_folders || []) {
    const k = f.parent_id || '';
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k).push(f);
  }
  const folderRows = [];
  const seenFolder = new Set();
  (function walk(parent, depth) {
    for (const f of kids.get(parent) || []) {
      if (seenFolder.has(f.id) || depth > 20) continue;
      seenFolder.add(f.id);
      folderRows.push(`<label style="display:flex;gap:6px;align-items:center;font-weight:normal;margin:2px 0 2px ${depth * 18}px">
        <input type="checkbox" data-mg-scope-folder="${esc(f.id)}" ${grantedFolders.has(f.id) ? 'checked' : ''}><span>${esc(f.name)}</span></label>`);
      walk(f.id, depth + 1);
    }
  })('', 0);
  const notLimited = (scope.not_limited || []).map((id) => (data.members || []).find((m) => m.id === id)).filter(Boolean);
  const scopePart = `
    <div style="font-size:12px;color:var(--text-muted)">${esc(t('member_groups.scope.hint'))}</div>
    <label style="display:flex;gap:6px;align-items:center;font-weight:normal;margin-top:6px"><input type="radio" name="mgScope" value="all" ${scope.mode !== 'limited' ? 'checked' : ''}> ${esc(t('member_groups.scope.all'))}</label>
    <label style="display:flex;gap:6px;align-items:center;font-weight:normal"><input type="radio" name="mgScope" value="limited" ${scope.mode === 'limited' ? 'checked' : ''}> ${esc(t('member_groups.scope.limited'))}</label>
    <div id="mgScopeLists" style="margin:6px 0 0 22px">
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">${esc(t('member_groups.scope.limited_hint'))}</div>
      <div style="font-weight:600;font-size:12px;color:var(--text-muted);margin:6px 0 2px">${esc(t('member_groups.scope.folders'))}</div>
      <div style="max-height:180px;overflow:auto">${folderRows.join('') || `<span style="color:var(--text-muted)">${esc(t('member_groups.scope.no_folders'))}</span>`}</div>
      <div style="font-weight:600;font-size:12px;color:var(--text-muted);margin:8px 0 2px">${esc(t('member_groups.scope.playlists'))}</div>
      <div style="max-height:180px;overflow:auto">${(opts.playlists || []).map((p) => `<label style="display:flex;gap:6px;align-items:center;font-weight:normal;margin:2px 0">
        <input type="checkbox" data-mg-scope-playlist="${esc(p.id)}" ${grantedPlaylists.has(p.id) ? 'checked' : ''}><span>${esc(p.name)}</span></label>`).join('') || `<span style="color:var(--text-muted)">${esc(t('member_groups.scope.no_playlists'))}</span>`}</div>
      <div style="font-weight:600;font-size:12px;color:var(--text-muted);margin:8px 0 2px">${esc(t('nav.slides'))}</div>
      <div style="max-height:180px;overflow:auto">${(opts.slide_decks || []).map((d) => `<label style="display:flex;gap:6px;align-items:center;font-weight:normal;margin:2px 0">
        <input type="checkbox" data-mg-scope-deck="${esc(d.id)}" ${grantedDecks.has(d.id) ? 'checked' : ''}><span>${esc(d.name)}</span></label>`).join('') || `<span style="color:var(--text-muted)">${esc(t('member_groups.scope.no_slide_decks'))}</span>`}</div>
      <div style="font-weight:600;font-size:12px;color:var(--text-muted);margin:8px 0 2px">${esc(t('nav.displays'))}</div>
      <div style="font-size:12px;color:var(--text-muted);margin:0 0 2px">${esc(t('member_groups.scope.screens_hint'))}</div>
      <div style="max-height:180px;overflow:auto">${(opts.screens || []).map((d) => `<label style="display:flex;gap:6px;align-items:center;font-weight:normal;margin:2px 0">
        <input type="checkbox" data-mg-scope-screen="${esc(d.id)}" ${grantedScreens.has(d.id) ? 'checked' : ''}><span>${esc(d.name)}</span></label>`).join('') || `<span style="color:var(--text-muted)">${esc(t('member_groups.scope.no_screens'))}</span>`}</div>
      <div style="font-size:12px;color:var(--text-muted);margin-top:6px">${esc(t('member_groups.scope.review_note'))}</div>
      ${notLimited.length ? `<div style="font-size:12px;color:var(--text-muted);margin-top:6px">${esc(t('member_groups.scope.not_limited', { names: notLimited.map((m) => m.name || m.email).join(', ') }))}</div>` : ''}
    </div>`;
  const locked = new Set(data.locked_for_admins || []);
  // Core pages, by sidebar section, in sidebar order.
  const sections = new Map();
  for (const p of data.core_pages || []) {
    const info = navInfo(p.id);
    if (!sections.has(info.section)) sections.set(info.section, []);
    sections.get(info.section).push({ ...p, label: info.label });
  }
  const corePart = [...sections.entries()].map(([section, pages]) => `
    <div style="margin:8px 0 4px;font-weight:600;font-size:12px;color:var(--text-muted)">${esc(section)}</div>
    ${pages.map((p) => `<div style="display:flex;gap:8px;align-items:center;margin:2px 0">
      <span style="flex:1">${esc(p.label)}${locked.has(p.id) ? ` <span style="font-size:11px;color:var(--text-muted)">${esc(t('member_groups.locked_full_hint'))}</span>` : ''}${p.id === 'settings' ? `<span style="display:block;font-size:11px;color:var(--text-muted)">${esc(t('member_groups.settings_account_hint'))}</span>` : ''}</span>
      <select class="input" data-mg-core="${esc(p.id)}" aria-label="${esc(p.label)}" style="background:var(--bg-input);max-width:170px;padding:2px 6px">
        ${['edit', 'readonly', 'hidden'].map((s) => `<option value="${s}" ${coreState(g, p.id) === s ? 'selected' : ''}>${esc(t('member_groups.access.' + s))}</option>`).join('')}
      </select>
    </div>`).join('')}`).join('');

  // Plugin pages: each known page, a whole-plugin row per plugin, then rules for pages not installed now.
  const known = data.plugin_pages || [];
  const plugins = new Map();
  for (const p of known) {
    if (!plugins.has(p.plugin_id)) plugins.set(p.plugin_id, { name: p.plugin_name, pages: [] });
    plugins.get(p.plugin_id).pages.push(p);
  }
  const knownIds = new Set(known.map((p) => p.id));
  for (const id of plugins.keys()) knownIds.add(`plugin:${id}/*`);
  const orphan = [...new Set([...g.hidden_pages, ...g.plugin_pages_shown])].filter((id) => id.startsWith('plugin:') && !knownIds.has(id));
  const stateSelect = (id) => `<select class="input" data-mg-plugin="${esc(id)}" style="background:var(--bg-input);max-width:170px;padding:2px 6px">
      ${['default', 'show', 'hide'].map((s) => `<option value="${s}" ${pluginState(g, id) === s ? 'selected' : ''}>${esc(t('member_groups.plugin_state.' + s))}</option>`).join('')}
    </select>`;
  const pluginPart = `
    <div style="font-size:12px;color:var(--text-muted)">${esc(t('member_groups.readonly_plugin_note'))}</div>
    <div class="form-group" style="margin-top:10px">
      <label for="mgPluginDefault">${esc(t('member_groups.plugin_default'))}</label>
      <select id="mgPluginDefault" class="input" style="background:var(--bg-input);max-width:260px">
        <option value="show" ${g.plugin_pages_default !== 'hide' ? 'selected' : ''}>${esc(t('member_groups.plugin_default.show'))}</option>
        <option value="hide" ${g.plugin_pages_default === 'hide' ? 'selected' : ''}>${esc(t('member_groups.plugin_default.hide'))}</option>
      </select>
      <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(t('member_groups.plugin_default_hint'))}</div>
    </div>
    ${[...plugins.entries()].map(([pid, p]) => `
      <div style="margin:8px 0 4px;font-weight:600;font-size:12px;color:var(--text-muted)">${esc(p.name)}</div>
      <div style="display:flex;gap:8px;align-items:center;margin:2px 0"><span style="flex:1">${esc(t('member_groups.plugin_all', { name: p.name }))}</span>${stateSelect(`plugin:${pid}/*`)}</div>
      ${p.pages.map((pg) => `<div style="display:flex;gap:8px;align-items:center;margin:2px 0">
        <span style="flex:1">${esc(pg.title)}${pg.active ? '' : ` <span style="font-size:11px;color:var(--text-muted)">(${esc(t('member_groups.plugin_inactive'))})</span>`}</span>${stateSelect(pg.id)}
      </div>`).join('')}`).join('')}
    ${orphan.length ? `<div style="margin:8px 0 4px;font-weight:600;font-size:12px;color:var(--text-muted)">${esc(t('member_groups.not_installed'))}</div>
      ${orphan.map((id) => `<div style="display:flex;gap:8px;align-items:center;margin:2px 0"><code style="flex:1">${esc(id)}</code>${stateSelect(id)}</div>`).join('')}` : ''}
    <div class="form-group" style="margin-top:8px">
      <label for="mgPluginAdd">${esc(t('member_groups.plugin_add'))}</label>
      <div style="display:flex;gap:6px"><input id="mgPluginAdd" class="input" style="background:var(--bg-input)" placeholder="plugin:my-plugin/page or plugin:my-plugin/*" autocomplete="off" spellcheck="false">
      <button type="button" class="btn btn-secondary btn-sm" id="mgPluginAddBtn">${esc(t('member_groups.plugin_add_button'))}</button></div>
      <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(t('member_groups.plugin_add_hint'))}</div>
    </div>`;

  const memberPart = (data.members || []).map((m) => `<label style="display:flex;gap:6px;align-items:center;font-weight:normal;margin:2px 0">
      <input type="checkbox" data-mg-member="${esc(m.id)}" ${(g.members || []).includes(m.id) ? 'checked' : ''}>
      <span>${esc(m.name || m.email)}</span>${m.name ? ` <span style="font-size:12px;color:var(--text-muted)">${esc(m.email)}</span>` : ''}
    </label>`).join('');

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  // security-ok(dom-html-sink): every server value above and below is esc()'d
  overlay.innerHTML = `
    <div class="modal" style="max-width:620px">
      <div class="modal-header">
        <h3>${esc(group ? t('member_groups.edit_title', { name: g.name }) : t('member_groups.new_title'))}</h3>
        <button class="btn-icon" type="button" data-mg-close aria-label="${esc(t('common.close'))}">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="modal-body" style="max-height:70vh;overflow:auto">
        <div class="form-group"><label for="mgName">${esc(t('member_groups.name'))}</label>
          <input id="mgName" class="input" maxlength="80" style="background:var(--bg-input)" value="${esc(g.name)}"></div>
        <div class="form-group"><label for="mgDesc">${esc(t('member_groups.description'))}</label>
          <input id="mgDesc" class="input" maxlength="300" style="background:var(--bg-input)" value="${esc(g.description || '')}"></div>
        <div class="form-group"><label>${esc(t('member_groups.applies'))}</label>
          <label style="display:flex;gap:6px;align-items:center;font-weight:normal"><input type="radio" name="mgWho" value="everyone" ${g.everyone ? 'checked' : ''}> ${esc(t('member_groups.applies_everyone'))}</label>
          <label style="display:flex;gap:6px;align-items:center;font-weight:normal"><input type="radio" name="mgWho" value="members" ${g.everyone ? '' : 'checked'}> ${esc(t('member_groups.applies_members'))}</label>
          <div id="mgMembers" style="margin:6px 0 0 22px;max-height:160px;overflow:auto">${memberPart || `<span style="color:var(--text-muted)">${esc(t('member_groups.no_members'))}</span>`}</div>
        </div>
        <div class="form-group"><label>${esc(t('member_groups.scope.title'))}</label>${scopePart}</div>
        <div class="form-group"><label>${esc(t('member_groups.page_access'))}</label>
          <div style="font-size:12px;color:var(--text-muted)">${esc(t('member_groups.page_access_hint'))}</div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0">
            <span style="font-size:12px;color:var(--text-muted)">${esc(t('member_groups.presets'))}</span>
            <button type="button" class="btn btn-secondary btn-sm" data-mg-preset="content_editor" title="${esc(t('member_groups.preset.content_editor_hint'))}">${esc(t('member_groups.preset.content_editor'))}</button>
            <button type="button" class="btn btn-secondary btn-sm" data-mg-preset="viewer" title="${esc(t('member_groups.preset.viewer_hint'))}">${esc(t('member_groups.preset.viewer'))}</button>
          </div>
          ${corePart}
        </div>
        <div class="form-group"><label>${esc(t('member_groups.plugin_pages'))}</label>${pluginPart}</div>
      </div>
      <div class="modal-footer" style="display:flex;justify-content:flex-end;gap:8px">
        <button type="button" class="btn btn-secondary" data-mg-close>${esc(t('common.cancel'))}</button>
        <button type="button" class="btn btn-primary" id="mgSave">${esc(t('common.save'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch { /* gone */ } };
  dismissable(overlay, close);
  overlay.querySelectorAll('[data-mg-close]').forEach((b) => b.addEventListener('click', close));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  const membersBox = overlay.querySelector('#mgMembers');
  const syncWho = () => { membersBox.style.opacity = overlay.querySelector('input[name="mgWho"]:checked').value === 'everyone' ? '0.5' : '1'; };
  overlay.querySelectorAll('input[name="mgWho"]').forEach((r) => r.addEventListener('change', syncWho));
  syncWho();
  const scopeLists = overlay.querySelector('#mgScopeLists');
  const syncScope = () => { scopeLists.style.display = overlay.querySelector('input[name="mgScope"]:checked').value === 'limited' ? '' : 'none'; };
  overlay.querySelectorAll('input[name="mgScope"]').forEach((r) => r.addEventListener('change', syncScope));
  syncScope();

  // Presets fill the choices only. The content editor sees four pages, so plugin pages go too.
  overlay.querySelectorAll('[data-mg-preset]').forEach((b) => b.addEventListener('click', () => {
    const name = b.getAttribute('data-mg-preset');
    const pick = PRESETS[name];
    if (!pick) return;
    overlay.querySelectorAll('[data-mg-core]').forEach((sel) => { sel.value = pick(sel.getAttribute('data-mg-core')); });
    if (name === 'content_editor') {
      overlay.querySelector('#mgPluginDefault').value = 'hide';
      overlay.querySelectorAll('[data-mg-plugin]').forEach((sel) => { sel.value = 'default'; });
    }
    showToast(t('member_groups.preset_applied'), 'info');
  }));

  // A rule for a plugin page that is not installed (yet): checked by shape here, and again on the server.
  const extra = new Map();
  overlay.querySelector('#mgPluginAddBtn').addEventListener('click', () => {
    const input = overlay.querySelector('#mgPluginAdd');
    const id = input.value.trim();
    if (!/^plugin:[a-z][a-z0-9-]{1,63}\/(\*|[a-z][a-z0-9-]{0,63})$/.test(id)) { showToast(t('member_groups.plugin_add_bad'), 'error'); return; }
    extra.set(id, 'hide');
    input.value = '';
    showToast(t('member_groups.plugin_added', { id }), 'success');
  });

  const save = overlay.querySelector('#mgSave');
  save.addEventListener('click', async () => {
    const hidden = [];
    const readonly = [];
    for (const sel of overlay.querySelectorAll('[data-mg-core]')) {
      if (sel.value === 'hidden') hidden.push(sel.getAttribute('data-mg-core'));
      else if (sel.value === 'readonly') readonly.push(sel.getAttribute('data-mg-core'));
    }
    const shown = [];
    for (const sel of overlay.querySelectorAll('[data-mg-plugin]')) {
      const id = sel.getAttribute('data-mg-plugin');
      if (sel.value === 'hide') hidden.push(id);
      else if (sel.value === 'show') shown.push(id);
    }
    for (const [id] of extra) if (!hidden.includes(id) && !shown.includes(id)) hidden.push(id);
    const body = {
      name: overlay.querySelector('#mgName').value.trim(),
      description: overlay.querySelector('#mgDesc').value.trim(),
      everyone: overlay.querySelector('input[name="mgWho"]:checked').value === 'everyone',
      hidden_pages: hidden,
      readonly_pages: readonly,
      plugin_pages_default: overlay.querySelector('#mgPluginDefault').value,
      plugin_pages_shown: shown,
      member_ids: [...overlay.querySelectorAll('[data-mg-member]:checked')].map((c) => c.getAttribute('data-mg-member')),
    };
    const limited = overlay.querySelector('input[name="mgScope"]:checked').value === 'limited';
    body.scope = limited
      ? {
        mode: 'limited',
        content_folders: [...overlay.querySelectorAll('[data-mg-scope-folder]:checked')].map((c) => c.getAttribute('data-mg-scope-folder')),
        playlists: [...overlay.querySelectorAll('[data-mg-scope-playlist]:checked')].map((c) => c.getAttribute('data-mg-scope-playlist')),
        slide_decks: [...overlay.querySelectorAll('[data-mg-scope-deck]:checked')].map((c) => c.getAttribute('data-mg-scope-deck')),
        screens: [...overlay.querySelectorAll('[data-mg-scope-screen]:checked')].map((c) => c.getAttribute('data-mg-scope-screen')),
      }
      : { mode: 'all' };
    if (!body.name) { showToast(t('member_groups.need_name'), 'error'); return; }
    save.disabled = true;
    try {
      if (group) await api.updateMemberGroup(group.id, body);
      else await api.createMemberGroup(body);
      showToast(t('member_groups.toast.saved'), 'success');
      close();
      onSaved();
    } catch (err) {
      showToast((err && err.message) || t('member_groups.save_failed'), 'error');
      save.disabled = false;
    }
  });
}
