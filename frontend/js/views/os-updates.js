/*
 * OS updates across the workspace (server: routes/os-updates.js, lib/device-health.js;
 * frontend/guides/digital-signage-screen-health-settings.html).
 *
 *   #/os-updates
 *
 * Every screen's OS update state in one place: how many can update their OS from here, which have
 * updates or security updates waiting, which need a reboot and whose last upgrade failed. The
 * workspace default policy, each group's policy, and per-screen and bulk Check now / Install.
 *
 * The commands are the same ones the device page sends (os_health_check, os_update {mode, reboot}),
 * with the same refusal handling, and the server enforces who may send them.
 *
 * Values from the server reach the page through esc(), counts through Number().
 */
import { api } from '../api.js';
import { t, tn } from '../i18n.js';
import { esc } from '../utils.js';
import { showToast } from '../components/toast.js';
import { sendCommand, reportCommandRefusal, on, off } from '../socket.js';
import { openGroupOsUpdateModal } from '../components/group-os-update-modal.js';

const POLICIES = ['notify', 'security', 'all'];
let data = null;
let alive = 0;
let healthHandler = null;
let reloadTimer = null;

const policyLabel = (p) => t('os_updates.policy.' + (POLICIES.includes(p) ? p : 'notify'));
const sourceLabel = (s) => t('os_updates.source.' + (['device', 'group', 'workspace'].includes(s) ? s : 'default'));

function tile(value, label, tone) {
  return `<div class="fresh-tile${tone ? ` fresh-tile-${tone}` : ''}"><div class="fresh-tile-value">${esc(String(Number(value) || 0))}</div><div class="fresh-tile-label">${esc(label)}</div></div>`;
}

/* One command to one screen, as a promise: resolves when the server delivered or queued it. */
function command(deviceId, type, payload) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error(t('os_updates.err.no_answer'))); } }, 8000);
    sendCommand(deviceId, type, payload, (ack) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ack && (ack.delivered || ack.queued)) resolve(ack);
      else reject(new Error((ack && (ack.error || ack.reason)) || t('os_updates.err.no_answer')));
    });
  });
}

/* Small batches, and a partial result is reported as one (the same rule as dashboard.js runBulk). */
async function runBulk(ids, fn, batchSize = 8) {
  const done = []; const failed = [];
  for (let i = 0; i < ids.length; i += batchSize) {
    const slice = ids.slice(i, i + batchSize);
    const results = await Promise.allSettled(slice.map((id) => fn(id)));
    results.forEach((r, n) => {
      if (r.status === 'fulfilled') done.push(slice[n]);
      else failed.push({ id: slice[n], reason: (r.reason && r.reason.message) || 'failed' });
    });
  }
  return { done, failed };
}
function reportBulk(done, failed, successKey) {
  if (!failed.length) { showToast(tn(successKey, done.length), 'success'); return; }
  showToast(done.length
    ? t('dashboard.bulk_partial', { done: done.length, failed: failed.length, reason: failed[0].reason })
    : failed[0].reason, done.length ? 'warning' : 'error');
}

function freshHealth(s) { return s.health && !s.stale ? s.health : null; }

function lastUpgradeCell(h) {
  const lu = h && h.last_upgrade;
  if (!lu) return '<span style="color:var(--text-muted)">-</span>';
  const when = lu.finished_at || lu.started_at;
  const date = when ? new Date(Number(when)).toLocaleDateString() : '';
  const key = lu.state === 'running' ? 'running' : lu.state === 'failed' ? 'failed' : 'done';
  const color = key === 'failed' ? 'var(--danger)' : 'var(--text-secondary)';
  return `<span style="color:${color}">${esc(t('os_updates.last.' + key, { date }))}</span>`;
}

