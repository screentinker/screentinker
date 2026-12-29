/*
 * NOC — the mesh / scale-out graph of THIS server, live.
 *
 * ⚠️ THIS NODE ONLY. Nodes are this server, its parents, its children and the servers whose
 * reports demonstrably travelled through a child (docs/scale-out.md "NOC on this server"). Nothing
 * here dials another server, discovers a URL, or asks a customer who did not enrol for anything
 * (I7, I8). Every number comes from one poll of GET /api/mesh/noc, which is built from what this
 * node already holds; opening this page starts no snapshot, no cache fill and no mesh read.
 *
 * ⚠️ POLLS ONLY WHILE IT IS THE ACTIVE VIEW AND THE TAB IS VISIBLE. The interval is created in
 * start(), cleared in stop(), and stop() runs on cleanup() (app.js view swap) and on
 * visibilitychange -> hidden. There is no other setInterval in this file (a source test holds it).
 *
 * "Data movement" is a pulse on a link when one of its sampled counters changed since the last
 * poll — a change-log rev, a device summary, a drained player event, a relayed command, a stored
 * file. No envelope is streamed to the browser; the counters are what moved.
 *
 * THE CHIP IS ATTENTION, THE DRAWER IS THE BOARD. A chip carries the name, "n/m online" and an
 * alert ring — enough to see at a glance which server needs a click. Roles, ids, captions, host
 * figures and the screen table live in hover titles and in the drawer, where there is room to
 * read them. Edges are colour only until hovered or selected.
 */

import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { esc } from '../utils.js';
import { t, tn } from '../i18n.js';
import { confirmDialog } from '../components/library/dialog.js';

const POLL_MS = 3000;
// Screens in the drawer are capped SERVER-side at 50 rows (stale first) with an "and N more"
// pointing at the Displays list — never one DOM node per screen for a big node.
const DISK_ALERT_FRACTION = 0.10; // ring this server when its DATA_DIR filesystem is below this

let timer = null;
let active = false;
let host = null;
let last = null;          // previous sample, for pulses
let selected = null;      // node id
let selectedData = null;  // the selected node's screens + alerts; re-asked on the tick for THAT node only
const pulses = new Map(); // edgeId -> until (ms)

/* ------------------------------ lifecycle ------------------------------ */

export async function render(container) {
  host = container;
  active = true;
  container.innerHTML = `
    <div class="page-header">
      <div><h1>${esc(t('nav.noc'))}</h1><div class="subtitle">${esc(t('noc.subtitle', { s: POLL_MS / 1000 }))}</div></div>
      <div style="display:flex;gap:8px;align-items:center">
        <span id="nocAsOf" style="color:var(--text-muted);font-size:12px"></span>
        <button class="btn btn-secondary btn-sm" id="nocRefresh">${esc(t('noc.refresh'))}</button>
      </div>
    </div>
    <div id="nocHost" style="font-size:12px;color:var(--text-muted);margin:-6px 0 10px"></div>
    <div id="nocBody"><p style="color:var(--text-muted)">${esc(t('common.loading'))}</p></div>`;
  container.querySelector('#nocRefresh').addEventListener('click', () => tick());
  document.addEventListener('visibilitychange', onVisibility);
  await tick();
  start();
}

export function cleanup() {
  stop();
  active = false;
  document.removeEventListener('visibilitychange', onVisibility);
  host = null; last = null; selected = null; selectedData = null; pulses.clear();
}

function start() {
  if (timer || !active || document.visibilityState === 'hidden') return;
  timer = setInterval(tick, POLL_MS);
}
function stop() { if (timer) clearInterval(timer); timer = null; }
function onVisibility() { if (document.visibilityState === 'hidden') stop(); else { tick(); start(); } }
export function isPolling() { return !!timer; }

/* ------------------------------ data ------------------------------ */

async function tick() {
  if (!active || !host) return;
  let data;
  try { data = await api.get('/mesh/noc'); } catch (e) {
    const body = host.querySelector('#nocBody');
    if (body) body.innerHTML = `<p style="color:var(--text-muted)">${esc(e.message)}</p>`;
    // A 404 means the mesh is off here; a 403 that this is not the instance owner. Either way, stop asking.
    if (/404|403|not found|owner/i.test(e.message || '')) stop();
    return;
  }
  detectMovement(data);
  last = data;
  // The drawer ages with the graph: while a node is selected, its screen table is re-asked on the
  // same tick — ONE extra bounded query for the one selected node, never for every node. Otherwise
  // "seen 3h" would sit frozen under a link that pulses, which is the one lie this page could tell.
  if (selected) await loadSelected(selected);
  draw(data);
}

