import { api } from '../api.js';
import { isSimpleMode } from '../components/ui-mode.js';
import { plansVisible } from '../components/plan-nudges.js';
import { on, off, requestScreenshot, startGroupTalk, stopGroupTalk } from '../socket.js';
import { BroadcastTalkClient } from '../lib/talk-client.js';
import { showToast } from '../components/toast.js';
import { esc, livenessBadge, isPlatformAdmin, screenshotUrl, compareVersions, canWrite, hydrateAuthImages } from '../utils.js';
import { mountWallLive } from '../components/wall-live.js';
import { t, tn } from '../i18n.js';
import { confirmDialog, promptDialog } from '../components/library/dialog.js';
import { dismissable } from '../components/transient-overlay.js';
import * as gettingStarted from '../components/getting-started.js';
import { healthWarningText, healthIcon, markedWarnings, worstLevel } from '../components/device-health.js';
import * as whatsNew from '../components/whats-new.js';
import { showDeviceOwnerQRModal } from '../components/device-owner-qr-modal.js';
import { openMoveServerModal } from '../components/move-server-modal.js';
import { openGroupPowerScheduleModal } from '../components/group-power-schedule-modal.js';
import { openGroupOsUpdateModal } from '../components/group-os-update-modal.js';
import { openGroupZonesModal } from '../components/zone-overrides.js';
import { openGroupRulesModal, groupRulesSummary } from '../components/group-rules.js';
import { frameDeviceOutput } from '../lib/device-frame.js';
import { selectedRemoteOrg } from '../components/workspace-switcher.js';
import * as cui from '../components/corporate-ui.js';
import { openDeviceMoveDialog } from '../components/device-move-dialog.js';
import * as screenVerify from '../components/screen-verify.js';
import { wireGroupShareButtons } from '../components/screen-share.js';   // 3.0 multi share
import { mountEmergencyBanner, openRaiseEmergencyDialog } from '../components/emergency-now.js';
import { mountChangesRequested } from '../components/changes-requested-home.js';
import { isPageHiddenNow, isPageReadonlyNow } from '../lib/hidden-pages.js';

const DESTRUCTIVE_COMMANDS = ['reboot', 'shutdown'];
// Command types only — labels resolved through t('dashboard.cmd.<type>')
const GROUP_COMMANDS = [
  { type: 'screen_on' },
  { type: 'screen_off' },
  { type: 'launch' },
  { type: 'update' },
  { type: 'reboot', destructive: true },
  { type: 'shutdown', destructive: true },
  // #312 follow-up: point every device in the group at a new server URL. Not in DESTRUCTIVE_COMMANDS
  // because each panel verifies-then-commits and rolls back an unreachable address, but it takes a
  // URL, so the handler prompts for one instead of firing on select.
  { type: 'set_server_url' },
  // #964: every screen in the group shows its name and a QR to its page for a few seconds.
  { type: 'identify' },
];
const CMD_LABEL_KEY = {
  screen_on: 'dashboard.cmd.screen_on',
  screen_off: 'dashboard.cmd.screen_off',
  launch: 'dashboard.cmd.restart_app',
  update: 'dashboard.cmd.check_update',
  reboot: 'dashboard.cmd.reboot',
  shutdown: 'dashboard.cmd.shutdown',
  set_server_url: 'dashboard.cmd.set_server_url',
  identify: 'dashboard.cmd.identify',
};

let statusHandler = null;
let screenshotHandler = null;
let refreshInterval = null;
let playbackHandler = null;
let playbackStateHandler = null;
// QA verify-2: imported screens waiting for a player (GET /devices waiting_for_player), offered in
// Add screen as "Takes the place of"; and the view's opener for that dialog, for the card button.
let waitingScreens = [];
// QA pass 7: offline screens that had a player; a new player can replace one (a dead panel).
let replaceableScreens = [];
let openAddDeviceDialog = null;
let progressTickInterval = null;
let wallChangedHandler = null;
let connectedHandler = null;
/*
 * ⚠️ DELEGATED DOM LISTENERS ARE TRACKED LIKE THE SOCKET ONES, AND FOR THE SAME REASON.
 *
 * render() is handed `#app`, which is the SAME element on every navigation — only its innerHTML is
 * replaced. A listener attached to a child is discarded with that innerHTML; one attached to the
 * container itself survives, so every visit to the dashboard added another copy.
 *
 * That is not a leak in the abstract. With two copies, "Create group and add" prompts twice and
 * calls api.createGroup twice — two identically named groups, the devices in the second — and
 * "Create Video Wall" builds two walls. Three visits, three of each.
 */
let selectChangeHandler = null;
let selectionActionHandler = null;
let selectionGroupHandler = null;
// device_id -> { content_name, duration_sec, started_at }
const playbackByDevice = new Map();
// Multi-select state for actions on the dashboard cards.
const selectedDeviceIds = new Set();
let selectableGroups = [];
// What head office decides in this workspace (components/corporate-ui.js workspaceCoverage): which
// groups it covers, so a group card can say so instead of offering a playlist the server refuses.
let corpCoverage = null;
// The group commands only org admins may send to a screen head office's playlist drives
// (server/lib/corporate/guard.js GATED_COMMANDS).
const CORP_GATED_GROUP_COMMANDS = ['set_server_url', 'shell', 'install_apk', 'launch', 'kiosk_unlock', 'screen_off', 'shutdown', 'set_screen_timeout'];

function formatTimeAgo(timestamp) {
  if (!timestamp) return t('common.never');
  const seconds = Math.floor(Date.now() / 1000 - timestamp);
  if (seconds < 60) return t('common.just_now');
  if (seconds < 3600) return t('common.minutes_ago', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('common.hours_ago', { n: Math.floor(seconds / 3600) });
  return t('common.days_ago', { n: Math.floor(seconds / 86400) });
}

function formatBytes(value) {
  const mb = value === null || value === undefined ? NaN : Number(value);   // another server may send text here
  if (!Number.isFinite(mb)) return '--';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb} MB`;
}

function renderProgressFor(deviceId) {
  const state = playbackByDevice.get(deviceId);
  document.querySelectorAll(`#progress-${CSS.escape(deviceId)}`).forEach(el => {
    if (!state) { el.style.display = 'none'; return; }
    const elapsed = Math.max(0, (Date.now() - state.started_at) / 1000);
    const name = state.content_name || '';
    const fill = el.querySelector('.device-card-progress-fill');
    const nameEl = el.querySelector('.dcp-name');
    const timeEl = el.querySelector('.dcp-time');
    if (state.duration_sec && state.duration_sec > 0) {
      const remaining = Math.max(0, Math.ceil(state.duration_sec - elapsed));
      const pct = Math.min(100, (elapsed / state.duration_sec) * 100);
      fill.style.width = pct + '%';
      if (nameEl) nameEl.textContent = name;
      if (timeEl) timeEl.textContent = remaining + 's';
    } else {
      // Unknown duration (e.g. video plays to end) — show indeterminate state
      fill.style.width = '100%';
      fill.classList.add('indeterminate');
      if (nameEl) nameEl.textContent = name;
      if (timeEl) timeEl.textContent = '';
    }
    el.style.display = 'block';
  });
}

// #238: a screenshot is the panel's raw framebuffer, so a device set to 90/270 sends a landscape
// image with the content lying on its side — the wall mount is what turns it upright, and the card
// had no stand-in for the mount. Every portrait screen in the fleet therefore looked wrong at a
// glance on the one screen people scan to check the fleet is fine.
//
// Re-run after any render that replaces card markup; the orientation rides on the card so the
// socket handler can re-frame a single card without re-reading the device list.
/*
 * A card opens its screen (or wall) on click; the drag handle, the select box and the links inside
 * a card keep the click to themselves. Listeners, not inline onclick: the dashboard's CSP has
 * script-src-attr 'none'. Runs from frameCardScreenshots, which every card render goes through;
 * the flag keeps a second pass over the same markup from binding twice.
 */
function wireCardClicks(root) {
  const scope = root || document;
  scope.querySelectorAll('[data-card-href]:not([data-click-wired])').forEach((el) => {
    el.dataset.clickWired = '1';
    el.addEventListener('click', () => { window.location.hash = el.dataset.cardHref; });
  });
  scope.querySelectorAll('[data-stop-click]:not([data-click-wired])').forEach((el) => {
    el.dataset.clickWired = '1';
    el.addEventListener('click', (e) => e.stopPropagation());
  });
  // A waiting imported screen's "Pair a player": Add screen, with this screen already chosen.
  scope.querySelectorAll('[data-pair-waiting]:not([data-click-wired])').forEach((el) => {
    el.dataset.clickWired = '1';
    el.addEventListener('click', (e) => { e.stopPropagation(); if (openAddDeviceDialog) openAddDeviceDialog(el.dataset.pairWaiting); });
  });
}

function frameCard(stage) {
  const img = stage && stage.querySelector('img');
  if (img) frameDeviceOutput(stage, img, stage.dataset.orientation);
}

function frameCardScreenshots(root) {
  (root || document).querySelectorAll('.device-card-preview[data-orientation]').forEach(frameCard);
  wireCardClicks(root);
  // GHSA-rvxj (D): card screenshots are data-auth-src (Bearer fetch), never a token in the URL.
  // Every render that replaces card markup already comes through here.
  hydrateAuthImages(root || document);
}

/*
 * #467 — the app version on every card, and which screens are behind.
 *
 * A fleet with OTA turned off (an MDM owns updates) has no other way to find a straggler than
 * opening each display. "Behind" compares an ANDROID player against the APK this server serves
 * (/api/version apk_version) — the only player that APK applies to; a web, Tizen, BrightSign or
 * native player's version is shown but never marked, because nothing here would update it.
 */
let servedApkVersion = null;
let servedApkFetched = false;
async function loadServedApkVersion() {
  if (servedApkFetched) return servedApkVersion;
  servedApkFetched = true;
  try {
    const r = await fetch('/api/version');
    servedApkVersion = (await r.json()).apk_version || null;
  } catch (_) { servedApkVersion = null; }
  return servedApkVersion;
}
/** The "App version" section of the status filter: behind-the-served-APK, then every version in use. */
function fillVersionFilter(devices) {
  const group = document.getElementById('versionFilterGroup');
  if (!group) return;
  const sel = document.getElementById('deviceFilter');
  const keep = sel ? sel.value : '';
  const counts = new Map();
  for (const d of devices) if (d.app_version) counts.set(d.app_version, (counts.get(d.app_version) || 0) + 1);
  const versions = [...counts.keys()].sort((x, y) => {
    const c = compareVersions(y, x);
    return c === null ? String(y).localeCompare(String(x)) : c;
  });
  const behind = devices.filter(isBehindServedApk).length;
  group.innerHTML = (servedApkVersion && behind
    ? `<option value="version:behind">${esc(t('dashboard.filter.version_behind', { version: servedApkVersion, n: behind }))}</option>`
    : '') + versions.map((v) => `<option value="version:=${esc(v)}">v${esc(String(v).replace(/^v/, ''))} (${counts.get(v)})</option>`).join('');
  group.hidden = !group.children.length;
  if (sel && keep && [...sel.options].some((o) => o.value === keep)) sel.value = keep;
}

/** The tag filter: every tag in use on this page, with its screen count. Hidden when none is. */
function fillTagFilter(devices) {
  const sel = document.getElementById('deviceTagFilter');
  if (!sel) return;
  const keep = sel.value;
  const counts = new Map();
  for (const d of devices) for (const tg of (Array.isArray(d.tags) ? d.tags : [])) counts.set(tg, (counts.get(tg) || 0) + 1);
  const tags = [...counts.keys()].sort();
  sel.innerHTML = `<option value="">${esc(t('dashboard.filter.all_tags'))}</option>`
    + tags.map((tg) => `<option value="${esc(tg)}">#${esc(tg)} (${counts.get(tg)})</option>`).join('');
  sel.hidden = !tags.length;
  if (keep && counts.has(keep)) sel.value = keep;
}

function isBehindServedApk(device) {
  if (device.platform_family !== 'android' || !servedApkVersion || !device.app_version) return false;
  const c = compareVersions(device.app_version, servedApkVersion);
  return c !== null && c < 0;
}

/*
 * #467 — which details a card shows, per browser. Battery and Wi-Fi mean little on wall-mounted,
 * mains-powered signage, and a panel that reports a fixed or zero battery reads as a fault to
 * staff. Hidden with a class on the grid (CSS), so toggling never re-renders or re-fetches.
 */
const CARD_FIELDS = ['version', 'battery', 'wifi', 'storage'];
const CARD_FIELDS_KEY = 'st_card_fields_hidden';
function hiddenCardFields() {
  try {
    const v = JSON.parse(localStorage.getItem(CARD_FIELDS_KEY) || '[]');
    return Array.isArray(v) ? v.filter((f) => CARD_FIELDS.includes(f)) : [];
  } catch (_) { return []; }
}
function applyCardFields(root) {
  if (!root) return;
  const hidden = hiddenCardFields();
  for (const f of CARD_FIELDS) root.classList.toggle(`hide-card-${f}`, hidden.includes(f));
}

let mirrorCounts = new Map();   // original id -> number of mirrors in the loaded list

function mirrorBadge(device) {
  const n = mirrorCounts.get(device.id) || 0;
  const label = device.mirror_of ? t('dashboard.mirror_badge') : (n ? tn('dashboard.mirrors_badge', n) : '');
  if (!label) return '';
  return ` <span class="device-mirror-badge" title="${esc(t('dashboard.mirror_badge_tip'))}" style="margin-inline-start:6px;font-size:11px;color:var(--text-secondary);background:var(--bg-primary);padding:1px 6px;border-radius:8px;vertical-align:middle">${esc(label)}</span>`;
}

/*
 * The ambient-sensor badge is an embedded-panel feature (#7, SHT40). Other players may report a
 * temperature too (an SoC reading on the device page), and their cards stay as they were.
 */
function isEmbeddedCard(device) {
  return device.client_type === 'embedded' || String(device.platform || '').toLowerCase().includes('embedded');
}

