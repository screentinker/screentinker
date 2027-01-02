import { guardUnsaved } from '../components/unsaved.js';
import { api, assertLocalCallAllowed } from '../api.js';
import { on, off, requestScreenshot } from '../socket.js';
import { showToast } from '../components/toast.js';
import { esc, livenessBadge, canWrite, readOnlyNote } from '../utils.js';
import { t, tn } from '../i18n.js';
import * as cui from '../components/corporate-ui.js';
import { snapMove, snapResize } from '../components/snap.js';
import { mountWallLive } from '../components/wall-live.js';
import { confirmDialog, promptDialog } from '../components/library/dialog.js';
import { boundsOf, refitPlayerAfterAdd, panelsOutsidePlayer } from '../lib/wall-player-fit.js';
import { wallShape } from '../wall-shape.js';

const API = (url, opts = {}) => {
  // ⚠️ This helper bypasses api.js's routing, so it must ask the same question itself.
  assertLocalCallAllowed(url, opts.method);
  return fetch('/api' + url, {
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}`, ...opts.headers },
  ...opts,
}).then(r => r.json());
};

// Default dimensions for the canvas coordinate space (pixels). Screens added
// fresh start at 320x180 (16:9). The editor canvas itself renders at this
// natural scale so canvas-pixels == display-pixels.
const DEFAULT_SCREEN_W = 320;
const DEFAULT_SCREEN_H = 180;
const CANVAS_MIN_W = 1200;
const CANVAS_MIN_H = 700;
const CANVAS_PADDING = 200; // extra room beyond bounding box, in canvas units

// #236: how far a panel's own image has to be turned to come out upright on the wall — i.e. how
// far the panel itself is hung the other way. Degrees CLOCKWISE, matching the per-device
// orientation setting; the render rule lives in server/lib/wall-geometry.js.
//
// Before this existed the canvas was secretly FRAMEBUFFER space, so a customer with two portrait
// panels side by side had to stack them vertically here and pre-rotate every video. The canvas is
// now what it always looked like: the wall as the audience sees it.
const WALL_ROTATIONS = [0, 90, 180, 270];
// The same commands a group gets (dashboard GROUP_COMMANDS), sent to every panel of the wall.
const WALL_COMMANDS = ['screen_on', 'screen_off', 'launch', 'update', 'reboot', 'shutdown'];
const WALL_DESTRUCTIVE = ['reboot', 'shutdown'];
// Keys, not strings: the labels follow the language the dashboard is in now.
const ROTATION_LABEL_KEYS = { 0: 'wall.rotation_0', 90: 'wall.rotation_90', 180: 'wall.rotation_180', 270: 'wall.rotation_270' };
const rotationLabel = (r) => t(ROTATION_LABEL_KEYS[r] || ROTATION_LABEL_KEYS[0]);
// A panel already configured portrait is already hung sideways; carry that across so the operator
// doesn't have to say the same thing twice (and so the tile lands the right shape first time).
const ORIENTATION_TO_ROTATION = { 'landscape': 0, 'portrait': 90, 'landscape-flipped': 180, 'portrait-flipped': 270 };

// Mirrors rotatedFootprint() in server/lib/wall-geometry.js — kept tiny and local because the
// dashboard has no import path to the server lib.
function footprintFor(renderW, renderH, rotation) {
  return (rotation === 90 || rotation === 270) ? { w: renderH, h: renderW } : { w: renderW, h: renderH };
}

export async function render(container) {
  const hash = window.location.hash;
  if (hash.startsWith('#/wall/')) {
    const id = hash.split('#/wall/')[1];
    return renderWallEditor(container, id);
  }
  return renderList(container);
}

async function renderList(container) {
  container.innerHTML = `
    <div class="page-header">
      <div><h1>${t('wall.title')} <span class="help-tip" data-tip="${t('wall.help_tip')}">?</span></h1><div class="subtitle">${t('wall.subtitle')}</div></div>
      <button class="btn btn-primary" id="newWallBtn" ${canWrite() ? '' : 'hidden'}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        ${t('wall.new_wall')}
      </button>
    </div>
    ${readOnlyNote()}
    <div class="content-grid" id="wallGrid"></div>
  `;

  document.getElementById('newWallBtn').onclick = async () => {
    const name = await promptDialog({ label: t('wall.prompt_name') });
    if (!name) return;
    const wall = await API('/walls', { method: 'POST', body: JSON.stringify({ name }) });
    window.location.hash = `#/wall/${wall.id}`;
  };

  try {
    const walls = await API('/walls');
    const grid = document.getElementById('wallGrid');

    if (!walls.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><h3>${t('wall.empty_title')}</h3><p>${t('wall.empty_desc')}</p></div>`;
      return;
    }

    // The mini grid below is built by Array.from(...).map(...), which the scanner cannot follow.
    // security-ok(dom-html-sink): every interpolation is esc()'d, a Number, a fixed string or t()
    grid.innerHTML = walls.map(w => `
      <div class="content-item" style="cursor:pointer" data-href="#/wall/${esc(w.id)}">
        <div class="content-item-preview" style="display:flex;align-items:center;justify-content:center;background:var(--bg-primary)">
          <div style="display:grid;grid-template-columns:repeat(${Number(w.grid_cols)},1fr);gap:3px;width:60%;aspect-ratio:${Number(w.grid_cols)}/${Number(w.grid_rows)}">
            ${Array.from({ length: w.grid_cols * w.grid_rows }, (_, i) => {
              const row = Math.floor(i / w.grid_cols);
              const col = i % w.grid_cols;
              const dev = w.devices?.find(d => d.grid_col === col && d.grid_row === row);
              return `<div style="background:${dev ? 'rgba(59,130,246,0.3)' : 'var(--bg-card)'};border:1px solid ${dev ? 'var(--accent)' : 'var(--border)'};border-radius:2px;display:flex;align-items:center;justify-content:center;font-size:8px;color:var(--text-muted);aspect-ratio:16/9">${esc(dev?.device_name?.slice(0, 6) || '')}</div>`;
            }).join('')}
          </div>
        </div>
        <div class="content-item-body">
          <div class="content-item-name">${esc(w.name)}</div>
          <div class="content-item-size">${tn('wall.grid_summary', w.devices?.length || 0, { cols: Number(w.grid_cols), rows: Number(w.grid_rows) })}</div>
        </div>
      </div>
    `).join('');
    grid.querySelectorAll('[data-href]').forEach((el) => el.addEventListener('click', () => { window.location.hash = el.dataset.href; }));
  } catch (err) { showToast(err.message, 'error'); }
}

// ============================================================
// Free-form canvas wall editor
// ============================================================
async function renderWallEditor(container, wallId) {
  let wall, devices, playlists, layouts;
  try {
    [wall, devices, playlists, layouts] = await Promise.all([
      API(`/walls/${wallId}`),
      api.getDevices(),
      api.getPlaylists(),
      API('/layouts').catch(() => []),
    ]);
    if (!Array.isArray(layouts)) layouts = [];
    wall.__corp = (await cui.workspaceCoverage({ force: true })).walls[wallId] || null;
  } catch { container.innerHTML = `<div class="empty-state"><h3>${t('wall.not_found')}</h3></div>`; return; }

  // Local state — server-roundtripped on Save. Backfill from grid math when
  // canvas_* columns aren't populated (fresh walls or pre-canvas walls).
  const baseW = DEFAULT_SCREEN_W;
  const baseH = DEFAULT_SCREEN_H;
  const bezelH = wall.bezel_h_mm || 0;
  const bezelV = wall.bezel_v_mm || 0;

  const deviceById = (id) => devices.find(d => d.id === id);
  // #14: a freshly-added screen's canvas size defaults to the device's RENDER resolution
  // (what it actually draws) instead of a fixed 320x180 — so a wall of 1080p panels looks
  // 1080p and a rotated panel that renders 1332x800 lands at 1332x800. Falls back to the
  // 320x180 default when the device hasn't reported a render size yet.
  const renderSizeFor = (id) => {
    const d = deviceById(id);
    if (d && d.render_width > 0 && d.render_height > 0) return { w: d.render_width, h: d.render_height };
    return { w: DEFAULT_SCREEN_W, h: DEFAULT_SCREEN_H };
  };
  // #236: the tile is the panel's footprint ON THE WALL, so a sideways-hung panel is a tall tile.
  const footprintOnWall = (id, rotation) => {
    const r = renderSizeFor(id);
    return footprintFor(r.w, r.h, rotation);
  };
  // A device already set to portrait is already hung sideways — start it there rather than making
  // the operator discover the rotation control after the wall comes out wrong.
  const defaultRotationFor = (id) => ORIENTATION_TO_ROTATION[deviceById(id)?.orientation] || 0;
  // When the panel's physical resolution differs from what it renders (rotated mount:
  // the box reports 800x1332 but draws 1332x800), the tile size can look "wrong". Return a
  // short note making explicit that the tile is sized to the RENDER surface, not the panel.
  const renderNoteFor = (id) => {
    const d = deviceById(id);
    if (!d || !d.render_width || !d.render_height) return '';
    const sw = d.screen_width, sh = d.screen_height;
    if (sw && sh && (sw !== d.render_width || sh !== d.render_height)) {
      return t('wall.render_note', { render: esc(`${d.render_width}×${d.render_height}`), panel: esc(`${sw}×${sh}`) });
    }
    return '';
  };

  let screens = (wall.devices || []).map(d => ({
    device_id: d.device_id,
    device_name: d.device_name,
    device_status: d.device_status,
    grid_col: d.grid_col,
    grid_row: d.grid_row,
    rotation: d.rotation || 0,
    sync_trim_ms: d.sync_trim_ms || 0,
    x: d.canvas_x ?? (d.grid_col * (baseW + bezelH)),
    y: d.canvas_y ?? (d.grid_row * (baseH + bezelV)),
    // Backfill sizes as the panel's footprint at its saved rotation. Every wall in the field is
    // rotation 0, where this is exactly the old expression — so nothing existing moves.
    w: d.canvas_width ?? footprintOnWall(d.device_id, d.rotation || 0).w,
    h: d.canvas_height ?? footprintOnWall(d.device_id, d.rotation || 0).h,
  }));

  // Default player covers the bounding box of all screens; if there are no
  // screens yet, player stays at 0,0 with default screen size.
  let player;
  if (wall.player_x !== null && wall.player_x !== undefined) {
    player = { x: wall.player_x, y: wall.player_y, w: wall.player_width, h: wall.player_height };
  } else if (screens.length > 0) {
    const b = boundsOf(screens);
    player = { x: b.x, y: b.y, w: b.w, h: b.h };
  } else {
    player = { x: 0, y: 0, w: baseW, h: baseH };
  }

  let dirty = false;
  function markDirty() {
    dirty = true;
    const btn = document.getElementById('saveLayoutBtn');
    if (btn) { btn.disabled = false; btn.classList.add('btn-primary'); }
  }

  // Selection state for the fine-position panel + arrow-key nudge. One rect
  // at a time: either a screen (by device_id) or the player.
  // null when nothing is selected.
  let selected = null;
  function getSelectedRect() {
    if (!selected) return null;
    if (selected.type === 'player') return player;
    return screens.find(s => s.device_id === selected.device_id) || null;
  }
  function selectScreen(deviceId) {
    selected = { type: 'screen', device_id: deviceId };
    applySelectionClasses();
    renderSelectionPanel();
  }
  function selectPlayer() {
    selected = { type: 'player' };
    applySelectionClasses();
    renderSelectionPanel();
  }
  function applySelectionClasses() {
    canvas.querySelectorAll('.selected').forEach(e => e.classList.remove('selected'));
    if (!selected) return;
    if (selected.type === 'player') canvas.querySelector('.wall-player')?.classList.add('selected');
    else {
      const el = canvas.querySelector(`.wall-screen[data-device-id="${CSS.escape(selected.device_id)}"]`);
      if (el) el.classList.add('selected');
    }
  }

  function getUnassigned() {
    const inThisWall = new Set(screens.map(s => s.device_id));
    return devices.filter(d => !d.wall_id && !inThisWall.has(d.id));
  }

  container.innerHTML = `
    <a href="#/walls" class="back-link" style="display:inline-flex;align-items:center;gap:6px;color:var(--text-secondary);margin-bottom:12px;font-size:13px">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
      ${t('wall.back')}
    </a>
    <div class="page-header" style="margin-bottom:12px">
      <h1 style="display:flex;align-items:center;gap:10px">
        <span id="wallTitleText">${esc(wall.name)}</span>
        <button class="btn btn-sm" id="renameWallBtn" ${canWrite() ? '' : 'hidden'} title="${t('wall.rename')}" style="padding:2px 8px;font-size:12px">✎</button>
      </h1>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <!-- A command to every panel, like a screen's own controls (POST /walls/:id/command). -->
        <select class="input" id="wallCommand" ${canWrite() ? '' : 'hidden'} style="width:170px;padding:4px 8px;font-size:12px;background:var(--bg-input)">
          <option value="">${t('wall.cmd_placeholder')}</option>
          ${WALL_COMMANDS.map(c => `<option value="${c}" ${WALL_DESTRUCTIVE.includes(c) ? 'style="color:var(--danger)"' : ''}>${t('dashboard.cmd.' + (c === 'launch' ? 'restart_app' : c === 'update' ? 'check_update' : c))}</option>`).join('')}
        </select>
        <button class="btn btn-sm" id="centerViewBtn" title="${esc(t('wall.center_tip'))}">${t('wall.center')}</button>
        <button class="btn btn-sm" id="autoArrangeBtn" ${canWrite() ? '' : 'hidden'} title="${esc(t('wall.auto_arrange_tip'))}">${t('wall.auto_arrange')}</button>
        <button class="btn btn-sm" id="fitPlayerBtn" ${canWrite() ? '' : 'hidden'} title="${esc(t('wall.fit_player_tip'))}">${t('wall.fit_player')}</button>
        <button class="btn btn-sm" id="saveLayoutBtn" ${canWrite() ? '' : 'hidden'} disabled>${t('wall.save_layout')}</button>
        <button class="btn btn-danger btn-sm" id="deleteWallBtn" ${canWrite() ? '' : 'hidden'}>${t('wall.delete_wall')}</button>
      </div>
    </div>

    <!-- The wall as the audience sees it, like a screen's Now Playing: every panel's screenshot where
         the panel hangs (components/wall-live.js). -->
    <div class="info-card" id="wallLiveCard" style="padding:12px;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap">
        <strong style="font-size:14px">${t('wall.live')}</strong>
        <span style="font-size:12px;color:var(--text-muted)">${t('wall.live_help')}</span>
        <label style="margin-inline-start:auto;font-size:12px;display:flex;align-items:center;gap:6px"><input type="checkbox" id="wallLiveAuto" checked> ${t('wall.live_auto')}</label>
        <button class="btn btn-sm" id="wallLiveRefresh">${t('wall.live_refresh')}</button>
      </div>
      <div id="wallLive" style="max-width:1200px"></div>
    </div>

    <div class="editor-split" style="display:flex;gap:16px;align-items:flex-start">
      <div style="flex:1;min-width:0">
        <div id="canvasViewport" class="wall-viewport" style="border:1px solid var(--border);border-radius:var(--radius-lg);height:75vh;min-height:560px">
          <div id="wallCanvas" class="wall-canvas"></div>
          <div class="wall-zoom-readout" id="zoomReadout">100%</div>
        </div>
        <div style="display:flex;gap:12px;margin-top:12px;align-items:center;flex-wrap:wrap">
          <div class="form-group" style="margin:0"><label style="font-size:11px;color:var(--text-muted)">${t('wall.columns')}</label><input type="number" id="gridCols" class="input" value="${wall.grid_cols}" min="1" max="20" style="width:70px"></div>
          <div class="form-group" style="margin:0"><label style="font-size:11px;color:var(--text-muted)">${t('wall.rows')}</label><input type="number" id="gridRows" class="input" value="${wall.grid_rows}" min="1" max="20" style="width:70px"></div>
          <div class="form-group" style="margin:0"><label style="font-size:11px;color:var(--text-muted)">${t('wall.h_bezel')}</label><input type="number" id="bezelH" class="input" value="${Math.round(wall.bezel_h_mm)}" min="0" step="1" style="width:80px"></div>
          <div class="form-group" style="margin:0"><label style="font-size:11px;color:var(--text-muted)">${t('wall.v_bezel')}</label><input type="number" id="bezelV" class="input" value="${Math.round(wall.bezel_v_mm)}" min="0" step="1" style="width:80px"></div>
          <span style="font-size:11px;color:var(--text-muted);max-width:340px">${t('wall.grid_help')}</span>
        </div>
        <div style="margin-top:16px">
          <h3 style="font-size:14px;margin:0 0 8px">${t('wall.playlist')}</h3>
          <select id="wallPlaylist" class="input" style="width:300px;max-width:100%;background:var(--bg-input)">
            <option value="">${t('wall.no_playlist')}</option>
            ${(playlists || []).map(p => `<option value="${esc(p.id)}" ${p.id === wall.playlist_id ? 'selected' : ''}>${esc(p.name)}${p.status === 'draft' ? ' (draft)' : ''}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" id="setPlaylistBtn" ${canWrite() ? '' : 'hidden'} style="margin-inline-start:8px">${t('wall.set_playlist')}</button>
        </div>

        <!-- A wall played as one TV (server/lib/slide-wall.js). -->
        <div style="margin-top:16px" id="wallOneTvSection">
          <h3 style="font-size:14px;margin:0 0 4px">${t('wall.one_tv')}</h3>
          <p style="font-size:12px;color:var(--text-muted);margin:0 0 8px;max-width:640px">${t('wall.one_tv_help')}</p>
          <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
            <label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" id="wallOneTv" ${wall.slide_sync ? 'checked' : ''} ${canWrite() ? '' : 'disabled'}> ${t('wall.one_tv_on')}</label>
            <button class="btn btn-sm" id="wallDeckBtn" ${canWrite() ? '' : 'hidden'}>${t('wall.one_tv_deck')}</button>
          </div>
          <div id="wallOneTvWarn" style="margin-top:8px"></div>
        </div>

        <!-- Wall layouts: zones on the wall itself (server/lib/wall-layout.js), each on the shared
             clock, so content can go anywhere on the wall and screens can take turns. -->
        <div style="margin-top:16px" id="wallZonesSection">
          <h3 style="font-size:14px;margin:0 0 4px">${t('wall.zones')}</h3>
          <p style="font-size:12px;color:var(--text-muted);margin:0 0 8px;max-width:640px">${t('wall.zones_help')}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <select id="wallLayout" class="input" style="width:300px;background:var(--bg-input)">
              <option value="">${t('wall.no_layout')}</option>
              ${layouts.filter(l => (l.zones || []).length > 1 || l.id === wall.layout_id).map(l => `<option value="${esc(l.id)}" ${l.id === wall.layout_id ? 'selected' : ''}>${esc(l.name)}${l.is_template ? ' (' + esc(t('wall.layout_template')) + ')' : ''}</option>`).join('')}
            </select>
            <button class="btn btn-primary btn-sm" id="setWallLayoutBtn" ${canWrite() ? '' : 'hidden'}>${t('wall.set_layout')}</button>
            <button class="btn btn-sm" id="newWallLayoutBtn" ${canWrite() ? '' : 'hidden'} title="${esc(t('wall.layout_per_screen_tip'))}">${t('wall.layout_per_screen')}</button>
            <a class="btn btn-sm" id="editWallLayoutLink" style="display:${wall.layout_id ? '' : 'none'}" href="#/layout/${esc(wall.layout_id || '')}?wall=${esc(wallId)}">${t('wall.edit_zones')}</a>
          </div>
          <div id="wallZoneWarn" style="margin-top:8px"></div>
          <div id="wallZoneItems" style="margin-top:8px"></div>
        </div>

        <!-- #235: a wall used to swallow its members whole — joining one removed the device's card
             from Displays, so an operator could not see that one panel of a four-panel wall had
             dropped off, and the only way to check a single screen was to pull it out of the wall
             (which re-syncs the live wall) and put it back. Panel state and a way through to the
             device live here now. -->
        <div style="margin-top:20px">
          <h3 style="font-size:14px;margin:0 0 8px;display:flex;align-items:center;gap:10px">
            ${t('wall.panels')}
            <span id="wallPanelSummary" style="font-size:12px;font-weight:400;color:var(--text-muted)"></span>
          </h3>
          <div id="wallPanelStatus"></div>
        </div>
      </div>

      <div class="editor-side" style="width:260px;flex-shrink:0">
        <div id="selectionPanel" class="wall-selection-panel" style="margin-bottom:14px"></div>
        <h3 style="font-size:14px;margin-bottom:6px">${t('wall.available_displays')}</h3>
        <p style="color:var(--text-muted);font-size:11px;margin:0 0 8px">${t('wall.available_help')}</p>
        <div id="availableDevices" style="min-height:60px;padding:6px;border:1px dashed var(--border);border-radius:8px"></div>
        <div class="info-card" style="margin-top:14px;padding:10px;font-size:12px;line-height:1.55">
          <strong style="font-size:12px">${t('wall.how_title')}</strong>
          <ul style="margin:6px 0 0 14px;padding:0;color:var(--text-secondary)">
            ${['how_audience', 'how_rect', 'how_player', 'how_overlap', 'how_player_click', 'how_mounted', 'how_drag']
              .map(k => `<li>${t('wall.' + k)}</li>`).join('')}
          </ul>
        </div>
      </div>
    </div>
  `;

  /*
   * Head office (spec §4.4, §7.10): its playlist plays across this wall, and a geometry, member,
   * playlist or delete change could split the wall or push a panel off the canvas — so for anyone
   * but an org admin those are head office's (the server refuses: CORPORATE_MEMBERSHIP). Save layout,
   * Set playlist and Delete carry the lock and explain on click; arranging on the canvas is local
   * until saved, so it stays usable as a preview.
   */
  if (wall.__corp) {
    const c = wall.__corp;
    const banner = document.createElement('div');
    banner.className = 'corp-notice';
    banner.innerHTML = `${cui.chip(c.dark ? t('corp.badge.dark') : t('corp.badge.locked'), c.dark ? 'dark' : 'hq', t('corp.tip.locked'), { lock: true })}
      ${esc(c.dark ? t('corp.wall.dark') : t('corp.wall.plays', { name: c.playlist_name || '' }))}${c.locked ? ' ' + esc(t('corp.wall.locked')) : ''}`;
    container.querySelector('.page-header').after(banner);
    if (c.locked) {
      const ids = ['saveLayoutBtn', 'deleteWallBtn', 'setPlaylistBtn'];
      ids.forEach((id) => { const el = document.getElementById(id); if (el) { el.dataset.corpLocked = 'wall'; el.title = t('corp.wall.locked'); } });
      const guardClick = (e) => {
        const el = e.target.closest && e.target.closest('[data-corp-locked]');
        if (!el) return;
        e.preventDefault(); e.stopImmediatePropagation();
        cui.explainLocked({ text: t('corp.wall.locked_detail', { wall: wall.name, name: c.playlist_name || '' }) });
      };
      // On the ancestors, in the capture phase, so it runs before the buttons' own handlers.
      container.querySelector('.page-header').addEventListener('click', guardClick, true);
      document.getElementById('setPlaylistBtn')?.parentElement.addEventListener('click', guardClick, true);
    }
  }

  const canvas = document.getElementById('wallCanvas');

  function renderAll() {
    canvas.innerHTML = '';
    canvas.appendChild(renderPlayerEl());
    for (const s of screens) canvas.appendChild(renderScreenEl(s));
    renderZoneOverlay();
    updateOverlapsAll();
    renderSidebar();
    renderPanelStatus();
    applySelectionClasses();
    renderSelectionPanel();
    applyTransform();
  }

  // Render the fine-position panel: numeric x/y/w/h inputs for the selected
  // rect plus the arrow-key hint. Two-way bound — typing into inputs moves
  // the rect; dragging the rect updates the inputs in place (without
  // rebuilding the DOM, so focus survives a drag).
  function renderSelectionPanel() {
    const panel = document.getElementById('selectionPanel');
    if (!panel) return;
    const rect = getSelectedRect();
    if (!rect) {
      panel.innerHTML = `
        <div class="info-card" style="padding:10px;font-size:12px">
          <strong style="font-size:12px">${t('wall.fine_position')}</strong>
          <p style="margin:4px 0 0;color:var(--text-muted);font-size:11px">${t('wall.fine_position_help')}</p>
        </div>`;
      return;
    }
    const isPlayer = selected.type === 'player';
    const label = isPlayer ? t('wall.player_rect') : (rect.device_name || t('wall.screen'));
    panel.innerHTML = `
      <div class="info-card" style="padding:10px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <strong style="font-size:12px">${esc(label)}</strong>
          <button class="btn btn-sm" id="deselectBtn" style="padding:2px 8px;font-size:11px">${t('wall.deselect')}</button>
        </div>
        <div class="wall-pos-grid">
          <label>X</label><input type="number" data-field="x" value="${Math.round(rect.x)}" step="1">
          <label>Y</label><input type="number" data-field="y" value="${Math.round(rect.y)}" step="1">
          <label>W</label><input type="number" data-field="w" value="${Math.round(rect.w)}" step="1" min="40">
          <label>H</label><input type="number" data-field="h" value="${Math.round(rect.h)}" step="1" min="24">
        </div>
        ${isPlayer ? '' : `
        <div style="margin-top:10px">
          <label style="font-size:11px;color:var(--text-muted);display:block;margin-bottom:3px">${t('wall.mounted')}</label>
          <select id="screenRotation" class="input" style="width:100%;font-size:12px;background:var(--bg-input)">
            ${WALL_ROTATIONS.map(r => `<option value="${r}" ${(rect.rotation || 0) === r ? 'selected' : ''}>${rotationLabel(r)}</option>`).join('')}
          </select>
          <p style="margin:5px 0 0;font-size:10px;color:var(--text-muted);line-height:1.4">
            ${t('wall.mounted_help')}
          </p>
        </div>
        ${wall.slide_sync ? `<div style="margin-top:10px">
          <label for="screenTrim" style="font-size:11px;color:var(--text-muted);display:block;margin-bottom:3px">${t('wall.trim')}</label>
          <input type="number" id="screenTrim" class="input" value="${Number(rect.sync_trim_ms) || 0}" min="-500" max="500" step="1" style="width:100%;font-size:12px">
          <p style="margin:5px 0 0;font-size:10px;color:var(--text-muted);line-height:1.4">${t('wall.trim_help')}</p>
        </div>` : ''}`}
        <p style="margin:8px 0 0;font-size:10px;color:var(--text-muted);line-height:1.4">
          ${t('wall.nudge_help')}
        </p>
      </div>
    `;
    panel.querySelector('#screenTrim')?.addEventListener('input', (ev) => {
      const r = getSelectedRect();
      const v = Number(ev.target.value);
      if (!r || !Number.isFinite(v)) return;
      r.sync_trim_ms = Math.max(-500, Math.min(500, v));
      markDirty();
    });
    panel.querySelector('#screenRotation')?.addEventListener('change', (ev) => {
      const r = getSelectedRect();
      if (!r) return;
      const next = parseInt(ev.target.value, 10) || 0;
      const prev = r.rotation || 0;
      r.rotation = next;
      // Turning a panel by a quarter turn changes its footprint on the wall. Swap the tile about
      // its own CENTRE so it turns in place — resizing from the corner would shove every
      // neighbouring tile out of alignment and undo the operator's careful placement.
      const wasQuarter = (prev === 90 || prev === 270);
      const isQuarter = (next === 90 || next === 270);
      if (wasQuarter !== isQuarter) {
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        const w = r.h, h = r.w;
        r.w = w; r.h = h; r.x = cx - w / 2; r.y = cy - h / 2;
      }
      markDirty();
      renderAll();
    });
    panel.querySelector('#deselectBtn').addEventListener('click', () => {
      selected = null;
      applySelectionClasses();
      renderSelectionPanel();
    });
    panel.querySelectorAll('input[data-field]').forEach(input => {
      input.addEventListener('input', () => {
        const v = parseFloat(input.value);
        if (!isFinite(v)) return;
        const f = input.dataset.field;
        const r = getSelectedRect();
        if (!r) return;
        if (f === 'w') r.w = Math.max(40, v);
        else if (f === 'h') r.h = Math.max(24, v);
        else r[f] = v; // x/y can be negative
        const el = selectedDomEl();
        if (el) setRectStyle(el, r);
        updateOverlapsAll();

        markDirty();
        // Don't rebuild this panel — keeps the input focused.
      });
    });
  }

  function selectedDomEl() {
    if (!selected) return null;
    if (selected.type === 'player') return canvas.querySelector('.wall-player');
    return canvas.querySelector(`.wall-screen[data-device-id="${CSS.escape(selected.device_id)}"]`);
  }

  // Sync the panel inputs to the rect's current values without rebuilding
  // the DOM (so focus survives a drag-resize). Called from drag onChange.
  function updateSelectionInputsFromRect() {
    if (!selected) return;
    const rect = getSelectedRect();
    if (!rect) return;
    const panel = document.getElementById('selectionPanel');
    if (!panel) return;
    for (const f of ['x','y','w','h']) {
      const input = panel.querySelector(`input[data-field="${f}"]`);
      if (input && document.activeElement !== input) input.value = Math.round(rect[f]);
    }
  }

  // Pan/zoom state. pan is in viewport screen pixels; zoom is unitless.
  // The canvas div is a 0×0 anchor; its CSS transform supplies the mapping
  // from data coords to viewport pixels. All rect children inherit it.
  let pan = { x: 0, y: 0 };
  let zoom = 1;
  // Zoom range. The floor is low enough that Center/fit always fits a wide wall in a laptop
  // viewport: 6x 1080p or 3x 4K across is 11520 px, which needs about 3.5% in a 540 px canvas.
  const MIN_ZOOM = 0.01, MAX_ZOOM = 5;

  function applyTransform() {
    canvas.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    // The resize handles are sized against this, so they stay grabbable when zoomed far out.
    canvas.style.setProperty('--wall-inv-zoom', String(1 / zoom));
    positionZoneOverlay();   // its border and label are sized against the zoom
    const r = document.getElementById('zoomReadout');
    if (r) r.textContent = Math.round(zoom * 100) + '%';
  }

  // Re-center bounds in the viewport with a small zoom-out so there's slack
  // around the content for dragging into. Capped at 1× so we never zoom *in*
  // beyond natural scale on a small layout.
  function centerView() {
    const viewport = document.getElementById('canvasViewport');
    if (!viewport) return;
    const all = screens.length > 0 ? [...screens, player] : [player];
    const b = boundsOf(all);
    const vw = viewport.clientWidth, vh = viewport.clientHeight;
    if (!b.w || !b.h) {
      pan = { x: vw / 2, y: vh / 2 };
      zoom = 1;
    } else {
      const fitX = (vw * 0.75) / b.w;
      const fitY = (vh * 0.75) / b.h;
      zoom = Math.max(MIN_ZOOM, Math.min(1, fitX, fitY));
      pan.x = vw / 2 - (b.x + b.w / 2) * zoom;
      pan.y = vh / 2 - (b.y + b.h / 2) * zoom;
    }
    applyTransform();
  }

  function renderScreenEl(s) {
    const el = document.createElement('div');
    el.className = 'wall-screen';
    el.dataset.deviceId = s.device_id;
    setRectStyle(el, s);
    el.innerHTML = `
      <div class="wall-screen-overlap"></div>
      <div class="wall-screen-label">
        <div class="wall-screen-name" title="${esc(s.device_name)}">${esc(s.device_name)}</div>
        <div class="wall-screen-meta">
          <span class="status-dot ${s.device_status}" style="display:inline-block"></span>
          <span style="font-size:10px;color:var(--text-muted)">${Math.round(s.w)}×${Math.round(s.h)}</span>
          ${(s.rotation || 0) !== 0 ? `<span class="wall-screen-rot" title="${esc(rotationLabel(s.rotation))}" style="font-size:10px;color:var(--accent);margin-inline-start:4px">⟳${s.rotation}°</span>` : ''}
        </div>
        ${renderNoteFor(s.device_id) ? `<div class="wall-screen-rendernote" style="font-size:9px;color:var(--warning,#e0a800);margin-top:2px;line-height:1.2">${esc(renderNoteFor(s.device_id))}</div>` : ''}
      </div>
      <button class="wall-screen-remove" title="${t('wall.remove_from_wall')}">×</button>
      ${resizeHandlesHtml()}
    `;
    el.querySelector('.wall-screen-remove').addEventListener('click', (ev) => {
      ev.stopPropagation();
      screens = screens.filter(x => x.device_id !== s.device_id);
      if (selected?.type === 'screen' && selected.device_id === s.device_id) selected = null;
      markDirty();
      renderAll();
    });
    el.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('.wall-screen-remove')) return;
      selectScreen(s.device_id);
    });
    attachDragResize(el, s, () => {
      setRectStyle(el, s);
      const meta = el.querySelector('.wall-screen-meta span:last-child');
      if (meta) meta.textContent = `${Math.round(s.w)}×${Math.round(s.h)}`;
      updateOverlapsAll();

      updateSelectionInputsFromRect();
      markDirty();
    });
    return el;
  }

  function renderPlayerEl() {
    const el = document.createElement('div');
    el.className = 'wall-player';
    setRectStyle(el, player);
    el.innerHTML = `
      <div class="wall-player-label">
        <span style="font-weight:600">${t('wall.player_badge')}</span>
        <span style="font-size:10px;color:rgba(255,255,255,0.7);margin-inline-start:8px">${Math.round(player.w)}×${Math.round(player.h)}</span>
      </div>
      ${resizeHandlesHtml()}
    `;
    // The player is drawn ABOVE the screens, and a new wall (or Fit player to screens) lays it exactly
    // over them, so every click on a panel used to grab the player instead. Screens win now: a press
    // on the player's body that lands on a screen goes to that screen. Its PLAYER label, its resize
    // handles and any part of it not over a screen still take the player, so it stays reachable.
    // Registered before attachDragResize so stopImmediatePropagation keeps the player's drag from starting.
    el.addEventListener('pointerdown', (ev) => {
      const own = ev.target.closest('.wall-handle, .wall-player-label');
      const under = own ? null : document.elementsFromPoint(ev.clientX, ev.clientY)
        .find((n) => n.classList && n.classList.contains('wall-screen'));
      if (!under) { selectPlayer(); return; }
      ev.preventDefault();
      ev.stopImmediatePropagation();
      under.dispatchEvent(new PointerEvent('pointerdown', ev));
    });
    attachDragResize(el, player, () => {
      setRectStyle(el, player);
      const meta = el.querySelector('.wall-player-label span:last-child');
      if (meta) meta.textContent = `${Math.round(player.w)}×${Math.round(player.h)}`;
      updateOverlapsAll();

      updateSelectionInputsFromRect();
      markDirty();
    });
    return el;
  }

  function updateOverlapsAll() {
    positionZoneOverlay();
    canvas.querySelectorAll('.wall-screen').forEach(el => {
      const id = el.dataset.deviceId;
      const s = screens.find(x => x.device_id === id);
      if (!s) return;
      const ov = el.querySelector('.wall-screen-overlap');
      const inter = intersect(s, player);
      if (!inter) { ov.style.display = 'none'; return; }
      ov.style.display = 'block';
      ov.style.left = (inter.x - s.x) + 'px';
      ov.style.top = (inter.y - s.y) + 'px';
      ov.style.width = inter.w + 'px';
      ov.style.height = inter.h + 'px';
    });
  }

  // #235: per-panel state for the wall, with a way through to the device itself.
  // Live socket updates are merged over the fetched rows so a panel that drops off mid-session
  // turns red here without a reload — "is the wall actually up?" has to be answerable from the
  // dashboard, because today it means sending someone to look at it.
  const liveStatus = {};
  function panelLiveness(deviceId) {
    const d = deviceById(deviceId) || {};
    const live = liveStatus[deviceId];
    return livenessBadge({ ...d, ...(live || {}) }, { short: true });
  }

  function renderPanelStatus() {
    const host = document.getElementById('wallPanelStatus');
    if (!host) return;
    const summary = document.getElementById('wallPanelSummary');

    if (screens.length === 0) {
      host.innerHTML = `<p style="color:var(--text-muted);font-size:12px;margin:0">${t('wall.no_panels')}</p>`;
      if (summary) summary.textContent = '';
      return;
    }

    const badges = screens.map(s => ({ s, b: panelLiveness(s.device_id) }));
    // ⚠️ The states are livenessState()'s — healthy / degraded / offline / provisioning. This used to
    // test `!== 'online'`, a value livenessState never returns, so every healthy panel was counted
    // as down and a fully working wall read "2 of 2 not online" under two green dots.
    const down = badges.filter(x => x.b.state === 'offline' || x.b.state === 'provisioning').length;
    const degraded = badges.filter(x => x.b.state === 'degraded').length;
    if (summary) {
      summary.textContent = down > 0
        ? t('wall.panels_down', { down, n: screens.length })
        : degraded > 0
          ? tn('wall.panels_degraded', screens.length, { degraded })
          : tn('wall.panels_all_online', screens.length);
      summary.style.color = down > 0 ? 'var(--danger, #e5484d)' : degraded > 0 ? 'var(--warning, #e0a800)' : 'var(--success)';
    }

    host.innerHTML = `
      <div class="wall-panel-list" style="display:flex;flex-direction:column;gap:6px">
        ${badges.map(({ s, b }) => {
          const d = deviceById(s.device_id) || {};
          const meta = [
            d.app_version ? `v${esc(d.app_version)}` : '',
            (s.rotation || 0) !== 0 ? esc(rotationLabel(s.rotation)) : '',
          ].filter(Boolean).join(' · ');
          return `
            <div class="playlist-item" data-device-id="${esc(s.device_id)}" style="display:flex;align-items:center;gap:10px">
              <span class="status-dot ${esc(b.state)}" style="display:inline-block;flex-shrink:0"></span>
              <div style="flex:1;min-width:0">
                <div class="playlist-item-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.device_name || d.name || t('wall.display_fallback'))}</div>
                <div class="playlist-item-meta" style="font-size:11px">
                  <span class="wall-panel-liveness"${b.title ? ` title="${esc(b.title)}"` : ''}>${esc(b.label)}</span>${meta ? ` · ${meta}` : ''}
                </div>
              </div>
              ${(!Array.isArray(d.capabilities) || d.capabilities.includes('remote.screenshot')) ? `
              <button class="btn btn-sm wall-panel-shot" data-device-id="${esc(s.device_id)}" style="padding:2px 8px;font-size:11px"
                      title="${esc(t('wall.panel_screenshot_tip'))}">${t('wall.panel_screenshot')}</button>` : ''}
              <a class="btn btn-sm" href="#/device/${esc(s.device_id)}" style="padding:2px 8px;font-size:11px"
                 title="${esc(t('wall.panel_open_tip'))}">${t('wall.panel_open')}</a>
            </div>`;
        }).join('')}
      </div>
      <p style="margin:8px 0 0;font-size:10px;color:var(--text-muted);line-height:1.4">
        ${t('wall.panels_help')}
      </p>`;

    // The button is only rendered for a panel that declares (or baselines to) remote.screenshot —
    // a BrightSign has no screenshot capability at all, so the old unconditional button popped a
    // toast promising an image that was never coming.
    host.querySelectorAll('.wall-panel-shot').forEach(btn => {
      btn.addEventListener('click', () => {
        requestScreenshot(btn.dataset.deviceId, null, { manual: true });   // a person pressed it (lib/device-preview.js)
        showToast(t('wall.toast.screenshot_requested'), 'info');
      });
    });
  }

  const panelStatusHandler = (data) => {
    if (!data?.device_id) return;
    liveStatus[data.device_id] = data;
    // Keep the canvas tile dots in step with the list, or the two halves of this screen disagree
    // about whether a panel is up.
    const scr = screens.find(s => s.device_id === data.device_id);
    if (scr && data.status) scr.device_status = data.status;
    const dot = canvas.querySelector(`.wall-screen[data-device-id="${CSS.escape(data.device_id)}"] .status-dot`);
    if (dot && data.status) dot.className = `status-dot ${data.status}`;
    renderPanelStatus();
  };
  on('device-status', panelStatusHandler);
  cleanupHooks.push(() => off('device-status', panelStatusHandler));

  function renderSidebar() {
    const sidebar = document.getElementById('availableDevices');
    const unassigned = getUnassigned();
    sidebar.innerHTML = unassigned.length
      ? unassigned.map(d => `
          <div class="playlist-item" style="cursor:grab;margin-bottom:4px" draggable="true"
               data-device-id="${esc(d.id)}" data-device-name="${esc(d.name)}" data-device-status="${esc(d.status)}">
            <div class="playlist-item-info">
              <div class="playlist-item-name">${esc(d.name)}</div>
              <div class="playlist-item-meta"><span class="status-dot ${esc(d.status)}" style="display:inline-block"></span> ${esc(d.status)}</div>
            </div>
            ${canWrite() ? `<button type="button" class="btn btn-secondary btn-sm" data-add-panel="${esc(d.id)}" title="${esc(t('wall.add_to_wall_tip'))}">${esc(t('wall.add_to_wall'))}</button>` : ''}
          </div>
        `).join('')
      : `<p style="color:var(--text-muted);font-size:12px;text-align:center;padding:12px">${t('wall.all_assigned')}</p>`;

    // QA pass 3 (journey-f6): a click (or Enter) adds a panel too, not only drag and drop.
    sidebar.querySelectorAll('[data-add-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('[data-device-id]');
        addPanelToNextCell({ device_id: row.dataset.deviceId, device_name: row.dataset.deviceName, device_status: row.dataset.deviceStatus });
      });
    });

    sidebar.querySelectorAll('[draggable]').forEach(el => {
      el.addEventListener('dragstart', (e) => {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', JSON.stringify({
          type: 'sidebar-device',
          device_id: el.dataset.deviceId,
          device_name: el.dataset.deviceName,
          device_status: el.dataset.deviceStatus,
        }));
      });
    });

  }

  // Click on canvas background (not on a rect) clears selection
  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.target === canvas) {
      selected = null;
      applySelectionClasses();
      renderSelectionPanel();
    }
  });

  // Arrow keys nudge the selected rect by 1px (or 10px with shift). Only
  // when focus isn't in a text input — typing into the panel's number fields
  // should still let the browser handle native arrow-key behavior.
  function onArrowNudge(e) {
    if (!selected) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    let dx = 0, dy = 0;
    if (e.key === 'ArrowLeft') dx = -1;
    else if (e.key === 'ArrowRight') dx = 1;
    else if (e.key === 'ArrowUp') dy = -1;
    else if (e.key === 'ArrowDown') dy = 1;
    else return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const rect = getSelectedRect();
    if (!rect) return;
    rect.x = rect.x + dx * step;
    rect.y = rect.y + dy * step;
    const el = selectedDomEl();
    if (el) setRectStyle(el, rect);
    updateOverlapsAll();
    updateSelectionInputsFromRect();
    markDirty();
  }
  document.addEventListener('keydown', onArrowNudge);
  cleanupHooks.push(() => document.removeEventListener('keydown', onArrowNudge));

  /*
   * QA pass 3 (journey-f6): place a panel in the next free cell of the grid (Columns x Rows, the
   * Auto-arrange pitch), then fit the view so the whole wall is on screen. The first 1080p panel
   * dropped used to fill the view with its top-left corner off screen.
   */
  function addPanelToNextCell(d) {
    if (!d || !d.device_id || screens.some((x) => x.device_id === d.device_id)) return;
    const rotation = defaultRotationFor(d.device_id);
    const sz = footprintOnWall(d.device_id, rotation);
    const cols = Math.max(1, parseInt(document.getElementById('gridCols').value) || 1);
    const bH = Math.max(0, parseInt(document.getElementById('bezelH').value) || 0);
    const bV = Math.max(0, parseInt(document.getElementById('bezelV').value) || 0);
    const w = Math.max(sz.w, ...screens.map((x) => x.w || 0));
    const h = Math.max(sz.h, ...screens.map((x) => x.h || 0));
    const origin = screens.length ? boundsOf(screens) : { x: 0, y: 0 };
    const before = screens.length ? boundsOf(screens) : null;
    const taken = (x, y) => screens.some((o) => x < o.x + o.w && x + sz.w > o.x && y < o.y + o.h && y + sz.h > o.y);
    let x = origin.x, y = origin.y, c = 0, r = 0;
    for (let i = 0; i < 1000; i++) {
      c = i % cols; r = Math.floor(i / cols);
      x = origin.x + c * (w + bH); y = origin.y + r * (h + bV);
      if (!taken(x, y)) break;
    }
    screens.push({
      device_id: d.device_id,
      device_name: d.device_name || t('wall.display_fallback'),
      device_status: d.device_status || 'offline',
      grid_col: c, grid_row: r, rotation,
      x, y, w: sz.w, h: sz.h,
    });
    // QA verify-j1: the player window follows the panels unless it was shaped by hand, so the new
    // panel is not left outside it (black) when the layout is saved.
    refitPlayerAfterAdd(player, before, screens);
    markDirty();
    renderAll();
    centerView();
  }

  // Canvas accepts sidebar drops to spawn a new screen rect
  const viewport = document.getElementById('canvasViewport');

  // Pan: pointer-drag on empty viewport space (i.e., not on a rect or its
  // children). The wall-canvas div itself counts as empty.
  let panState = null;
  viewport.addEventListener('pointerdown', (ev) => {
    // Skip if the pointer landed on a rect — that starts drag/resize instead.
    if (ev.target.closest('.wall-screen, .wall-player')) return;
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    // Empty-space click also clears selection
    if (selected) {
      selected = null;
      applySelectionClasses();
      renderSelectionPanel();
    }
    panState = { px: ev.clientX, py: ev.clientY, ox: pan.x, oy: pan.y, pid: ev.pointerId };
    viewport.classList.add('panning');
    viewport.setPointerCapture(ev.pointerId);
  });
  viewport.addEventListener('pointermove', (ev) => {
    if (!panState || ev.pointerId !== panState.pid) return;
    pan.x = panState.ox + (ev.clientX - panState.px);
    pan.y = panState.oy + (ev.clientY - panState.py);
    applyTransform();
  });
  function endPan(ev) {
    if (!panState || ev.pointerId !== panState.pid) return;
    try { viewport.releasePointerCapture(panState.pid); } catch {}
    panState = null;
    viewport.classList.remove('panning');
  }
  viewport.addEventListener('pointerup', endPan);
  viewport.addEventListener('pointercancel', endPan);

  // Wheel zoom — pivot at cursor so the world point under the cursor stays
  // pinned. Clamped to a sane range.
  viewport.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const vpRect = viewport.getBoundingClientRect();
    const cx = ev.clientX - vpRect.left;
    const cy = ev.clientY - vpRect.top;
    const worldX = (cx - pan.x) / zoom;
    const worldY = (cy - pan.y) / zoom;
    const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * factor));
    pan.x = cx - worldX * newZoom;
    pan.y = cy - worldY * newZoom;
    zoom = newZoom;
    applyTransform();
  }, { passive: false });

  viewport.addEventListener('dragover', (e) => { e.preventDefault(); });
  viewport.addEventListener('drop', (e) => {
    e.preventDefault();
    let data;
    try { data = JSON.parse(e.dataTransfer.getData('text/plain') || '{}'); } catch { return; }
    if (data.type !== 'sidebar-device' || !data.device_id) return;
    const vpRect = viewport.getBoundingClientRect();
    // #14: size the new tile to the device's render resolution (centered on the drop point).
    // #236: ...as its FOOTPRINT, so a panel already set to portrait drops in as a tall tile that
    // matches how it is actually hung, instead of a landscape tile the operator has to reason
    // backwards from.
    const rotation = defaultRotationFor(data.device_id);
    const sz = footprintOnWall(data.device_id, rotation);
    // Drop pixel → canvas-data coord: undo viewport offset, pan, and zoom.
    const x = (e.clientX - vpRect.left - pan.x) / zoom - sz.w / 2;
    const y = (e.clientY - vpRect.top - pan.y) / zoom - sz.h / 2;
    const before = screens.length ? boundsOf(screens) : null;
    screens.push({
      device_id: data.device_id,
      device_name: data.device_name || t('wall.display_fallback'),
      device_status: data.device_status || 'offline',
      grid_col: 0, grid_row: 0, rotation,
      x, y, w: sz.w, h: sz.h,
    });
    refitPlayerAfterAdd(player, before, screens);   // QA verify-j1, as Add to wall
    markDirty();
    renderAll();
    centerView();   // QA pass 3 (journey-f6): the whole wall stays in view after a drop
  });

  // ---------- Toolbar ----------
  document.getElementById('centerViewBtn').addEventListener('click', () => centerView());

  document.getElementById('autoArrangeBtn').addEventListener('click', () => {
    const cols = Math.max(1, parseInt(document.getElementById('gridCols').value) || 1);
    const rows = Math.max(1, parseInt(document.getElementById('gridRows').value) || 1);
    const bH = Math.max(0, parseInt(document.getElementById('bezelH').value) || 0);
    const bV = Math.max(0, parseInt(document.getElementById('bezelV').value) || 0);
    // #14: grid pitch = the largest tile dimension across the wall (tiles keep their own
    // render size). For a homogeneous wall this is just the panel size; for a mixed wall it
    // guarantees no overlap. Empty wall falls back to the 320x180 default.
    const w = Math.max(DEFAULT_SCREEN_W, ...screens.map(s => s.w || 0));
    const h = Math.max(DEFAULT_SCREEN_H, ...screens.map(s => s.h || 0));
    let i = 0;
    for (const s of screens) {
      if (i >= cols * rows) break;
      const c = i % cols;
      const r = Math.floor(i / cols);
      s.x = c * (w + bH);
      s.y = r * (h + bV);
      s.grid_col = c;
      s.grid_row = r;
      i++;
    }
    // Fit player to whole grid bounding box
    const b = boundsOf(screens);
    player.x = b.x; player.y = b.y; player.w = b.w; player.h = b.h;
    markDirty();
    renderAll();
  });

  document.getElementById('fitPlayerBtn').addEventListener('click', () => {
    if (screens.length === 0) return;
    const b = boundsOf(screens);
    player.x = b.x; player.y = b.y; player.w = b.w; player.h = b.h;
    markDirty();
    renderAll();
  });

  // ---------------------------------------------------------------- wall zones
  // The wall's layout: zones in percent of the PLAYER rect (server/lib/wall-layout.js). Drawn over
  // the canvas so the operator sees which screens each zone lands on; the list below fills them.
  const ZONE_COLORS = ['#f59e0b', '#10b981', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444', '#84cc16', '#f97316'];
  const layoutById = (id) => layouts.find(l => l.id === id) || null;
  const wallLayoutZones = () => ((layoutById(wall.layout_id) || {}).zones || []);
  const zoneColor = (i) => ZONE_COLORS[i % ZONE_COLORS.length];

  async function jsonOrThrow(url, opts) {
    assertLocalCallAllowed(url, opts && opts.method);
    const r = await fetch('/api' + url, {
      ...opts,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}`, ...((opts && opts.headers) || {}) },
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || ('HTTP ' + r.status));
    return body;
  }

  function renderZoneOverlay() {
    wallLayoutZones().forEach((z, i) => {
      const el = document.createElement('div');
      el.className = 'wall-zone-overlay';
      el.dataset.zoneId = z.id;
      el.style.cssText = `position:absolute;pointer-events:none;border:2px dashed ${zoneColor(i)};background:${zoneColor(i)}22;z-index:3;box-sizing:border-box`;
      el.innerHTML = `<span style="position:absolute;left:4px;top:2px;font-size:11px;font-weight:600;color:${zoneColor(i)};text-shadow:0 1px 2px #000">${esc(z.name || t('layout.zone_n', { n: i + 1 }))}</span>`;
      canvas.appendChild(el);
    });
    positionZoneOverlay();
  }
  function positionZoneOverlay() {
    const zones = wallLayoutZones();
    canvas.querySelectorAll('.wall-zone-overlay').forEach(el => {
      const z = zones.find(x => x.id === el.dataset.zoneId);
      if (!z) return;
      el.style.left = (player.x + (z.x_percent || 0) / 100 * player.w) + 'px';
      el.style.top = (player.y + (z.y_percent || 0) / 100 * player.h) + 'px';
      el.style.width = ((z.width_percent || 0) / 100 * player.w) + 'px';
      el.style.height = ((z.height_percent || 0) / 100 * player.h) + 'px';
      // The canvas is drawn scaled (often to ~30%), so a 2px border and an 11px label came out
      // thinner than a pixel. Size them against the zoom to stay readable at any zoom.
      el.style.borderWidth = (3 / zoom) + 'px';
      const label = el.querySelector('span');
      if (label) { label.style.fontSize = (12 / zoom) + 'px'; label.style.left = (4 / zoom) + 'px'; }
    });
  }

  // "Play as one TV" needs every screen's player to support it: say which do not. While one does not, the
  // server keeps the whole wall on the way it played before.
  function renderOneTvWarn() {
    const box = document.getElementById('wallOneTvWarn');
    if (!box) return;
    const lacking = screens.filter((s) => {
      const d = deviceById(s.device_id);
      return !(d && Array.isArray(d.capabilities) && d.capabilities.includes('playback.wall_slides'));
    });
    box.innerHTML = lacking.length
      ? `<div class="info-card" style="padding:8px 10px;font-size:12px;border-color:var(--warning,#e0a800)">⚠️ ${esc(t(wall.slide_sync ? 'wall.one_tv_waiting' : 'wall.one_tv_unsupported', { names: lacking.map((s) => s.device_name || s.device_id.slice(0, 8)).join(', ') }))}</div>`
      : '';
  }
  document.getElementById('wallOneTv')?.addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      await jsonOrThrow(`/walls/${wallId}`, { method: 'PUT', body: JSON.stringify({ slide_sync: on }) });
      wall.slide_sync = on ? 1 : 0;
      showToast(t(on ? 'wall.one_tv_saved_on' : 'wall.one_tv_saved_off'), 'success');
    } catch (err) { e.target.checked = !on; showToast(err.message, 'error'); }
    renderOneTvWarn();
    renderSelectionPanel();
  });
  document.getElementById('wallDeckBtn')?.addEventListener('click', async () => {
    if (!screens.length) { showToast(t('wall.no_panels'), 'info'); return; }
    try {
      const { firstSlide } = await import('./slides.js');   // only when asked for: the editor is a big file
      const d = await api.post('/slide-decks', { name: wall.name, doc: { ...wallShape(player, screens), slides: [firstSlide()] } });
      location.hash = `#/slides?deck=${encodeURIComponent(d.id)}`;
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Panels whose player predates wall zones play the playlist across the whole wall instead — say so
  // by name rather than letting the wall come out half right.
  function renderZoneWarn() {
    const box = document.getElementById('wallZoneWarn');
    if (!box) return;
    if (!wall.layout_id) { box.innerHTML = ''; return; }
    const lacking = screens.filter(s => {
      const d = deviceById(s.device_id);
      return !(d && Array.isArray(d.capabilities) && d.capabilities.includes('playback.wall_zones'));
    });
    box.innerHTML = lacking.length
      ? `<div class="info-card" style="padding:8px 10px;font-size:12px;border-color:var(--warning,#e0a800)">⚠️ ${esc(t('wall.zones_unsupported', { names: lacking.map(s => s.device_name || s.device_id.slice(0, 8)).join(', ') }))}</div>`
      : '';
  }

  // The wall playlist's items, by zone: zone, duration, and a hold to make zones take turns. Each
  // zone loops on the total of its own items, so equal totals keep a timeline in step.
  let zoneHoldContentId = null;
  async function renderZoneItems() {
    const box = document.getElementById('wallZoneItems');
    if (!box) return;
    const zones = wallLayoutZones();
    if (!wall.layout_id || zones.length < 2) { box.innerHTML = ''; return; }
    if (!wall.playlist_id) { box.innerHTML = `<p style="font-size:12px;color:var(--text-muted)">${esc(t('wall.zones_need_playlist'))}</p>`; return; }
    let pl;
    try { pl = await jsonOrThrow(`/playlists/${wall.playlist_id}`); } catch (err) { box.innerHTML = `<p style="font-size:12px;color:var(--danger)">${esc(err.message)}</p>`; return; }
    const items = pl.items || [];
    const valid = new Set(zones.map(z => z.id));
    const secs = (it) => Math.max(1, Number(it.duration_sec) || 10);
    const totals = zones.map(z => items.filter(it => it.zone_id === z.id).reduce((a, it) => a + secs(it), 0));
    const used = totals.filter(n => n > 0);
    const uneven = used.length > 1 && used.some(n => n !== used[0]);
    const zoneOptions = (cur) => `<option value="">${esc(t('wall.zone_none'))}</option>` +
      zones.map((z, i) => `<option value="${esc(z.id)}" ${z.id === cur ? 'selected' : ''}>${esc(z.name || t('layout.zone_n', { n: i + 1 }))}</option>`).join('');
    const row = (it) => `
      <div style="display:flex;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid var(--border)">
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px" title="${esc(it.filename || '')}">${it.mime_type === 'application/x-st-hold' ? '⏸ ' : ''}${esc(it.filename || it.widget_name || it.child_playlist_name || '?')}</span>
        <button class="btn btn-sm wz-move" ${canWrite() ? '' : 'hidden'} data-item="${esc(it.id)}" data-dir="-1" title="${esc(t('wall.zone_earlier'))}" style="padding:1px 6px;font-size:11px">↑</button>
        <button class="btn btn-sm wz-move" ${canWrite() ? '' : 'hidden'} data-item="${esc(it.id)}" data-dir="1" title="${esc(t('wall.zone_later'))}" style="padding:1px 6px;font-size:11px">↓</button>
        <input type="number" class="input wz-dur" data-item="${esc(it.id)}" value="${secs(it)}" min="1" step="1" style="width:72px" title="${esc(t('wall.zone_seconds'))}">
        <select class="input wz-zone" data-item="${esc(it.id)}" style="width:150px;background:var(--bg-input)${it.zone_id && !valid.has(it.zone_id) ? ';border-color:var(--danger)' : ''}">${zoneOptions(valid.has(it.zone_id) ? it.zone_id : '')}</select>
      </div>`;
    box.innerHTML = `
      ${pl.status === 'draft' ? `<div class="info-card" style="padding:8px 10px;font-size:12px;display:flex;gap:10px;align-items:center;margin-bottom:8px;border-color:#92400e">
          <span style="flex:1">${esc(t('wall.zones_draft'))}</span>
          <button class="btn btn-primary btn-sm" id="wzPublishBtn" ${canWrite() ? '' : 'hidden'}>${esc(t('wall.zones_publish'))}</button></div>` : ''}
      ${uneven ? `<p style="font-size:12px;color:var(--warning,#e0a800);margin:0 0 6px">${esc(t('wall.zones_uneven'))}</p>` : ''}
      ${zones.map((z, i) => `
        <div style="margin:8px 0 4px;display:flex;align-items:center;gap:8px">
          <span style="width:10px;height:10px;border-radius:2px;background:${zoneColor(i)}"></span>
          <strong style="font-size:12px">${esc(z.name || t('layout.zone_n', { n: i + 1 }))}</strong>
          <span style="font-size:11px;color:var(--text-muted)">${esc(t('wall.zone_loop', { s: totals[i] }))}</span>
          <button class="btn btn-sm wz-hold" ${canWrite() ? '' : 'hidden'} data-zone="${esc(z.id)}" style="margin-inline-start:auto;padding:2px 8px;font-size:11px">${esc(t('wall.zone_add_hold'))}</button>
        </div>
        ${items.filter(it => it.zone_id === z.id).map(row).join('') || `<p style="font-size:11px;color:var(--text-muted);margin:0">${esc(t('wall.zone_empty'))}</p>`}`).join('')}
      ${items.some(it => !valid.has(it.zone_id)) ? `
        <div style="margin:10px 0 4px"><strong style="font-size:12px">${esc(t('wall.zone_unplaced'))}</strong></div>
        ${items.filter(it => !valid.has(it.zone_id)).map(row).join('')}` : ''}
    `;
    const patch = async (itemId, body) => {
      try { await api.updatePlaylistItem(wall.playlist_id, itemId, body); renderZoneItems(); }
      catch (err) { showToast(err.message, 'error'); }
    };
    box.querySelectorAll('.wz-zone').forEach(sel => sel.addEventListener('change', () => patch(sel.dataset.item, { zone_id: sel.value || null })));
    box.querySelectorAll('.wz-dur').forEach(inp => inp.addEventListener('change', () => {
      const v = Math.max(1, parseInt(inp.value, 10) || 0);
      patch(inp.dataset.item, { duration_sec: v });
    }));
    // Order within a zone is its timeline: swap with the zone's neighbour, keep everything else put.
    box.querySelectorAll('.wz-move').forEach(btn => btn.addEventListener('click', async () => {
      const order = items.map(it => it.id);
      // Item ids are numbers and dataset values are strings: compare as strings, or indexOf is -1.
      const i = order.findIndex(id => String(id) === btn.dataset.item);
      const zid = items[i] && items[i].zone_id;
      const sameZone = (k) => valid.has(zid) ? items[k].zone_id === zid : !valid.has(items[k].zone_id);
      let j = i + Number(btn.dataset.dir);
      while (j >= 0 && j < items.length && !sameZone(j)) j += Number(btn.dataset.dir);
      if (j < 0 || j >= items.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      try { await api.reorderPlaylistItems(wall.playlist_id, order); renderZoneItems(); }
      catch (err) { showToast(err.message, 'error'); }
    }));
    box.querySelectorAll('.wz-hold').forEach(btn => btn.addEventListener('click', async () => {
      try {
        // One freeze-frame hold per wall editor session is enough: the same content can sit in any
        // number of zones, each with its own duration.
        if (!zoneHoldContentId) zoneHoldContentId = (await jsonOrThrow('/content/hold', { method: 'POST', body: JSON.stringify({ mode: 'freeze' }) })).id;
        await api.addPlaylistItem(wall.playlist_id, { content_id: zoneHoldContentId, zone_id: btn.dataset.zone, duration_sec: 30 });
        renderZoneItems();
      } catch (err) { showToast(err.message, 'error'); }
    }));
    box.querySelector('#wzPublishBtn')?.addEventListener('click', async () => {
      try { await api.publishPlaylist(wall.playlist_id); showToast(t('wall.toast.zones_published'), 'success'); renderZoneItems(); }
      catch (err) { showToast(err.message, 'error'); }
    });
  }

  async function setWallLayout(layoutId) {
    await jsonOrThrow(`/walls/${wallId}`, { method: 'PUT', body: JSON.stringify({ layout_id: layoutId || '' }) });
    wall.layout_id = layoutId || null;
    const sel = document.getElementById('wallLayout');
    if (sel) sel.value = wall.layout_id || '';
    const link = document.getElementById('editWallLayoutLink');
    if (link) { link.style.display = wall.layout_id ? '' : 'none'; link.href = '#/layout/' + encodeURIComponent(wall.layout_id || '') + '?wall=' + encodeURIComponent(wallId); }
    renderAll();
    renderZoneWarn();
    renderZoneItems();
  }

  document.getElementById('setWallLayoutBtn').addEventListener('click', async () => {
    try { await setWallLayout(document.getElementById('wallLayout').value || null); showToast(t('wall.toast.layout_updated'), 'success'); }
    catch (err) { showToast(err.message, 'error'); }
  });

  // One zone per screen: each screen's overlap with the player, as percentages of it — the quickest
  // way to "screen 1 plays this, screen 2 plays that".
  document.getElementById('newWallLayoutBtn').addEventListener('click', async () => {
    if (dirty) { showToast(t('wall.toast.save_first'), 'info'); return; }
    const parts = screens.map(s => ({ s, r: intersect(s, player) })).filter(x => x.r)
      .sort((a, b) => (a.r.y - b.r.y) || (a.r.x - b.r.x));
    if (parts.length < 2) { showToast(t('wall.toast.need_two_screens'), 'info'); return; }
    const pct = (v) => Math.round(v * 1000) / 10;
    const zones = parts.map(({ s, r }, i) => ({
      name: s.device_name || ('Screen ' + (i + 1)),
      x_percent: pct((r.x - player.x) / player.w), y_percent: pct((r.y - player.y) / player.h),
      width_percent: pct(r.w / player.w), height_percent: pct(r.h / player.h),
      z_index: 0, zone_type: 'content', fit_mode: 'contain',
    }));
    try {
      const l = await jsonOrThrow('/layouts', { method: 'POST', body: JSON.stringify({
        name: t('wall.layout_per_screen_name', { wall: wall.name }), width: Math.round(player.w), height: Math.round(player.h), zones,
      }) });
      layouts.unshift(l);
      const sel = document.getElementById('wallLayout');
      if (sel) sel.insertAdjacentHTML('beforeend', `<option value="${esc(l.id)}">${esc(l.name)}</option>`);
      await setWallLayout(l.id);
      showToast(t('wall.toast.layout_created'), 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  document.getElementById('saveLayoutBtn').addEventListener('click', async () => {
    // QA verify-j1: a panel outside the player window shows nothing there. Saying so before it is
    // saved, rather than leaving the operator to find a black screen on the wall.
    const outside = panelsOutsidePlayer(player, screens);
    if (outside.length && !(await confirmDialog({
      message: t('wall.player_uncovered_confirm', { names: outside.map((s) => s.device_name || t('wall.display_fallback')).join(', ') }),
      confirmLabel: t('wall.save_anyway'),
    }))) return;
    try {
      // Persist player rect + grid/bezel inputs to the wall, devices to its
      // member list. Two PUTs because the existing routes are split that way.
      const cols = Math.max(1, parseInt(document.getElementById('gridCols').value) || 1);
      const rows = Math.max(1, parseInt(document.getElementById('gridRows').value) || 1);
      const bH = Math.max(0, parseInt(document.getElementById('bezelH').value) || 0);
      const bV = Math.max(0, parseInt(document.getElementById('bezelV').value) || 0);
      // Quantize all coords to integers before persisting. Drag/resize
      // produce floats (screen-pixel deltas divided by zoom), and even tiny
      // FP drift between two screens with the same nominal Y/H produces
      // visibly different `top`/`height` percentages downstream — a known
      // source of vertical-misalignment bugs across the wall.
      await API(`/walls/${wallId}`, { method: 'PUT', body: JSON.stringify({
        grid_cols: cols, grid_rows: rows, bezel_h_mm: bH, bezel_v_mm: bV,
        player_x: Math.round(player.x), player_y: Math.round(player.y),
        player_width: Math.round(player.w), player_height: Math.round(player.h),
      })});
      // grid_col/grid_row are kept only to satisfy the legacy
      // UNIQUE(wall_id, grid_col, grid_row) constraint — render math now uses
      // canvas_* fields. Synthetic (i, 0) guarantees uniqueness.
      const payload = screens.map((s, i) => ({
        device_id: s.device_id,
        grid_col: i,
        grid_row: 0,
        rotation: s.rotation || 0,
        canvas_x: Math.round(s.x), canvas_y: Math.round(s.y),
        canvas_width: Math.round(s.w), canvas_height: Math.round(s.h),
        sync_trim_ms: s.sync_trim_ms || 0,
      }));
      // Through api.js, not the local API() helper: that one never rejects, so a refusal (head office
      // drives this wall, or store triggers it would hide) used to be reported as "Layout saved".
      const saved = await cui.withImpactAck((o) => api.setWallDevices(wallId, payload, o));
      // Re-fetch master device list so wall_id changes propagate to the sidebar
      devices = await api.getDevices();
      try { wall.devices = (await API(`/walls/${wallId}`)).devices || wall.devices; mountLive(); } catch (e) { /* live view keeps the old geometry */ }
      dirty = false;
      const btn = document.getElementById('saveLayoutBtn');
      btn.disabled = true;
      btn.classList.remove('btn-primary');
      showToast(t('wall.toast.layout_saved'), 'success');
      if (saved?.left_groups?.length) showToast(t('wall.toast.left_groups', { groups: saved.left_groups.join(', ') }), 'info');
    } catch (err) { showToast(err.message, err.cancelled ? 'info' : 'error'); }
  });

  document.getElementById('wallCommand').addEventListener('change', async (e) => {
    const type = e.target.value;
    e.target.value = '';
    if (!type) return;
    const label = e.target.querySelector(`option[value="${type}"]`)?.textContent || type;
    if (WALL_DESTRUCTIVE.includes(type) && !(await confirmDialog({ message: t('wall.cmd_confirm', { cmd: label.toUpperCase(), n: screens.length, wall: wall.name }), danger: true }))) return;
    try {
      const r = await jsonOrThrow(`/walls/${wallId}/command`, { method: 'POST', body: JSON.stringify({ type }) });
      let msg = t('wall.toast.cmd_sent', { cmd: label, sent: r.sent, total: r.total });
      if (r.offline) msg += ' ' + t('wall.toast.cmd_offline', { n: r.offline });
      if (r.unsupported) msg += ' ' + t('wall.toast.cmd_unsupported', { n: r.unsupported });
      if (r.refused) msg += ' ' + t('wall.toast.cmd_refused', { n: r.refused });
      showToast(msg, (r.offline || r.unsupported || r.refused) ? 'warning' : 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  document.getElementById('renameWallBtn').addEventListener('click', async () => {
    const newName = await promptDialog({ label: t('wall.prompt_rename'), value: wall.name });
    if (!newName || newName === wall.name) return;
    try {
      await API(`/walls/${wallId}`, { method: 'PUT', body: JSON.stringify({ name: newName }) });
      wall.name = newName;
      document.getElementById('wallTitleText').textContent = newName;
    } catch (err) { showToast(err.message, 'error'); }
  });

  document.getElementById('setPlaylistBtn').addEventListener('click', async () => {
    const playlistId = document.getElementById('wallPlaylist').value || null;
    try {
      await API(`/walls/${wallId}`, { method: 'PUT', body: JSON.stringify({ playlist_id: playlistId }) });
      wall.playlist_id = playlistId;
      showToast(t('wall.toast.playlist_updated'), 'success');
      renderZoneItems();
    } catch (err) { showToast(err.message, 'error'); }
  });

  document.getElementById('deleteWallBtn').addEventListener('click', async () => {
    if (!(await confirmDialog({ message: t('wall.delete_confirm', { name: wall.name }), danger: true }))) return;
    try {
      await API(`/walls/${wallId}`, { method: 'DELETE' });
      dirty = false;
      showToast(t('wall.toast.deleted'), 'success');
      window.location.hash = '#/walls';
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Warn before navigating away with unsaved layout changes
  guardUnsaved(() => dirty);

  renderAll();
  renderZoneWarn();
  renderOneTvWarn();
  renderZoneItems();

  // Live: refresh every 5s while the box is ticked (screenshots are cheap and safe on a live wall —
  // they never change what is playing). Rebuilt with the saved geometry, so a moved panel shows up
  // where it now hangs after Save.
  let wallLive = null;
  function mountLive() {
    if (wallLive) wallLive.destroy();
    const auto = document.getElementById('wallLiveAuto');
    wallLive = mountWallLive(document.getElementById('wallLive'), { wall, devices, live: true, refreshMs: auto && auto.checked ? 5000 : 0 });
  }
  mountLive();
  document.getElementById('wallLiveAuto').addEventListener('change', mountLive);
  document.getElementById('wallLiveRefresh').addEventListener('click', () => wallLive && wallLive.refresh());
  cleanupHooks.push(() => { if (wallLive) wallLive.destroy(); });
  // Center on initial mount once the viewport has measurable dimensions.
  // requestAnimationFrame defers until layout settles; fits content + padding.
  requestAnimationFrame(() => centerView());

  // ---------- Internal helpers ----------
  function setRectStyle(el, r) {
    el.style.left = r.x + 'px';
    el.style.top = r.y + 'px';
    el.style.width = r.w + 'px';
    el.style.height = r.h + 'px';
  }

  const bezelGap = (id) => Math.max(0, parseInt(document.getElementById(id)?.value, 10) || 0);
  // Guide lines while a snap is holding: long enough to reach across any wall at any zoom.
  function drawSnapGuides(guides) {
    canvas.querySelectorAll('.wall-snap-guide').forEach(g => g.remove());
    for (const g of guides) {
      const line = document.createElement('div');
      line.className = 'wall-snap-guide';
      const thick = Math.max(1, 1.5 / zoom) + 'px';
      line.style.cssText = 'position:absolute;pointer-events:none;z-index:20;background:#f472b6;' + (g.axis === 'x'
        ? `left:${g.at}px;top:-100000px;width:${thick};height:200000px`
        : `top:${g.at}px;left:-100000px;height:${thick};width:200000px`);
      canvas.appendChild(line);
    }
  }

  function attachDragResize(el, rect, onChange) {
    // Drag the body to move; drag a corner/edge handle to resize.
    el.addEventListener('pointerdown', (ev) => {
      // Ignore if clicking the remove button or other inner controls
      if (ev.target.closest('.wall-screen-remove')) return;
      const handle = ev.target.closest('.wall-handle');
      const dir = handle?.dataset.dir;
      const mode = dir ? `resize:${dir}` : 'move';
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);

      const startX = ev.clientX;
      const startY = ev.clientY;
      const start = { x: rect.x, y: rect.y, w: rect.w, h: rect.h };

      function move(e) {
        // Convert screen-pixel deltas to data-pixel deltas via current zoom
        // so the rect stays under the cursor regardless of zoom level.
        const dx = (e.clientX - startX) / zoom;
        const dy = (e.clientY - startY) / zoom;
        if (mode === 'move') {
          // Allow negative coords — physical screen layouts can offset above
          // or to the left of the canvas's notional origin.
          rect.x = start.x + dx;
          rect.y = start.y + dy;
        } else {
          applyResize(mode.slice(7), dx, dy, start, rect);
        }
        // Snap edges and centres to the other screens, the player, and "one bezel apart" — lining
        // panels up by hand to the pixel was the hard part. Hold Alt to place freely.
        let guides = [];
        if (!e.altKey) {
          const others = [...screens, player].filter(r => r !== rect);
          const opts = { threshold: 12 / zoom, gap: { x: bezelGap('bezelH'), y: bezelGap('bezelV') }, minW: 40, minH: 24 };
          const sn = mode === 'move' ? snapMove(rect, others, opts) : snapResize(rect, mode.slice(7), others, opts);
          rect.x = sn.x; rect.y = sn.y; rect.w = sn.w; rect.h = sn.h;
          guides = sn.guides;
        }
        drawSnapGuides(guides);
        onChange();
      }
      function up(e) {
        drawSnapGuides([]);
        el.releasePointerCapture(ev.pointerId);
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        onChange();
      }
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });

  }
}

function applyResize(dir, dx, dy, start, rect) {
  const minW = 40, minH = 24;
  let { x, y, w, h } = start;
  if (dir.includes('e')) w = Math.max(minW, start.w + dx);
  if (dir.includes('s')) h = Math.max(minH, start.h + dy);
  if (dir.includes('w')) {
    const newW = Math.max(minW, start.w - dx);
    x = start.x + (start.w - newW);
    w = newW;
  }
  if (dir.includes('n')) {
    const newH = Math.max(minH, start.h - dy);
    y = start.y + (start.h - newH);
    h = newH;
  }
  // x/y unconstrained — negative coords are allowed
  rect.x = x;
  rect.y = y;
  rect.w = w;
  rect.h = h;
}

function resizeHandlesHtml() {
  return ['nw','n','ne','e','se','s','sw','w']
    .map(d => `<div class="wall-handle wall-handle-${d}" data-dir="${d}"></div>`)
    .join('');
}

function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 <= x || y2 <= y) return null;
  return { x, y, w: x2 - x, h: y2 - y };
}

// Cleanup hooks set during render so we can detach them on view unload.
const cleanupHooks = [];

export function cleanup() {
  while (cleanupHooks.length) {
    try { cleanupHooks.pop()(); } catch {}
  }
}