/*
 * A link ticks when its APPLIED REVISION or its OUTBOX DEPTH changed between polls — the two
 * numbers that mean rows or events actually crossed it. Not last_sync_at (a heartbeat on an idle
 * link), not a cache counter (bytes, not the link).
 */
function detectMovement(data) {
  if (!last) return;
  const prev = new Map(last.links.map((l) => [l.edgeId, l]));
  for (const l of data.links) {
    const p = prev.get(l.edgeId);
    if (!p) continue;
    const rev = (x) => (x.direction === 'down' ? x.lastAppliedRev : x.ackedRev);
    const depth = (x) => (x.players ? x.players.pending : (x.movement && x.movement.buffered) || 0);
    if (rev(l) !== rev(p) || depth(l) !== depth(p)) pulses.set(l.edgeId, Date.now() + POLL_MS);
  }
}

/** The selected node's screens and alerts: one bounded request, on selection and on each tick while selected. */
async function loadSelected(nodeId) {
  if (!nodeId) { selectedData = null; return; }
  try {
    const r = await api.get(`/mesh/noc?node=${encodeURIComponent(nodeId)}`);
    selectedData = r.selected || null;
  } catch (e) { selectedData = { id: nodeId, error: e.message, screens: [], alerts: [], more: 0 }; }
}

/* ------------------------------ layout + draw ------------------------------ */

const STATE_COLOUR = { connected: '#22c55e', lagging: '#f59e0b', down: '#ef4444', revoked: '#6b7280', unknown: '#6b7280' };
const ALERT = '#ef4444';
const ROLE_KEYS = { 'serves-dashboard': 'noc.role.dashboard', 'terminates-players': 'noc.role.players', 'caches-content': 'noc.role.cache',
                    'relays-for-subtree': 'noc.role.relay', 'redistributes-content': 'noc.role.redistributes' };
