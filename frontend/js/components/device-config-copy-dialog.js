/*
 * #980 "Copy or swap configuration", from a screen's page (dashboard and the Manager app, which
 * opens the same page from an Identify QR code).
 *
 * The person picks the other screen (search; name, location, online dot, and an Identify button so
 * they can make the panel on the wall show its name), chooses Swap / Copy to / Copy from, and the
 * server's preview lists every field that would change, grouped by part (label, content, display,
 * behaviour, groups, schedules, triggers, wall position). Parts can be unticked. Nothing is written
 * until the confirm button. The server holds the allowlist (lib/device-config-copy.js): secrets and
 * hardware never move whatever this dialog sends.
 *
 * ⚠️ Every name, location and value comes from the workspace's own data and goes in through esc().
 */
import { api } from '../api.js';
import { t } from '../i18n.js';
import { esc } from '../utils.js';
import { showToast } from './toast.js';
import { sendCommand } from '../socket.js';
import * as cui from './corporate-ui.js';

const MAX_LIST = 60;
const PARTS = ['label', 'content', 'display', 'behaviour', 'groups', 'schedules', 'triggers', 'wall'];

function caps(d) { return Array.isArray(d && d.capabilities) ? d.capabilities : null; }

function fmtRowItem(x) {
  if (x && typeof x === 'object') {
    if (x.kind === 'wall_seat') return t('config_copy.row.wall_seat', { name: x.name || '', row: x.row, col: x.col });
    if (x.kind === 'power') return t('config_copy.row.power', { name: x.name || '' });
    if (x.kind === 'languages') return t('config_copy.row.languages', { name: x.name || '' });
    if (x.kind === 'endpoint') return t('config_copy.row.endpoint', { name: x.name || '' });
    if (x.kind === 'schedule') return x.name ? t('config_copy.row.schedule', { name: x.name }) : t('config_copy.row.schedule_untitled');
    return String(x.name || '');
  }
  return String(x == null ? '' : x);
}

/** One value as escaped HTML. */
function fmtValue(kind, v) {
  const none = `<span class="cc-none">${esc(t('config_copy.none'))}</span>`;
  if (kind === 'bool') return esc(v ? t('config_copy.on') : t('config_copy.off'));
  // Preload the next item (lib/preload-mode.js): the stage in the user's language, empty = Standard.
  if (kind === 'preload') return esc(t(['off', 'images', 'all'].includes(v) ? `device.preload.${v}` : 'device.preload.standard'));
  if (kind === 'list' || kind === 'rows') {
    const list = Array.isArray(v) ? v : [];
    return list.length ? list.map((x) => esc(fmtRowItem(x))).join('<br>') : none;
  }
  if (v === null || v === undefined || v === '') return none;
  return esc(String(v));
}

/** Where rule-based groups really leave the two screens (preview's groups result), as HTML. */
function groupsResultHtml(pv, thisIsFrom, device, other) {
  const g = pv.classes.find((c) => c.key === 'groups');
  const f = g && g.fields.find((x) => x.result);
  if (!f) return '';
  const mine = thisIsFrom ? f.result.from : f.result.to;
  const theirs = thisIsFrom ? f.result.to : f.result.from;
  return `<br>${esc(device.name || '')}: ${fmtValue('rows', mine)}<br>${esc(other.name || '')}: ${fmtValue('rows', theirs)}`;
}