function renderDeviceCard(device) {
  // ⚠️ NOT named screenshotUrl: that is the imported helper, and a const of the same name shadows
  // it in this scope — the call below would hit the temporal dead zone and throw before rendering
  // a single card. The same class of crash as the boot TDZ that took production down.
  const shotSrc = device.screenshot_path
    ? screenshotUrl(device.id, device.screenshot_at || '')
    : null;

  const checked = selectedDeviceIds.has(device.id);
  // A panel that cannot capture its own screen is not asked to, every 30 seconds, forever. The
  // list now carries the RESOLVED capability set (routes/devices.js), so a device that declares
  // nothing still reads as its platform baseline and keeps being polled exactly as today.
  // Nor is a display whose preview is set to 'manual' or 'off' (server lib/device-preview.js, which
  // refuses the request anyway): the grid's 30-second refresh is automatic.
  const canShot = (!Array.isArray(device.capabilities) || device.capabilities.includes('remote.screenshot'))
    && (device.preview_mode_effective || device.preview_mode || 'auto') === 'auto';
  const behind = isBehindServedApk(device);
  // A 0% battery that is not charging, on a screen that is running, is no battery at all: a
  // mains-powered panel reporting the field it has no hardware for. Shown, it reads as a fault.
  const realBattery = device.battery_level !== null && device.battery_level !== undefined
    && !(Number(device.battery_level) === 0 && !device.battery_charging);
  return `
    <div class="device-card${checked ? ' selected' : ''}" draggable="true" data-device-id="${esc(device.id)}" data-device-name="${esc(device.name)}" data-can-screenshot="${canShot ? '1' : '0'}" data-app-version="${esc(device.app_version || '')}" data-behind="${behind ? '1' : '0'}" data-tags="${esc((Array.isArray(device.tags) ? device.tags : []).join(' '))}" data-card-href="/device/${esc(device.id)}">
      <span class="device-card-drag" title="${esc(t('dashboard.drag_to_reorder'))}" data-stop-click>⠿</span>
      <label class="device-card-select" title="${t('dashboard.select_for_wall')}" data-stop-click>
        <input type="checkbox" class="device-select-cb" data-device-id="${esc(device.id)}"${checked ? ' checked' : ''}>
      </label>
      <div class="device-card-preview" id="preview-${esc(device.id)}" data-orientation="${esc(device.orientation || 'landscape')}">
        ${shotSrc
          ? `<img data-auth-src="${esc(shotSrc)}" alt="${esc(t('dashboard.screenshot_alt'))}">`
          : `<div class="no-preview">
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
                <line x1="8" y1="21" x2="16" y2="21"/>
                <line x1="12" y1="17" x2="12" y2="21"/>
              </svg>
              <span>${t('dashboard.no_preview')}</span>
            </div>`
        }
        ${worstLevel(device) === 'error' ? `
        <div class="device-health-alert" title="${esc(markedWarnings(device).map((w) => healthWarningText(w)).join('\n'))}" style="position:absolute;top:8px;left:8px;display:inline-flex;align-items:center;gap:5px;background:rgba(0,0,0,0.78);color:#fff;border:1px solid var(--danger);padding:3px 8px 3px 5px;border-radius:999px;font-size:11px;font-weight:600">
          ${healthIcon('error', 14)}${esc(t('device.health.needs_attention'))}
        </div>` : ''}
        <div class="device-card-status is-liveness">
          ${(() => { const b = livenessBadge(device, { short: true }); return `<span class="device-status-badge ${b.state}" data-liveness="${b.state}" data-offline-reason="${esc(b.reason)}"${b.title ? ` title="${esc(b.title)}"` : ''}>${esc(b.label)}</span>`; })()}
        </div>
        ${device.waiting_for_player ? `
        <div class="device-card-waiting" style="position:absolute;bottom:8px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;background:rgba(0,0,0,0.85);color:#f59e0b;padding:6px 12px;border-radius:6px;font-size:12px;font-weight:600;white-space:nowrap">
          <span>${esc(t('dashboard.waiting_for_player'))}</span>
          ${canWrite() ? `<button type="button" class="btn btn-primary btn-sm" data-pair-waiting="${esc(device.id)}">${esc(t('dashboard.pair_player_btn'))}</button>` : ''}
        </div>` : ''}
        ${device.status === 'provisioning' && device.pairing_code && !device.waiting_for_player ? `
        <div style="position:absolute;bottom:8px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.85);color:#f59e0b;padding:4px 12px;border-radius:6px;font-size:13px;font-weight:600;letter-spacing:2px;font-family:monospace">
          ${esc(device.pairing_code)}
        </div>` : ''}
        <div class="device-card-progress" id="progress-${esc(device.id)}" style="display:none">
          <div class="device-card-progress-label"><span class="dcp-name"></span><span class="dcp-time"></span></div>
          <div class="device-card-progress-track"><div class="device-card-progress-fill"></div></div>
        </div>
      </div>
      <div class="device-card-body">
        <div class="device-card-name">${esc(device.name)}${mirrorBadge(device)}${device.orphan_count > 0 ? `
          <span class="device-orphan-badge" title="${esc(tn('dashboard.device_orphan_tip', Number(device.orphan_count)))}" style="margin-inline-start:6px;display:inline-flex;align-items:center;gap:3px;font-size:11px;color:var(--danger);vertical-align:middle">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>${esc(Number(device.orphan_count))}
          </span>` : ''}${device.ota_status === 'manual_update_required' ? `
          <span class="device-ota-badge" title="${esc(t('dashboard.device_ota_stuck', { version: device.ota_target_version || '?', n: device.ota_attempts || 0 }))}" style="margin-inline-start:6px;display:inline-flex;align-items:center;gap:3px;font-size:11px;color:var(--warning);vertical-align:middle">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>update
          </span>` : ''}${healthBadge(device)}</div>
        <div class="device-card-verify" data-sv-device="${esc(device.id)}"></div>${Array.isArray(device.tags) && device.tags.length ? `
        <div class="device-card-tags" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:2px">${device.tags.slice(0, 4).map((tg) => `<span style="font-size:10px;color:var(--text-secondary);background:var(--bg-primary);padding:1px 6px;border-radius:8px">#${esc(tg)}</span>`).join('')}${device.tags.length > 4 ? `<span style="font-size:10px;color:var(--text-muted)">+${device.tags.length - 4}</span>` : ''}</div>` : ''}
        ${device.plan_paused ? (plansVisible()
          ? `<a class="device-plan-paused" href="#/billing?from=paused_screen" data-stop-click>⏸ ${esc(t(device.plan_paused.reason === 'trial_expired' ? 'dashboard.plan_paused.trial_expired' : 'dashboard.plan_paused.device_limit'))}</a>`
          : `<span class="device-plan-paused">⏸ ${esc(t('dashboard.plan_paused.device_limit'))}</span>`) : ''}
        ${device.owner_name || device.owner_email ? `<div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-1px">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
          </svg>
          ${esc(device.owner_name || device.owner_email)}
        </div>` : ''}
        <div class="device-card-meta">
          <div class="meta-item">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
            </svg>
            ${esc(formatTimeAgo(device.last_heartbeat))}
          </div>
          ${device.app_version ? `
          <div class="meta-item meta-version${behind ? ' is-behind' : ''}" data-card-field="version" title="${esc(behind
            ? t('dashboard.app_behind_tip', { version: servedApkVersion })
            : t('dashboard.app_version_tip'))}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>
            </svg>
            v${esc(String(device.app_version).replace(/^v/, ''))}${behind ? ' ↓' : ''}
          </div>` : ''}${device.ota_failure_current && device.ota_failure_current.code === 'signature_mismatch' ? `
          <div class="meta-item" style="color:var(--danger)" title="${esc(t('device.apk.signature_mismatch', { version: device.ota_failure_current.version || '?' }))}">
            ${esc(t('dashboard.apk_key_mismatch'))}
          </div>` : ''}
          ${realBattery ? `
          <div class="meta-item" data-card-field="battery">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="1" y="6" width="18" height="12" rx="2" ry="2"/><line x1="23" y1="13" x2="23" y2="11"/>
            </svg>
            ${esc(device.battery_level)}%
          </div>` : ''}
          ${device.wifi_rssi ? `
          <div class="meta-item" data-card-field="wifi">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/>
              <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>
            </svg>
            ${esc(device.wifi_rssi)} dBm
          </div>` : ''}
          ${device.storage_free_mb ? `
          <div class="meta-item" data-card-field="storage">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/>
              <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>
            </svg>
            ${formatBytes(device.storage_free_mb)} free
          </div>` : ''}
          ${(isEmbeddedCard(device) && (device.temperature_c != null || device.humidity != null)) ? `
          <div class="meta-item" data-card-field="sensors" title="${device.temperature_c != null ? esc(device.temperature_c) + '°C' : ''}${device.temperature_c != null && device.humidity != null ? ' · ' : ''}${device.humidity != null ? esc(t('device.info.humidity_value', { n: device.humidity })) : ''}">
            <span style="font-size:11px;margin-inline-end:2px">🌡️</span>
            ${device.temperature_c != null ? `${esc(device.temperature_c)}°C` : ''}${device.temperature_c != null && device.humidity != null ? ' · ' : ''}${device.humidity != null ? `${esc(device.humidity)}%` : ''}
          </div>` : ''}
        </div>
      </div>
    </div>
  `;
}

// A wall's card shows the WALL: every panel's screenshot where it hangs (components/wall-live.js),
// refreshed on the same 30s cadence as the screen cards — the way a screen's card shows the screen.
let wallLiveMounts = [];
function mountWallCards(walls, devices) {
  for (const m of wallLiveMounts) m.destroy();
  wallLiveMounts = [];
  for (const w of walls) {
    const host = document.querySelector(`.wall-card[data-wall-id="${CSS.escape(w.id)}"] .wall-card-live`);
    if (host && (w.devices || []).length) wallLiveMounts.push(mountWallLive(host, { wall: w, devices, live: true, refreshMs: 30000, compact: true }));
  }
}

function renderWallCard(wall) {
  // Compose a tiny grid preview using the wall's actual cols×rows. Each cell
  // is filled (assigned) or hollow (empty slot).
  const cells = [];
  for (let r = 0; r < wall.grid_rows; r++) {
    for (let c = 0; c < wall.grid_cols; c++) {
      const dev = (wall.devices || []).find(d => d.grid_col === c && d.grid_row === r);
      cells.push(`<div class="wall-card-cell${dev ? ' filled' : ''}" title="${dev ? esc(dev.device_name) : '[' + c + ',' + r + ']'}"></div>`);
    }
  }
  const members = wall.devices || [];
  const onlineCount = members.filter(d => d.device_status === 'online').length;
  const allUp = onlineCount === members.length && members.length > 0;
  return `
    <div class="device-card wall-card" data-wall-id="${wall.id}" data-card-href="#/wall/${esc(wall.id)}">
      <div class="device-card-preview wall-card-preview">
        ${(wall.devices || []).length
          ? `<div class="wall-card-live" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:6px"></div>`
          : `<div class="wall-card-grid" style="grid-template-columns:repeat(${wall.grid_cols},1fr);grid-template-rows:repeat(${wall.grid_rows},1fr)">${cells.join('')}</div>`}
        <div class="device-card-status">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
          <span>${(wall.devices || []).length ? (wall.devices.length + '-panel') : wall.grid_cols + '×' + wall.grid_rows} wall</span>
        </div>
      </div>
      <div class="device-card-body">
        <div class="device-card-name">${esc(wall.name)}</div>
        <div class="device-card-meta">
          <div class="meta-item">${esc(tn('dashboard.wall.tiles', members.length))}</div>
          <div class="meta-item" style="color:${allUp ? 'var(--success)' : 'var(--danger, #e5484d)'}">${esc(allUp ? t('dashboard.wall.all_online') : t('dashboard.wall.some_online', { online: onlineCount, total: members.length }))}</div>
        </div>
        <!-- #235: a wall replaces its members' cards, so without this strip one dead panel of a
             four-panel wall is invisible from the dashboard. Each chip links straight to the
             device page — being in a wall must not cost device-level visibility. -->
        <div class="wall-card-members" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:8px">
          ${members.map(d => `
            <a class="wall-card-member" href="#/device/${esc(d.device_id)}" data-member-device-id="${esc(d.device_id)}" data-stop-click
               title="${esc(t('dashboard.wall.member_title', { name: d.device_name, status: d.device_status || 'unknown' }))}"
               style="display:inline-flex;align-items:center;gap:4px;max-width:120px;padding:1px 6px;border:1px solid var(--border);border-radius:10px;font-size:10px;color:var(--text-secondary);text-decoration:none">
              <span class="status-dot ${esc(d.device_status || 'offline')}" style="display:inline-block;flex-shrink:0"></span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.device_name)}</span>
            </a>`).join('')}
        </div>
        ${wallWaitingStrip(members)}
      </div>
    </div>
  `;
}

/*
 * QA pass 6: an imported wall's panels wait for players like any imported screen, but the wall card
 * replaces their cards, so the "Pair a player" action the import note points at is offered here too
 * (one per waiting panel, Add screen with that panel already chosen; wired in wireCardClicks).
 */
function wallWaitingStrip(members) {
  const waiting = members.filter((m) => waitingScreens.some((w) => w.id === m.device_id));
  if (!waiting.length) return '';
  return `<div class="wall-card-waiting" style="margin-top:8px;font-size:12px">
    <div style="color:var(--text-secondary);margin-bottom:4px">${esc(t('dashboard.waiting_for_player'))}</div>
    ${canWrite() ? `<div style="display:flex;flex-wrap:wrap;gap:4px">${waiting.map((m) => `<button type="button" class="btn btn-primary btn-sm" data-pair-waiting="${esc(m.device_id)}" title="${esc(m.device_name)}">${esc(t('dashboard.pair_player_btn'))} (${esc(m.device_name)})</button>`).join('')}</div>` : ''}
  </div>`;
}

function getGroupPlaylistLabel(devices, playlists) {
  const playlistMap = new Map((playlists || []).map(p => [p.id, p]));
  const assigned = devices.filter(d => d.playlist_id).map(d => d.playlist_id);
  if (assigned.length === 0) return '';
  const unique = [...new Set(assigned)];
  if (unique.length === 1) {
    const pl = playlistMap.get(unique[0]);
    return pl ? esc(pl.name) : t('dashboard.unknown_playlist');
  }
  return t('dashboard.mixed_playlists');
}

/*
 * Head office on a group card (spec §7.10): "Head office: {name}" when its playlist covers the
 * group, in place of the playlist picker (assigning one would be refused: CORPORATE_OVERRIDE), and
 * how many synced members drop out because they have their own slot content.
 */
function corpGroupBadge(group) {
  const g = corpCoverage && corpCoverage.groups && corpCoverage.groups[group.id];
  if (!g) return '';
  if (!g.covered) return cui.chip(tn('corp.group.partial', g.mandated_members), 'hq', t('corp.tip.locked'), { lock: true });
  return cui.chip(g.dark ? t('corp.badge.dark') : t('corp.group.badge', { name: g.playlist_name || '' }), g.dark ? 'dark' : 'hq', t('corp.group.badge_tip', { target: g.target_label || '' }), { lock: true })
    + (g.sync_excluded ? ` <span style="font-size:11px;color:var(--warning)">${esc(tn('corp.group.sync_excluded', g.sync_excluded))}</span>` : '');
}
const corpGroupCovered = (group) => !!(corpCoverage && corpCoverage.groups && corpCoverage.groups[group.id] && corpCoverage.groups[group.id].covered);

// The effective protocol by the name the Sync menu gives it ("Standard"), not the internal id.
function syncEffectiveLabel(backend) {
  const key = 'dashboard.group_sync.effective_' + backend;
  const label = t(key);
  return label === key ? backend : label;
}
// The server sends an English reason plus a code; translate the code, fall back to the English
// (a newer server may send a code this bundle does not know yet).
function syncReasonText(g) {
  if (!g || !g.sync_reason) return '';
  const key = 'dashboard.group_sync.reason_' + (g.sync_reason_code || '');
  if (!g.sync_reason_code) return g.sync_reason;
  const text = g.sync_reason_code === 'non_brightsign' ? tn(key, g.sync_reason_count || 0) : t(key);
  return text.startsWith(key) ? g.sync_reason : text;
}

function renderGroupSection(group, devices, playlists) {
  const onlineCount = devices.filter(d => d.status === 'online').length;
  const playlistLabel = corpGroupCovered(group) ? '' : getGroupPlaylistLabel(devices, playlists);
  return `
    <div class="group-section" data-group-id="${group.id}" style="margin-bottom:24px">
      <!-- Both halves wrap: with the Auto: badge and the Sync controls showing, a 1440px-wide window
           had no room for one line and squeezed the name onto two lines and the badges into a column. -->
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 12px;margin-bottom:10px;padding:8px 12px;background:var(--bg-secondary);border-radius:8px;border-inline-start:4px solid ${esc(group.color || '#3B82F6')}">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-width:0">
          <strong style="font-size:15px;white-space:nowrap">${esc(group.name)}</strong>
          <span style="color:var(--text-muted);font-size:12px;white-space:nowrap">${tn('dashboard.devices_count', devices.length)} &middot; ${t('dashboard.online_count', { n: onlineCount })}</span>
          ${playlistLabel ? `<span style="font-size:11px;color:var(--text-secondary);background:var(--bg-primary);padding:2px 8px;border-radius:10px;white-space:nowrap">${t('dashboard.playlist_label', { name: playlistLabel })}</span>` : ''}
          ${corpGroupBadge(group)}
          ${group.rules ? `<span style="font-size:11px;color:var(--accent, #3B82F6);background:var(--bg-primary);padding:2px 8px;border-radius:10px" title="${esc(t('grouprules.badge_hint'))}">${esc(t('grouprules.badge', { summary: groupRulesSummary(group.rules) }))}</span>` : ''}
        </div>
        <div style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;align-items:center;margin-inline-start:auto">
          ${devices.length > 0 && corpGroupCovered(group) ? `<button type="button" class="btn btn-secondary btn-sm corp-group-why" data-group-id="${group.id}" style="padding:4px 8px;font-size:12px;white-space:nowrap">${cui.LOCK_SVG} ${esc(t('corp.group.why'))}</button>` : ''}
          ${devices.length > 0 ? `
          ${corpGroupCovered(group) ? '' : `<select class="input group-playlist-select" data-group-id="${group.id}" data-group-name="${esc(group.name)}" style="width:160px;padding:4px 8px;font-size:12px;background:var(--bg-input)">
            <option value="">${t('dashboard.set_playlist_placeholder')}</option>
            ${(playlists || []).map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.status === 'draft' ? ' ' + t('dashboard.draft_suffix') : ''}</option>`).join('')}
          </select>`}
          <select class="input group-cmd-select" data-group-id="${group.id}" data-group-name="${esc(group.name)}" data-device-count="${devices.length}" style="width:150px;padding:4px 8px;font-size:12px;background:var(--bg-input)">
            <option value="">${t('dashboard.send_command_placeholder')}</option>
            ${GROUP_COMMANDS.map(c => `<option value="${c.type}" ${c.destructive ? 'style="color:var(--danger)"' : ''}>${t(CMD_LABEL_KEY[c.type])}</option>`).join('')}
          </select>
          ` : ''}
          ${devices.length > 0 ? `
          ${corpGroupCovered(group) ? '' : `<!-- #1094: the group's own playlist in one zone (components/zone-overrides.js). -->
          <button type="button" class="btn btn-secondary btn-sm group-zones-btn" data-group-id="${esc(group.id)}" data-group-name="${esc(group.name)}"
                  data-playlist-id="${esc(group.playlist_id || '')}" data-advanced-ui style="padding:4px 8px;font-size:12px;white-space:nowrap">
            ${esc(t('zones.override.group_btn'))}
          </button>`}
          <!-- The weekly backlight schedule for every member that does not have its own. Opens the
               SAME editor the device page uses; see components/group-power-schedule-modal.js. -->
          <button class="btn btn-secondary btn-sm group-power-btn" data-group-id="${group.id}" data-group-name="${esc(group.name)}"
                  style="padding:4px 8px;font-size:12px;white-space:nowrap" title="${esc(t('power.section_title'))}">
            ${t('power.group_button')}
          </button>
          ${group.os_capable > 0 ? `<!-- OS updates for the members without a policy of their own (components/group-os-update-modal.js). -->
          <button type="button" class="btn btn-secondary btn-sm group-os-update-btn" data-group-id="${esc(group.id)}" data-advanced-ui
                  style="padding:4px 8px;font-size:12px;white-space:nowrap" title="${esc(t('os_updates.group_modal.hint'))}">
            ${esc(t('os_updates.group_button'))}
          </button>` : ''}
          <!-- 3.0 multi share: revealed by wireGroupShareButtons when the feature is on and a member can show one. -->
          <button type="button" class="btn btn-secondary btn-sm" data-group-share="${esc(group.id)}" data-group-name="${esc(group.name)}"
                  data-share-capable="${devices.filter((d) => Array.isArray(d.capabilities) && d.capabilities.includes('remote.screen_share')).length}"
                  style="display:none;padding:4px 8px;font-size:12px;white-space:nowrap">&#128421;&#65039; ${esc(t('screen_share.group.button'))}</button>
          <label class="group-sync-label" style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text-secondary);cursor:pointer;white-space:nowrap" title="${esc(t('dashboard.group_sync.hint'))}">
            <input type="checkbox" class="group-sync-cb" data-group-id="${group.id}" ${group.sync_enabled ? 'checked' : ''}> ${t('dashboard.group_sync.label')}
          </label>
          ${group.sync_enabled ? `
          <select class="input group-backend-select" data-group-id="${group.id}" style="width:130px;padding:4px 8px;font-size:12px;background:var(--bg-input)" title="${esc(t('dashboard.group_sync.backend_hint'))}">
            <option value="auto" ${(group.sync_backend || 'auto') === 'auto' ? 'selected' : ''}>${t('dashboard.group_sync.backend_auto')}</option>
            <option value="screentinker" ${group.sync_backend === 'screentinker' ? 'selected' : ''}>${t('dashboard.group_sync.backend_screentinker')}</option>
            <option value="brightsign" ${group.sync_backend === 'brightsign' ? 'selected' : ''}>${t('dashboard.group_sync.backend_brightsign')}</option>
          </select>
          ${group.sync_effective ? `
          <span style="font-size:11px;color:${group.sync_downgraded ? 'var(--warning, #d97706)' : 'var(--text-muted)'};white-space:nowrap"
                title="${esc(syncReasonText(group))}">${group.sync_downgraded ? '&#9888; ' : ''}${esc(syncEffectiveLabel(group.sync_effective))}${syncReasonText(group) ? ' — ' + esc(syncReasonText(group)) : ''}</span>` : ''}
          <button class="btn group-resync-btn" data-group-id="${group.id}" style="padding:4px 10px;font-size:12px" title="${esc(t('dashboard.group_sync.resync_hint'))}">${t('dashboard.group_sync.resync')}</button>` : ''}
          ` : ''}
          <!-- #talk broadcast: PA to every device in this group. Hidden until live video is confirmed. -->
          <button class="btn talk-scope-btn" data-scope-kind="group" data-group-id="${group.id}" style="display:none;padding:4px 10px;font-size:12px">🎙️ ${t('dashboard.talk_group')}</button>
          <button class="btn btn-secondary btn-sm group-rules-btn" data-group-id="${group.id}" style="padding:4px 8px;font-size:12px;white-space:nowrap" title="${esc(t('grouprules.button_hint'))}">${t(group.rules ? 'grouprules.button_edit' : 'grouprules.button')}</button>
          <button class="btn" data-group-delete="${group.id}" style="padding:4px 8px;font-size:12px;color:var(--danger)" title="${t('dashboard.delete_group_tooltip')}">&#x2715;</button>
        </div>
      </div>
      ${renderSelectionBar(group.id, group.id)}
      <div class="device-grid">
        ${devices.length > 0 ? devices.map(renderDeviceCard).join('') : `<div style="color:var(--text-muted);font-size:13px;padding:8px 12px">${t('dashboard.no_devices_in_group')}</div>`}
      </div>
    </div>
  `;
}