const roleLabel = (r) => (ROLE_KEYS[r] ? t(ROLE_KEYS[r]) : r);
const STATE_KEYS = { connected: 'noc.state.connected', lagging: 'noc.state.lagging', down: 'noc.state.down', revoked: 'noc.state.revoked', unknown: 'noc.state.unknown' };
const stateWord = (s) => (STATE_KEYS[s] ? t(STATE_KEYS[s]) : s);
/** What a node IS in this graph, one word: primary / replica / hub / relay. Two servers with the same hostname must not look alike. */
function roleOf(n, kind, data) {
  if (kind === 'self') return (n.roles || []).includes('replica') ? t('noc.kind.replica') : (n.roles || []).includes('primary') ? t('noc.kind.primary') : (n.roles || [])[0] || t('noc.kind.server');
  if (kind === 'parent') return (n.roles || []).includes('serves-dashboard') ? t('noc.kind.replica') : t('noc.kind.hub');
  if (kind === 'child') return (n.grant || []).includes('workspace-replication') ? t('noc.kind.primary') : t('noc.kind.site');
  return tn('noc.hops', n.hops);
}
const ageLabel = (sec) => (sec == null ? t('noc.never') : sec < 60 ? `${sec}s` : sec < 3600 ? `${Math.floor(sec / 60)}m` : sec < 86400 ? `${Math.floor(sec / 3600)}h` : `${Math.floor(sec / 86400)}d`);
const fmtBytes = (b) => (b == null ? '—' : b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GiB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MiB` : `${b} B`);
const fmtPct = (v) => (v == null ? '—' : `${Math.round(v * 10) / 10}%`);
const short = (id) => String(id || '').slice(0, 8);

/** The caption a link earns on hover / selection: the state word, copy lag (never a number on a dead link), outbox, acked/head. */
function edgeCaption(l) {
  // "copy lag" = age of the last APPLIED change-log revision on this replica; it is unknown (not
  // zero) when the link is down. The state word is separate so a healthy-looking number can never
  // stand in for a dead link.
  const state = stateWord(l.state);
  return l.direction === 'down'
    ? t('noc.cap_lag', { state, lag: l.state === 'down' || l.lag_s == null ? '?' : `${l.lag_s}s` }) + (l.players ? ` · ${t('noc.cap_outbox', { n: l.players.pending })}` : '')
    : (l.ackedRev != null && l.headRev != null ? t('noc.cap_acked', { state, acked: l.ackedRev, head: l.headRev }) : state);
}

/** Does this link deserve attention on its far node: down, unreachable, or a lag nobody can state. */
const linkAlarms = (l) => l.state === 'down' || l.state === 'unknown' || (l.direction === 'down' && l.state !== 'revoked' && l.lag_s == null);

/** Free space on this server's DATA_DIR filesystem as a fraction, or null when unknown. */
function diskFraction(h) {
  if (!h || h.disk_free_bytes == null || !(h.disk_total_bytes > 0)) return null;
  return h.disk_free_bytes / h.disk_total_bytes;
}

/** Which nodes wear the alert ring: the far end of an alarming link, and this server when its disk is nearly full. */
function alertSet(data) {
  const out = new Set();
  for (const l of data.links) if (linkAlarms(l)) out.add(l.direction === 'down' ? l.from : l.to);
  const f = diskFraction(data.self && data.self.host);
  if (f != null && f < DISK_ALERT_FRACTION) out.add(data.self.id);
  return out;
}

function hostStrip(h) {
  if (!h) return '';
  const f = diskFraction(h);
  const lowDisk = f != null && f < DISK_ALERT_FRACTION;
  const disk = h.disk_free_bytes == null ? '—' : (f != null
    ? t('noc.disk_free_pct', { bytes: fmtBytes(h.disk_free_bytes), pct: Math.round(f * 100) })
    : t('noc.disk_free', { bytes: fmtBytes(h.disk_free_bytes) }));
  return `<span title="${esc(t('noc.host_title'))}">${esc(t('noc.host_line', { cpu: fmtPct(h.cpu_pct), ram: fmtBytes(h.rss_bytes) }))} · </span>` +
         `<span style="${lowDisk ? `color:${ALERT};font-weight:600` : ''}" title="${esc(t('noc.disk_title'))}">${esc(t(lowDisk ? 'noc.disk_low' : 'noc.disk', { value: disk }))}</span>`;
}

function draw(data) {
  const body = host && host.querySelector('#nocBody');
  if (!body) return;
  const asOf = host.querySelector('#nocAsOf');
  if (asOf) asOf.textContent = t('noc.as_of', { time: new Date(data.asOf * 1000).toLocaleTimeString() });
  const strip = host.querySelector('#nocHost');
  if (strip) strip.innerHTML = hostStrip(data.self && data.self.host);

  const parents = data.nodes.filter((n) => n.kind === 'parent');
  const children = data.nodes.filter((n) => n.kind === 'child');
  const indirect = data.indirect || [];
  const alerts = alertSet(data);
  const W = Math.max(720, Math.max(parents.length, children.length, 1) * 200 + 80);
  const rows = 2 + (parents.length ? 1 : 0) + (indirect.length ? 1 : 0);
  const H = 120 * rows + 40;
  const pos = new Map();
  let y = 60;
  const place = (list, yy) => list.forEach((n, i) => pos.set(n.id, { x: 40 + (W - 80) * ((i + 0.5) / list.length), y: yy }));
  if (parents.length) { place(parents, y); y += 120; }
  pos.set(data.self.id, { x: W / 2, y }); y += 120;
  place(children, y); y += 120;
  place(indirect, y);
  const BW = 168, BH = 44, HB = BH / 2;

  /*
   * The chip: name, "n/m online", an alert ring. Role, short id and capabilities are the hover
   * title — attention on the face, detail one hover or one click away.
   */
  const nodeBox = (n, kind) => {
    const p = pos.get(n.id); if (!p) return '';
    const sel = selected === n.id;
    const roles = kind === 'self' ? n.roles : (kind === 'child' ? n.capabilitiesHere : n.roles) || [];
    const sc = n.screens;
    const line2 = sc && sc.total > 0
      ? `${t('noc.chip_online', { online: sc.online ?? 0, total: sc.total })}${sc.attachedHere ? ` · ${t('noc.chip_here', { n: sc.attachedHere })}` : ''}${sc.attachedElsewhere ? ` · ${t('noc.chip_via_replica', { n: sc.attachedElsewhere })}` : ''}`
      : (sc ? t('noc.no_screens') : (kind === 'indirect' ? t('noc.via_child') : t('noc.no_screens')));
    const title = [short(n.id), roleOf(n, kind, data), (roles || []).map(roleLabel).join(', '), kind === 'self' ? t('noc.this_server') : '', kind === 'indirect' ? tn('noc.hops_via', n.hops, { via: short(n.via) }) : '']
      .filter(Boolean).join(' · ');
    const ring = alerts.has(n.id);
    return `
      <g class="noc-node" data-node="${esc(n.id)}" transform="translate(${p.x - BW / 2},${p.y - HB})" style="cursor:pointer">
        <title>${esc(title)}</title>
        ${ring ? `<rect x="-3" y="-3" width="${BW + 6}" height="${BH + 6}" rx="10" fill="none" stroke="${ALERT}" stroke-width="2"/>` : ''}
        <rect width="${BW}" height="${BH}" rx="8" fill="var(--bg-card,#1f2937)" stroke="${sel ? 'var(--primary,#3b82f6)' : 'var(--border,#374151)'}" stroke-width="${sel ? 2 : 1}"/>
        <text x="10" y="19" fill="var(--text,#e5e7eb)" font-size="13" font-weight="600">${esc((n.name || short(n.id)).slice(0, 20))}${kind === 'self' ? ` <tspan fill="var(--text-muted,#9ca3af)" font-weight="400" font-size="10">${esc(t('noc.this_server'))}</tspan>` : ''}</text>
        <text x="10" y="35" fill="var(--text-muted,#9ca3af)" font-size="11">${esc(line2)}</text>
      </g>`;
  };
  /*
   * The edge: colour by state, nothing more, until it is hovered or touches the selected node —
   * then the full caption. A wide transparent twin gives the 2 px line something to hover.
   */
  const edgeLine = (l) => {
    const a = pos.get(l.from), b = pos.get(l.to); if (!a || !b) return '';
    const colour = STATE_COLOUR[l.state] || STATE_COLOUR.unknown;
    const pulsing = (pulses.get(l.edgeId) || 0) > Date.now();
    const sel = selected && (l.from === selected || l.to === selected);
    // The caption sits near the LOWER end of the line (the child's box), where nine fan-in links
    // are spread apart; at the midpoint they all cross the same few pixels.
    const lower = a.y > b.y ? a : b, upper = a.y > b.y ? b : a;
    const tx = upper.x + (lower.x - upper.x) * 0.82, ty = upper.y + HB + ((lower.y - HB) - (upper.y + HB)) * 0.82;
    return `
      <g class="noc-edge${pulsing ? ' noc-pulse' : ''}${sel ? ' noc-sel' : ''}" data-edge="${esc(l.edgeId)}">
        <title>${esc(edgeCaption(l))}</title>
        <line x1="${a.x}" y1="${a.y + HB}" x2="${b.x}" y2="${b.y - HB}" stroke="transparent" stroke-width="14"/>
        <line class="noc-wire" x1="${a.x}" y1="${a.y + HB}" x2="${b.x}" y2="${b.y - HB}" stroke="${colour}" stroke-width="${pulsing ? 4 : 2}" ${l.state === 'revoked' ? 'stroke-dasharray="6 4"' : ''}/>
        <text class="noc-cap" x="${tx}" y="${ty - 4}" fill="${colour}" font-size="10" text-anchor="middle">${esc(edgeCaption(l))}</text>
      </g>`;
  };
  const indirectLine = (n) => {
    const a = pos.get(n.via), b = pos.get(n.id); if (!a || !b) return '';
    return `<line x1="${a.x}" y1="${a.y + HB}" x2="${b.x}" y2="${b.y - HB}" stroke="#6b7280" stroke-width="1" stroke-dasharray="2 4"/>`;
  };

  const svg = `
    <style>
      .noc-pulse .noc-wire { animation: nocPulse ${POLL_MS}ms ease-out 1; }
      @keyframes nocPulse { 0% { stroke-opacity: 1; stroke-width: 6; } 100% { stroke-opacity: .9; stroke-width: 2; } }
      .noc-edge .noc-cap { display: none; paint-order: stroke; stroke: var(--bg-card,#1f2937); stroke-width: 3px; }
      .noc-edge:hover .noc-cap, .noc-edge.noc-sel .noc-cap { display: block; }
    </style>
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="${esc(t('noc.graph_label'))}" style="max-width:100%">
      ${data.links.map(edgeLine).join('')}
      ${indirect.map(indirectLine).join('')}
      ${parents.map((n) => nodeBox(n, 'parent')).join('')}
      ${nodeBox(data.self, 'self')}
      ${children.map((n) => nodeBox(n, 'child')).join('')}
      ${indirect.map((n) => nodeBox(n, 'indirect')).join('')}
    </svg>`;

  // Accessible list of the same nodes, always rendered (and the whole view if SVG is unavailable).
  const listItem = (n, kind) => `<li><strong>${esc(n.name || short(n.id))}</strong> — ${esc(kind)}${n.screens ? `; ${esc(t('noc.list_screens', { online: n.screens.online ?? 0, total: n.screens.total ?? 0 }))}` : ''}${alerts.has(n.id) ? `; ${esc(t('noc.list_attention'))}` : ''}</li>`;
  const list = `
    <details style="margin-top:12px"><summary style="cursor:pointer;color:var(--text-muted);font-size:12px">${esc(t('noc.list_view'))}</summary>
      <ul style="font-size:13px">
        ${listItem(data.self, t('noc.this_server'))}
        ${parents.map((n) => listItem(n, t('noc.kind.parent') + ' — ' + (n.roles || []).map(roleLabel).join(', '))).join('')}
        ${children.map((n) => listItem(n, t('noc.kind.child') + ' — ' + (n.capabilitiesHere || []).map(roleLabel).join(', '))).join('')}
        ${indirect.map((n) => listItem(n, tn('noc.hops_via', n.hops, { via: short(n.via) }))).join('')}
        ${data.links.map((l) => `<li>${esc(t('noc.list_link', { from: short(l.from), to: short(l.to), caption: edgeCaption(l) }))}${l.lastError ? `, ${esc(l.lastError)}` : ''}</li>`).join('')}
      </ul>
    </details>`;

  const supportsSvg = typeof document.createElementNS === 'function';
  body.innerHTML = `
    <div class="settings-section">${supportsSvg ? svg : ''}${list}</div>
    <div id="nocDetail" class="settings-section" style="margin-top:16px">${detailHtml(data)}</div>`;

  body.querySelectorAll('.noc-node').forEach((g) => g.addEventListener('click', async () => {
    if (selected !== g.dataset.node) { selected = g.dataset.node; selectedData = null; draw(data); await loadSelected(selected); }
    draw(last || data);
  }));
  wireDetail(body, data);
}

/* ------------------------------ detail panel ------------------------------ */

function detailHtml(data) {
  if (!selected) return `<p style="color:var(--text-muted);font-size:13px">${esc(t('noc.select_hint'))}</p>`;
  const n = [data.self, ...data.nodes, ...(data.indirect || [])].find((x) => x.id === selected);
  if (!n) return '';
  const links = data.links.filter((l) => l.from === n.id || l.to === n.id);
  const kv = (k, v) => `<div style="display:flex;justify-content:space-between;gap:12px;font-size:12px;padding:2px 0"><span style="color:var(--text-muted)">${esc(k)}</span><span>${esc(String(v))}</span></div>`;
  const linkCard = (l) => {
    const colour = STATE_COLOUR[l.state] || STATE_COLOUR.unknown;
    const rows = [];
    rows.push(kv(t('noc.kv.state'), stateWord(l.state)));
    if (l.direction === 'down') {
      rows.push(kv(t('noc.kv.copy_lag'), l.state === 'down' || l.lag_s == null ? t('noc.kv.unknown') : t('noc.kv.seconds', { n: l.lag_s })));
      rows.push(kv(t('noc.kv.phase'), l.phase || '—'));
      rows.push(kv(t('noc.kv.applied_rev'), l.lastAppliedRev ?? '—'));
      if (l.error) rows.push(kv(t('noc.kv.error'), l.error));
      if (l.players) { rows.push(kv(t('noc.kv.outbox_depth'), l.players.pending)); rows.push(kv(t('noc.kv.outbox_oldest'), t('noc.kv.seconds', { n: l.players.oldest_age_s }))); rows.push(kv(t('noc.kv.events_applied'), l.players.sent ?? 0)); rows.push(kv(t('noc.kv.expired_refused'), `${l.players.expired} / ${l.players.refused_at_cap}`)); if (l.players.last_error) rows.push(kv(t('noc.kv.outbox_error'), l.players.last_error)); }
      if (l.cache) { rows.push(kv(t('noc.kv.cache'), t('noc.kv.cache_value', { used: fmtBytes(l.cache.bytes), cap: fmtBytes(l.cache.cap_bytes), files: l.cache.files }))); rows.push(kv(t('noc.kv.pinned'), fmtBytes(l.cache.pinned_bytes))); rows.push(kv(t('noc.kv.stored_run'), l.cache.stored ?? 0)); if (l.cache.last_error) rows.push(kv(t('noc.kv.cache_error'), l.cache.last_error)); }
      rows.push(kv(t('noc.kv.commands_delivered'), l.movement.relays_delivered ?? 0));
    } else {
      rows.push(kv(t('noc.kv.acked_head'), `${l.ackedRev ?? '—'} / ${l.headRev ?? '—'}`));
      rows.push(kv(t('noc.kv.commands_relayed'), l.movement.relayed ?? 0));
      if (l.movement.buffered != null) rows.push(kv(t('noc.kv.buffered_up'), l.movement.buffered));
      if (l.lastError) rows.push(kv(t('noc.kv.last_error'), l.lastError));
    }
    const other = l.direction === 'down' ? l.from : l.to;
    return `
      <div style="border:1px solid ${colour};border-radius:8px;padding:10px;min-width:260px;flex:1">
        <div style="font-size:12px;margin-bottom:6px"><strong>${esc(l.direction === 'down' ? t('noc.reports_here') : t('noc.reports_to'))}</strong> · ${esc(short(other))}</div>
        ${rows.join('')}
        ${l.direction === 'down' && l.state !== 'revoked' ? `<button class="btn btn-secondary btn-sm" style="margin-top:8px" data-disconnect="${esc(other)}">${esc(t('servers.disconnect'))}</button>` : ''}
      </div>`;
  };
  const sc = n.screens;
  const counts = sc ? `<p style="font-size:12px;margin:6px 0">${esc(t('noc.counts_prefix'))} <strong>${sc.online ?? 0}</strong> ${esc(t('noc.counts_online_of'))} <strong>${sc.total ?? 0}</strong>${sc.stale ? `, ${esc(t('noc.counts_stale', { n: sc.stale }))}` : ''}${sc.attachedHere ? `, ${esc(t('noc.counts_here', { n: sc.attachedHere }))}` : ''}${sc.attachedElsewhere ? `, ${esc(t('noc.counts_replica', { n: sc.attachedElsewhere }))}` : ''}</p>` : '';
  // Host figures: this server's own probe, or a child's when its report carries them (none does
  // today — node-health has no host fields, and nothing here scrapes one). A missing field is a
  // missing row, not a dash.
  const h = n.host || null;
  const hostRows = h ? [
    h.cpu_pct != null ? kv(t('noc.kv.cpu'), fmtPct(h.cpu_pct)) : '',
    h.mem_pct != null ? kv(t('noc.kv.mem_used'), fmtPct(h.mem_pct)) : '',
    h.rss_bytes != null ? kv(t('noc.kv.rss'), fmtBytes(h.rss_bytes)) : '',
    h.disk_free_bytes != null ? kv(t('noc.kv.disk_free'), h.disk_total_bytes ? t('noc.kv.a_of_b', { a: fmtBytes(h.disk_free_bytes), b: fmtBytes(h.disk_total_bytes) }) : fmtBytes(h.disk_free_bytes)) : '',
  ].filter(Boolean).join('') : '';
  const sd = selectedData && selectedData.id === n.id ? selectedData : null;
  const TDS = 'padding:4px 8px;border-bottom:1px solid var(--border);font-size:12px;text-align:start';
  // Optional columns appear only when some row can fill them; a fleet that reports nothing gets
  // no column of dashes, and a playlist column with no titles is left out.
  const has = (k) => !!(sd && sd.screens.some((d) => d[k] != null && d[k] !== ''));
  const showCpu = has('cpu_pct'), showMem = has('mem_pct'), showStorage = has('storage_free_bytes'), showPlaylist = has('playlist');
  const screenRows = sd && sd.screens.length ? `
    <table style="width:100%;border-collapse:collapse;margin-top:6px">
      <thead><tr>
        <th style="${TDS}">${esc(t('noc.col.screen'))}</th><th style="${TDS}">${esc(t('common.status'))}</th><th style="${TDS}">${esc(t('noc.col.seen'))}</th><th style="${TDS}">${esc(t('noc.col.attached'))}</th>${showCpu ? `<th style="${TDS}">${esc(t('noc.col.cpu'))}</th>` : ''}${showMem ? `<th style="${TDS}">${esc(t('noc.col.memory'))}</th>` : ''}${showStorage ? `<th style="${TDS}">${esc(t('noc.col.storage_free'))}</th>` : ''}${showPlaylist ? `<th style="${TDS}">${esc(t('noc.col.playlist'))}</th>` : ''}
      </tr></thead>
      <tbody>${sd.screens.map((d) => `
        <tr>
          <td style="${TDS}">${esc(d.name)}</td>
          <td style="${TDS};color:${d.status === 'online' ? '#22c55e' : '#ef4444'}">${esc(d.status === 'online' ? t('noc.status_online') : d.status === 'offline' ? t('noc.status_offline') : d.status)}</td>
          <td style="${TDS}" title="${esc(t('noc.seen_title'))}">${esc(ageLabel(d.seen_s))}</td>
          <td style="${TDS}">${esc(d.attached === 'here' ? t('noc.attached_here') : d.attached === 'primary' ? t('noc.kind.primary') : short(d.attached))}</td>
          ${showCpu ? `<td style="${TDS}">${esc(fmtPct(d.cpu_pct))}</td>` : ''}
          ${showMem ? `<td style="${TDS}">${esc(fmtPct(d.mem_pct))}</td>` : ''}
          ${showStorage ? `<td style="${TDS}">${esc(fmtBytes(d.storage_free_bytes))}</td>` : ''}
          ${showPlaylist ? `<td style="${TDS};color:var(--text-muted)">${esc(d.playlist || '—')}</td>` : ''}
        </tr>`).join('')}
      </tbody>
    </table>
    ${sd.more ? `<p style="font-size:12px;color:var(--text-muted);margin:6px 0">${esc(t('noc.more', { n: sd.more }))} <a href="#/devices">${esc(t('noc.more_link'))}</a>.</p>` : ''}
    <p style="font-size:11px;color:var(--text-muted);margin:4px 0 0">${esc(t('noc.stale_first', { time: new Date(sd.asOf * 1000).toLocaleTimeString() }))}</p>`
    : (sd ? `<p style="font-size:12px;color:var(--text-muted)">${sd.error ? esc(sd.error) : esc(t('noc.no_screens_node'))}</p>` : `<p style="font-size:12px;color:var(--text-muted)">${esc(t('noc.loading_screens'))}</p>`);
  const alertRows = sd && sd.alerts && sd.alerts.length ? `
    <h4 style="margin:12px 0 4px;font-size:13px">${esc(t('noc.last_alerts'))}</h4>
    <ul style="font-size:12px;margin:0;padding-inline-start:18px">${sd.alerts.map((a) => `<li>${esc(a.metric)} <span style="color:var(--text-muted)">(${esc(a.severity || '')}${a.device ? `, ${esc(a.device)}` : ''}) ${esc(t('noc.alert_ago', { age: ageLabel(Math.max(0, Math.floor(Date.now() / 1000) - (a.opened_at || 0))) }))}${a.closed_at ? `, ${esc(t('noc.alert_closed'))}` : ''}</span></li>`).join('')}</ul>` : '';
  return `
    <h3 style="margin-top:0">${esc(n.name || short(n.id))} <span style="color:var(--text-muted);font-size:12px;font-weight:normal">${esc(n.id)} · ${esc(n === data.self && (n.roles || []).length ? n.roles.join(' · ') : roleOf(n, n === data.self ? 'self' : n.kind, data))}</span></h3>
    ${counts}
    ${hostRows ? `<div style="max-width:420px">${hostRows}</div>` : ''}
    ${screenRows}
    ${alertRows}
    <h4 style="margin:12px 0 4px;font-size:13px">${esc(t('noc.links'))}</h4>
    <div style="display:flex;gap:12px;flex-wrap:wrap">${links.map(linkCard).join('') || `<span style="color:var(--text-muted);font-size:12px">${esc(t('noc.no_direct_link'))}</span>`}</div>`;
}

function wireDetail(body, data) {
  body.querySelectorAll('[data-disconnect]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nodeId = btn.dataset.disconnect;
      // The same consent copy as Servers → Topology → Disconnect: what stays, what goes, what stops.
      if (!(await confirmDialog({ message: t('servers.disconnect_confirm'), danger: true }))) return;
      try {
        const r = await api.delete(`/mesh/links/${encodeURIComponent(nodeId)}`);
        showToast(r.summary || t('servers.disconnected'), 'success');
        await tick();
      } catch (e) { showToast(e.message, 'error'); }
    });
  });
}