const STYLE = `
.cc-list{max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px}
.cc-item{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--border);cursor:pointer}
.cc-item:last-child{border-bottom:0}
.cc-item.selected{background:var(--bg-tertiary,rgba(127,127,127,.12))}
.cc-item .cc-name{font-weight:600;overflow-wrap:anywhere}
.cc-item .cc-loc{font-size:12px;color:var(--text-muted);overflow-wrap:anywhere}
.cc-item .cc-text{flex:1;min-width:0}
.cc-modes{display:flex;flex-direction:column;gap:6px;margin-top:4px}
.cc-modes label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
.cc-part{border:1px solid var(--border);border-radius:8px;margin-top:10px;overflow:hidden}
.cc-part-head{display:flex;gap:8px;align-items:center;padding:8px 10px;background:var(--bg-tertiary,rgba(127,127,127,.08));font-weight:600}
.cc-part-head .cc-count{margin-inline-start:auto;font-weight:400;font-size:12px;color:var(--text-muted)}
.cc-table{width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed}
.cc-table th,.cc-table td{padding:6px 10px;text-align:start;vertical-align:top;border-top:1px solid var(--border);overflow-wrap:anywhere}
.cc-table th{font-weight:600;color:var(--text-muted);font-size:12px}
.cc-table td.cc-field{color:var(--text-muted);width:30%}
.cc-table td.cc-new{font-weight:600}
.cc-none{color:var(--text-muted);font-style:italic}
.cc-part.off .cc-table{opacity:.45}
.cc-same{padding:6px 10px;font-size:12px;color:var(--text-muted);border-top:1px solid var(--border)}
`;

/**
 * @param {object} device  the screen whose page this is (id, name, workspace_id)
 * @param {{ onDone?: () => void }} opts
 */