/*
 * ⚠️ A BULK ACTION THAT PART-SUCCEEDS MUST SAY SO.
 *
 * These were `Promise.all`, which rejects on the FIRST failure — so one screen refusing left the
 * others already moved, showed a single error toast, and told the operator nothing about which had
 * gone through. They then either repeat the whole action or assume none of it worked; both are
 * wrong, and "mostly worked" reported as "failed" is the version that gets a wall rebuilt from a
 * half-changed estate.
 *
 * ⚠️ Also serialised in small batches rather than fired all at once. "Select all" on a large site
 * is several hundred devices, and several hundred simultaneous requests is a burst this product has
 * been bitten by before (#142, #146) — from its own reconnect storms rather than from the UI, but
 * the server on the receiving end does not care which end it came from.
 */
async function runBulk(ids, fn, { batchSize = 8 } = {}) {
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

/** One sentence covering both outcomes, so a partial result is never reported as a total one. */
function reportBulk(done, failed, successKey) {
  if (!failed.length) { showToast(tn(successKey, done.length), 'success'); return; }
  const first = failed[0].reason;
  showToast(done.length
    ? t('dashboard.bulk_partial', { done: done.length, failed: failed.length, reason: first })
    : first, done.length ? 'warning' : 'error');
}

function renderSelectionBar(scope, groupId = null) {
  return `
    <div class="selection-bar" data-selection-scope="${esc(scope)}"${groupId ? ` data-group-id="${esc(groupId)}"` : ''} style="display:none;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;margin:0 0 10px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px">
      <span class="selection-count" style="font-weight:500;font-size:13px;margin-inline-end:4px"></span>
      <button class="btn btn-primary btn-sm" data-selection-action="all">${t('dashboard.select_all')}</button>
      <button class="btn btn-primary btn-sm" data-selection-action="invert">${t('dashboard.invert_selection')}</button>
      <button class="btn btn-primary btn-sm" data-selection-action="cancel">${t('dashboard.cancel_selection')}</button>
      <span class="selection-bar-divider" aria-hidden="true"></span>
      ${groupId
        ? `<button class="btn btn-primary btn-sm" data-selection-action="remove"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line></svg>${t('dashboard.remove_from_group')}</button>`
        : `<details class="selection-group-menu">
            <summary class="btn btn-primary btn-sm"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>${t('dashboard.add_to_group')} <span aria-hidden="true">&#x25BE;</span></summary>
            <div class="selection-group-menu-panel">
              ${selectableGroups.map(g => `<button type="button" data-selection-group-id="${esc(g.id)}">${esc(g.name)}</button>`).join('')}
              <div class="selection-group-menu-divider"></div>
              <button type="button" class="selection-group-menu-create" data-selection-create-group>${t('dashboard.create_group_and_add')}</button>
            </div>
          </details>`}
      <button class="btn btn-primary btn-sm" data-selection-action="wall">${t('dashboard.create_wall')}</button>
      <button class="btn btn-secondary btn-sm" data-selection-action="move-workspace">${t('move.button')}</button>
    </div>
  `;
}

/*
 * Asks, once, whether this install will share its screen count. Only a platform admin sees it,
 * and only while the decision is genuinely unmade — BOTH answers persist, so it never returns
 * after an update. Re-prompting is how telemetry earns its reputation and gets patched out.
 */
export async function renderStatsPrompt(container) {
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  if (!isPlatformAdmin(user)) return;

  let info;
  try { info = await api.adminGetTelemetry(); } catch { return; }
  if (info.state !== 'unasked') return;

  const el = document.createElement('div');
  el.className = 'settings-section';
  el.style.cssText = 'margin-bottom:16px;display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap';
  el.innerHTML = `
    <div style="flex:1;min-width:260px">
      <strong>${esc(t('stats.prompt.title'))}</strong>
      <p style="color:var(--text-muted);font-size:13px;margin:6px 0 0">${esc(t('stats.prompt.body'))}</p>
    </div>
    <div style="display:flex;gap:8px">
      <button class="btn btn-primary btn-sm" id="statsYes">${esc(t('stats.prompt.share'))}</button>
      <button class="btn btn-secondary btn-sm" id="statsNo">${esc(t('stats.prompt.no'))}</button>
    </div>
  `;
  container.prepend(el);

  const answer = async (enabled) => {
    try { await api.adminSetTelemetry(enabled); } catch { /* leave it unasked; it can ask again later */ return; }
    el.remove();
    if (enabled) showToast(t('stats.prompt.thanks'), 'success');
  };
  el.querySelector('#statsYes').addEventListener('click', () => answer(true));
  el.querySelector('#statsNo').addEventListener('click', () => answer(false));
}

export function render(container) {
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1>${t('dashboard.title')} <span class="help-tip" data-tip="${t('dashboard.help_tip')}">?</span></h1>
        <div class="subtitle">${t('dashboard.subtitle')}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <!-- #talk broadcast: PA to every device in the workspace. Hidden until we confirm live video
             is available (see wireTalkScopeButtons). -->
        <button class="btn btn-secondary talk-scope-btn" data-scope-kind="workspace" style="display:none">🎙️ ${t('dashboard.talk_all')}</button>
        <!-- #312 follow-up: move EVERY device in the workspace to a new server address. Shown only to
             a workspace admin (server also enforces it); opens a warning + type-to-commit modal.
             Each panel verifies-then-commits and rolls back an unreachable address. -->
        <!-- #964: every screen in the workspace shows its name and a QR to its page for a few seconds.
             Admins only, like the move above: the workspace command route enforces it. -->
        ${currentWorkspaceCanAdmin() ? `<button class="btn btn-secondary" id="wsIdentifyBtn" data-advanced-ui title="${esc(t('dashboard.ws_identify_tip'))}">🪪 ${t('dashboard.ws_identify')}</button>` : ''}
        ${currentWorkspaceCanAdmin() ? `<button class="btn btn-secondary" id="wsSetServerUrlBtn" data-advanced-ui title="${t('dashboard.ws_set_server_url_tip')}">🔗 ${t('dashboard.ws_set_server_url')}</button>` : ''}
        <!-- QA pass 3 (journey-f2): an emergency alert, one click from the Screens page. -->
        <button class="btn btn-secondary" id="raiseEmergencyBtn" hidden style="color:#dc2626;border-color:#dc2626">${esc(t('emergency_now.button'))}</button>
        <button class="btn btn-primary" id="addDeviceBtn" ${canWrite() && !isPageReadonlyNow('dashboard') ? '' : 'hidden'}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
          ${t('dashboard.add')}
        </button>
      </div>
    </div>
    <div id="emergencyLive"></div>
    <div id="changesRequestedHome"></div>
    <div id="whatsNew"></div>
    <div id="gettingStarted"></div>
      <div id="dashStats" class="dash-stats-row" style="display:flex;gap:12px;margin-bottom:16px"></div>
    <!-- 3.0: .dash-toolbar wraps, and stacks at phone width (main.css); the power-user filters are
         data-advanced-ui, hidden in the simple menu mode (components/ui-mode.js). -->
    <div class="dash-toolbar">
      <input type="text" id="deviceSearch" class="input" placeholder="${t('dashboard.search')}" style="max-width:300px">
      <select id="deviceFilter" class="input" style="width:180px;background:var(--bg-input)">
        <option value="">${t('dashboard.all_status')}</option>
        <option value="healthy">${t('device.liveness.healthy')}</option>
        <option value="degraded">${t('device.liveness.degraded')}</option>
        <option value="offline">${t('device.liveness.offline')}</option>
        <optgroup label="${t('dashboard.filter.offline_by_reason')}">
          <option value="offline:silent">${t('dashboard.filter.offline_silent')}</option>
          <option value="offline:crashed">${t('dashboard.filter.offline_crashed')}</option>
          <option value="offline:clean_exit">${t('dashboard.filter.offline_clean')}</option>
        </optgroup>
        <optgroup id="versionFilterGroup" label="${t('dashboard.filter.by_version')}" hidden></optgroup>
      </select>
      <select id="deviceTagFilter" class="input" style="width:160px;background:var(--bg-input)" hidden title="${esc(t('dashboard.filter.by_tag'))}"></select>
      <details class="card-fields-menu" id="cardFieldsMenu" data-advanced-ui>
        <summary class="btn btn-secondary btn-sm">${t('dashboard.card_fields')}</summary>
        <div class="card-fields-pop">
          ${['version', 'battery', 'wifi', 'storage'].map((f) => `
            <label><input type="checkbox" data-card-field-toggle="${f}"> ${t('dashboard.field.' + f)}</label>`).join('')}
        </div>
      </details>
      <!-- #106 reordering has existed since 2.1, and a customer still asked "is it possible to
           reorder the screens?". A feature nobody can see is a feature nobody has. -->
      <span class="dash-drag-hint" data-advanced-ui>${t('dashboard.drag_hint')}</span>
    </div>
    <div id="groupedDevices"></div>
  `;

  // #312 follow-up: move every device in the workspace to a new server address (server relocation).
  // The button only renders for a workspace admin; the /command route enforces admin too. The modal
  // is a warning + type-the-workspace-name commit, because this is a whole-workspace blast radius.
  container.querySelector('#wsSetServerUrlBtn')?.addEventListener('click', () => {
    const ws = currentWorkspaceInfo();
    if (!ws?.id) { showToast(t('dashboard.ws_set_server_url_no_ws'), 'error'); return; }
    openMoveServerModal({
      workspaceName: ws.name || '',
      deviceCount: ws.device_count || 0,
      suggestedUrl: window.location.origin,
      onConfirm: async (url) => {
        const r = await api.sendWorkspaceCommand(ws.id, 'set_server_url', { url });
        let msg = t('dashboard.toast.command_sent', { cmd: t('dashboard.cmd.set_server_url'), sent: r.sent, total: r.total });
        if (r.unsupported > 0) msg += ' ' + t('dashboard.toast.command_unsupported_n', { n: r.unsupported });
        showToast(msg, r.unsupported > 0 || r.offline > 0 ? 'warning' : 'success');
      },
    });
  });

  // #964: identify every screen in the workspace. Harmless (an overlay for a few seconds), so no
  // confirmation; screens that cannot show it are counted as unsupported, offline ones are skipped.
  container.querySelector('#wsIdentifyBtn')?.addEventListener('click', async () => {
    const ws = currentWorkspaceInfo();
    if (!ws?.id) { showToast(t('dashboard.ws_set_server_url_no_ws'), 'error'); return; }
    try {
      const r = await api.sendWorkspaceCommand(ws.id, 'identify', {});
      let msg = t('dashboard.toast.command_sent', { cmd: t('dashboard.cmd.identify'), sent: r.sent, total: r.total });
      if (r.unsupported > 0) msg += ' ' + t('dashboard.toast.command_unsupported_n', { n: r.unsupported });
      showToast(msg, r.unsupported > 0 || r.offline > 0 ? 'warning' : 'success');
    } catch (e) {
      showToast(e.message || t('dashboard.ws_identify_failed'), 'error');
    }
  });

  // QA pass 3 (journey-f2): while an emergency alert is on the screens, say so here, with End now.
  const emergencyHost = container.querySelector('#emergencyLive');
  // QA pass 7 (fresh7-3): the banner shows for everyone who sees Screens, Automation hidden or not
  // (the server keeps GET /api/automation/emergency open for them). Raise is shown once the server
  // says this person may raise one (a workspace admin, Automation not hidden: can_raise).
  mountEmergencyBanner(emergencyHost).then((st) => {
    const b = container.querySelector('#raiseEmergencyBtn');
    if (b) b.hidden = !(st && st.can_raise && canWrite('admin') && !isPageHiddenNow('automation'));
  });
  container.querySelector('#raiseEmergencyBtn')?.addEventListener('click', async () => {
    if (await openRaiseEmergencyDialog()) mountEmergencyBanner(emergencyHost);
  });
  // QA pass 8: the person's own items a reviewer sent back, with the comment and a link.
  mountChangesRequested(container.querySelector('#changesRequestedHome'));

  /*
   * QA verify-2: "Takes the place of". Filled from the waiting imported screens each time the dialog
   * opens; hidden when there are none. Options are built as elements, so a screen's name is text.
   */
  function fillReplacesSelect(preselectId) {
    const group = document.getElementById('replacesGroup');
    const sel = document.getElementById('replacesSelect');
    if (!group || !sel) return;
    sel.textContent = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = t('add_display.replaces_none');
    sel.appendChild(none);
    // Two kinds, labelled apart: imported screens waiting for a player, and (QA pass 7) offline
    // screens that had a player, which this one replaces (a dead screen or wall panel).
    const addGroup = (label, list, kind) => {
      if (!list.length) return;
      const og = document.createElement('optgroup');
      og.label = label;
      for (const d of list) {
        const o = document.createElement('option');
        o.value = d.id;
        o.dataset.kind = kind;
        o.textContent = d.name || d.id;
        og.appendChild(o);
      }
      sel.appendChild(og);
    };
    addGroup(t('add_display.replaces_group_waiting'), waitingScreens, 'waiting');
    addGroup(t('add_display.replaces_group_offline'), replaceableScreens, 'offline');
    const all = [...waitingScreens, ...replaceableScreens];
    sel.value = preselectId && all.some((d) => d.id === preselectId) ? preselectId : '';
    group.style.display = all.length ? '' : 'none';
    const hint = document.getElementById('replacesOfflineHint');
    const syncHint = () => { if (hint) hint.style.display = sel.selectedOptions[0]?.dataset.kind === 'offline' ? '' : 'none'; };
    sel.onchange = syncHint;
    syncHint();
  }

  const addBtn = container.querySelector('#addDeviceBtn');
  openAddDeviceDialog = (preselectId) => {
    const addModal = document.getElementById('addDeviceModal');
    addModal.style.display = 'flex';
    dismissable(addModal, () => { addModal.style.display = 'none'; });
    resetAddDeviceDialog();   // #313: a previous create must not leave the dialog on its result panel
    document.getElementById('pairingCodeInput').value = '';
    document.getElementById('deviceNameInput').value = '';
    document.getElementById('pairingCodeInput').focus();

    const serverUrl = `${window.location.protocol}//${window.location.host}`;
    const el = document.getElementById('addDeviceServerUrl');
    if (el) el.textContent = serverUrl;
    const tvEl = document.getElementById('addDeviceSmartTvUrl');
    if (tvEl) tvEl.textContent = `${serverUrl}/player`;
    fillReplacesSelect(preselectId);
  };
  addBtn.addEventListener('click', () => {
    // 3.0: Simple view adds a screen with the same step-by-step guide as the first one (open the
    // player, connect, choose what it shows). Advanced view keeps this dialog and its options.
    if (isSimpleMode()) { window.location.hash = '#/add-screen'; return; }
    openAddDeviceDialog(null);
  });

  // #device-owner: provision a fresh/factory-reset Android panel straight from Add Display.
  document.getElementById('deviceOwnerQrBtn')?.addEventListener('click', () => showDeviceOwnerQRModal());

  // Search and filter
  document.getElementById('deviceSearch').oninput = () => filterDevices();
  document.getElementById('deviceFilter').onchange = () => filterDevices();
  document.getElementById('deviceTagFilter').onchange = () => filterDevices();
  // #467: card details, remembered per browser.
  {
    const hidden = hiddenCardFields();
    document.querySelectorAll('[data-card-field-toggle]').forEach((cb) => {
      cb.checked = !hidden.includes(cb.dataset.cardFieldToggle);
      cb.onchange = () => {
        const now = [...document.querySelectorAll('[data-card-field-toggle]')]
          .filter((x) => !x.checked).map((x) => x.dataset.cardFieldToggle);
        try { localStorage.setItem(CARD_FIELDS_KEY, JSON.stringify(now)); } catch (_) { /* private mode: this view only */ }
        applyCardFields(document.getElementById('groupedDevices'));
      };
    });
    applyCardFields(document.getElementById('groupedDevices'));
  }

  function filterDevices() {
    const search = document.getElementById('deviceSearch').value.toLowerCase();
    // Compare against the liveness STATE ('healthy'|'degraded'|'offline'), NOT the display label:
    // the badge text is now "Healthy"/"Reconnecting"/"Offline", so the old text-vs-'online' compare
    // matched nothing and emptied the list. data-liveness carries the state for a robust match.
    const filter = document.getElementById('deviceFilter').value;    // '' | healthy | degraded | offline | offline:<reason>
    const reasonDrill = filter.startsWith('offline:') ? filter.slice(8) : null; // drill into a manner-of-death
    const versionDrill = filter.startsWith('version:') ? filter.slice(8) : null;  // #467: 'behind' | '=<version>' 
    const tagFilter = document.getElementById('deviceTagFilter')?.value || '';
    document.querySelectorAll('.device-card').forEach(card => {
      const name = card.querySelector('.device-card-name')?.textContent.toLowerCase() || '';
      const el = card.querySelector('.device-card-status [data-liveness]');
      const cardState = el?.dataset.liveness || '';
      const cardReason = el?.dataset.offlineReason || '';
      const matchSearch = !search || name.includes(search);
      const matchTag = !tagFilter || (card.dataset.tags || '').split(' ').includes(tagFilter);
      const matchState = versionDrill
        ? (versionDrill === 'behind' ? card.dataset.behind === '1' : card.dataset.appVersion === versionDrill.slice(1))
        : reasonDrill
        ? (cardState === 'offline' && cardReason === reasonDrill)     // Offline drill-in: liveness AND reason (e.g. silent = MDM-killed set)
        : (!filter || cardState === filter);                         // existing three-state filter — unchanged
      card.style.display = (matchSearch && matchState && matchTag) ? '' : 'none';
    });
    refreshSelectionBar();
  }

  // Setup pairing
  const pairBtn = document.getElementById('pairDeviceBtn');

  /*
   * #313 — two ways to add a display, one dialog.
   *
   * Ticking "this player can't stay paired" swaps the pairing code for nothing at all: the display
   * is created here and given a URL that carries its identity. That inversion exists because a
   * vMix browser input deletes its whole profile when vMix closes, so the ordinary flow — player
   * shows a code, operator types it — works exactly once and asks for a new code on every restart.
   *
   * The code field is HIDDEN rather than made optional. A form with two meanings for one input is
   * how an operator ends up typing a code into a box that is ignoring it.
   */
  document.getElementById('createdCopyBtn')?.addEventListener('click', () => {
    const input = document.getElementById('createdPlayerUrl');
    input.select();
    // execCommand, not navigator.clipboard: plenty of self-hosted dashboards are plain HTTP on a
    // LAN, where the async clipboard API does not exist.
    try { document.execCommand('copy'); showToast(t('device.enrol.copied')); }
    catch { showToast(t('device.enrol.copy_failed'), 'error'); }
  });

  const noStorageBox = document.getElementById('addDeviceNoStorage');
  const codeGroup = document.getElementById('pairingCodeGroup');
  const introEl = document.getElementById('addDeviceIntro');
  const syncMode = () => {
    const noStorage = !!noStorageBox?.checked;
    if (codeGroup) codeGroup.style.display = noStorage ? 'none' : '';
    if (introEl) introEl.textContent = noStorage ? t('add_display.intro_no_storage') : t('add_display.intro');
    pairBtn.textContent = noStorage ? t('add_display.create_btn') : t('add_display.pair_btn');
  };
  noStorageBox?.addEventListener('change', syncMode);
  syncMode();

  /*
   * One error at a time. A refusal answers the attempt that was just made; the previous attempt's
   * toast ("Enter a valid 6-digit pairing code") is still on screen for 4 s, and stacking the two
   * reads as two problems with the code now in the box.
   */
  let pairErrorToast = null;
  const showPairError = (msg) => { pairErrorToast?.remove(); pairErrorToast = showToast(msg, 'error'); };

  pairBtn.onclick = async () => {
    pairErrorToast?.remove();
    const name = document.getElementById('deviceNameInput').value.trim();

    if (noStorageBox?.checked) {
      try {
        const r = await api.createWebPlayerDisplay(name || undefined);
        showWebPlayerUrl(r.player_url);
        loadDashboard();
      } catch (err) {
        if (err.planPromptShown) { document.getElementById('addDeviceModal').style.display = 'none'; return; }
        showPairError(err.message);
      }
      return;
    }

    const code = document.getElementById('pairingCodeInput').value.trim();
    if (!code || code.length !== 6) {
      showPairError(t('dashboard.error_pairing_code'));
      return;
    }
    try {
      const replacesSel = document.getElementById('replacesSelect');
      const replaces = replacesSel?.value || undefined;
      const replacingOffline = replacesSel?.selectedOptions[0]?.dataset.kind === 'offline';
      if (replacingOffline && !(await confirmDialog({
        message: t('add_display.replace_confirm', { name: replacesSel.selectedOptions[0].textContent }), danger: true }))) return;
      await api.pairDevice(code, name || undefined, replaces ? { replaces_device_id: replaces, confirm_replace: replacingOffline } : undefined);
      document.getElementById('addDeviceModal').style.display = 'none';
      showToast(t(replaces ? 'dashboard.toast.display_replaced' : 'dashboard.toast.display_paired'), 'success');
      loadDashboard();
      // 3.0: the first screen is the moment a trial becomes real; plan-nudges says what is next.
      window.dispatchEvent(new CustomEvent('st:screen-paired'));
    } catch (err) {
      // A plan limit is answered by the upgrade prompt (plan-nudges.js); the dialog gets out of its way.
      if (err.planPromptShown) { document.getElementById('addDeviceModal').style.display = 'none'; return; }
      showPairError(err.message);
    }
  };

  /*
   * #313 — show the URL in place of the form once the display exists.
   *
   * ⚠️ NOT A TOAST. This URL is the entire product of the flow and the operator has to move it into
   * another application; a message that fades after four seconds is the wrong container for the one
   * thing they came here to get. It stays until they close the dialog, and it is also on the
   * display's own Web player tab, so closing too early costs nothing.
   */
  function showWebPlayerUrl(url) {
    const form = document.getElementById('addDeviceForm');
    const result = document.getElementById('addDeviceResult');
    const input = document.getElementById('createdPlayerUrl');
    if (!form || !result || !input) { showToast(url, 'success'); return; }

    // Swap visibility. The form is NEVER removed: this dialog's markup lives in index.html and is
    // reused for every open, so destroying it broke the next Add Display — normal pairing included.
    form.style.display = 'none';
    result.style.display = '';
    input.value = url;
    input.select();
    document.getElementById('pairDeviceBtn').style.display = 'none';
  }

  /* Put the dialog back to the form. Called on every open, so one create cannot strand the next. */
  function resetAddDeviceDialog() {
    const form = document.getElementById('addDeviceForm');
    const result = document.getElementById('addDeviceResult');
    if (form) form.style.display = '';
    if (result) result.style.display = 'none';
    const pairBtnEl = document.getElementById('pairDeviceBtn');
    if (pairBtnEl) pairBtnEl.style.display = '';
    const box = document.getElementById('addDeviceNoStorage');
    if (box) {
      box.checked = false;
      // Fire the change listener rather than calling syncMode directly, so the intro text, the
      // code field and the button label all revert through the one path that owns them.
      box.dispatchEvent(new Event('change'));
    }
  }

  // Multi-select: a checkbox on each device card adds to selectedDeviceIds.
  // The selection bar shows when 1+ are selected; "Create Video Wall" is the
  // primary action — it creates the wall, removes devices from any group,
  // assigns them, and navigates to the editor.
  /*
   * Detach whatever a previous mount attached, before attaching again. Idempotent:
   * removeEventListener with a handler that was never added is a no-op.
   */
  if (selectChangeHandler) container.removeEventListener('change', selectChangeHandler);
  if (selectionActionHandler) container.removeEventListener('click', selectionActionHandler);
  if (selectionGroupHandler) container.removeEventListener('click', selectionGroupHandler);

  selectChangeHandler = (ev) => {
    const cb = ev.target.closest?.('.device-select-cb');
    if (!cb) return;
    const id = cb.dataset.deviceId;
    if (cb.checked) selectedDeviceIds.add(id); else selectedDeviceIds.delete(id);
    cb.closest('.device-card')?.classList.toggle('selected', cb.checked);
    refreshSelectionBar();
  };
  container.addEventListener('change', selectChangeHandler);

  const visibleDeviceCards = (bar) => [...bar.parentElement.querySelectorAll('.device-card[data-device-id]')]
    .filter(card => card.style.display !== 'none');
  const syncVisibleSelection = () => {
    document.querySelectorAll('.device-select-cb').forEach(cb => {
      const selected = selectedDeviceIds.has(cb.dataset.deviceId);
      cb.checked = selected;
      cb.closest('.device-card')?.classList.toggle('selected', selected);
    });
    refreshSelectionBar();
  };
  selectionActionHandler = async (e) => {
    const action = e.target.closest('[data-selection-action]');
    if (!action) return;
    const bar = action.closest('.selection-bar');
    const visible = visibleDeviceCards(bar);
    if (action.dataset.selectionAction === 'all') {
      visible.forEach(card => selectedDeviceIds.add(card.dataset.deviceId));
      syncVisibleSelection();
    } else if (action.dataset.selectionAction === 'invert') {
      visible.forEach(card => {
        const id = card.dataset.deviceId;
        if (selectedDeviceIds.has(id)) selectedDeviceIds.delete(id); else selectedDeviceIds.add(id);
      });
      syncVisibleSelection();
    } else if (action.dataset.selectionAction === 'cancel') {
      visible.forEach(card => selectedDeviceIds.delete(card.dataset.deviceId));
      syncVisibleSelection();
    } else if (action.dataset.selectionAction === 'remove') {
      const ids = visible.map(card => card.dataset.deviceId).filter(id => selectedDeviceIds.has(id));
      const { done, failed } = await runBulk(ids, (deviceId) =>
        cui.withImpactAck((o) => api.removeDeviceFromGroup(bar.dataset.groupId, deviceId, o)));
      reportBulk(done, failed, 'dashboard.toast.removed_from_group');
      loadDashboard();
    } else if (action.dataset.selectionAction === 'wall') {
      createWallFromSelection();
    } else if (action.dataset.selectionAction === 'move-workspace') {
      const ids = visible.map(card => card.dataset.deviceId).filter(id => selectedDeviceIds.has(id));
      let wsId = null;
      try { wsId = JSON.parse(localStorage.getItem('user'))?.current_workspace_id || null; } catch (_) { wsId = null; }
      openDeviceMoveDialog(ids, {
        currentWorkspaceId: wsId,
        onMoved: () => { ids.forEach((id) => selectedDeviceIds.delete(id)); loadDashboard(); },
      });
    }
  };
  container.addEventListener('click', selectionActionHandler);

  selectionGroupHandler = async (e) => {
    const groupItem = e.target.closest('[data-selection-group-id], [data-selection-create-group]');
    if (!groupItem) return;
    const menu = groupItem.closest('.selection-group-menu');
    const bar = menu.closest('.selection-bar');
    let groupId = groupItem.dataset.selectionGroupId;
    const ids = visibleDeviceCards(bar)
      .map(card => card.dataset.deviceId).filter(id => selectedDeviceIds.has(id));
    try {
      if (groupItem.hasAttribute('data-selection-create-group')) {
        const name = (await promptDialog({ label: t('dashboard.prompt_group_name') }))?.trim();
        if (!name) { menu.removeAttribute('open'); return; }
        const group = await api.createGroup(name);
        groupId = group.id;
      }
      const { done, failed } = await runBulk(ids, (deviceId) => cui.withImpactAck((o) => api.addDeviceToGroup(groupId, deviceId, o)));
      reportBulk(done, failed, 'dashboard.toast.added_to_group');
      loadDashboard();
    } catch (err) {
      // Only reaches here if creating the GROUP failed — the per-device results are handled above.
      showToast(err.message, 'error');
    }
    menu.removeAttribute('open');
  };
  container.addEventListener('click', selectionGroupHandler);

  // Load everything
  loadDashboard();

  // Ask once about sharing install statistics. Fire-and-forget: it prepends itself if and only
  // if the decision is still unmade, and a failure here must never affect the dashboard.
  renderStatsPrompt(container).catch(() => {});

  // Real-time updates
  statusHandler = (data) => {
    const b = livenessBadge(data, { short: true }); // list = concise label; tooltip carries the full text
    const cards = document.querySelectorAll(`[data-device-id="${data.device_id}"]`);
    cards.forEach(card => {
      const statusEl = card.querySelector('.device-card-status');
      if (statusEl) statusEl.innerHTML = `<span class="device-status-badge ${b.state}" data-liveness="${b.state}" data-offline-reason="${esc(b.reason)}"${b.title ? ` title="${esc(b.title)}"` : ''}>${esc(b.label)}</span>`;
    });
    // #235: a wall member has no card of its own, only a chip on the wall card. Without this a
    // panel could go offline and the dashboard would keep showing it green until a full reload —
    // exactly the blind spot the issue is about.
    document.querySelectorAll(`.wall-card-member[data-member-device-id="${CSS.escape(data.device_id)}"]`).forEach(chip => {
      const dot = chip.querySelector('.status-dot');
      if (dot) dot.className = `status-dot ${b.state}`;
      chip.title = t('dashboard.wall.member_title', { name: chip.querySelector('span:last-child')?.textContent || '', status: b.label });
    });
  };

  screenshotHandler = (data) => {
    document.querySelectorAll(`#preview-${data.device_id}`).forEach(preview => {
      // The server only ever sends image_data inline (ws/deviceSocket.js); the old `data.url +
      // '&token='` fallback was dead code that would have put the session JWT in a URL.
      const imgSrc = data.image_data;
      if (!imgSrc) return;
      const img = preview.querySelector('img');
      if (img) {
        img.src = imgSrc;
      } else {
        // Built as an element, never as markup: the picture is text a screen sent.
        const shotImg = document.createElement('img');
        shotImg.alt = t('dashboard.screenshot_alt');
        shotImg.loading = 'lazy';
        shotImg.src = imgSrc;
        const status = preview.querySelector('.device-card-status');
        preview.replaceChildren(shotImg, ...(status ? [status] : []));
      }
      frameCard(preview);   // the branch above can swap the img element out from under us
    });
  };

  const deviceAddedHandler = () => loadDashboard();
  const deviceRemovedHandler = () => loadDashboard();

  playbackHandler = (data) => {
    if (!data?.device_id) return;
    playbackByDevice.set(data.device_id, {
      content_name: data.content_name || '',
      duration_sec: data.duration_sec || null,
      started_at: data.started_at || Date.now(),
    });
    renderProgressFor(data.device_id);
  };

  /*
   * QA hands4-1: a player that names what it shows in device:playback-state (the native player in a
   * multi-zone layout, where no single item's play_start names the screen) labels the card too.
   * A state without a content_name changes nothing, so the play_start's label stays.
   */
  playbackStateHandler = (data) => {
    if (!data?.device_id || typeof data.content_name !== 'string' || !data.content_name) return;
    const prev = playbackByDevice.get(data.device_id);
    if (prev && prev.content_name === data.content_name) return;
    playbackByDevice.set(data.device_id, { content_name: data.content_name, duration_sec: null, started_at: Date.now() });
    renderProgressFor(data.device_id);
  };

  wallChangedHandler = () => loadDashboard();

  // Re-sync the whole dashboard when our OWN socket (re)connects. Online status is pushed to the
  // panel only at device:register time; if this panel's socket was down when a device came back
  // (e.g. after a reboot) it never saw that broadcast and the card stays OFFLINE until the device's
  // next periodic re-register (up to 5 min). Re-fetching on reconnect closes that gap. Skip the very
  // first connect - the initial load already ran - so this only fires on genuine reconnects.
  let sawFirstConnect = false;
  connectedHandler = () => {
    if (!sawFirstConnect) { sawFirstConnect = true; return; }
    loadDashboard();
  };

  on('device-status', statusHandler);
  on('screenshot-ready', screenshotHandler);
  on('verification-state', screenVerify.applyLiveState);
  on('device-added', deviceAddedHandler);
  on('device-removed', deviceRemovedHandler);
  on('playback-progress', playbackHandler);
  on('playback-state', playbackStateHandler);
  on('wall-changed', wallChangedHandler);
  on('connected', connectedHandler);

  progressTickInterval = setInterval(() => {
    for (const id of playbackByDevice.keys()) renderProgressFor(id);
  }, 1000);

  // Request fresh screenshots on load — from the panels that can actually take one.
  const pollScreenshots = () => {
    document.querySelectorAll('.device-card[data-can-screenshot="1"]').forEach(card => {
      requestScreenshot(card.dataset.deviceId);
    });
  };
  setTimeout(pollScreenshots, 2000);
  refreshInterval = setInterval(pollScreenshots, 30000);
}

