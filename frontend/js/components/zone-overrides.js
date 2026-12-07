/*
 * #1094 ZONE OVERRIDES: a screen or a group plays its own playlist in one zone of the layout, the
 * other zones keep the shared playlist (server lib/zone-overrides.js, docs/layouts-and-campaigns.md).
 *
 * One row per zone: its name and a select. "Shared playlist" (or, on a screen, the group's choice
 * it inherits) clears the override; any playlist sets it. Built with the DOM, never innerHTML: zone,
 * group and playlist names are the workspace's own words.
 */
import { api } from '../api.js';
import { t } from '../i18n.js';
import { showToast } from './toast.js';

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') n.style.cssText = v;
    else if (k === 'text') n.textContent = v;
    else n[k] = v;
  }
  for (const k of kids) if (k) n.appendChild(k);
  return n;
}

/**
 * Fill `container` with the zone rows. kind 'device' | 'group'. zones: [{ id, name }].
 * Hidden when the layout has fewer than two zones (there is nothing to split).
 * @returns {Promise<void>}
 */
export async function mountZoneOverrides(container, { kind, targetId, zones, canEdit = true, onChange = null }) {
  if (!container) return;
  // The page can draw itself twice in a row; only the latest call fills the card, or both would.
  const run = (container.__stZoneRun || 0) + 1;
  container.__stZoneRun = run;
  container.replaceChildren();
  const list = Array.isArray(zones) ? zones.filter((z) => z && z.id) : [];
  if (list.length < 2) { container.hidden = true; return; }
  container.hidden = false;
  let data, playlists;
  try {
    [data, playlists] = await Promise.all([
      kind === 'group' ? api.getGroupZoneOverrides(targetId) : api.getDeviceZoneOverrides(targetId),
      api.getPlaylists(),
    ]);
  } catch (err) {
    if (container.__stZoneRun !== run) return;
    container.appendChild(el('div', { text: err.message, style: 'font-size:12px;color:var(--danger)' }));
    return;
  }
  if (container.__stZoneRun !== run) return;   // a newer call is filling it
  const own = new Map(((data && data.overrides) || []).map((o) => [o.zone_id, o.playlist_id]));
  const inherited = new Map(((data && data.from_groups) || []).map((o) => [o.zone_id, o]));

  container.appendChild(el('div', { text: t('zones.override.title'), style: 'font-size:12px;color:var(--text-muted);margin-bottom:4px' }));
  container.appendChild(el('div', {
    text: t(kind === 'group' ? 'zones.override.hint_group' : 'zones.override.hint_device'),
    style: 'font-size:12px;color:var(--text-secondary);margin-bottom:8px',
  }));

  for (const zone of list) {
    const sel = el('select', { className: 'input', disabled: !canEdit, style: 'background:var(--bg-input);padding:4px 8px;font-size:13px;flex:1;min-width:0' });
    sel.setAttribute('aria-label', t('zones.override.select_label', { zone: zone.name || '' }));
    sel.dataset.zoneId = zone.id;
    const from = inherited.get(zone.id);
    sel.appendChild(new Option(from
      ? t('zones.override.from_group', { group: from.group_name || '', playlist: from.playlist_name || '' })
      : t('zones.override.shared'), ''));
    for (const p of (Array.isArray(playlists) ? playlists : [])) {
      if (!p || p.is_auto_generated) continue;
      sel.appendChild(new Option(p.name, p.id));
    }
    sel.value = own.get(zone.id) || '';
    // A playlist the list no longer offers (deleted, or not shown) still reads as chosen.
    if (own.get(zone.id) && sel.value !== own.get(zone.id)) {
      sel.appendChild(new Option(t('zones.override.unknown_playlist'), own.get(zone.id)));
      sel.value = own.get(zone.id);
    }
    let before = sel.value;
    sel.addEventListener('change', async () => {
      const value = sel.value;
      try {
        if (value) {
          await (kind === 'group' ? api.setGroupZoneOverride(targetId, zone.id, value) : api.setDeviceZoneOverride(targetId, zone.id, value));
          showToast(t('zones.override.saved'), 'success');
        } else {
          await (kind === 'group' ? api.clearGroupZoneOverride(targetId, zone.id) : api.clearDeviceZoneOverride(targetId, zone.id));
          showToast(t('zones.override.cleared'), 'success');
        }
        before = value;
        if (onChange) onChange();
      } catch (err) {
        sel.value = before;
        showToast(err.message, 'error');
      }
    });
    container.appendChild(el('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:6px' },
      el('span', { text: zone.name || zone.id, style: 'font-size:13px;width:120px;flex-shrink:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }),
      sel));
  }
}

/**
 * A group's zones, in a dialog (the dashboard's group row has no room for one select per zone).
 * Opens on the layout the group already overrides zones of, else its playlist's layout, else the
 * first layout with two or more zones; any multi-zone layout can be picked.
 */
export async function openGroupZonesModal(group) {
  const overlay = el('div', { className: 'modal-overlay' });
  const title = el('h3', { text: t('zones.override.group_title', { name: group.name || '' }) });
  const closeBtn = el('button', { className: 'btn-icon', type: 'button', text: '×' });
  closeBtn.setAttribute('aria-label', t('common.close'));
  const layoutSel = el('select', { className: 'input', style: 'background:var(--bg-input);padding:4px 8px;font-size:13px;width:100%' });
  layoutSel.setAttribute('aria-label', t('zones.override.group_layout'));
  const host = el('div', { style: 'margin-top:12px' });
  overlay.appendChild(el('div', { className: 'modal' },
    el('div', { className: 'modal-header' }, title, closeBtn),
    el('div', { className: 'modal-body' },
      el('div', { text: t('zones.override.group_layout'), style: 'font-size:12px;color:var(--text-muted);margin-bottom:4px' }),
      layoutSel, host)));
  document.body.appendChild(overlay);
  const close = () => { try { overlay.remove(); } catch { /* gone */ } };
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  let layouts = [], rows = [], playlists = [];
  try {
    [layouts, rows, playlists] = await Promise.all([
      api.getLayouts(),
      api.getGroupZoneOverrides(group.id).then((d) => (d && d.overrides) || []),
      api.getPlaylists(),
    ]);
  } catch (err) { host.appendChild(el('div', { text: err.message, style: 'font-size:12px;color:var(--danger)' })); return; }
  const multi = (Array.isArray(layouts) ? layouts : []).filter((l) => Array.isArray(l.zones) && l.zones.length >= 2);
  layoutSel.appendChild(new Option(t('zones.override.group_pick_layout'), ''));
  for (const l of multi) layoutSel.appendChild(new Option(l.name, l.id));
  const pl = (Array.isArray(playlists) ? playlists : []).find((p) => p && p.id === group.playlist_id);
  const start = (rows[0] && rows[0].layout_id) || (pl && (pl.published_layout_id || pl.layout_id)) || (multi[0] && multi[0].id) || '';
  layoutSel.value = multi.some((l) => l.id === start) ? start : '';
  const show = () => {
    const l = multi.find((x) => x.id === layoutSel.value);
    mountZoneOverrides(host, { kind: 'group', targetId: group.id, zones: l ? l.zones : [], canEdit: group.canEdit !== false }).catch(() => {});
  };
  layoutSel.addEventListener('change', show);
  show();
}