function screenRow(s, canAdmin) {
  const h = freshHealth(s);
  const num = (v) => (v == null ? '<span style="color:var(--text-muted)">-</span>' : esc(String(Number(v) || 0)));
  const sec = h && h.security_updates > 0
    ? `<strong style="color:var(--warning)">${esc(String(Number(h.security_updates)))}</strong>` : num(h ? h.security_updates : null);
  const online = s.status === 'online';
  const eff = s.effective || {};
  return `
    <tr data-osu-row="${esc(s.id)}">
      <td><a href="#/device/${esc(encodeURIComponent(s.id))}">${esc(s.name || s.id)}</a>
        ${s.stale ? `<div style="font-size:11px;color:var(--text-muted)">${esc(t('os_updates.stale'))}</div>` : ''}
        ${!s.health ? `<div style="font-size:11px;color:var(--text-muted)">${esc(t('os_updates.no_report'))}</div>` : ''}</td>
      <td><span class="status-dot ${online ? 'online' : 'offline'}" style="display:inline-block"></span> ${esc(t(online ? 'os_updates.status.online' : 'os_updates.status.offline'))}</td>
      <td>${num(h ? h.updates : null)}</td>
      <td>${sec}</td>
      <td>${h && h.reboot_required ? `<span style="color:var(--warning)">${esc(t('os_updates.yes'))}</span>` : ''}</td>
      <td>${lastUpgradeCell(s.health)}</td>
      <td>${esc(policyLabel(eff.policy))} <span style="color:var(--text-muted);font-size:12px">${esc(t('os_updates.at_time', { time: eff.time || '03:00' }))}</span>
        <div style="font-size:11px;color:var(--text-muted)">${esc(sourceLabel(eff.source))}</div></td>
      <td style="white-space:nowrap">
        <button type="button" class="btn btn-secondary btn-sm" data-osu-check="${esc(s.id)}" ${online ? '' : 'disabled'}>${esc(t('device.health.check_now'))}</button>
        ${canAdmin ? `
        <button type="button" class="btn btn-secondary btn-sm" data-osu-install="security" data-id="${esc(s.id)}" ${online && h && h.security_updates > 0 ? '' : 'disabled'}>${esc(t('os_updates.install_security_short'))}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-osu-install="all" data-id="${esc(s.id)}" ${online && h && h.updates > 0 ? '' : 'disabled'}>${esc(t('os_updates.install_all_short'))}</button>` : ''}
      </td>
    </tr>`;
}