function refreshSelectionBar() {
  document.querySelectorAll('.selection-bar').forEach(bar => {
    const visible = [...bar.parentElement.querySelectorAll('.device-card[data-device-id]')]
      .filter(card => card.style.display !== 'none');
    const n = visible.filter(card => selectedDeviceIds.has(card.dataset.deviceId)).length;
    bar.style.display = n > 0 ? 'flex' : 'none';
    const count = bar.querySelector('.selection-count');
    if (count) count.textContent = t('dashboard.selection_count_other', { n });
    const wall = bar.querySelector('[data-selection-action="wall"]');
    if (wall) {
      wall.style.display = n >= 2 ? '' : 'none';
    }
  });
}

// Pick a sensible default grid for n devices: prefer near-square layouts,
// breaking ties toward more columns (more common physical wall layout).
function defaultGridForCount(n) {
  if (n <= 1) return { cols: 1, rows: 1 };
  if (n === 2) return { cols: 2, rows: 1 };
  if (n === 3) return { cols: 3, rows: 1 };
  if (n === 4) return { cols: 2, rows: 2 };
  if (n === 6) return { cols: 3, rows: 2 };
  if (n === 8) return { cols: 4, rows: 2 };
  if (n === 9) return { cols: 3, rows: 3 };
  // Generic fallback — square-ish, columns >= rows
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  return { cols, rows };
}

