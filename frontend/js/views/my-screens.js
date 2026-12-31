/*
 * #1192: the Screens page of a person limited to some screens (docs/scoped-roles.md). It lists those
 * screens and lets them choose which of their own playlists each one plays: the two things
 * /api/my-screens can do. The full Screens page (views/dashboard.js) reads APIs that refuse them.
 */
import { api } from '../api.js';
import { t } from '../i18n.js';
import { showToast } from '../components/toast.js';
import { confirmDialog } from '../components/library/dialog.js';
import { isPageReadonlyNow } from '../lib/hidden-pages.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mayChoose = () => {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    return !!u && u.current_workspace_role !== 'workspace_viewer' && !isPageReadonlyNow('dashboard');
  } catch { return false; }
};
let seq = 0;

function row(s, playlists, choose) {
  const note = s.locked ? t(`my_screens.locked_${s.locked}`) : (s.scheduled ? t('my_screens.scheduled') : '');
  const known = s.playlist && playlists.some((p) => p.id === s.playlist.id);
  const now = s.playlist ? s.playlist.name : t(s.plays_other ? 'my_screens.other' : 'my_screens.nothing');
  const pick = choose && !s.locked && playlists.length
    ? `<select class="input" data-my-screen="${esc(s.id)}" aria-label="${esc(`${s.name}: ${t('my_screens.plays')}`)}" style="max-width:320px;width:100%">
        ${known ? '' : `<option value="" selected disabled>${esc(now)}</option>`}
        ${playlists.map((p) => `<option value="${esc(p.id)}" ${s.playlist && s.playlist.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select>`
    : `<span>${esc(now)}</span>`;
  return `<div data-my-screen-row="${esc(s.id)}" style="display:flex;align-items:center;gap:12px 16px;flex-wrap:wrap;padding:14px;border-bottom:1px solid var(--border)">
    <div style="flex:1 1 200px;min-width:0">
      <div style="font-weight:600;overflow-wrap:anywhere">${esc(s.name)}</div>
      <div style="font-size:12px;color:var(--text-muted)">${esc(t(s.online ? 'dashboard.online' : 'dashboard.offline'))}</div>
    </div>
    <div style="flex:1 1 240px;min-width:0">
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">${esc(t('my_screens.plays'))}</div>
      ${pick}
      ${note ? `<div style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(note)}</div>` : ''}
    </div>
  </div>`;
}

export async function render(container) {
  const mine = ++seq;
  container.innerHTML = `<div class="page-header"><div><h1>${esc(t('nav.displays'))}</h1>
    <div class="subtitle">${esc(t('my_screens.subtitle'))}</div></div></div>
    <div id="myScreens"><p style="color:var(--text-muted)">${esc(t('common.loading'))}</p></div>`;
  let screens, playlists;
  const area = () => (mine === seq ? container.querySelector('#myScreens') : null);
  try {
    [screens, playlists] = await Promise.all([api.get('/my-screens'), api.get('/playlists')]);
    playlists = (Array.isArray(playlists) ? playlists : (playlists.items || [])).map((p) => ({ id: p.id, name: p.name }));
  } catch (e) {
    if (area()) area().innerHTML = `<p style="color:var(--danger)">${esc(e.message || '')}</p>`;
    return;
  }
  const draw = () => {
    const el = area();
    if (!el) return;
    if (!screens.length) { el.innerHTML = `<p style="color:var(--text-muted)">${esc(t('my_screens.empty'))}</p>`; return; }
    const choose = mayChoose();
    // security-ok(dom-html-sink): row() esc()s every value it prints
    el.innerHTML = `${choose && !playlists.length ? `<p style="color:var(--text-muted)">${esc(t('my_screens.no_playlists'))}</p>` : ''}
      <div class="settings-section" style="padding:0">${screens.map((s) => row(s, playlists, choose)).join('')}</div>`;
    el.querySelectorAll('[data-my-screen]').forEach((sel) => sel.addEventListener('change', async () => {
      const s = screens.find((x) => x.id === sel.dataset.myScreen);
      const p = playlists.find((x) => x.id === sel.value);
      if (!s || !p) return;
      if (!await confirmDialog({ message: t('my_screens.confirm', { playlist: p.name, screen: s.name }) })) { draw(); return; }
      sel.disabled = true;
      try {
        const now = await api.put(`/my-screens/${encodeURIComponent(s.id)}/playlist`, { playlist_id: p.id });
        screens = screens.map((x) => (x.id === now.id ? now : x));
        showToast(now.scheduled ? t('my_screens.scheduled') : t('my_screens.saved', { screen: s.name, playlist: p.name }), 'success');
      } catch (e) { showToast(e.message, 'error'); }
      draw();
    }));
  };
  draw();
}

export function cleanup() { seq++; }