export async function openConfigCopyDialog(device, { onDone } = {}) {
  let all = [];
  try { all = await api.getDevices(); } catch (e) { showToast(e.message, 'error'); return; }
  const others = (all || []).filter((d) => d.id !== device.id && !d.mirror_of);
  if (!others.length) {
    cui.explainLocked({ title: t('config_copy.title'), text: t('config_copy.no_others') });
    return;
  }

  const m = cui.openModal({
    title: t('config_copy.title'),
    wide: true,
    body: `
      <style>${STYLE}</style>
      <p class="corp-help" style="margin-top:0">${esc(t('config_copy.intro', { name: device.name || '' }))}</p>
      <div class="form-group">
        <label for="ccSearch">${esc(t('config_copy.other_label'))}</label>
        <input type="search" id="ccSearch" class="input" style="width:100%;margin-bottom:6px" placeholder="${esc(t('config_copy.search'))}" autocomplete="off">
        <div class="cc-list" id="ccList" role="listbox" aria-label="${esc(t('config_copy.other_label'))}"></div>
      </div>
      <div class="form-group">
        <label>${esc(t('config_copy.mode_label'))}</label>
        <div class="cc-modes">
          <label><input type="radio" name="ccMode" value="swap" checked> <span>${esc(t('config_copy.mode.swap'))}</span></label>
          <label><input type="radio" name="ccMode" value="copy_to"> <span>${esc(t('config_copy.mode.copy_to'))}</span></label>
          <label><input type="radio" name="ccMode" value="copy_from"> <span>${esc(t('config_copy.mode.copy_from'))}</span></label>
        </div>
      </div>
      <div id="ccPreview" class="corp-help">${esc(t('config_copy.pick_first'))}</div>`,
    footer: `<button type="button" class="btn btn-secondary" data-corp-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" id="ccConfirm" disabled>${esc(t('config_copy.confirm.swap'))}</button>`,
  });
  const list = m.q('#ccList');
  const search = m.q('#ccSearch');
  const box = m.q('#ccPreview');
  const btn = m.q('#ccConfirm');
  let other = null;
  let pv = null;
  let seq = 0;
  let ackImpact = false;
  let chosen = null;   // the ticked parts; null = the default for the mode

  const mode = () => (m.overlay.querySelector('input[name="ccMode"]:checked') || {}).value || 'swap';
  // Copy to = this screen's configuration onto the other; copy from = the other's onto this one.
  const direction = () => (mode() === 'copy_from' ? { from: other.id, to: device.id } : { from: device.id, to: other.id });
  const apiMode = () => (mode() === 'swap' ? 'swap' : 'copy');

  function drawList() {
    const f = search.value.trim().toLowerCase();
    const shown = others.filter((d) => !f || `${d.name || ''} ${d.location_label || ''} ${(d.tags || []).join(' ')}`.toLowerCase().includes(f)).slice(0, MAX_LIST);
    list.innerHTML = shown.length ? shown.map((d) => {
      const online = d.status === 'online';
      const c = caps(d);
      const canIdentify = online && (!c || c.includes('display.identify'));
      return `<div class="cc-item${other && other.id === d.id ? ' selected' : ''}" role="option" tabindex="0" data-id="${esc(d.id)}" aria-selected="${other && other.id === d.id ? 'true' : 'false'}">
        <span class="status-dot ${online ? 'online' : 'offline'}" title="${esc(online ? t('config_copy.online') : t('config_copy.offline'))}"></span>
        <span class="cc-text"><span class="cc-name">${esc(d.name || d.id)}</span>${d.location_label ? `<br><span class="cc-loc">${esc(d.location_label)}</span>` : ''}</span>
        ${canIdentify ? `<button type="button" class="btn btn-secondary btn-sm" data-identify="${esc(d.id)}">${esc(t('config_copy.identify'))}</button>` : ''}
      </div>`;
    }).join('') : `<div class="cc-item" style="cursor:default">${esc(t('config_copy.no_match'))}</div>`;
  }

  function choose(id) {
    other = others.find((d) => d.id === id) || null;
    drawList();
    refresh();
  }

  list.addEventListener('click', (e) => {
    const idBtn = e.target.closest('[data-identify]');
    if (idBtn) {
      e.stopPropagation();
      sendCommand(idBtn.dataset.identify, 'identify', {}, (ack) => {
        if (ack && ack.delivered) showToast(t('config_copy.identify_sent'), 'success');
        else showToast(t('config_copy.identify_failed'), 'error');
      });
      return;
    }
    const item = e.target.closest('[data-id]');
    if (item) choose(item.dataset.id);
  });
  list.addEventListener('keydown', (e) => {
    const item = e.target.closest('[data-id]');
    if (item && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(item.dataset.id); }
  });
  search.addEventListener('input', drawList);
  m.overlay.querySelectorAll('input[name="ccMode"]').forEach((r) => r.addEventListener('change', () => refresh()));

  function selectedClasses() {
    return [...box.querySelectorAll('input[data-class]')].filter((c) => c.checked).map((c) => c.dataset.class);
  }

  function syncBtn() {
    const n = pv ? selectedClasses().length : 0;
    btn.disabled = !pv || !n || !!pv.problem;
    btn.textContent = t(apiMode() === 'swap' ? 'config_copy.confirm.swap' : 'config_copy.confirm.copy');
  }

  function drawPreview() {
    // Columns stay "this screen" | "other screen" whichever way a copy goes.
    const thisIsFrom = pv.from.id === device.id;
    const cell = (f, side) => (side === 'this' ? (thisIsFrom ? f.from : f.to) : (thisIsFrom ? f.to : f.from));
    const what = apiMode() === 'swap'
      ? t('config_copy.what.swap', { a: device.name || '', b: other.name || '' })
      : t('config_copy.what.copy', { from: pv.from.name || '', to: pv.to.name || '' });
    // A copy overwrites only the TO screen's column; a swap exchanges both.
    const head = (d, isFrom) => t(apiMode() === 'copy' && !isFrom ? 'config_copy.col.replaced_on' : 'config_copy.col.now_on', { name: d.name || '' });
    const parts = pv.classes.map((c) => {
      const changed = c.fields.filter((f) => !f.same);
      // Workspace admins' settings differ but an editor's change leaves them: shown, marked.
      const locked = c.fields.filter((f) => f.admin_only);
      const rows = [...changed.map((f) => ({ f, isLocked: false })), ...locked.map((f) => ({ f, isLocked: true }))]
        .map(({ f, isLocked }) => `<tr><td class="cc-field">${esc(t(`config_copy.field.${f.key}`))}${isLocked ? `<br><span class="cc-none">${esc(t('config_copy.admin_only'))}</span>` : ''}</td>
          <td>${fmtValue(f.kind, cell(f, 'this'))}</td><td>${fmtValue(f.kind, cell(f, 'other'))}</td></tr>`).join('');
      const same = c.fields.length - changed.length - locked.length;
      return `<div class="cc-part${c.selected && changed.length ? '' : ' off'}">
        <label class="cc-part-head"><input type="checkbox" data-class="${esc(c.key)}" ${c.selected && changed.length ? 'checked' : ''} ${changed.length ? '' : 'disabled'}>
          <span>${esc(t(`config_copy.class.${c.key}`))}</span>
          <span class="cc-count">${esc(changed.length ? t('config_copy.changes', { n: changed.length }) : t('config_copy.no_changes'))}</span></label>
        ${changed.length || locked.length ? `<table class="cc-table"><thead><tr><th>${esc(t('config_copy.col.field'))}</th>
          <th>${esc(head(device, thisIsFrom))}</th><th>${esc(head(other, !thisIsFrom))}</th></tr></thead>
          <tbody>${rows}</tbody></table>` : ''}
        ${changed.length && same ? `<div class="cc-same">${esc(t('config_copy.same_hidden', { n: same }))}</div>` : ''}
      </div>`;
    }).join('');
    const notes = (pv.notes || []).map((n) => `<div class="corp-notice">${esc(t(`config_copy.note.${n}`, { names: (pv.head_office || []).map((h) => h.name).join(', ') }))}${n === 'groups_follow_rules' ? groupsResultHtml(pv, thisIsFrom, device, other) : ''}</div>`).join('');
    // A refusal the real change would hit (a wall and a group at once, a head office rule): said
    // now, and the confirm button stays off until the parts are changed.
    const problem = pv.problem ? `<div class="corp-notice corp-notice-danger">${esc(pv.problem.error)}</div>` : '';
    box.innerHTML = `<div class="corp-notice">${esc(what)}</div>${problem}${notes}${parts}<div id="ccImpact"></div>`;
    box.querySelectorAll('input[data-class]').forEach((cb) => cb.addEventListener('change', () => {
      cb.closest('.cc-part').classList.toggle('off', !cb.checked);
      // The outcome depends on the parts (walls and groups, head office rules): ask again.
      chosen = selectedClasses();
      syncBtn();
      if (chosen.length) refresh(true);
    }));
    syncBtn();
  }

  async function refresh(keepParts = false) {
    pv = null; ackImpact = false;
    if (!keepParts) chosen = null;
    syncBtn();
    if (!other) { box.textContent = t('config_copy.pick_first'); return; }
    const mine = ++seq;
    if (!keepParts) box.textContent = t('common.loading');
    try {
      const dir = direction();
      // A copy starts without the label part (two screens with one name is rarely what is meant)
      // and never offers the wall seat.
      const wanted = chosen || PARTS.filter((p) => (apiMode() === 'swap' ? true : p !== 'label' && p !== 'wall'));
      const r = await api.previewConfigCopy(dir.from, dir.to, apiMode(), wanted);
      if (mine !== seq) return;
      pv = r;
      for (const c of pv.classes) c.selected = wanted.includes(c.key);
      drawPreview();
    } catch (e) {
      if (mine !== seq) return;
      box.innerHTML = `<div class="corp-notice corp-notice-danger">${esc(e.message)}</div>`;
    }
  }

  btn.addEventListener('click', async () => {
    if (!pv || !other) return;
    const dir = direction();
    btn.disabled = true;
    try {
      await api.applyConfigCopy(dir.from, dir.to, apiMode(), selectedClasses(), ackImpact ? { acknowledge_impact: true } : {});
      showToast(t(apiMode() === 'swap' ? 'config_copy.done.swap' : 'config_copy.done.copy'), 'success');
      m.close();
      if (typeof onDone === 'function') onDone();
    } catch (e) {
      const slot = box.querySelector('#ccImpact') || box;
      if (e.code === 'CORPORATE_STORE_TRIGGERS_IMPACT') {
        // Head office would hide store triggers on a screen: say so, and let them confirm once more.
        ackImpact = true;
        slot.innerHTML = `<div class="corp-notice corp-notice-warn">${esc(e.message)}</div>`;
        btn.disabled = false;
        return;
      }
      slot.innerHTML = `<div class="corp-notice corp-notice-danger">${esc(e.message)}</div>`;
      syncBtn();
    }
  });

  drawList();
  search.focus();
}