async function createWallFromSelection() {
  const ids = [...selectedDeviceIds];
  if (ids.length < 2) { showToast(t('dashboard.wall.select_two'), 'error'); return; }
  const name = await promptDialog({ label: t('dashboard.wall.prompt_name'), value: t('dashboard.wall.default_name', { date: new Date().toLocaleString() }) });
  if (!name) return;
  const { cols, rows } = defaultGridForCount(ids.length);
  try {
    const wall = await api.createWall({ name, grid_cols: cols, grid_rows: rows });
    // Pack selected devices into row-major order. The user can reposition in
    // the editor; this just gives every selection a sensible starting tile.
    const placement = ids.slice(0, cols * rows).map((id, i) => ({
      device_id: id,
      grid_col: i % cols,
      grid_row: Math.floor(i / cols),
    }));
    let saved;
    try {
      saved = await cui.withImpactAck((o) => api.setWallDevices(wall.id, placement, o));
    } catch (e) {
      // Declined "I've checked these": the wall exists, empty — open it so the person can decide.
      if (!e.cancelled) throw e;
      showToast(e.message, 'info');
      window.location.hash = `#/wall/${wall.id}`;
      return;
    }
    selectedDeviceIds.clear();
    showToast(t('dashboard.wall.created'), 'success');
    if (saved?.left_groups?.length) showToast(t('wall.toast.left_groups', { groups: saved.left_groups.join(', ') }), 'info');
    window.location.hash = `#/wall/${wall.id}`;
  } catch (e) {
    showToast(e.message, 'error');
  }
}