function renderBody() {
  const host = document.getElementById('osuBody');
  if (!host || !data) return;
  const ws = data.workspace || {};
  const sm = data.summary || {};
  const canAdmin = !!ws.can_admin;
  const capable = (data.screens || []).filter((s) => s.capable);
  const notCapable = (data.screens || []).filter((s) => !s.capable);
  const onlineCapable = capable.filter((s) => s.status === 'online');
  const secTargets = onlineCapable.filter((s) => { const h = freshHealth(s); return h && h.security_updates > 0; });
  const wsPolicy = POLICIES.includes(ws.os_update_policy) ? ws.os_update_policy : 'notify';
  const opt = (v) => `<option value="${v}" ${wsPolicy === v ? 'selected' : ''}>${esc(policyLabel(v))}</option>`;

  // security-ok(dom-html-sink): every server value below goes through esc() and every count through Number()
  host.innerHTML = `
    <div class="fresh-tiles">
      ${tile(sm.capable, t('os_updates.tile.capable'))}
      ${tile(sm.with_updates, t('os_updates.tile.with_updates'), sm.with_updates ? 'warn' : '')}
      ${tile(sm.with_security, t('os_updates.tile.with_security'), sm.with_security ? 'warn' : '')}
      ${tile(sm.reboot_needed, t('os_updates.tile.reboot_needed'), sm.reboot_needed ? 'warn' : '')}
      ${tile(sm.failed, t('os_updates.tile.failed'), sm.failed ? 'bad' : '')}
    </div>

    <div class="info-card" style="margin:16px 0">
      <div class="info-card-label">${esc(t('os_updates.ws.title'))}</div>
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:8px">${esc(t('os_updates.ws.hint'))}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <select id="osuWsPolicy" class="input" style="background:var(--bg-input);max-width:280px" aria-label="${esc(t('device.os_update.label'))}" ${canAdmin ? '' : 'disabled'}>
          ${opt('notify')}${opt('security')}${opt('all')}
        </select>
        <input type="time" id="osuWsTime" class="input" style="background:var(--bg-input);max-width:140px" value="${esc(ws.os_update_time || '')}" aria-label="${esc(t('os_updates.time_label'))}" ${canAdmin ? '' : 'disabled'}>
        <button type="button" class="btn btn-primary" id="osuWsSave" ${canAdmin ? '' : 'disabled'}>${esc(t('common.save'))}</button>
      </div>
      ${canAdmin ? '' : `<div style="font-size:12px;color:var(--text-muted);margin-top:6px">${esc(t('os_updates.ws.admin_only'))}</div>`}
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin:20px 0 8px">
      <h2 style="margin:0;font-size:17px">${esc(t('os_updates.screens.title'))}</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-secondary" id="osuCheckAll" ${onlineCapable.length ? '' : 'disabled'}>${esc(t('os_updates.bulk.check_all'))}</button>
        ${canAdmin ? `<button type="button" class="btn btn-primary" id="osuInstallSecAll" ${secTargets.length ? '' : 'disabled'}>${esc(tn('os_updates.bulk.install_security', secTargets.length))}</button>` : ''}
      </div>
    </div>
    ${capable.length ? `
    <div class="table-wrap"><table class="corp-table"><thead><tr>
      <th>${esc(t('os_updates.col.screen'))}</th><th>${esc(t('os_updates.col.status'))}</th><th>${esc(t('os_updates.col.updates'))}</th>
      <th>${esc(t('os_updates.col.security'))}</th><th>${esc(t('os_updates.col.reboot'))}</th><th>${esc(t('os_updates.col.last'))}</th>
      <th>${esc(t('os_updates.col.policy'))}</th><th></th>
    </tr></thead><tbody>${capable.map((s) => screenRow(s, canAdmin)).join('')}</tbody></table></div>`
    : `<p style="color:var(--text-muted)">${esc(t('os_updates.screens.none'))}</p>`}

    ${notCapable.length ? `
    <details style="margin-top:12px;color:var(--text-muted)">
      <summary style="cursor:pointer">${esc(tn('os_updates.not_capable', notCapable.length))}</summary>
      <ul style="margin:8px 0 0 18px;font-size:13px">
        ${notCapable.map((s) => `<li><a href="#/device/${esc(encodeURIComponent(s.id))}">${esc(s.name || s.id)}</a>${freshHealth(s) && freshHealth(s).updates > 0 ? ` <span>(${esc(tn('os_updates.reported_updates', Number(freshHealth(s).updates) || 0))})</span>` : ''}</li>`).join('')}
      </ul>
    </details>` : ''}

    <h2 style="margin:24px 0 8px;font-size:17px">${esc(t('os_updates.groups.title'))}</h2>
    ${(data.groups || []).length ? `
    <div class="table-wrap"><table class="corp-table"><thead><tr>
      <th>${esc(t('os_updates.col.group'))}</th><th>${esc(t('os_updates.col.members'))}</th><th>${esc(t('os_updates.col.policy'))}</th><th></th>
    </tr></thead><tbody>
      ${data.groups.map((g) => `
      <tr>
        <td><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${esc(/^#[0-9A-Fa-f]{6}$/.test(g.color || '') ? g.color : '#3B82F6')};margin-right:6px"></span>${esc(g.name)}</td>
        <td>${esc(tn('os_updates.members_count', Number(g.members) || 0, { capable: Number(g.capable_members) || 0 }))}</td>
        <td>${g.os_update_policy ? esc(policyLabel(g.os_update_policy)) : `<span style="color:var(--text-muted)">${esc(t('os_updates.policy.inherit_workspace'))}</span>`}
          ${g.os_update_time ? `<span style="color:var(--text-muted);font-size:12px">${esc(t('os_updates.at_time', { time: g.os_update_time }))}</span>` : ''}</td>
        <td><button type="button" class="btn btn-secondary btn-sm" data-osu-group="${esc(g.id)}">${esc(t('os_updates.groups.edit'))}</button></td>
      </tr>`).join('')}
    </tbody></table></div>` : `<p style="color:var(--text-muted)">${esc(t('os_updates.groups.none'))}</p>`}
  `;
  wire(onlineCapable, secTargets);
}