/*
 * The Displays list for a remote org. Deliberately a SEPARATE path rather than a flag threaded
 * through the local one: the local renderer assumes it can act on every row — drag to a group,
 * assign a playlist, take a screenshot — and teaching it "except sometimes" is how a control that
 * should be absent ends up merely disabled, or worse, present and wrong.
 */
async function loadRemoteDashboard(org) {
  const main = document.getElementById('groupedDevices');
  if (!main) return;

  /*
   * ⚠️ THE SAME CARDS AS A LOCAL SERVER, read through to the machine that owns them.
   *
   * The first version drew a reduced table, on the reasoning that the local renderer assumes it can
   * act on every row. That reasoning was about the RENDERER; the operator's need is the opposite —
   * a customer's estate should look like an estate, not like a report about one, or every remote
   * site becomes a second-class view nobody trusts.
   *
   * So the rows come from the child's own /api/devices over the mesh socket, in the child's own
   * shape, and go through renderDeviceCard() unchanged. What is removed is the ABILITY to act, not
   * the appearance of it — see below.
   */
  let rows = null;
  let liveError = null;
  try {
    /*
     * ⚠️ The ORDINARY call. api.js routes it to the selected server, so this line is identical to
     * the local one — which is the point: a view that has to name the mesh is a view somebody will
     * forget to update, and the branch they forget is the one that shows local data under a remote
     * heading.
     */
    rows = await api.get('/devices');
  } catch (e) {
    liveError = e.message || t('dashboard.remote.no_answer');
  }

  /*
   * ⚠️ FALLS BACK TO THE MIRROR WHEN THE CHILD IS OFFLINE, and says which it is showing. A live read
   * fails whenever the site's link is down — which is exactly when somebody is looking — and an
   * empty page then reads as "the customer has no screens" rather than "we cannot reach them right
   * now". The mirror is last-known by definition, so it must never be presented as current.
   */
  if (rows === null) {
    try {
      const m = await api.get('/mesh/devices?limit=200');
      rows = (m.devices || [])
        .filter((d) => d.originNodeId === org.nodeId
          && (!org.workspaceId || (d.body && d.body.workspace_id) === org.workspaceId))
        .map((d) => ({ ...(d.body || {}), id: d.deviceId, name: d.name,
                       status: d.status === 'live' ? 'online' : 'offline' }));
    } catch (e) { rows = []; }
  }

  const scoped = rows.filter((d) => !org.workspaceId || d.workspace_id === org.workspaceId);

  // security-ok(dom-html-sink): both messages are esc()'d here, and renderDeviceCard esc()'s every device field, ids included (another server supplied them)
  main.innerHTML = `
    ${liveError ? `
      <div style="border-inline-start:3px solid var(--warning,#f59e0b);background:var(--bg-card);
                  padding:8px 12px;margin-bottom:12px;font-size:12px">
        ${esc(t('dashboard.remote.showing_last_state', { error: liveError }))}
      </div>` : ''}
    <div class="device-grid">
      ${scoped.map(renderDeviceCard).join('') ||
        `<div style="color:var(--text-muted);font-size:13px;padding:8px 12px">${esc(t('dashboard.remote.no_screens'))}</div>`}
    </div>`;

  frameCardScreenshots();

  /*
   * ⚠️ THE ACTIONS ARE REMOVED FROM THE DOM, not disabled and not merely left unwired.
   *
   * A disabled control still tells the operator the feature exists here and is broken; an unwired
   * one is worse, because it looks live and does nothing. Deleting the select checkbox and the drag
   * handle means the page reads as "this is somebody else's" without a single "you cannot do that"
   * message — and there is no handler left to reach even if a stale listener fired.
   *
   * The card itself still opens the device, because looking is the whole point.
   */
  main.querySelectorAll('.device-card').forEach((card) => {
    /*
     * ⚠️ The ACTIONS go; the NAVIGATION stays. A disabled control still says the feature exists here
     * and is broken, and an unwired one looks live and does nothing — so drag and the bulk-select
     * checkbox are removed from the DOM outright. Clicking through to the screen is not an action
     * on it, though: looking is the entire point, and a card you cannot open makes a customer's
     * estate a picture of an estate.
     */
    card.removeAttribute('draggable');
    card.querySelector('.device-card-select')?.remove();
    card.querySelector('.device-card-drag')?.remove();
  });

  const stat = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  stat('statTotal', scoped.length);
  stat('statOnline', scoped.filter((d) => d.status === 'online').length);
  stat('statOffline', scoped.filter((d) => d.status !== 'online').length);
}

async function loadDashboard() {
  const main = document.getElementById('groupedDevices');
  if (!main) return;

  try {
    /*
     * ⚠️ WHEN A REMOTE ORG IS SELECTED, THESE ARE SOMEBODY ELSE'S SCREENS. They render in the
     * ordinary Displays list on purpose — to an operator a screen is a screen wherever it happens
     * to be plugged in, and making them go to a different section to look at one customer instead
     * of another is the thing that feels broken.
     *
     * ⚠️ THEY ARE NOT LOCAL ROWS AND MUST NOT PRETEND TO BE. A mirrored device carries only what
     * its grant allows: no screenshot, no playlist assignment, no group. Every one of those is
     * absent rather than empty, so nothing here can silently act on a device this server does not
     * own — and until the downward write channel exists, that absence IS the enforcement.
     */
    const remoteOrg = selectedRemoteOrg();
    if (remoteOrg) return loadRemoteDashboard(remoteOrg);

    const [rawDevices, groups, playlists, walls, coverage] = await Promise.all([
      api.getDevices(), api.getGroups(), api.getPlaylists(), api.getWalls(), cui.workspaceCoverage({ force: true }),
    ]);
    corpCoverage = coverage;
    selectableGroups = groups || [];

    // Deduplicate devices by id — a stale reconnect race can briefly cause the same
    // device to appear twice in the list. Last-write-wins keeps the freshest state.
    const seen = new Map();
    for (const d of rawDevices) seen.set(d.id, d);
    const devices = Array.from(seen.values());
    waitingScreens = devices.filter((d) => d.waiting_for_player);
    replaceableScreens = devices.filter((d) => d.replaceable_offline);
    // 3.0 display-link mirrors: "+2 mirrors" on an original's card, "Mirror" on each mirror's.
    mirrorCounts = new Map();
    for (const d of devices) if (d.mirror_of) mirrorCounts.set(d.mirror_of, (mirrorCounts.get(d.mirror_of) || 0) + 1);
    await loadServedApkVersion();   // #467: before any card renders, so "behind" is decided once
    fillVersionFilter(devices);
    fillTagFilter(devices);

    /*
     * What's new. shouldFetch() is a localStorage read against the version app.js already knows,
     * so an unchanged build makes no request at all; the one request happens on the first
     * dashboard load after an upgrade, which is the one the panel exists for.
     */
    const wnHost = document.getElementById('whatsNew');
    if (wnHost) {
      wnHost.style.display = 'none';
      // 3.0: "what's new" is news only to someone who used the last version. An account with no
      // screens yet gets the getting-started checklist below instead, not a changelog.
      if (devices.length > 0 && whatsNew.shouldFetch()) {
        try {
          const notes = await whatsNew.fetchNotes();
          let me = null;
          try { me = JSON.parse(localStorage.getItem('user') || 'null'); } catch { me = null; }
          if (notes) whatsNew.render(wnHost, notes, { user: me });
        } catch (_) { /* a release note must never break the dashboard */ }
      }
    }

    // Getting started. devices and playlists are already in hand from the load above, so this
    // still costs exactly the one content request it always did — and it is skipped entirely
    // once put away or finished.
    await gettingStarted.mount(document.getElementById('gettingStarted'), {
      devices,
      playlists: playlists || [],
      onAction: (a) => {
        if (a === 'add-device') { document.getElementById('addDeviceBtn')?.click(); return true; }
        /*
         * Step 4 points back at this page, so it needs an in-page answer too or its button is
         * dead the same way step 3's was. Assigning happens on a display's own page, and step 4
         * is only ever the next step once a display exists — so open the first one rather than
         * leaving the operator to work out that "the screen" means clicking a card.
         */
        if (a === 'assign') {
          const first = devices && devices[0];
          if (first) { window.location.hash = `#/device/${first.id}`; return true; }
        }
        return false;
      },
    });

    // Stats
    const online = devices.filter(d => d.status === 'online').length;
    const offline = devices.filter(d => d.status === 'offline').length;
    const provisioning = devices.filter(d => d.status === 'provisioning').length;
    const statsEl = document.getElementById('dashStats');
    if (statsEl) {
      statsEl.innerHTML = `
        <div class="info-card" style="flex:1;min-width:120px">
          <div class="info-card-label">${t('dashboard.total_displays')}</div>
          <div class="info-card-value">${devices.length}</div>
        </div>
        <div class="info-card" style="flex:1;min-width:120px">
          <div class="info-card-label">${t('dashboard.online')}</div>
          <div class="info-card-value" style="color:var(--success)">${online}</div>
        </div>
        <div class="info-card" style="flex:1;min-width:120px">
          <div class="info-card-label">${t('dashboard.offline')}</div>
          <div class="info-card-value" style="color:${offline > 0 ? 'var(--danger)' : 'var(--text-muted)'}">${offline}</div>
        </div>
        ${provisioning > 0 ? `
        <div class="info-card" style="flex:1;min-width:120px">
          <div class="info-card-label">${t('dashboard.awaiting_pairing')}</div>
          <div class="info-card-value" style="color:var(--warning,#f59e0b)">${provisioning}</div>
        </div>` : ''}
      `;
    }

    if (devices.length === 0 && groups.length === 0) {
      main.innerHTML = `
        <div class="empty-state">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/>
            <line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
          <h3>${t('dashboard.no_displays')}</h3>
          <p>${t('dashboard.no_displays_desc')}</p>
        </div>
      `;
      return;
    }

    // Devices that belong to a wall are owned by that wall — they don't appear
    // as their own cards anywhere on the dashboard. The wall's card stands in.
    const walledDeviceIds = new Set();
    for (const w of (walls || [])) for (const d of (w.devices || [])) walledDeviceIds.add(d.device_id);
    const dashboardDevices = devices.filter(d => !walledDeviceIds.has(d.id));

    // Fetch group memberships
    const groupsWithDevices = await Promise.all(groups.map(async g => {
      const members = await api.getGroupDevices(g.id);
      const memberIds = new Set(members.map(m => m.id));
      // Use full device data from the main devices list (has telemetry/screenshots)
      // and exclude any wall members.
      const fullDevices = dashboardDevices.filter(d => memberIds.has(d.id));
      // Members that can install OS updates (the Pi player), counted over every member, not only
      // the ones drawn in this group: the group's OS update policy reaches all of them.
      const osCapable = devices.filter(d => memberIds.has(d.id) && Array.isArray(d.capabilities) && d.capabilities.includes('system.os_update')).length;
      return { ...g, devices: fullDevices, memberIds, os_capable: osCapable };
    }));

    // Render each device exactly once: the first group it belongs to wins.
    // memberIds is preserved for the Manage modal so multi-group membership info stays accurate.
    const renderedIds = new Set();
    for (const g of groupsWithDevices) {
      g.devices = g.devices.filter(d => {
        if (renderedIds.has(d.id)) return false;
        renderedIds.add(d.id);
        return true;
      });
    }
    const ungrouped = dashboardDevices.filter(d => !renderedIds.has(d.id));

    let html = '';

    // Walls render before groups: they're a higher-level construct (multiple
    // physical screens acting as one logical display).
    if ((walls || []).length > 0) {
      html += `
        <div class="wall-section" style="margin-bottom:24px">
          <div style="display:flex;align-items:center;margin-bottom:10px;padding:8px 12px;background:var(--bg-secondary);border-radius:8px;border-inline-start:4px solid #8b5cf6">
            <strong style="font-size:15px">${esc(t('wall.title'))}</strong>
            <span style="color:var(--text-muted);font-size:12px;margin-inline-start:10px">${esc(tn('dashboard.wall.count', walls.length))}</span>
          </div>
          <div class="device-grid">${walls.map(renderWallCard).join('')}</div>
        </div>
      `;
    }

    // Render each group with its devices
    for (const g of groupsWithDevices) {
      html += renderGroupSection(g, g.devices, playlists);
    }

    // Render ungrouped devices. The wrapper is tagged data-ungrouped="1" so
    // attachGroupHandlers can wire it as a drop target — dropping a device here
    // removes it from every group it currently belongs to.
    if (ungrouped.length > 0) {
      html += `
        <div class="ungrouped-section" data-ungrouped="1" style="margin-bottom:24px">
          ${groups.length > 0 ? `
          <div style="display:flex;align-items:center;margin-bottom:10px;padding:8px 12px;background:var(--bg-secondary);border-radius:8px;border-inline-start:4px solid var(--text-muted)">
            <strong style="font-size:15px;color:var(--text-muted)">${t('dashboard.ungrouped')}</strong>
            <span style="color:var(--text-muted);font-size:12px;margin-inline-start:10px">${tn('dashboard.devices_count', ungrouped.length)}</span>
          </div>` : ''}
          ${renderSelectionBar('ungrouped')}
          <div class="device-grid">
            ${ungrouped.map(renderDeviceCard).join('')}
          </div>
        </div>
      `;
    }

    main.innerHTML = html;
    frameCardScreenshots();
    // Screen verification badges fill in after the cards; a failure there leaves the cards as they are.
    screenVerify.decorateCards(main);
    mountWallCards(walls || [], devices);
    attachGroupHandlers(groupsWithDevices);

    // Drop any selections for devices that have since been absorbed into a
    // wall, and update the toolbar.
    for (const id of [...selectedDeviceIds]) {
      if (walledDeviceIds.has(id)) selectedDeviceIds.delete(id);
    }
    refreshSelectionBar();

  } catch (err) {
    main.innerHTML = `<div class="empty-state"><h3>${t('dashboard.failed_to_load')}</h3><p>${esc(err.message)}</p></div>`;
  }
}

function attachGroupHandlers(groupsWithDevices) {
  // Drag-and-drop: device cards are draggable; group sections + the Ungrouped
  // wrapper are drop targets. Drop on a group adds membership (mirrors the
  // Manage modal). Drop on Ungrouped removes the device from every group it's
  // currently a member of.
  // The weekly backlight schedule for the group. The member list is passed through so the modal
  // can say how many panels cannot honour one, and how many override it with their own — neither
  // of which is visible from a group row.
  // Dynamic membership rules (components/group-rules.js). Saving re-fills the group on the server.
  document.querySelectorAll('.group-rules-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const g = groupsWithDevices.find((x) => x.id === btn.getAttribute('data-group-id'));
      if (!g) return;
      openGroupRulesModal({
        group: { id: g.id, name: g.name, rules: g.rules || null },
        onSave: async (rules) => {
          await api.updateGroup(g.id, { rules });
          showToast(t(rules ? 'grouprules.toast_saved' : 'grouprules.toast_off'), 'success');
          loadDashboard();
        },
      });
    });
  });
  wireGroupShareButtons(document);   // 3.0 multi share: "Share my screen to this group"
  document.querySelectorAll('.group-os-update-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const g = groupsWithDevices.find((x) => x.id === btn.getAttribute('data-group-id'));
      if (!g) return;
      openGroupOsUpdateModal({ id: g.id, name: g.name, os_update_policy: g.os_update_policy, os_update_time: g.os_update_time }, {
        onSaved: (u) => { g.os_update_policy = u.os_update_policy; g.os_update_time = u.os_update_time; },
      });
    });
  });
  document.querySelectorAll('.group-power-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-group-id');
      const g = groupsWithDevices.find((x) => x.id === id);
      /*
       * ⚠️ memberIds, NOT g.devices. The render pass above filters g.devices so each screen is
       * drawn exactly once ("the first group it belongs to wins"), so a device in two groups is
       * missing from the second group's list — and it is precisely the multi-group screens whose
       * power schedule is ambiguous. memberIds is preserved unfiltered for this kind of question.
       */
      if (g) openGroupPowerScheduleModal({ id: g.id, name: g.name }, [...(g.memberIds || [])].map((mid) => ({ id: mid })));
    });
  });

  const groupsByDeviceId = new Map();
  for (const g of groupsWithDevices) {
    g.memberIds.forEach(id => {
      if (!groupsByDeviceId.has(id)) groupsByDeviceId.set(id, []);
      groupsByDeviceId.get(id).push({ id: g.id, name: g.name });
    });
  }

  // #106: within-section drag-to-reorder. Tracks the in-flight drag (which device,
  // and which section it started in) so a CARD-level drop can tell reorder (same
  // section) from group-assign (different section / section background).
  let dragDeviceId = null;
  let dragSectionKey = null;
  const sectionKeyOf = (el) => {
    const g = el.closest('.group-section');
    if (g && g.dataset.groupId) return 'g:' + g.dataset.groupId;
    if (el.closest('[data-ungrouped="1"]')) return 'ungrouped';
    return null;
  };
  const clearDropIndicators = () => document.querySelectorAll('.device-card').forEach(c => { c.style.boxShadow = ''; });

  document.querySelectorAll('.device-card').forEach(card => {
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/device-id', card.dataset.deviceId);
      e.dataTransfer.setData('text/device-name', card.dataset.deviceName || '');
      e.dataTransfer.effectAllowed = 'move';
      dragDeviceId = card.dataset.deviceId;   // #106
      dragSectionKey = sectionKeyOf(card);    // #106
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => { card.classList.remove('dragging'); dragDeviceId = null; dragSectionKey = null; clearDropIndicators(); });

    // #106 within-section reorder. Engages ONLY when the target is another card in the
    // SAME section; otherwise it no-ops and the event bubbles to the section handler
    // (group-assign), leaving the existing behavior untouched.
    card.addEventListener('dragover', (e) => {
      if (!dragDeviceId || dragDeviceId === card.dataset.deviceId) return;
      if (sectionKeyOf(card) !== dragSectionKey) return; // cross-section -> section handles (assign)
      e.preventDefault();
      e.stopPropagation();                    // suppress the section's group-assign dragover/highlight
      e.dataTransfer.dropEffect = 'move';
      const r = card.getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      card.style.boxShadow = before ? 'inset 3px 0 0 var(--primary)' : 'inset -3px 0 0 var(--primary)';
    });
    card.addEventListener('dragleave', () => { card.style.boxShadow = ''; });
    card.addEventListener('drop', async (e) => {
      if (!dragDeviceId || dragDeviceId === card.dataset.deviceId) return;
      if (sectionKeyOf(card) !== dragSectionKey) return; // cross-section -> bubble to section (assign)
      e.preventDefault();
      e.stopPropagation();                    // CRITICAL: stop the section's group-assign drop also firing
      const r = card.getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      clearDropIndicators();
      const grid = card.closest('.device-grid');
      if (!grid) return;
      const ids = Array.from(grid.querySelectorAll('.device-card')).map(c => c.dataset.deviceId).filter(Boolean);
      const from = ids.indexOf(dragDeviceId);
      if (from === -1) return;
      ids.splice(from, 1);
      let to = ids.indexOf(card.dataset.deviceId);
      if (!before) to += 1;
      ids.splice(to, 0, dragDeviceId);
      try {
        await api.reorderDevices(ids);
        loadDashboard();
      } catch (err) { showToast(err.message, 'error'); }
    });
  });

  function highlightOn(el) { el.style.outline = '2px solid var(--primary)'; el.style.outlineOffset = '2px'; }
  function highlightOff(el) { el.style.outline = ''; el.style.outlineOffset = ''; }

  document.querySelectorAll('.group-section').forEach(section => {
    section.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/device-id')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      highlightOn(section);
    });
    section.addEventListener('dragleave', (e) => {
      // Avoid flicker when moving across child elements
      if (e.target === section) highlightOff(section);
    });
    section.addEventListener('drop', async (e) => {
      e.preventDefault();
      highlightOff(section);
      const deviceId = e.dataTransfer.getData('text/device-id');
      const deviceName = e.dataTransfer.getData('text/device-name') || t('dashboard.this_device');
      if (!deviceId) return;
      const groupId = section.dataset.groupId;
      const targetGroup = groupsWithDevices.find(g => g.id === groupId);
      if (!targetGroup) return;
      // Already in this group — no-op.
      if (targetGroup.memberIds.has(deviceId)) {
        showToast(t('dashboard.toast.already_in_group', { name: deviceName, group: targetGroup.name }), 'info');
        return;
      }
      // Dragging a screen onto a group MOVES it. This used to borrow the Manage modal's
      // "add it too?" confirm and then only add — so the screen ended up in both groups while the
      // toast claimed it had moved, the page still showed the old group, and a second attempt said
      // "already in group 2". Reported by a customer doing exactly that with two screens.
      // The Manage modal keeps add/remove checkboxes: multi-group membership is deliberate THERE.
      // It is not deliberate here, and it is not harmless — deviceSyncGroup() picks arbitrarily
      // when a device is in several sync-enabled groups, so a half-move leaves sync ambiguous.
      const others = groupsByDeviceId.get(deviceId) || [];
      if (others.length > 0) {
        if (!(await confirmDialog({ message: t('dashboard.confirm_move_to_group', {
          name: deviceName, groups: others.map(g => g.name).join(', '), target: targetGroup.name,
        }) }))) return;
      }
      try {
        // Add first, then drop the old memberships: if the add fails the screen keeps the group it
        // had rather than being left ungrouped by a half-finished move.
        await cui.withImpactAck((o) => api.addDeviceToGroup(groupId, deviceId, o));
        for (const g of others) {
          if (g.id === groupId) continue;
          try { await cui.withImpactAck((o) => api.removeDeviceFromGroup(g.id, deviceId, o)); }
          catch (e) { showToast(t('dashboard.toast.move_partial', { group: g.name }), 'warning'); }
        }
        showToast(t('dashboard.toast.moved_device', { name: deviceName, group: targetGroup.name }), 'success');
        loadDashboard();
      } catch (err) { showToast(err.message, err.cancelled ? 'info' : 'error'); }
    });
  });

  // Ungrouped wrapper: remove device from every group it's in.
  document.querySelectorAll('[data-ungrouped="1"]').forEach(section => {
    section.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/device-id')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      highlightOn(section);
    });
    section.addEventListener('dragleave', (e) => {
      if (e.target === section) highlightOff(section);
    });
    section.addEventListener('drop', async (e) => {
      e.preventDefault();
      highlightOff(section);
      const deviceId = e.dataTransfer.getData('text/device-id');
      const deviceName = e.dataTransfer.getData('text/device-name') || t('dashboard.this_device');
      if (!deviceId) return;
      const memberships = groupsByDeviceId.get(deviceId) || [];
      if (memberships.length === 0) return; // already ungrouped
      try {
        for (const m of memberships) await cui.withImpactAck((o) => api.removeDeviceFromGroup(m.id, deviceId, o));
        showToast(tn('dashboard.toast.removed_device', memberships.length, { name: deviceName }), 'success');
        loadDashboard();
      } catch (err) { showToast(err.message, err.cancelled ? 'info' : 'error'); loadDashboard(); }
    });
  });

  // Head office covers this group: explain, and say where it is changed.
  document.querySelectorAll('.corp-group-why').forEach((btn) => btn.addEventListener('click', () => {
    const g = corpCoverage && corpCoverage.groups[btn.dataset.groupId];
    if (!g) return;
    cui.explainLocked({
      text: t('corp.err.CORPORATE_OVERRIDE', { name: g.playlist_name || '' }) + ' ' + t('corp.group.why_detail', { target: g.target_label || '' }),
      actions: corpCoverage.is_admin ? [{ label: t('corp.dev.change_in_corporate'), primary: true, onClick: () => { window.location.hash = '#/corporate/where'; } }] : [],
    });
  }));

  // Playlist assignment handlers
  document.querySelectorAll('.group-playlist-select').forEach(select => {
    select.addEventListener('change', async (e) => {
      const playlistId = e.target.value;
      if (!playlistId) return;
      const groupId = e.target.dataset.groupId;
      const groupName = e.target.dataset.groupName;
      const playlistName = e.target.options[e.target.selectedIndex].textContent;

      if (!(await confirmDialog({ message: t('dashboard.confirm_assign_playlist', { playlist: playlistName, group: groupName }) }))) {
        e.target.value = '';
        return;
      }

      try {
        const result = await api.groupAssignPlaylist(groupId, playlistId);
        let msg = tn('dashboard.toast.playlist_assigned', result.devices_updated);
        if (result.devices_overridden) msg += ' ' + tn('dashboard.toast.playlist_kept_other', result.devices_overridden);
        showToast(msg, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
      e.target.value = '';
    });
  });

  // #1094: a group's per-zone playlists.
  document.querySelectorAll('.group-zones-btn').forEach((btn) => {
    btn.addEventListener('click', () => openGroupZonesModal({
      id: btn.dataset.groupId, name: btn.dataset.groupName, playlist_id: btn.dataset.playlistId || null, canEdit: canWrite(),
    }));
  });

  // #group-sync: toggle synchronized playback for a group.
  document.querySelectorAll('.group-sync-cb').forEach(cb => {
    cb.addEventListener('change', async (e) => {
      const groupId = e.target.dataset.groupId;
      const enabled = e.target.checked;
      try {
        await api.updateGroup(groupId, { sync_enabled: enabled });
        showToast(enabled ? t('dashboard.group_sync.toast_on') : t('dashboard.group_sync.toast_off'), 'success');
        loadDashboard(); // re-render so the Resync button shows/hides
      } catch (err) {
        showToast(err.message, 'error');
        e.target.checked = !enabled;
      }
    });
  });

  // Choose the sync protocol. The server may refuse the choice (native sync needs every member to
  // be a BrightSign on one L2 network), so re-render from its answer rather than assuming the
  // request took — showing a setting that isn't in force is exactly what makes a drifting wall
  // impossible to diagnose.
  document.querySelectorAll('.group-backend-select').forEach(sel => {
    sel.addEventListener('change', async (e) => {
      const groupId = e.target.dataset.groupId;
      const previous = sel.dataset.previous || 'auto';
      const chosen = e.target.value;
      try {
        const updated = await api.updateGroup(groupId, { sync_backend: chosen });
        if (updated?.sync_downgraded && updated?.sync_reason) {
          showToast(t('dashboard.group_sync.toast_downgraded') + ' ' + syncReasonText(updated), 'warning');
        } else {
          showToast(t('dashboard.group_sync.toast_backend'), 'success');
        }
        loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        e.target.value = previous;
      }
    });
    sel.dataset.previous = sel.value;
  });

  // #group-sync: manual "Resync now" — nudge all members to re-snap to the shared schedule.
  document.querySelectorAll('.group-resync-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const groupId = e.currentTarget.dataset.groupId;
      try {
        await api.resyncGroup(groupId);
        showToast(t('dashboard.group_sync.toast_resync'), 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // Command select handlers
  document.querySelectorAll('.group-cmd-select').forEach(select => {
    select.addEventListener('change', async (e) => {
      const type = e.target.value;
      if (!type) return;
      const groupId = e.target.dataset.groupId;
      const groupName = e.target.dataset.groupName;
      const count = e.target.dataset.deviceCount;
      const cmdLabel = t(CMD_LABEL_KEY[type] || type);

      // Head office's screens: only org admins may send these (the server refuses them per screen).
      // When every screen in the group is one of them, explain now instead of asking to confirm a
      // command that cannot run anywhere.
      const cg = corpCoverage && corpCoverage.groups && corpCoverage.groups[groupId];
      if (cg && !corpCoverage.is_admin && CORP_GATED_GROUP_COMMANDS.includes(type) && cg.members > 0 && cg.mandated_members >= cg.members) {
        e.target.value = '';
        cui.explainLocked({ text: t('corp.group.cmd_locked', { name: cg.playlist_name || '', action: t(`corp.ctl.${type}`) }) });
        return;
      }

      if (DESTRUCTIVE_COMMANDS.includes(type)) {
        if (!(await confirmDialog({ message: t('dashboard.confirm_destructive_command', { cmd: cmdLabel.toUpperCase(), n: count, group: groupName }), danger: true }))) {
          e.target.value = '';
          return;
        }
      }

      // #312 follow-up: set_server_url carries a payload, so prompt for the address (and confirm the
      // group-wide move) before sending. Panels that cannot honour it are skipped and reported.
      let payload;
      if (type === 'set_server_url') {
        const url = ((await promptDialog({ label: t('dashboard.set_server_url_prompt', { n: count, group: groupName }), value: window.location.origin })) || '').trim().replace(/\/+$/, '');
        e.target.value = '';
        if (!url) return;
        if (!/^https?:\/\//i.test(url)) { showToast(t('device.ctl.set_server_url_bad'), 'error'); return; }
        if (!(await confirmDialog({ message: t('dashboard.set_server_url_confirm', { url, n: count, group: groupName }) }))) return;
        payload = { url };
      }

      try {
        const result = await api.sendGroupCommand(groupId, type, payload);
        // A group is routinely mixed-platform, so these buttons stay visible — "reboot" is
        // meaningful for the Android panels in the group even when the web players in it can
        // never honour it. What must not happen is the toast counting those as sent: the
        // operator would walk away believing the whole group rebooted.
        let msg = result.offline > 0
          ? t('dashboard.toast.command_sent_with_offline', { cmd: cmdLabel, sent: result.sent, total: result.total, offline: result.offline })
          : t('dashboard.toast.command_sent', { cmd: cmdLabel, sent: result.sent, total: result.total });
        if (result.unsupported > 0) {
          msg += ' ' + t('dashboard.toast.command_unsupported_n', { n: result.unsupported });
        }
        // Screens head office's playlist drives refuse the gated commands: say how many, and why.
        const refused = Number(result.refused) || 0;
        if (refused > 0) {
          const why = (result.results || []).find((r) => r && r.status === 'refused');
          msg += ' ' + tn('corp.group.cmd_refused', refused) + ' ' + (why && why.error ? why.error : t('corp.group.cmd_refused_why'));
        }
        showToast(msg, refused > 0 && !result.sent ? 'error' : (result.offline > 0 || result.unsupported > 0 || refused > 0) ? 'warning' : 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
      e.target.value = '';
    });
  });

  // Delete group
  document.querySelectorAll('[data-group-delete]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.groupDelete;
      if (!(await confirmDialog({ message: t('dashboard.confirm_delete_group'), danger: true }))) return;
      try {
        await cui.withImpactAck((o) => api.deleteGroup(id, o));
        showToast(t('dashboard.toast.group_deleted'), 'success');
        loadDashboard();
      } catch (e) { showToast(e.message, e.cancelled ? 'info' : 'error'); }
    });
  });

  wireTalkScopeButtons();
}

// #talk broadcast (one-way PA). One active broadcast at a time across the whole dashboard.
let activeBroadcast = null;   // { key, client, btn, label, scope }
let dashTalkChecked = false;
let dashTalk = false;   // #talk master switch (features.talk); per-org flag enforced server-side

// Reveal + wire the group/workspace Talk buttons, but only once we've confirmed talk is enabled on
// the server (the TALK_ENABLED master switch). The per-org talk flag is enforced server-side on
// every publish/listen, so an org that has it off gets a 'talk_unavailable' reason if it tries.
function wireTalkScopeButtons() {
  const reveal = () => {
    document.querySelectorAll('.talk-scope-btn').forEach((btn) => {
      if (!dashTalk) { btn.style.display = 'none'; return; }
      btn.style.display = '';
      if (btn._talkWired) return;
      btn._talkWired = true;
      btn.addEventListener('click', () => toggleBroadcast(btn));
    });
  };
  if (dashTalkChecked) { reveal(); return; }
  api.getServerStatus()
    .then((s) => { dashTalk = !!(s && s.features && s.features.talk); })
    .catch(() => { dashTalk = false; })
    .finally(() => { dashTalkChecked = true; reveal(); });
}

// #312 follow-up: the current workspace row from the cached /me (accessible_workspaces carries
// name, device_count and can_admin). Returns null if not loaded or no workspace selected.
function currentWorkspaceInfo() {
  try {
    const u = JSON.parse(localStorage.getItem('user'));
    const id = u?.current_workspace_id;
    if (!id || !Array.isArray(u.accessible_workspaces)) return null;
    const ws = u.accessible_workspaces.find(w => w.id === id);
    return ws ? { ...ws, id } : { id };
  } catch (_) { return null; }
}

// Only a workspace admin may move the whole workspace to a new server. The server enforces this on
// the /command route regardless; this just keeps the button from rendering for everyone else.
function currentWorkspaceCanAdmin() {
  return !!currentWorkspaceInfo()?.can_admin;
}

function scopeForButton(btn) {
  const kind = btn.dataset.scopeKind;
  if (kind === 'group') return { kind, id: btn.dataset.groupId };
  if (kind === 'workspace') {
    let id = null;
    try { id = JSON.parse(localStorage.getItem('user'))?.current_workspace_id || null; } catch (_) {}
    return { kind, id };
  }
  return null;
}

async function toggleBroadcast(btn) {
  const scope = scopeForButton(btn);
  if (!scope || !scope.id) { showToast(t('dashboard.talk.failed'), 'error'); return; }
  const key = scope.kind + ':' + scope.id;

  // Toggle off if this exact scope is live.
  if (activeBroadcast && activeBroadcast.key === key) { endBroadcast(); return; }
  // Only one PA at a time — end any other before starting this one.
  if (activeBroadcast) endBroadcast();

  const descriptorPath = scope.kind === 'group'
    ? `/api/device-groups/${scope.id}/talk`
    : `/api/workspaces/${scope.id}/talk`;
  const label = btn.textContent;
  btn.disabled = true;
  try {
    startGroupTalk(scope, (afterAck) => {
      if (afterAck && afterAck.delivered === false) showToast(t('dashboard.talk.no_devices'), 'warning');
    });
    const client = new BroadcastTalkClient(descriptorPath, {});
    await client.start();
    activeBroadcast = { key, client, btn, label, scope };
    btn.textContent = '⏹ ' + t('dashboard.talk.end');
    btn.classList.add('btn-danger');
    showToast(t('dashboard.talk.on_air'), 'info');
  } catch (e) {
    try { stopGroupTalk(scope); } catch (_) {}
    showToast(t('dashboard.talk.failed') + (e && e.message ? ': ' + e.message : ''), 'error');
  } finally {
    btn.disabled = false;
  }
}

function endBroadcast() {
  const b = activeBroadcast;
  if (!b) return;
  activeBroadcast = null;
  try { b.client.stop(); } catch (_) {}
  try { stopGroupTalk(b.scope); } catch (_) {}
  try { b.btn.textContent = b.label; b.btn.classList.remove('btn-danger'); } catch (_) {}
}

export function cleanup() {
  // #talk: leaving the dashboard ends any live PA (and tells the devices to stop listening).
  endBroadcast();
  /*
   * ⚠️ The delegated DOM listeners go too. They live on #app, which outlives this view — so
   * "the view was torn down" is only true if they are removed here. render() also detaches before
   * re-attaching, which covers the case where cleanup was never called at all.
   */
  const host = document.getElementById('app');
  if (host) {
    if (selectChangeHandler) host.removeEventListener('change', selectChangeHandler);
    if (selectionActionHandler) host.removeEventListener('click', selectionActionHandler);
    if (selectionGroupHandler) host.removeEventListener('click', selectionGroupHandler);
  }
  selectChangeHandler = null;
  selectionActionHandler = null;
  selectionGroupHandler = null;

  if (statusHandler) off('device-status', statusHandler);
  if (screenshotHandler) off('screenshot-ready', screenshotHandler);
  off('verification-state', screenVerify.applyLiveState);
  if (playbackHandler) off('playback-progress', playbackHandler);
  if (playbackStateHandler) off('playback-state', playbackStateHandler);
  if (wallChangedHandler) off('wall-changed', wallChangedHandler);
  if (connectedHandler) off('connected', connectedHandler);
  off('device-added', () => {});
  off('device-removed', () => {});
  if (refreshInterval) clearInterval(refreshInterval);
  if (progressTickInterval) clearInterval(progressTickInterval);
  for (const m of wallLiveMounts) m.destroy();
  wallLiveMounts = [];
  statusHandler = null;
  screenshotHandler = null;
  playbackHandler = null;
  playbackStateHandler = null;
  openAddDeviceDialog = null;
  wallChangedHandler = null;
  connectedHandler = null;
  refreshInterval = null;
  progressTickInterval = null;
  playbackByDevice.clear();
}

/*
 * Device health (server lib/device-health.js): a small badge when the screen reports problems worth
 * acting on (power, a needed reboot, security updates, disk, heat). Plain "updates available" is an
 * info and does not badge a card. The details are on the screen's page.
 */
function healthBadge(device) {
  const ws = markedWarnings(device);
  if (!ws.length) return '';
  // A red ✕ when something needs someone (an error, e.g. a security patch over a year old), an
  // orange ⚠ otherwise. Hovering lists every problem; the screen's Health tab has the details.
  const tip = ws.map((w) => healthWarningText(w)).join('\n');
  return `
          <span class="device-health-badge" title="${esc(tip)}" aria-label="${esc(t('device.health.badge', { n: ws.length }))}" style="margin-inline-start:6px;display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:600;color:var(--${worstLevel(device) === 'error' ? 'danger' : 'warning'});vertical-align:middle">
            ${healthIcon(worstLevel(device), 14)}${ws.length > 1 ? ws.length : ''}
          </span>`;
}