function wire(onlineCapable, secTargets) {
  document.getElementById('osuWsSave')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const policy = document.getElementById('osuWsPolicy').value;
    const time = document.getElementById('osuWsTime').value || null;
    if (policy !== 'notify' && policy !== (data.workspace.os_update_policy || 'notify')
        && !confirm(t('os_updates.ws.confirm.' + policy))) return;
    btn.disabled = true;
    try {
      await api.setWorkspaceOsUpdate({ os_update_policy: policy, os_update_time: time });
      showToast(t('os_updates.toast.ws_saved'), 'success');
      await load();
    } catch (err) {
      showToast((err && err.message) || t('os_updates.toast.save_failed'), 'error');
      btn.disabled = false;
    }
  });
  document.querySelectorAll('[data-osu-check]').forEach((b) => b.addEventListener('click', () => {
    const id = b.getAttribute('data-osu-check');
    sendCommand(id, 'os_health_check', {}, (ack) => {
      if (!reportCommandRefusal('os_health_check', ack)) showToast(t('device.health.toast.checking'), 'success');
    });
  }));
  document.querySelectorAll('[data-osu-install]').forEach((b) => b.addEventListener('click', () => {
    const id = b.getAttribute('data-id');
    const mode = b.getAttribute('data-osu-install') === 'all' ? 'all' : 'security';
    const s = (data.screens || []).find((x) => x.id === id);
    if (!confirm(t('device.health.confirm_install.' + mode, { name: (s && s.name) || '' }))) return;
    sendCommand(id, 'os_update', { mode, reboot: true }, (ack) => {
      if (!reportCommandRefusal('os_update', ack)) showToast(t('device.health.toast.installing'), 'success');
    });
  }));
  document.getElementById('osuCheckAll')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const { done, failed } = await runBulk(onlineCapable.map((s) => s.id), (id) => command(id, 'os_health_check', {}));
    reportBulk(done, failed, 'os_updates.toast.checking_n');
    renderBody();
  });
  document.getElementById('osuInstallSecAll')?.addEventListener('click', async (e) => {
    if (!secTargets.length) return;
    if (!confirm(tn('os_updates.bulk.confirm_security', secTargets.length))) return;
    e.currentTarget.disabled = true;
    const { done, failed } = await runBulk(secTargets.map((s) => s.id), (id) => command(id, 'os_update', { mode: 'security', reboot: true }));
    reportBulk(done, failed, 'os_updates.toast.installing_n');
    renderBody();
  });
  document.querySelectorAll('[data-osu-group]').forEach((b) => b.addEventListener('click', () => {
    const g = (data.groups || []).find((x) => x.id === b.getAttribute('data-osu-group'));
    if (g) openGroupOsUpdateModal(g, { onSaved: () => load() });
  }));
}

async function load() {
  const mine = ++alive;
  try {
    const r = await api.getOsUpdates();
    if (mine !== alive) return;
    data = r;
    renderBody();
  } catch (err) {
    if (mine !== alive) return;
    const host = document.getElementById('osuBody');
    if (host) host.textContent = (err && err.message) || t('os_updates.toast.load_failed');
  }
}

export async function render(app) {
  data = null;
  app.innerHTML = `
    <div class="page-header">
      <div><h1>${esc(t('nav.os_updates'))}</h1><div class="subtitle">${esc(t('os_updates.intro'))}</div></div>
      <div><button type="button" class="btn btn-secondary" id="osuRefresh">${esc(t('os_updates.refresh'))}</button></div>
    </div>
    <div id="osuBody" class="os-updates-body"><p style="color:var(--text-muted)">${esc(t('common.loading'))}</p></div>`;
  document.getElementById('osuRefresh')?.addEventListener('click', () => load());
  // A fresh report from any screen: re-read the page, at most every few seconds.
  if (healthHandler) off('device-health', healthHandler);
  healthHandler = () => {
    if (reloadTimer) return;
    reloadTimer = setTimeout(() => { reloadTimer = null; load(); }, 3000);
  };
  on('device-health', healthHandler);
  await load();
}

export function cleanup() {
  alive++;
  data = null;
  if (healthHandler) { off('device-health', healthHandler); healthHandler = null; }
  if (reloadTimer) { clearTimeout(reloadTimer); reloadTimer = null; }
}
