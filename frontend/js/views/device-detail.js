import { api } from '../api.js';
import { publishOrSubmit } from '../components/release.js';
import { isSimpleMode } from '../components/ui-mode.js';
import { on, off, requestScreenshot, watchDevice, startRemote, stopRemote, sendTouch, sendSwipe, sendKey, sendCommand, reportCommandRefusal, requestLivePublish, startTalk, stopTalk, ptyOpen, ptyInput, ptyResize, ptyClose } from '../socket.js';
import { TalkClient } from '../lib/talk-client.js';
import { renderScreenShareCard, startScreenShare } from '../components/screen-share.js';   // 3.0 screen share
import { showToast } from '../components/toast.js';
import { mountZoneOverrides } from '../components/zone-overrides.js';
import { openContentPicker } from '../components/content-picker.js';
import { esc, livenessBadge, hydrateAuthImages, screenshotUrl, compareVersions, canWrite } from '../utils.js';
import { t, tn } from '../i18n.js';
import { confirmDialog, promptDialog } from '../components/library/dialog.js';
import { showDeviceOwnerQRModal } from '../components/device-owner-qr-modal.js';
import { frameDeviceOutput, displayAspectRatio } from '../lib/device-frame.js';
import * as gettingStarted from '../components/getting-started.js';
import { LiveViewer, whenVisible } from '../lib/webrtc-viewer.js';
import { renderPowerScheduleEditor, readPowerScheduleEditor, presetWindows, problemMessage } from '../components/power-schedule-editor.js';
import { mountWifiNetworks } from '../components/wifi-networks.js';
import { mountLedSettings, isLedScreen } from '../components/led-settings.js';
import * as cui from '../components/corporate-ui.js';
import { openDeviceMoveDialog } from '../components/device-move-dialog.js';
import { openConfigCopyDialog } from '../components/device-config-copy-dialog.js';
import { setupViewAccess } from '../components/view-access-card.js';
import { mountDeviceSection as mountScreenVerify } from '../components/screen-verify.js';
import { mountPreviewAtTime, renderGroupAt } from '../components/preview-at-time.js';
import { HEALTH_COLOR, healthWarningText, healthIcon, worstLevel } from '../components/device-health.js';
import { openSnoozeModal, riskTag } from '../components/os-risk-modals.js';

// The player distinguishes three cases for the Wi-Fi name, because "--" was hiding a real
// answer: Android 8.1+ refuses to reveal the SSID to an app without location permission, and a
// customer reasonably read the blank as a bug in the player. "permission" means we are not
// allowed to know; empty means there is genuinely no Wi-Fi (an Ethernet panel).
/*
 * The weekly backlight schedule section.
 *
 * ⚠️ Reads GET /effective rather than filtering the schedule list, because the question the
 * operator is asking is "what will THIS screen do", and the answer may be a schedule that belongs
 * to a group this page has never heard of. Filtering a list client-side would show an empty editor
 * on a screen that goes dark every night, which is the single most confusing thing this feature
 * could do.
 */
async function wirePowerSchedule(device) {
  const host = document.getElementById('powerScheduleHost');
  if (!host) return;

  /*
   * ⚠️ `supported` comes from the SERVER, not from parsing device.capabilities here. The server
   * answers with playerCapabilities.supports(), which knows the per-platform baselines a fielded
   * player falls back to when it declares nothing — a rule this view has no business reimplementing
   * and would get subtly wrong for exactly the old devices that matter.
   */
  let supported = true;
  let groupSchedules = [];
  let current = null;     // the schedule this SCREEN owns (null when it inherits or has none)
  let inherited = null;   // a group schedule it is following

  async function load() {
    try {
      const res = await api.effectivePowerSchedule(device.id);
      const eff = res.schedule;
      supported = res.supported !== false;
      groupSchedules = res.group_schedules || [];
      // Only a schedule targeting this device is editable here; a group's is shown as inherited.
      current = eff && eff.source === 'device' ? eff : null;
      inherited = eff && eff.source === 'group' ? eff : null;
      host.innerHTML = renderPowerScheduleEditor(current || { windows: [], enabled: true }, {
        supported,
        playerVersion: device.app_version || null,
        needsPermission: powerNeedsPermission(device),
        inherited,
        groupSchedules,
        state: res.state,
        nextEdge: res.next_edge,
      });
      bind();
    } catch (err) {
      host.textContent = err.message;
    }
  }

  function redraw(windows, enabled) {
    host.innerHTML = renderPowerScheduleEditor({ ...(current || {}), windows, enabled }, { supported, inherited, groupSchedules, playerVersion: device.app_version || null, needsPermission: powerNeedsPermission(device) });
    bind();
  }

  function bind() {
    host.querySelector('#powerAddWindow')?.addEventListener('click', () => {
      const s = readPowerScheduleEditor(document);
      redraw([...(s?.windows || []), { days: [1, 2, 3, 4, 5], start: '22:00', end: '06:00' }], s?.enabled !== false);
    });
    host.querySelectorAll('.power-preset').forEach((b) => b.addEventListener('click', () => {
      redraw(presetWindows(b.getAttribute('data-preset')), true);
    }));
    host.querySelectorAll('.power-remove').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.getAttribute('data-win'));
      const s = readPowerScheduleEditor(document);
      redraw((s?.windows || []).filter((_, n) => n !== i), s?.enabled !== false);
    }));
    // Re-render on a time change so the "crosses midnight" hint appears as soon as it is true —
    // an overnight window is the common case and the least obvious thing about this editor.
    host.querySelectorAll('.power-start, .power-end, .power-allday').forEach((el) => el.addEventListener('change', () => {
      const s = readPowerScheduleEditor(document);
      redraw(s?.windows || [], s?.enabled !== false);
    }));

    host.querySelector('#powerSave')?.addEventListener('click', async () => {
      const s = readPowerScheduleEditor(document);
      if (!s) return;
      // A row that cannot be saved is said, never dropped (an empty schedule saved over visible times).
      const problem = problemMessage(s);
      if (problem) { showToast(problem, 'error'); return; }
      const { problems, ...body } = s;
      void problems;
      try {
        if (current?.id) await api.updatePowerSchedule(current.id, body);
        else await api.createPowerSchedule({ device_id: device.id, ...body });
        showToast(t('power.saved'), 'success');
        await load();
      } catch (err) {
        showToast(`${t('power.save_failed')}: ${err.message}`, 'error');
      }
    });

    host.querySelector('#powerDelete')?.addEventListener('click', async () => {
      if (!current?.id) return;
      try {
        await api.deletePowerSchedule(current.id);
        showToast(t('power.saved'), 'success');
        await load();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  await load();
}

// #238: turn the Now Playing screenshot the way the wall mount turns the panel. The placeholder
// ("no screenshot yet") is deliberately left alone — it is dashboard chrome, not device output.
function frameNowPlaying() {
  const stage = document.getElementById('screenshotStage');
  const img = document.getElementById('currentScreenshot');
  if (stage && img && img.tagName === 'IMG') frameDeviceOutput(stage, img, currentDevice?.orientation);
  // GHSA-rvxj (D): the stored screenshot loads through a Bearer fetch, not a token in its URL.
  if (stage) hydrateAuthImages(stage, { eager: true });
}

// #go2rtc — put a live WebRTC feed in the Now Playing tile when the server, workspace and device
// all have live video enabled and a publisher is connected. The screenshot underneath is the
// always-present fallback: the viewer only reveals the <video> once a stream actually connects and
// re-hides it on any failure, so a missing sidecar or a panel that never publishes just shows the
// same screenshot tile as before. Connect only while the tile is on screen (a hidden tab does not
// intersect), so navigating away or switching tabs tears the peer down.
function startLiveTile(deviceId) {
  stopLiveTile();
  const stage = document.getElementById('screenshotStage');
  const video = document.getElementById('liveVideo');
  const badge = document.getElementById('liveBadge');
  if (!stage || !video) return;

  const hideLive = () => {
    video.hidden = true;
    if (badge) badge.hidden = true;
    try { video.srcObject = null; } catch (_) {}
  };
  let publishRequested = false;   // ask a player to publish at most once per visible session
  let retryTimer = null;
  let retryIdx = 0;
  // A panel's cold start (MediaProjection consent + WebRTC init + ICE) is variable — often under a
  // second, but sometimes several. Retrying the viewer only once gave up before a slow start came
  // up ("live isn't working"), so we re-check a handful of times over ~16s before settling on the
  // snapshot. The publish request itself still goes out only once.
  const RETRY_DELAYS = [2000, 2500, 3000, 4000, 5000];
  const connect = () => {
    if (liveViewer) liveViewer.stop();
    liveViewer = new LiveViewer(deviceId, video, {
      muted: true,
      onConnected: () => { video.hidden = false; if (badge) badge.hidden = false; },
      onFallback: (reason) => {
        hideLive();
        // Live is enabled and the sidecar is up, but nobody is publishing yet. Nudge the panel to
        // start (a web player arms capture on its next interaction; the Android publisher starts
        // directly), then keep retrying the viewer so a stream that comes up is picked up.
        if (reason === 'not_publishing') {
          if (!publishRequested) { publishRequested = true; requestLivePublish(deviceId); }
          if (retryIdx < RETRY_DELAYS.length) {
            retryTimer = setTimeout(() => { if (liveViewer) liveViewer.connect(); }, RETRY_DELAYS[retryIdx++]);
          }
        }
      },
    });
    liveViewer.connect();
  };
  const disconnect = () => {
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (liveViewer) { liveViewer.stop(); liveViewer = null; }
    hideLive();
  };
  liveViewerDispose = whenVisible(stage, { onVisible: connect, onHidden: disconnect });
}

function stopLiveTile() {
  if (liveViewerDispose) { liveViewerDispose(); liveViewerDispose = null; }
  if (liveViewer) { liveViewer.stop(); liveViewer = null; }
  const video = document.getElementById('liveVideo');
  const badge = document.getElementById('liveBadge');
  if (video) { video.hidden = true; try { video.srcObject = null; } catch (_) {} }
  if (badge) badge.hidden = true;
}

const normPreviewMode = (m) => (m === 'manual' || m === 'off' ? m : 'auto');

// What this page does: the EFFECTIVE mode, which for a display-link mirror is at least as strict as
// its original's (server lib/device-preview.js). The settings select shows the display's own value.
function previewModeOf(device) {
  return normPreviewMode(device && (device.preview_mode_effective || device.preview_mode));
}

// Start or stop the automatic preview (5 s screenshot poll and live tile) to match the display's
// preview mode. Called on load and again when Save Settings changes the mode.
function applyPreviewPolling(device) {
  if (screenshotInterval) { clearInterval(screenshotInterval); screenshotInterval = null; }
  stopLiveTile();
  if (device.status !== 'online' || previewModeOf(device) !== 'auto') return;
  requestScreenshot(device.id);
  screenshotInterval = setInterval(() => {
    if (!document.hidden) requestScreenshot(device.id);
  }, 5000);
  startLiveTile(device.id);
}

let currentDevice = null;
let statusHandler = null;
let healthHandler = null;
let otaHandler = null;
let screenshotHandler = null;
let playbackHandler = null;
let logHandler = null;
let shellHandler = null;
let wifiDispose = null;   // #720 Wi-Fi section listener
let ledDispose = null;
// Interactive terminal (system.pty): the live xterm.js instance, its session and its socket listeners,
// kept at module scope so leaving the page (cleanup()) can close the session on the device.
let ptyState = null;
let diagPollTimer = null; // polls a diag-smoothness widget's reported frame stats while the page is open
let screenshotInterval = null;
let liveViewer = null;        // #go2rtc WebRTC viewer for the Now Playing tile
let liveViewerDispose = null; // IntersectionObserver disposer for the live tile
let remoteActive = false;
let talkClient = null;        // #talk: active two-way intercom client, or null
let screenShareCardDispose = null;   // 3.0 screen share: the Now Playing card's poller

// #talk: tear down any live intercom. Safe to call unconditionally (leaving the view, ending a
// session, or an error). Also tells the device to leave so it stops capturing its mic.
function stopTalkSession(deviceId) {
  if (talkClient) { try { talkClient.stop(); } catch (_) {} talkClient = null; }
  if (deviceId) { try { stopTalk(deviceId); } catch (_) {} }
}
// Mirrors the Debug-logging checkbox so cleanup() can switch the device's stream back off.
// Without this, leaving the screen left the panel streaming into nothing: the device kept
// emitting, the dashboard kept relaying, and nobody was listening. The player carries its own
// auto-off as the backstop for the case this can't cover -- a tab that is killed, not closed.
let debugStreamOn = false;
let debugFrozen = false;
let debugHeld = [];              // lines that arrived while frozen, replayed on resume
const DEBUG_PANEL_MAX = 500;     // panel rows AND the held-while-frozen cap

// Every player sends a level and the panel used to render all four identically, so the one line
// that explains the fault sat in a wall of grey. Errors and warnings are why the operator opened it.
const DEBUG_LEVEL_COLOR = { e: '#f87171', w: '#fbbf24', d: '#64748b' };

function debugLineText(d) {
  return `${new Date(d.ts || Date.now()).toLocaleTimeString()} [${d.tag || ''}] ${d.message || ''}`;
}

function appendDebugLine(d) {
  const panel = document.getElementById('debugLogPanel');
  if (!panel) return;
  const line = document.createElement('div');
  line.textContent = debugLineText(d);                       // textContent — no HTML injection
  const tone = DEBUG_LEVEL_COLOR[(d.level || '').toLowerCase()];
  if (tone) line.style.color = tone;
  panel.appendChild(line);
  while (panel.childElementCount > DEBUG_PANEL_MAX) panel.removeChild(panel.firstChild);
  panel.scrollTop = panel.scrollHeight;
}

function updateDebugTools() {
  const btn = document.getElementById('debugFreezeBtn');
  const status = document.getElementById('debugLogStatus');
  if (btn) btn.textContent = debugFrozen ? t('device.debug.resume') : t('device.debug.freeze');
  if (status) {
    // Say how many are waiting, so freezing never feels like the device went quiet.
    status.textContent = debugFrozen
      ? (debugHeld.length >= DEBUG_PANEL_MAX
          ? t('device.debug.held_max', { n: debugHeld.length })
          : t('device.debug.held', { n: debugHeld.length }))
      : '';
  }
}

function setDebugFrozen(frozen) {
  debugFrozen = frozen;
  if (!frozen) {
    const held = debugHeld;
    debugHeld = [];
    for (const d of held) appendDebugLine(d);   // resume shows what you missed, in order
  }
  updateDebugTools();
}

let embeddedLogsHandler = null;

function formatEmbeddedLogs(entry) {
  if (!entry) return { meta: '', text: t('device.embedded.logs_none') };

  let raw = entry.log_json || entry;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch (_) {}
  }

  const logs = Array.isArray(raw?.logs) ? raw.logs : (Array.isArray(raw) ? raw : null);
  const count = entry.log_count ?? raw?.log_count ?? logs?.length ?? 0;
  const bat = entry.battery ?? raw?.battery;
  const rssi = entry.wifi_rssi ?? raw?.rssi;
  const ver = entry.version ?? raw?.version;
  const uploadedAt = entry.uploaded_at ? new Date(entry.uploaded_at * 1000).toLocaleString() : new Date().toLocaleString();

  const metaParts = [t('device.embedded.logs_meta_uploaded', { time: uploadedAt })];
  if (ver) metaParts.push(t('device.embedded.logs_meta_version', { version: ver }));
  if (bat != null && bat >= 0) metaParts.push(t('device.embedded.logs_meta_battery', { n: bat }));
  if (rssi != null && rssi !== 0) metaParts.push(t('device.embedded.logs_meta_rssi', { n: rssi }));
  metaParts.push(t('device.embedded.logs_meta_entries', { n: count }));

  let text = '';
  if (logs && logs.length > 0) {
    text = logs.map(l => {
      if (typeof l === 'string') return l;
      const uptime = l.uptime_ms != null ? `[+${(l.uptime_ms / 1000).toFixed(2)}s]` : '';
      const level = l.level ? `[${l.level}]` : '';
      const tag = l.tag ? `[${l.tag}]` : '';
      const msg = l.msg || l.message || JSON.stringify(l);
      return [uptime, level, tag, msg].filter(Boolean).join(' ');
    }).join('\n');
  } else if (typeof raw === 'string') {
    text = raw;
  } else {
    text = t('device.embedded.logs_empty_buffer');
  }

  return { meta: metaParts.join(' · '), text };
}

function renderEmbeddedLogsData(data) {
  const metaEl = document.getElementById('embeddedLogsMeta');
  const panelEl = document.getElementById('embeddedLogsPanel');
  if (!metaEl || !panelEl) return;
  const { meta, text } = formatEmbeddedLogs(data);
  metaEl.textContent = meta;
  panelEl.textContent = text;
}

/*
 * The newest upload's BODY comes from GET /devices/:id/diagnostic-logs: GET /devices/:id carries
 * only its metadata (diagnostic_logs_latest) and the socket event only says one arrived.
 */
async function refreshEmbeddedLogs(deviceId) {
  try {
    const r = await api.getDeviceDiagnosticLogs(deviceId, 1);
    const latest = r && Array.isArray(r.logs) ? r.logs[0] : null;
    if (latest) renderEmbeddedLogsData(latest);
    return Boolean(latest);
  } catch (_) {
    return false;
  }
}

/*
 * Clipboard with a fallback, because a self-hosted dashboard on plain http is NOT a secure context
 * and `navigator.clipboard` is simply absent there — the copy buttons elsewhere in this app quietly
 * do nothing in that case. A debug log is precisely what a self-hoster wants to paste into an issue.
 */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch (e) { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) { return false; }
}

// Belt for the orphaned-stream fix: if the tab is hidden/closed/backgrounded while a Remote session
// is live, stop it (the server also auto-stops on socket drop, but bfcache keeps the socket alive).
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (remoteActive && currentDevice) { remoteActive = false; try { stopRemote(currentDevice.id); } catch (e) {} }
    if (talkClient && currentDevice) { try { stopTalkSession(currentDevice.id); } catch (e) {} }
    // An interactive terminal is a shell on the screen; closing the tab must close it there too.
    try { teardownPty(true); } catch (e) {}
  });
}

// #161 device-owner Terminal presets. Commands chosen to work at the APP UID (not root) — getprop,
// /proc + /sys reads, df, pm list, ip. dumpsys/settings are deliberately avoided (OS-denied to apps).
const TERMINAL_PRESETS = [
  { label: 'device.terminal.preset.device_info', cmd: 'getprop ro.product.manufacturer; getprop ro.product.model; echo "Android $(getprop ro.build.version.release) (sdk $(getprop ro.build.version.sdk))"' },
  { label: 'device.terminal.preset.build', cmd: 'getprop ro.build.fingerprint; echo "serial=$(getprop ro.serialno)"' },
  { label: 'device.terminal.preset.memory', cmd: 'head -3 /proc/meminfo' },
  { label: 'device.terminal.preset.cpu', cmd: 'grep -iE "hardware|processor" /proc/cpuinfo | head; echo "cores=$(cat /proc/cpuinfo | grep -c ^processor)"' },
  { label: 'device.terminal.preset.storage', cmd: 'df -h /data 2>/dev/null; df -h /storage/emulated/0 2>/dev/null' },
  { label: 'device.terminal.preset.uptime', cmd: 'echo "up $(cut -d. -f1 /proc/uptime)s"' },
  { label: 'device.terminal.preset.date_tz', cmd: 'date; echo "tz=$(getprop persist.sys.timezone)"' },
  { label: 'device.terminal.preset.display', cmd: 'getprop | grep -iE "lcd_density|ro.sf.lcd|ro.hwui|ro.surface_flinger" | head' },
  { label: 'device.terminal.preset.third_party_apps', cmd: 'pm list packages -3 2>/dev/null | sed s/package:// | head -40 || echo "pm list denied at app uid"' },
  { label: 'device.terminal.preset.props', cmd: 'getprop | grep -iE "model|version.release|serialno|wifi.interface|timezone"' },
  { label: 'device.terminal.preset.whoami', cmd: 'id' },
];

// The same idea for the native Raspberry Pi / Linux player. Read-only diagnostics that are safe to
// run as the player's service user; anything needing root is for Interactive mode, where sudo can
// actually prompt.
const LINUX_TERMINAL_PRESETS = [
  { label: 'device.terminal.preset.system', cmd: 'uname -a; cat /etc/os-release 2>/dev/null | head -2' },
  { label: 'device.terminal.preset.model', cmd: 'tr -d "\\0" < /proc/device-tree/model 2>/dev/null; echo' },
  { label: 'device.terminal.preset.soc_temp', cmd: 'vcgencmd measure_temp 2>/dev/null || cat /sys/class/thermal/thermal_zone0/temp' },
  { label: 'device.terminal.preset.throttled', cmd: 'vcgencmd get_throttled 2>/dev/null || echo "vcgencmd not available"' },
  { label: 'device.terminal.preset.storage', cmd: 'df -h' },
  { label: 'device.terminal.preset.memory', cmd: 'free -m' },
  { label: 'device.terminal.preset.network', cmd: 'ip -br a' },
  { label: 'device.terminal.preset.uptime', cmd: 'uptime' },
  { label: 'device.terminal.preset.player_status', cmd: 'systemctl status screentinker-pi --no-pager' },
  { label: 'device.terminal.preset.player_log', cmd: 'journalctl -u screentinker-pi -n 50 --no-pager' },
  { label: 'device.terminal.preset.whoami', cmd: 'id' },
];

// The native macOS player: /bin/sh as the signed-in user, read-only diagnostics. There is no
// privileged helper on a Mac, so nothing here could reach root even if it tried.
const MAC_TERMINAL_PRESETS = [
  { label: 'device.terminal.preset.system', cmd: 'sw_vers; sysctl -n hw.model' },
  { label: 'device.terminal.preset.storage', cmd: 'df -h /' },
  { label: 'device.terminal.preset.memory', cmd: 'vm_stat | head -6' },
  { label: 'device.terminal.preset.network', cmd: 'ifconfig | grep -E "^[a-z]|inet "' },
  { label: 'device.terminal.preset.uptime', cmd: 'uptime' },
  { label: 'device.terminal.preset.power', cmd: 'pmset -g | head -20' },
  { label: 'device.terminal.preset.player_status', cmd: 'launchctl print gui/$(id -u)/com.screentinker.player | head -25' },
  { label: 'device.terminal.preset.player_log', cmd: 'tail -n 50 "$HOME/Library/Application Support/ScreenTinker/state/player.log"' },
  { label: 'device.terminal.preset.whoami', cmd: 'id' },
];

// The native Windows player: its one-shot shell is PowerShell (`powershell -NoProfile -Command`), run
// as the signed-in player user. Read-only diagnostics only; anything needing elevation is not
// reachable from here at all (the SYSTEM helper takes a fixed verb list, not commands).
const WINDOWS_TERMINAL_PRESETS = [
  { label: 'device.terminal.preset.system', cmd: 'Get-ComputerInfo | Select-Object WindowsProductName,OsBuildNumber,CsModel' },
  { label: 'device.terminal.preset.memory', cmd: 'Get-CimInstance Win32_OperatingSystem | Select FreePhysicalMemory,TotalVisibleMemorySize' },
  { label: 'device.terminal.preset.storage', cmd: 'Get-PSDrive C' },
  { label: 'device.terminal.preset.network', cmd: 'Get-NetIPAddress -AddressFamily IPv4 | Select InterfaceAlias,IPAddress' },
  { label: 'device.terminal.preset.helper_service', cmd: 'Get-Service ScreenTinkerHelper' },
  { label: 'device.terminal.preset.player_process', cmd: 'Get-Process ScreenTinker*' },
  { label: 'device.terminal.preset.player_events', cmd: "Get-WinEvent -LogName Application -MaxEvents 30 | ? ProviderName -like '*ScreenTinker*'" },
  { label: 'device.terminal.preset.whoami', cmd: 'whoami /all' },
];

function formatBytes(mb) {
  if (mb === null || mb === undefined) return '--';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb} MB`;
}

/*
 * What ScreenTinker's media takes on an Android screen and where it lives (android MediaStorage.kt).
 * Accepts the stored telemetry row (media_setting, media_external) and the live socket report
 * (media_storage_setting, media_external_available), which name two fields differently. Returns ''
 * for a player that does not report it, so the card shows nothing rather than "--".
 */
function mediaStorageLine(tel) {
  if (!tel || tel.cache_mb == null) return '';
  const parts = [t('device.info.media_cache', { size: formatBytes(tel.cache_mb) })];
  if (tel.content_mb != null) parts.push(t('device.info.media_assigned', { size: formatBytes(tel.content_mb) }));
  if (tel.media_storage === 'external') {
    parts.push(tel.media_free_mb != null
      ? t('device.info.media_on_drive_free', { size: formatBytes(tel.media_free_mb) })
      : t('device.info.media_on_drive'));
  } else if ((tel.media_setting || tel.media_storage_setting) === 'external') {
    parts.push(t('device.info.media_drive_missing'));
  }
  return parts.join(' · ');
}

/*
 * The web player's offline-cache report (devices.offline_cache, ws/deviceSocket.js 'cache-status'):
 * whether this screen would keep playing with its network gone. Amber when it would not.
 */
function offlineCacheCard(device) {
  let r = null;
  try { r = device && device.offline_cache ? JSON.parse(device.offline_cache) : null; } catch (e) { r = null; }
  if (!r || !(r.wanted >= 0)) return '';
  const size = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.max(0, Math.round((b || 0) / 1048576))} MB`);
  const short = r.ready < r.wanted || !!r.error;
  const lines = [];
  if (r.partial > 0) lines.push(t('device.info.offline_cache_partial', { n: r.partial, size: size(r.partial_bytes) }));
  if (r.quota > 0) lines.push(t('device.info.offline_cache_quota', { used: size(r.usage), quota: size(r.quota) }));
  if (r.error) lines.push(t('device.info.offline_cache_error', { name: r.error }));
  if (r.persisted === false) lines.push(t('device.info.offline_cache_not_persisted'));
  const at = device.offline_cache_at ? new Date(device.offline_cache_at * 1000).toLocaleString() : '';
  return `
          <div class="info-card" title="${esc(at)}">
            <div class="info-card-label">${t('device.info.offline_cache')} <span class="help-tip" data-tip="${t('device.info.offline_cache_tip')}">?</span></div>
            <div class="info-card-value small" style="${short ? 'color:var(--warning)' : ''}">${esc(t('device.info.offline_cache_ready', { ready: r.ready, wanted: r.wanted, size: size(r.ready_bytes) }))}</div>
            ${lines.map((l) => `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(l)}</div>`).join('')}
          </div>`;
}

function formatUptime(seconds) {
  if (!seconds) return '--';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// #74/#75: device clock + skew indicator. Compares the device's reported UTC to the
// server's receipt time; a gap > 2 min means the device clock is wrong, so per-item
// schedules will fire at the wrong local time — surface it instead of a support mystery.
// Options for the schedule-zone override: first "automatic" (the screen's own reported zone, the
// default), then every zone this browser knows. The server validates the choice (normalizeOverride).
// Intl.supportedValuesOf lists neither UTC nor Etc/UTC, and plain 'UTC' is the "unset" marker, so an
// explicit UTC is offered as 'Etc/UTC' (the server stores it as such).
function scheduleOverride(device) {
  return device.timezone && device.timezone !== 'UTC' ? device.timezone : '';
}
function scheduleTimezoneOptions(device) {
  const override = scheduleOverride(device);
  const auto = device.reported_timezone
    ? t('device.form.timezone_auto', { zone: device.reported_timezone }) : t('device.form.timezone_auto_none');
  let zones = [];
  try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) { /* old browser: no list, the current value still shows */ }
  if (!zones.includes('Etc/UTC')) zones = ['Etc/UTC', ...zones];
  // A stored value this browser does not list (a legacy one included) still shows as selected; Save only
  // sends the zone when the operator changes it, so it never blocks saving the other fields.
  if (override && !zones.includes(override)) zones = [override, ...zones];
  return `<option value="" ${override ? '' : 'selected'}>${esc(auto)}</option>`
    + zones.map(z => `<option value="${esc(z)}" ${z === override ? 'selected' : ''}>${esc(z)}</option>`).join('');
}

function renderDeviceClock(device) {
  // Same precedence as server lib/device-timezone.js effectiveDeviceTz, which is what schedules run
  // in: an operator override wins, then the zone the screen reports. 'UTC' in `timezone` is the
  // column's default, not a choice, so it counts as unset and a screen that has not reported yet
  // shows "--", not a made-up "UTC".
  const override = device.timezone && device.timezone !== 'UTC' ? device.timezone : null;
  const reported = device.reported_timezone || null;
  // Both zones are escaped: rows stored before the zone was validated can hold anything a player
  // reported or the API was sent, and t() does not escape its values.
  const tz = esc(override || reported || '--');
  const note = override && reported && override !== reported
    ? `<div style="font-size:11px;color:var(--text-muted)">${t('device.clock.override_note', { zone: esc(reported) })}</div>`
    : '';
  if (!device.reported_utc || !device.reported_at) return `${tz}${note}`;
  const skewSec = Math.abs(Math.round(device.reported_utc / 1000) - device.reported_at);
  let local = '';
  try {
    // The device's own clock, so it is formatted in the zone the device reported, not the override.
    local = new Date(device.reported_utc).toLocaleString(undefined,
      { timeZone: reported || undefined, hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' });
  } catch (e) { /* bad tz id -> skip local render */ }
  const warn = skewSec > 120
    ? `<div style="color:#f59e0b;font-size:11px;margin-top:2px">${t('device.clock.skew', { amount: skewSec >= 3600 ? Math.round(skewSec / 3600) + 'h' : Math.round(skewSec / 60) + 'm' })}</div>`
    : '';
  return `${tz}${note}${local ? `<div style="font-size:11px;color:var(--text-muted)">${t('device.clock.reported', { time: local })}</div>` : ''}${warn}`;
}

// A BrightSign runs the same web player, so client_type is 'player' and it would otherwise read as
// "Web Player" — indistinguishable from a browser tab on someone's desk. The player reports
// platform 'brightsign' (autorun.brs puts ?platform=brightsign on the URL); the user-agent check
// covers panels paired before that existed, which registered as "Chrome 120" with a BrightSign UA.
function isBrightSignDevice(device) {
  if (!device) return false;
  // platform only: `devices` has no user_agent column, so a fallback on it could never fire.
  return String(device.platform || '').toLowerCase().includes('brightsign');
}

/*
 * Say which capture tier a panel is actually on, and what to do about it.
 *
 * ⚠️ WHY THIS IS HERE. The live view degrades silently. MediaProjection consent does not survive
 * the app restarting, and an OTA restarts the app — so a panel that showed its whole screen starts
 * drawing only the player's own window. The symptom is "the remote view shows the playlist and goes
 * blank when I open Settings", with nothing anywhere to explain it. A customer hit exactly that on
 * two panels after one update, and had no way to tell it from a broken screenshot.
 *
 * Accessibility is the tier worth steering people to: it captures the whole screen, needs no consent
 * dialog, and SURVIVES updates. It cannot be switched on remotely — no device-policy API can enable
 * an accessibility service, not even for a device owner — so the nudge has to be a human instruction.
 *
 * capture_mode is NULL for every non-Android player and for Android builds older than the field.
 * Absent is not a fault; say nothing rather than invent a state.
 */
function captureModeNotice(device) {
  const mode = device && device.capture_mode;
  if (!mode || mode === 'accessibility') return '';   // unknown, or already on the durable path
  const line = (colour, text) =>
    `<span style="font-size:10px;color:${colour};line-height:1.3;display:block;margin-top:6px">${text}</span>`;
  if (mode === 'projection') {
    return line('var(--text-muted)', t('device.remote.capture_projection'));
  }
  if (mode === 'view') {
    return line('var(--warning)', t('device.remote.capture_view'));
  }
  return line('var(--warning)', t('device.remote.capture_none'));
}

// Mirrors platformFamily() in server/lib/player-capabilities.js — SAME FOUR SIGNALS, SAME ORDER,
// so the UI and the server never disagree about what a device is.
//
// The precedence is the whole point and is easy to get wrong. An earlier version of this helper
// kept only the last test, and a Tizen TV registers `android_version: 'Tizen 6.5'` (see
// tizen/js/app.js) — non-empty, not "Web/..." — so every Samsung panel in the fleet classified as
// Android. It was invisible only because Tizen happens to declare remote.screenshot today; the
// moment that changes, a MediaProjection button appears on a TV that has no such API.
//
// Gates the MediaProjection capture bootstrap below, and that gate is deliberately Android-and-
// nothing-else — NOT "Android that cannot already capture".
//
// The tempting extra condition is to hide it once a panel declares remote.screenshot. Two reasons
// not to. First, the dashboard cannot tell "this device declared it" from "the server filled in a
// baseline": /api/devices/:id ships capabilitiesFor(), which resolves both into one array (see
// server/routes/devices.js), and the android baseline CONTAINS remote.screenshot — so that
// condition hides the button from every one of the ~440 undeclared panels in the field, which is
// exactly backwards. Second, even where capture already works it is the accessibility path;
// MediaProjection is the better one (WebSocketService tries it FIRST), so offering the upgrade to
// a panel that has the weaker path is a feature, not redundancy.
/*
 * An Android player new enough to have power schedules (2.1.6+) that still does not declare them is
 * missing a PERMISSION, not an update: PlayerCapabilities.kt declares display.power_schedule only
 * when the app is device owner, a device admin, or has its accessibility service on, because it
 * cannot switch the display off otherwise. "Update your player (2.1.6 or later)" shown to a 3.2.0
 * player read as a contradiction (reported from a Chromecast with Google TV, a plain install).
 */
function powerNeedsPermission(device) {
  if (!isAndroidDevice(device)) return false;
  const c = compareVersions(device.app_version, '2.1.6');
  return c !== null && c >= 0;
}

function isAndroidDevice(device) {
  if (!device) return false;
  const platform = String(device.platform || '').toLowerCase();
  if (platform.includes('brightsign')) return false;
  if (platform.includes('tizen')) return false;
  // Second, independent signal for a Tizen TV: the .wgt player sends client_type 'wgt'. `platform`
  // is the primary key, but it lives in a column an older client's register could overwrite.
  if (device.client_type === 'wgt') return false;
  // The native Raspberry Pi player. Before the android_version fallback for the same reason the
  // server puts 'linux' there: that fallback claims ANY non-Web android_version, and a Pi build that
  // ever reported an OS string in it would be offered MediaProjection and device-owner provisioning.
  // Inlined rather than calling isLinuxDevice(): device-controls-hidden.test.js evals this function
  // on its own to pin the precedence, and a call to a sibling would be a ReferenceError there.
  if (device.client_type === 'pi' || platform.startsWith('linux/')) return false;
  // The native Windows player, same reasoning and same inlining (see isWindowsDevice below).
  if (device.client_type === 'win' || platform.startsWith('windows/')) return false;
  // And the native macOS player (see isMacDevice below).
  if (device.client_type === 'mac' || platform.startsWith('macos/')) return false;
  // And the Roku player (see isRokuDevice below): a Roku build that ever reported its OS string as
  // android_version must not be offered MediaProjection or device-owner provisioning.
  if (device.client_type === 'roku' || platform === 'roku' || platform.startsWith('roku/')) return false;
  if (device.client_type === 'apk') return true;
  const av = String(device.android_version || '');
  return av !== '' && !av.startsWith('Web/');
}

// Mirrors the 'linux' arm of platformFamily() in server/lib/player-capabilities.js: the native
// Raspberry Pi player registers client_type 'pi' and platform 'Linux/<distro> (<model>)'. Either
// signal is enough. NOT the Chromium-kiosk web player on a Pi, which is a browser and says so.
function isLinuxDevice(device) {
  if (!device) return false;
  if (device.client_type === 'pi') return true;
  return String(device.platform || '').toLowerCase().startsWith('linux/');
}

// Mirrors the 'windows' arm of platformFamily(): the native Windows player registers client_type
// 'win' and platform 'Windows/<edition> (<model>)'. NOT the kiosk-browser shortcut from
// windows-setup.bat, which is a browser and says so.
function isWindowsDevice(device) {
  if (!device) return false;
  if (device.client_type === 'win') return true;
  return String(device.platform || '').toLowerCase().startsWith('windows/');
}

// Mirrors the 'macos' arm of platformFamily(): the native macOS player registers client_type 'mac'
// and platform 'macOS/<version> (<model>)'. NOT Safari or Chrome opening /player on a Mac.
function isMacDevice(device) {
  if (!device) return false;
  if (device.client_type === 'mac') return true;
  return String(device.platform || '').toLowerCase().startsWith('macos/');
}

// Mirrors the 'roku' arm of platformFamily(): the Roku player (roku/, BrightScript) registers
// client_type 'roku' and platform 'roku'. Either signal is enough.
function isRokuDevice(device) {
  if (!device) return false;
  if (device.client_type === 'roku') return true;
  const platform = String(device.platform || '').toLowerCase();
  return platform === 'roku' || platform.startsWith('roku/');
}

// Any native player (the shared Python/Qt engine): what they have in common is that they are not
// Android, have no device-owner tier, and carry an on-device settings menu behind the PIN.
/*
 * Device health (server lib/device-health.js): the warnings the server derived from the player's
 * OS report and telemetry, and, for a player that manages its OS, the OS line, the last upgrade
 * and the Check / Install buttons. Every value from the report goes through esc() or a number.
 */
/*
 * #1165 / #1167: on an Android screen, whether its app is behind the APK this server serves (the
 * same rule as the Screens page, views/dashboard.js isBehindServedApk), and whether the last APK
 * update could not install because the APK is signed by another key (server lib/apk-ota-failure.js).
 */
function apkFailureLine(device) {
  const f = device.ota_failure_current;
  if (!f || f.code !== 'signature_mismatch') return '';
  return `<div class="apk-failure" style="font-size:11px;color:var(--danger);margin-top:4px">${esc(t('device.apk.signature_mismatch', { version: f.version || '?' }))}</div>`;
}
async function fillApkBehind(device) {
  if (device.platform_family !== 'android' || !device.app_version) return;
  let served = null;
  try { served = (await (await fetch('/api/version')).json()).apk_version || null; } catch (_) { served = null; }
  const c = served ? compareVersions(device.app_version, served) : null;
  const host = document.getElementById('apkStatusLine');
  if (!host || c === null || c >= 0 || (currentDevice && currentDevice.id !== device.id)) return;
  const line = document.createElement('div');
  line.className = 'apk-behind';
  line.style.cssText = 'font-size:11px;color:var(--warning);margin-top:4px';
  line.textContent = t('device.apk.behind', { version: served });
  host.prepend(line);
}

function osUpdateEffectiveText(device) {
  const e = device.os_update_effective;
  if (!e) return '';
  return esc(t('device.os_update.effective.' + (['device', 'group', 'workspace'].includes(e.source) ? e.source : 'default'), {
    policy: t('device.os_update.' + (['notify', 'security', 'all'].includes(e.policy) ? e.policy : 'notify')),
    time: e.time,
  }));
}
/* Snooze or end the snooze of one security finding (lib/os-risk.js), for a workspace admin. */
function riskAction(device, w) {
  const r = w.risk;
  if (!r || !device.os_risk || !device.os_risk.can_snooze) return '';
  if (r.state === 'pending' || r.state === 'overdue') {
    return `<button type="button" class="btn btn-secondary btn-sm" style="margin-inline-start:auto;padding:1px 8px" data-dev-risk-snooze="${esc(w.code)}">${esc(t('os_risk.snooze.button'))}</button>`;
  }
  if (r.state === 'snoozed' && r.snooze_id) {
    return `<button type="button" class="btn btn-secondary btn-sm" style="margin-inline-start:auto;padding:1px 8px" data-dev-risk-end="${esc(r.snooze_id)}">${esc(t('os_risk.snooze.end'))}</button>`;
  }
  return '';
}
function renderHealthCard(device, can) {
  const warnings = Array.isArray(device.health_warnings) ? device.health_warnings : [];
  const h = device.os_health;
  // Installs (the Pi) or only reports and re-checks (Windows, Android): both get Check now.
  const osCapable = can('system.os_update');
  const reports = osCapable || can('system.os_health');
  if (!warnings.length && !h && !reports) return '';
  const rows = warnings.map((w) => `
      <div style="display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:4px 0">
        ${healthIcon(w.level, 14) || `<span style="color:var(--${HEALTH_COLOR[w.level] || 'text-muted'})">●</span>`}
        <span>${esc(healthWarningText(w))}${w.risk ? ` ${riskTag(w.risk)}` : ''}</span>
        ${riskAction(device, w)}
      </div>`).join('');
  let osLine = '';
  if (h) {
    const parts = [h.os, h.kernel ? t('device.health.kernel', { v: h.kernel }) : null,
      h.security_patch ? t('device.health.security_patch', { v: h.security_patch }) : null].filter(Boolean).map(esc);
    if (h.checked_at) parts.push(esc(t('device.health.checked', { when: new Date(Number(h.checked_at)).toLocaleString() })));
    osLine = `<div style="font-size:12px;color:var(--text-muted);margin-top:6px">${parts.join(' · ')}</div>`;
    const lu = h.last_upgrade;
    if (lu) {
      const key = lu.state === 'running' ? 'running' : lu.state === 'failed' ? 'failed' : 'done';
      const when = lu.finished_at || lu.started_at;
      osLine += `<div style="font-size:12px;color:var(--text-muted)">${esc(t('device.health.last_upgrade.' + key, {
        mode: t('device.health.mode.' + (lu.mode === 'security' ? 'security' : 'all')),
        count: Number(lu.upgraded) || 0,
        when: when ? new Date(Number(when)).toLocaleString() : '',
      }))}${lu.rebooted ? ' ' + esc(t('device.health.last_upgrade.rebooted')) : ''}</div>`;
    }
  }
  // What is missing, by name: security updates first. The server keeps at most 50 of each.
  let pkgList = '';
  const secPk = h && Array.isArray(h.security_packages) ? h.security_packages : [];
  const othPk = h && Array.isArray(h.other_packages) ? h.other_packages : [];
  if (secPk.length || othPk.length) {
    const shown = secPk.length + othPk.length;
    const total = Number(h.updates) || shown;
    const line = (label, list) => (list.length
      ? `<div style="margin-top:4px"><strong>${esc(t(label))}</strong> <span style="font-family:var(--font-mono, monospace)">${list.map(esc).join(', ')}</span></div>`
      : '');
    pkgList = `
      <details style="font-size:12px;color:var(--text-muted);margin-top:6px">
        <summary style="cursor:pointer">${esc(t('device.health.packages', { n: total }))}</summary>
        ${line('device.health.packages.security', secPk)}${line('device.health.packages.other', othPk)}
        ${total > shown ? `<div style="margin-top:4px">${esc(t('device.health.packages.more', { n: shown }))}</div>` : ''}
      </details>`;
  }
  const buttons = reports ? `
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" id="osHealthCheckBtn">${t('device.health.check_now')}</button>
        ${osCapable && canUseAdminTools() ? `
        <button class="btn btn-secondary btn-sm" id="osUpdateSecurityBtn" ${h && h.security_updates > 0 ? '' : 'disabled'}>${t('device.health.install_security')}</button>
        <button class="btn btn-secondary btn-sm" id="osUpdateAllBtn" ${h && h.updates > 0 ? '' : 'disabled'}>${t('device.health.install_all')}</button>` : ''}
      </div>` : '';
  const empty = !warnings.length && h ? `<div style="font-size:13px;color:var(--success)">${t('device.health.all_good')}</div>` : '';
  const waiting = !h && reports ? `<div style="font-size:13px;color:var(--text-muted)">${t('device.health.waiting')}</div>` : '';
  return `
    <div class="info-card" id="deviceHealthCard" style="margin-bottom:16px">
      <div class="info-card-label">${t('device.health.title')}</div>
      ${rows}${empty}${waiting}${pkgList}${osLine}${buttons}
    </div>`;
}

function wireHealthCard(device) {
  document.querySelectorAll('#deviceHealthCard [data-dev-risk-snooze]').forEach((b) => b.addEventListener('click', () => {
    openSnoozeModal({
      scope: 'device', deviceId: device.id, deviceName: device.name || device.id, code: b.getAttribute('data-dev-risk-snooze'),
      days: device.os_risk && device.os_risk.snooze_days, onDone: () => refreshHealthCard(device.id),
    });
  }));
  document.querySelectorAll('#deviceHealthCard [data-dev-risk-end]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api.endOsSnooze(b.getAttribute('data-dev-risk-end'));
      showToast(t('os_risk.toast.ended'), 'success');
      refreshHealthCard(device.id);
    } catch (err) {
      showToast((err && err.message) || t('os_updates.toast.save_failed'), 'error');
      b.disabled = false;
    }
  }));
  document.getElementById('osHealthCheckBtn')?.addEventListener('click', () => {
    sendCommand(device.id, 'os_health_check', {}, (ack) => {
      if (!reportCommandRefusal('os_health_check', ack)) showToast(t('device.health.toast.checking'), 'success');
    });
  });
  for (const [id, mode] of [['osUpdateSecurityBtn', 'security'], ['osUpdateAllBtn', 'all']]) {
    document.getElementById(id)?.addEventListener('click', async () => {
      if (!(await confirmDialog({ message: t('device.health.confirm_install.' + mode, { name: device.name || '' }) }))) return;
      sendCommand(device.id, 'os_update', { mode, reboot: true }, (ack) => {
        if (!reportCommandRefusal('os_update', ack)) showToast(t('device.health.toast.installing'), 'success');
      });
    });
  }
}

/* A fresh OS report arrived: re-read the screen (the server derives the warnings) and redraw the card. */
async function refreshHealthCard(deviceId) {
  try {
    const fresh = await api.getDevice(deviceId);
    const caps = fresh && Array.isArray(fresh.capabilities) ? fresh.capabilities : null;
    const can = (cap) => (caps ? caps.includes(cap) : true);
    const card = document.getElementById('deviceHealthCard');
    if (!fresh || !card) return;
    const tmp = document.createElement('div');
    // security-ok(dom-html-sink): renderHealthCard esc()s every report and i18n value and casts every count with Number()
    tmp.innerHTML = renderHealthCard(fresh, can);
    if (tmp.firstElementChild) { card.replaceWith(tmp.firstElementChild); wireHealthCard(fresh); }
    const mark = document.getElementById('healthTabMark');
    // security-ok(dom-html-sink): healthIcon returns a fixed SVG chosen by a level, no data in it
    if (mark) mark.innerHTML = healthIcon(worstLevel(fresh));
  } catch { /* the next report or a reload will redraw it */ }
}

function isNativeDevice(device) {
  return isLinuxDevice(device) || isWindowsDevice(device) || isMacDevice(device);
}

function isEmbeddedDevice(device) {
  if (!device) return false;
  return device.client_type === 'embedded' || String(device.platform || '').toLowerCase().includes('embedded');
}

// Mirrors the 'web' fallback of platformFamily() (and 'ios', the same web player in a WKWebView):
// the browser web player, the LG webOS panel and the iOS app all load /player and its
// /player/unpair-gate.js, so they REFUSE to unpair without the settings PIN ("Enter the settings PIN
// for this screen"). Every family with an arm of its own (Android, the native Pi/Windows/Mac
// players, BrightSign, Samsung Tizen, Roku, embedded, Vega) is carved out ahead of the fallback and
// keeps its current behaviour — this only names the families that were left with NO PIN card at all
// in the dashboard even though the player enforces one (issue #731). webOS has no arm of its own in
// platformFamily() (it registers platform 'webos'), so it lands here, which is correct.
function isWebDevice(device) {
  if (!device) return false;
  if (isAndroidDevice(device)) return false;      // client_type 'apk', or a non-web android_version (Tizen too)
  if (isNativeDevice(device)) return false;        // Pi / Windows / Mac
  if (isBrightSignDevice(device)) return false;
  if (isRokuDevice(device)) return false;
  if (isEmbeddedDevice(device)) return false;
  const platform = String(device.platform || '').toLowerCase();
  if (platform.includes('tizen') || device.client_type === 'wgt') return false;
  if (platform.includes('vega')) return false;
  return true;
}

/*
 * "Preload the next item" (devices.preload_mode, docs/player-preload.md). Offered on the players
 * that act on it: Android, the native players (Raspberry Pi / Linux, Windows, macOS) and every
 * player that runs the web player (runsWebPlayer). Empty is "Standard", the player's behaviour
 * from before the setting existed, which differs per player; the option says which one applies
 * here. A screen that has never reported what it runs gets the plain "as before".
 */
const PRELOAD_STAGES = ['off', 'images', 'all'];
/*
 * The players that load /player itself: the web fallback (browser, webOS, iOS, Samsung SSSP), plus
 * BrightSign (roHtmlWidget) and the Vega stick (a WebView), which have an arm of their own in
 * platformFamily() but run the same page and so the same preload code. Where the clip plays outside
 * the page (SSSP and BrightSign native video) or a second decoder is unsafe (Vega), the web player
 * never warms a second clip (videoWarmBlocked) and reports 'images', so the note below shows.
 * Not Tizen, Roku or embedded: players of their own that do not act on the setting.
 */
function runsWebPlayer(device) {
  if (!device) return false;
  return isWebDevice(device) || isBrightSignDevice(device) || String(device.platform || '').toLowerCase().includes('vega');
}
/*
 * #1174: the video codecs this screen's player reported it cannot decode (devices.missing_video_codecs,
 * a JSON list from av1/vp9/hevc), shown under the H.264 copies switch. Only the fixed names, in
 * capitals, so nothing the player sent is ever drawn as it came.
 */
function reportedMissingCodecs(device) {
  let list = [];
  try { list = JSON.parse(device && device.missing_video_codecs || '[]'); } catch (_) { list = []; }
  if (!Array.isArray(list)) return [];
  const names = { av1: 'AV1', vp9: 'VP9', hevc: 'HEVC' };
  return Object.keys(names).filter((k) => list.includes(k)).map((k) => names[k]);
}
/*
 * #1281: the player declared playback.web_no_h264 (its web engine, the QtWebEngine of the native
 * Windows build, has no H.264), so a YouTube live stream in a YouTube item, web page or bundle stays
 * black. A note in the capabilities panel; nothing is blocked. Only for a list the player declared
 * (never for a baseline) and only fixed text plus a fixed link.
 */
function webNoH264Note(device) {
  const caps = Array.isArray(device && device.capabilities) ? device.capabilities : [];
  if (!caps.includes('playback.web_no_h264')) return '';
  return `<div id="webNoH264Note" style="font-size:12px;color:#b45309;margin-bottom:8px">${esc(t('device.caps.web_no_h264'))} <a href="/guides/windows-digital-signage.html#youtube-live" target="_blank" rel="noopener">${esc(t('device.caps.web_no_h264_link'))}</a></div>`;
}
function preloadSupported(device) {
  return isAndroidDevice(device) || runsWebPlayer(device) || isNativeDevice(device);
}
function preloadStandardLabel(device) {
  const known = !!(device && (device.platform || device.client_type));
  const stage = !known ? null : (isAndroidDevice(device) || isNativeDevice(device)) ? 'off' : runsWebPlayer(device) ? 'images' : null;
  return stage ? t('device.preload.standard_is', { mode: t(`device.preload.${stage}`) }) : t('device.preload.standard');
}

/*
 * What the player reports it actually preloads (devices.preload_effective), shown only when a stage
 * was chosen and the screen does less: a wall, a synced group, zones, a device that never
 * warms a second clip, or a screen that has not applied the new stage yet. Absent (a player
 * that does not report it) and Standard say nothing, like captureModeNotice.
 */
function preloadEffectiveNote(device) {
  const chosen = device && device.preload_mode;
  const eff = device && device.preload_effective;
  if (!PRELOAD_STAGES.includes(chosen) || !PRELOAD_STAGES.includes(eff) || eff === chosen) return '';
  return `<div style="font-size:11px;color:var(--warning);margin:4px 0 0 0">${esc(t('device.preload.effective', { mode: t(`device.preload.${eff}`) }))}</div>`;
}

// The one-shot shell's presets and wording, per native OS. Android keeps TERMINAL_PRESETS.
function terminalPresets(device) {
  if (isWindowsDevice(device)) return WINDOWS_TERMINAL_PRESETS;
  if (isMacDevice(device)) return MAC_TERMINAL_PRESETS;
  if (isLinuxDevice(device)) return LINUX_TERMINAL_PRESETS;
  return TERMINAL_PRESETS;
}


/*
 * Location field (lib/local-conditions.js): search a place, pick it, Save stores its coordinates.
 * Delegated from the document and installed once, because this page re-renders its form and a
 * listener on the input itself would be left on a node that is no longer there.
 */
let locWired = false;
function wireLocationSearch() {
  if (locWired) return;
  locWired = true;
  let timer = null;
  let rows = [];
  document.addEventListener('input', (e) => {
    const input = e.target;
    if (!input || input.id !== 'deviceLocSearch') return;
    const results = document.getElementById('deviceLocResults');
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim();
      if (!results) return;
      if (q.length < 2) { results.innerHTML = ''; return; }
      try {
        rows = await api.get(`/devices/geocode?q=${encodeURIComponent(q)}`);
        results.innerHTML = rows.map((r, i) => `<button type="button" class="btn btn-secondary btn-sm" data-loc-i="${i}" style="text-align:start">${esc([r.name, r.region, r.country].filter(Boolean).join(', '))}</button>`).join('');
      } catch (err) { results.innerHTML = `<span style="font-size:12px;color:var(--danger)">${esc(err.message)}</span>`; }
    }, 300);
  });
  document.addEventListener('click', (e) => {
    const pick = e.target.closest && e.target.closest('#deviceLocResults [data-loc-i]');
    const clear = e.target.closest && e.target.closest('#deviceLocClear');
    const input = document.getElementById('deviceLocSearch');
    if (!input || (!pick && !clear)) return;
    if (pick) {
      const r = rows[Number(pick.dataset.locI)];
      if (!r) return;
      input.value = [r.name, r.region, r.country].filter(Boolean).join(', ');
      input.dataset.lat = String(r.latitude); input.dataset.lon = String(r.longitude);
    } else {
      input.value = ''; input.dataset.lat = ''; input.dataset.lon = '';
    }
    input.dataset.changed = '1';
    const results = document.getElementById('deviceLocResults');
    if (results) results.innerHTML = '';
  });
}

export function render(container, deviceId) {
  // Live events for this screen even when it is not in the current workspace (acting-as).
  watchDevice(deviceId);
  container.innerHTML = `
    <div class="device-detail">
      <a href="#/" class="back-link">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
        </svg>
        ${t('device.back')}
      </a>
      <div id="deviceContent">
        <div class="empty-state"><h3>${t('common.loading')}</h3></div>
      </div>
    </div>
  `;

  loadDevice(deviceId);

  // Real-time updates
  statusHandler = (data) => {
    if (data.device_id !== deviceId) return;
    const badge = document.querySelector('.device-status-badge');
    if (badge) {
      const b = livenessBadge(data); // v4: 3-state liveness when present, else binary status
      badge.className = `device-status-badge ${b.state}`;
      badge.textContent = b.label;
      badge.title = b.title || ''; // exit-reason hover (empty for non-offline / no-reason)
    }
    if (data.telemetry) updateTelemetryDisplay(data.telemetry);
  };

  screenshotHandler = (data) => {
    if (data.device_id !== deviceId) return;
    // The server only ever sends image_data inline (ws/deviceSocket.js). The old URL fallback
    // appended the session JWT to it and was never reached — removed (GHSA-rvxj D).
    const imgSrc = data.image_data;
    if (!imgSrc) return;
    // Update screenshot in Now Playing tab
    const screenshotEl = document.getElementById('currentScreenshot');
    if (screenshotEl) {
      if (screenshotEl.tagName === 'IMG') {
        screenshotEl.src = imgSrc;
      } else {
        // Replace placeholder div with actual image
        const img = document.createElement('img');
        img.id = 'currentScreenshot';
        img.src = imgSrc;
        img.alt = t('device.current_screen_alt');
        img.style.cssText = 'width:100%;height:100%;object-fit:contain';
        screenshotEl.replaceWith(img);
      }
      // #238: a screenshot is the RAW framebuffer, so a portrait panel's arrives sideways — the
      // player rotated the content into it and only the wall mount turns it back. Re-frame on every
      // arrival, not just at render: the branch above swaps the element out from under us.
      frameNowPlaying();
    }
    // Update remote canvas
    const canvas = document.getElementById('remoteCanvas');
    if (canvas && remoteActive) {
      const ctx = canvas.getContext('2d');
      const img = new Image();
      img.onload = () => {
        canvas.width = img.width;
        canvas.height = img.height;
        ctx.drawImage(img, 0, 0);
      };
      img.src = imgSrc;
    }
  };

  playbackHandler = (data) => {
    if (data.device_id !== deviceId) return;
    // A mirror's line names its original and playlist; a bare content id would replace it with less.
    if (currentDevice && currentDevice.mirror_source) return;
    const el = document.getElementById('nowPlayingInfo');
    if (el && data.current_content_id) {
      el.textContent = t('device.now_playing_id', { id: data.current_content_id });
    }
  };

  // Live debug log lines streamed from the device (when the Debug logging
  // checkbox is on). Appended via textContent — no HTML injection.
  logHandler = (data) => {
    if (data.device_id !== deviceId) return;
    // Frozen: HOLD the line rather than drop it. A log you froze to read something is the exact
    // moment the lines that explain it are still arriving — pausing the stream would throw away
    // the part you were about to want.
    if (debugFrozen) {
      debugHeld.push(data);
      if (debugHeld.length > DEBUG_PANEL_MAX) debugHeld.shift();
      updateDebugTools();
      return;
    }
    appendDebugLine(data);
  };

  on('device-status', statusHandler);
  healthHandler = (data) => { if (data && data.device_id === deviceId) refreshHealthCard(deviceId); };
  on('device-health', healthHandler);
  // #1167: the player could not install an APK update (or a later one cleared that).
  otaHandler = async (data) => {
    if (!data || data.device_id !== deviceId) return;
    if (data.ota_failure === 'signature_mismatch') {
      showToast(t('device.apk.signature_mismatch_toast', { version: data.ota_failure_version || '?' }), 'error');
    }
    try {
      const fresh = await api.getDevice(deviceId);
      const host = document.getElementById('apkStatusLine');
      if (!fresh || !host) return;
      host.querySelectorAll('.apk-failure').forEach((n) => n.remove());
      // security-ok(dom-html-sink): apkFailureLine esc()s the only server value (the version)
      host.insertAdjacentHTML('beforeend', apkFailureLine(fresh));
    } catch (_) { /* the next load shows it */ }
  };
  on('device-ota', otaHandler);
  on('screenshot-ready', screenshotHandler);
  on('playback-state', playbackHandler);
  on('device-log', logHandler);

  embeddedLogsHandler = (data) => {
    if (!currentDevice || data.device_id !== currentDevice.id) return;
    refreshEmbeddedLogs(currentDevice.id);
    showToast(t('device.embedded.logs_received', { n: data.log_count || 0 }));
  };
  on('embedded-logs', embeddedLogsHandler);
}

/*
 * 3.0 display-link mirrors: a mirror has no playlist of its own (it plays its original's), so its
 * "Now playing" line names the original and what that resolves to (routes/devices.js mirrorPlaying).
 * Plain text: callers escape it.
 */
function mirrorPlayingText(device) {
  const source = (device.mirror_source && device.mirror_source.name) || '';
  const p = device.mirror_playing;
  if (!p || !p.playlist_name) return t('device.mirror.now_nothing', { source });
  if (p.now && p.now.name) return t('device.mirror.now_playing_item', { source, playlist: p.playlist_name, item: p.now.name });
  return t('device.mirror.now_playing', { source, playlist: p.playlist_name });
}

async function loadDevice(deviceId, activeTab = null) {
  const contentEl = document.getElementById('deviceContent');
  try {
    const [device, serverStatus] = await Promise.all([
      api.getDevice(deviceId),
      api.getServerStatus().catch(() => null),   // best-effort; absence just hides the live toggle
    ]);
    currentDevice = device;
    const liveVideoAvailable = !!(serverStatus && serverStatus.features && serverStatus.features.live_video);
    // #talk master switch. Per-org talk_enabled is enforced server-side on every talk exchange.
    const talkAvailable = !!(serverStatus && serverStatus.features && serverStatus.features.talk);

    /*
     * Does this display support `cap`? Drives which controls render at all.
     *
     * Every control used to be offered to every display: a browser tab was shown "Reboot device",
     * a Tizen TV was shown screen power. They did nothing, silently, and read as bugs. Hidden
     * rather than disabled — a greyed-out button on a panel that will NEVER gain the capability is
     * a permanent question ("what do I have to do to enable this?") with no answer. The capability
     * list is shown in the Info tab so a missing control is explainable.
     *
     * The server resolves the baseline for the ~440 displays that declare nothing, so this sees a
     * populated list either way and never has to know the difference.
     */
    const caps = Array.isArray(device.capabilities) ? device.capabilities : null;
    const can = (cap) => (caps ? caps.includes(cap) : true);   // no list at all => pre-capability server, show everything
    // Rendered once: it decides whether the Health tab exists at all, and fills it.
    const healthCardHtml = renderHealthCard(device, can);
    // Who may take a picture of this screen (server lib/device-preview.js): auto, manual or off.
    const previewMode = previewModeOf(device);

    const latestTelemetry = device.telemetry?.[0] || {};
    const diagWidget = (device.assignments || []).find(a => a && a.widget_type === 'diag-smoothness');

    const { currentPreset, currentColorDepth, currentRefreshMode } = (() => {
      let preset = 'seeed-reterminal-sticky';
      let depth = '1bit';
      let refreshMode = 'smart_partial';
      if (device.screen_profile) {
        if (typeof device.screen_profile === 'object') {
          if (device.screen_profile.preset) preset = device.screen_profile.preset;
          if (device.screen_profile.colorDepth) depth = device.screen_profile.colorDepth;
          if (device.screen_profile.refreshMode) refreshMode = device.screen_profile.refreshMode;
        } else if (typeof device.screen_profile === 'string') {
          if (device.screen_profile.startsWith('{')) {
            try {
              const p = JSON.parse(device.screen_profile);
              if (p && p.preset) preset = p.preset;
              if (p && p.colorDepth) depth = p.colorDepth;
              if (p && p.refreshMode) refreshMode = p.refreshMode;
            } catch (_) {}
          } else {
            preset = device.screen_profile;
          }
        }
      }
      if (depth === 'rgb888') depth = '24bit-rgb888';
      if (depth === 'rgb565') depth = '16bit-rgb565';
      if (depth === 'mono') depth = '1bit';
      if (depth === '1bit') {
        if (preset.includes('e1002') || preset.includes('e1004')) depth = 'spectra6';
        else if (preset.includes('e1003')) depth = 'gray16';
        else if (preset.includes('seeed-xiao-led') || preset.includes('rgb888') || preset.includes('xiao_led')) depth = '24bit-rgb888';
        else if (preset.includes('crowpanel') || preset.includes('rgb565')) depth = '16bit-rgb565';
      }
      return { currentPreset: preset, currentColorDepth: depth, currentRefreshMode: refreshMode };
    })();

    const currentDither = (() => {
      const isDirectColor = (currentColorDepth === '24bit-rgb888' || currentColorDepth === '16bit-rgb565');
      if (!device.screen_profile) return isDirectColor ? 'none' : 'floyd-steinberg';
      if (typeof device.screen_profile === 'object') return device.screen_profile.dither || (isDirectColor ? 'none' : 'floyd-steinberg');
      try {
        const p = JSON.parse(device.screen_profile);
        if (p && p.dither) return p.dither;
      } catch (_) {}
      return isDirectColor ? 'none' : 'floyd-steinberg';
    })();

    const colorModeBadgeHtml = () => {
      if (!isEmbeddedDevice(device)) return '';
      if (currentColorDepth === 'gray4') {
        return `<span class="device-status-badge" style="background:#2563eb;color:#fff" title="${t('device.color_mode.gray4_tip')}">${t('device.color_mode.gray4_badge')}</span>`;
      }
      if (currentColorDepth === 'gray16') {
        return `<span class="device-status-badge" style="background:#4f46e5;color:#fff" title="${t('device.color_mode.gray16_tip')}">${t('device.color_mode.gray16_badge')}</span>`;
      }
      if (currentColorDepth === 'spectra6') {
        return `<span class="device-status-badge" style="background:linear-gradient(90deg,#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6);color:#fff;text-shadow:0 1px 2px rgba(0,0,0,0.6)" title="${t('device.color_mode.spectra6_tip')}">${t('device.color_mode.spectra6_badge')}</span>`;
      }
      if (currentColorDepth === '24bit-rgb888' || currentColorDepth === 'rgb888') {
        return `<span class="device-status-badge" style="background:#059669;color:#fff" title="${t('device.color_mode.24bit_tip')}">${t('device.color_mode.24bit_badge')}</span>`;
      }
      if (currentColorDepth === '16bit-rgb565' || currentColorDepth === 'rgb565') {
        return `<span class="device-status-badge" style="background:#0284c7;color:#fff" title="${t('device.color_mode.16bit_tip')}">${t('device.color_mode.16bit_badge')}</span>`;
      }
      return `<span class="device-status-badge" style="background:#6b7280;color:#fff" title="${t('device.color_mode.1bit_tip')}">${t('device.color_mode.1bit_badge')}</span>`;
    };

    contentEl.innerHTML = `
      <div class="device-header">
        <div class="device-header-left">
          <h1 id="deviceName">${esc(device.name)}</h1>
          ${(() => { const b = livenessBadge(device); return `<span class="device-status-badge ${b.state}"${b.title ? ` title="${esc(b.title)}"` : ''}>${esc(b.label)}</span>`; })()}
          ${colorModeBadgeHtml()}
          ${device.owner_name || device.owner_email ? `<span style="font-size:12px;color:var(--text-muted)">${t('device.owner_label', { owner: esc(device.owner_name || device.owner_email) })}</span>` : ''}
        </div>
        <div class="device-header-actions">
          <button class="btn btn-secondary btn-sm" id="devicePreviewBtn">${t('device.preview_btn')}</button>
          ${/* A view-only member sees none of the header's write actions (the server refuses each). */ ''}
          ${canEditWorkspace() ? `<button class="btn btn-secondary btn-sm" id="renameBtn">${t('device.rename')}</button>` : ''}
          ${can('remote.screenshot') && previewMode !== 'off' ? `
          <button class="btn btn-secondary btn-sm" id="screenshotBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
            ${t('device.screenshot_btn')}
          </button>` : ''}
          ${talkAvailable && can('remote.talk') && canEditWorkspace() ? `
          <button data-advanced-ui class="btn btn-secondary btn-sm" id="startTalkBtn">🎙️ ${t('device.talk.start')}</button>
          ${can('remote.talk') ? `<button data-advanced-ui class="btn btn-secondary btn-sm" id="start2wayBtn">🎙️ ${t('device.talk.two_way')}</button>` : ''}
          <button class="btn btn-danger btn-sm" id="stopTalkBtn" style="display:none">${t('device.talk.stop')}</button>
          <button class="btn btn-secondary btn-sm" id="muteTalkBtn" style="display:none">${t('device.talk.mute')}</button>` : ''}
          ${/* 3.0 screen share: hidden until the card below has asked the server whether this person
                can share to this screen (capability, workspace switch, edit rights). */ ''}
          ${can('remote.screen_share') ? `<button class="btn btn-secondary btn-sm" id="shareScreenBtn" style="display:none">&#128421;&#65039; ${t('screen_share.start')}</button>` : ''}
          ${device.android_version && !device.android_version.startsWith('Web/') && !isNativeDevice(device) && !isRokuDevice(device) ? `
          <button data-advanced-ui class="btn btn-secondary btn-sm" id="deviceOwnerBtn" title="${t('device.owner_provision.tip')}">${t('device.owner_provision.btn')}</button>` : ''}
          ${/* #980: not data-advanced-ui, because the Manager app (Simple view) opens this page from an
                Identify QR to fix remounted panels. Editors only; the server checks again. */ ''}
          ${canEditWorkspace() && !device.mirror_of ? `<button class="btn btn-secondary btn-sm" id="configCopyBtn">${t('config_copy.button')}</button>` : ''}
          ${canEditWorkspace() ? `
          <button data-advanced-ui class="btn btn-secondary btn-sm" id="moveDeviceBtn">${t('move.button')}</button>
          <button data-advanced-ui class="btn btn-secondary btn-sm" id="blockDeviceBtn">${esc(device.blocked ? t('device.block.unblock') : t('device.block.block'))}</button>
          <button class="btn btn-danger btn-sm" id="deleteDeviceBtn">${t('device.remove')}</button>` : ''}
        </div>
      </div>

      ${/* tier===2 is kept alongside the capability: it is already an accurate RUNTIME signal from
            the panel, and a device-owner display that has not yet shipped a capability declaration
            would otherwise lose these buttons the day this deploys. */
        /* system.kiosk opens the row too: COMMAND_CAPABILITY accepts it for lock_now / power_menu,
           and it is how a Linux player that runs its own kiosk session gets these controls without
           claiming to be an Android device owner. Each button is gated on what it sends. */
        (device.tier === 2 || can('system.device_owner') || can('system.kiosk')) && canEditWorkspace() ? `
      <div data-advanced-ui style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:8px 0 4px" title="${isNativeDevice(device) ? t('device.tier2.tip_linux') : t('device.tier2.tip')}">
        <span style="font-size:12px;color:var(--text-muted)">${isNativeDevice(device) ? t('device.tier2.label_linux') : t('device.tier2.label')}</span>
        ${(device.tier === 2 || can('system.reboot')) ? `
        <button class="btn btn-secondary btn-sm" id="t2Reboot">${t('device.tier2.reboot')}</button>` : ''}
        <button class="btn btn-secondary btn-sm" id="t2Lock">${t('device.tier2.lock')}</button>
        ${(device.tier === 2 || can('system.kiosk')) ? `
        <button class="btn btn-secondary btn-sm" id="t2KioskOn">${t('device.tier2.kiosk_on')}</button>
        ${canUseAdminTools() ? `<button class="btn btn-secondary btn-sm" id="t2KioskOff">${t('device.tier2.kiosk_off')}</button>` : ''}` : ''}
        <button class="btn btn-secondary btn-sm" id="t2PowerMenu">${t('device.tier2.power_menu')}</button>
      </div>` : ''}

      ${/* 3.0 display-link mirrors: a mirror plays its original's content, so say so up front. */
        device.mirror_source ? `
      <div class="info-card" id="mirrorBanner" style="margin:8px 0;padding:10px 14px;border-inline-start:3px solid var(--accent, #3b82f6)">
        ${esc(t('device.mirror.banner_prefix'))}
        <a href="#/device/${esc(device.mirror_source.id)}"><strong>${esc(device.mirror_source.name)}</strong></a>.
        ${esc(t('device.mirror.banner_body'))}
        ${device.mirror_location ? `<div style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(t('device.mirror.location', { location: device.mirror_location }))}</div>` : ''}
      </div>` : ''}

      <!-- Step 4 sends you to this page to assign a playlist. Losing the checklist on arrival is
           the same dead end the Content, Playlists and playlist-detail pages had. -->
      <div id="gettingStarted"></div>

      <div class="tabs">
        <div class="tab active" data-tab="nowplaying">${t('device.tab.now_playing')} <span class="help-tip" data-tip="${t('device.tab.now_playing_tip')}">?</span></div>
        <div class="tab" data-tab="playlist">${t('device.tab.playlist')} <span class="help-tip" data-tip="${t('device.tab.playlist_tip')}">?</span></div>
        <div class="tab" data-tab="info">${t('device.tab.info')} <span class="help-tip" data-tip="${t('device.tab.info_tip')}">?</span></div>
        ${healthCardHtml ? `<div class="tab" data-tab="health">${t('device.tab.health')} <span id="healthTabMark" style="display:inline-flex;vertical-align:-2px">${healthIcon(worstLevel(device))}</span> <span class="help-tip" data-tip="${t('device.tab.health_tip')}">?</span></div>` : ''}
        ${device.remote_enabled !== 0 && (can('remote.stream') || can('remote.input') || can('remote.screenshot')) ? `<div class="tab" data-tab="remote" data-advanced-ui>${t('device.tab.remote')} <span class="help-tip" data-tip="${t('device.tab.remote_tip')}">?</span></div>` : ''}
        ${((can('audio.volume') || can('display.brightness') || can('system.brightness') || can('system.screen_timeout') || can('net.wifi')) || isEmbeddedDevice(device)) ? `<div class="tab" data-tab="controls" data-advanced-ui>${t('device.tab.controls')} <span class="help-tip" data-tip="${t('device.tab.controls_tip')}">?</span></div>` : ''}
        ${/* Terminal switched off: the tab stays only for the package install it also holds. */
          canUseAdminTools() && (device.terminal_enabled === 0
            ? (device.tier === 2 || can('system.install_apk'))
            : (device.tier === 2 || can('system.shell') || can('system.pty'))) ? `<div class="tab" data-tab="terminal" data-advanced-ui>${t('device.tab.terminal')} <span class="help-tip" data-tip="${t('device.tab.terminal_tip')}">?</span></div>` : ''}
        <!--
          #313 — only for a display that actually HAS an enrolment key, i.e. one created for a
          player that cannot stay paired. Every other display keeps its own credentials and would
          gain nothing from this tab but a durable secret it never needed.
        -->
        <div class="tab" data-tab="forecast" data-advanced-ui>${t('forecast.tab')} <span class="help-tip" data-tip="${t('forecast.tab_tip')}">?</span></div>
        ${!device.mirror_of ? `<div class="tab" data-tab="webplayer">${t('device.tab.webplayer')} <span class="help-tip" data-tip="${t('device.tab.webplayer_tip')}">?</span></div>` : ''}
      </div>

      <!-- Preview at… (docs/preview-at-time.md): mounted on first open, it asks the server. -->
      <div class="tab-content" id="tab-forecast">
        <div id="forecastHost"></div>
        <details class="pat-group" id="forecastGroup">
          <summary>${t('forecast.group.title')}</summary>
          <div class="pat-group-controls">
            <select class="input" id="forecastGroupSel"><option value="">${t('forecast.group.pick')}</option></select>
            <button type="button" class="btn btn-secondary btn-sm" id="forecastGroupGo">${t('forecast.group.show')}</button>
          </div>
          <div id="forecastGroupOut"></div>
        </details>
      </div>

      <!-- Now Playing Tab -->
      <div class="tab-content active" id="tab-nowplaying">
        ${wallPanelNotice(device)}
        ${/* #632: the page opens on THIS tab, and the only sign of an unpublished edit was the banner
              on the Playlist tab — so "I added a picture and the screen never changed" looked like a
              player fault. Say it where the operator is looking; the Publish button stays where it was. */ ''}
        ${device.playlist_status === 'draft' && device.playlist_source !== 'corporate' && !device.mirror_source ? `
        <div id="deviceDraftNotice" role="status" style="background:#78350f;border:1px solid #92400e;border-radius:var(--radius);padding:10px 16px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;color:#fbbf24">
          <div style="font-size:13px"><strong>${t('device.draft.banner_title')}.</strong> <span style="color:#fcd34d">${device.playlist_has_published ? t('device.draft.notice_published') : t('device.draft.never_published')}</span></div>
          <button class="btn btn-sm" id="deviceDraftReviewBtn" style="background:#f59e0b;color:#000;font-weight:600;border:none">${t('device.draft.review_publish')}</button>
        </div>` : ''}
        <div class="screenshot-container" id="screenshotStage">
          <!-- Live WebRTC overlay (#go2rtc). Present but hidden; the viewer reveals it only once a
               stream connects, and re-hides on any failure so the screenshot below shows through. -->
          <video id="liveVideo" class="live-video" hidden autoplay playsinline muted></video>
          <span id="liveBadge" class="live-badge" hidden>${t('device.live_badge')}</span>
          ${device.screenshot
            ? `<img id="currentScreenshot" data-auth-src="${esc(screenshotUrl(device.id, Date.now()))}" alt="${esc(t('device.current_screen_alt'))}">`
            : `<div class="no-screenshot" id="currentScreenshot">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                  <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
                  <line x1="8" y1="21" x2="16" y2="21"/>
                  <line x1="12" y1="17" x2="12" y2="21"/>
                </svg>
                <!-- The default copy tells the operator to click a button that is only rendered
                     for a panel that can capture. On one that cannot, pointing at a control that
                     is not on the page reads as a broken dashboard. -->
                <span>${previewMode === 'off' ? t('device.preview_mode.off_placeholder') : can('remote.screenshot') ? t('device.no_screenshot') : t('device.no_screenshot_unsupported')}</span>
              </div>`
          }
        </div>
        <p id="nowPlayingInfo" style="color:var(--text-secondary);font-size:13px;">
          ${device.mirror_source ? esc(mirrorPlayingText(device))
            : device.assignments?.length ? tn('device.playlist_count', device.assignments.length)
              : device.smart_playlist?.items ? `${esc(device.smart_playlist.name)}: ${tn('device.playlist_count', device.smart_playlist.items)}` : t('device.no_content_assigned')}
        </p>
        <div id="screenShareCard"></div>
      </div>

      <!-- Playlist Tab -->
      <div class="tab-content" id="tab-playlist">
        ${/* Head office decides what plays here: its own section replaces the picker, the layout
              selector, the draft banner (head office's draft, not the store's) and the item list. */ ''}
        ${device.playlist_source === 'corporate' ? corporatePlaylistTab(device) : `
        ${wallPanelNotice(device)}
        ${device.playlist_status === 'draft' ? `
        <div id="deviceDraftBanner" style="background:#78350f;border:1px solid #92400e;border-radius:var(--radius);padding:14px 20px;margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;gap:16px">
          <div style="display:flex;align-items:center;gap:10px;color:#fbbf24">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <div>
              <div style="font-weight:600;font-size:14px">${t('device.draft.banner_title')}</div>
              <div style="font-size:12px;color:#fcd34d;opacity:0.85">${device.playlist_has_published ? t('device.draft.devices_showing_published') : t('device.draft.never_published')}</div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-shrink:0">
            ${device.playlist_has_published ? `<button class="btn btn-secondary btn-sm" id="deviceDiscardDraftBtn" style="color:#fbbf24;border-color:#92400e">${t('device.draft.discard')}</button>` : ''}
            <button class="btn btn-sm" id="devicePublishBtn" style="background:#f59e0b;color:#000;font-weight:600;border:none">${t('device.draft.publish')}</button>
          </div>
        </div>
        ` : ''}
        <!-- Layout selector. 3.0: Advanced view only — unless this screen already runs a multi-zone
             layout, in which case hiding it would hide why its content is split up. -->
        <div ${activeLayoutIdOf(device) ? '' : 'data-advanced-ui'} style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius);padding:12px 16px;margin-bottom:16px;display:flex;align-items:center;gap:12px">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" stroke-width="2">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/>
          </svg>
          <div style="flex:1">
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">${t('device.layout.label')}</div>
            <select id="deviceLayoutSelect" class="input" style="background:var(--bg-input);padding:4px 8px;font-size:13px">
              <option value="">${t('device.layout.fullscreen_default')}</option>
            </select>
            ${layoutSourceNote(device)}
          </div>
          <button class="btn btn-secondary btn-sm" id="applyLayoutBtn">${t('device.layout.apply')}</button>
        </div>
        <!-- #1094: this screen's own playlist in one zone (components/zone-overrides.js). Filled in
             below once the layout's zones are known; hidden for a layout with fewer than two. -->
        <div id="zoneOverridesCard" hidden style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius);padding:12px 16px;margin-bottom:16px"></div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
          <div style="display:flex;align-items:center;gap:12px">
            <h3 style="font-size:16px">${t('device.playlist.label')}</h3>
            <select class="input" id="playlistPicker" style="font-size:12px;padding:4px 8px;width:200px">
              <option value="">${t('device.playlist.no_playlist')}</option>
            </select>
            ${playlistSourceBadge(device)}
          </div>
          <div style="display:flex;gap:6px">
            <button class="btn btn-secondary btn-sm" id="copyPlaylistBtn" data-advanced-ui>${t('device.playlist.copy_to_btn')}</button>
            <button class="btn btn-primary btn-sm" id="addContentBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            ${t('device.playlist.add_content_btn')}
          </button>
          </div>
        </div>
        <div class="playlist-container" id="playlistContainer">
          ${renderPlaylist(device.assignments || [])}
        </div>`}
      </div>

      <!-- Info Tab -->
      <!-- Device health (components/device-health.js): its own tab, marked when something is wrong. -->
      <div class="tab-content" id="tab-health">
        ${healthCardHtml}
        ${device.os_update_effective && (can('system.os_update') || device.os_update_policy) ? `<div style="font-size:12px;color:var(--text-muted);margin-top:-6px">${osUpdateEffectiveText(device)} ${esc(t('device.health.policy_where'))}</div>` : ''}
      </div>

      <div class="tab-content" id="tab-info">
        ${diagWidget ? renderDiagPanel(diagWidget) : ''}

        <!-- The actions an operator opens this page to take. They used to sit below the info
             grid, the reboot schedule and the debug log panel, which on a phone meant scrolling
             past everything to reach the one button you came for. Kept as a single wrapping row
             so a narrow screen reflows rather than clipping, and each button still renders only
             where the display can honour it. -->
        <div style="margin:20px 0;display:flex;gap:8px;flex-wrap:wrap">
          ${can('system.reboot') ? `
          <button class="btn btn-secondary btn-sm" id="rebootBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
            ${t('device.ctl.reboot_device')}
          </button>` : ''}
          ${can('display.power') ? `
          <button class="btn btn-secondary btn-sm" id="screenOffBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
            </svg>
            ${t('device.ctl.screen_off')}
          </button>` : ''}
          ${can('display.power') ? `
          <button class="btn btn-secondary btn-sm" id="screenOnBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
            </svg>
            ${t('device.ctl.screen_on')}
          </button>` : ''}
          ${can('system.restart_player') ? `
          <button class="btn btn-secondary btn-sm" id="launchAppBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polygon points="5 3 19 12 5 21 5 3"/>
            </svg>
            ${t('device.ctl.launch_player')}
          </button>` : ''}
          ${/* #632: the `refresh` command (lib/device-command.js, write tier) had a handler on every
                player that declares system.restart_player and no control anywhere that sent it. A web
                player reloads its page; Android reconnects and re-fetches its playlist. */ ''}
          ${can('system.restart_player') && canEditWorkspace() ? `
          <button class="btn btn-secondary btn-sm" id="reloadPlayerBtn" title="${esc(t('device.ctl.reload_player_tip'))}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
            </svg>
            ${t('device.ctl.reload_player')}
          </button>` : ''}
          ${/* #964: Identify puts the screen's name and a QR to this page on the screen for a few
                seconds. Gated on display.identify (no baseline), so it appears only on players
                that ship the overlay. Write tier, like Reload: it changes nothing on the screen. */ ''}
          ${can('display.identify') && canEditWorkspace() ? `
          <button class="btn btn-secondary btn-sm" id="identifyBtn" title="${esc(t('device.ctl.identify_tip'))}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 18v3"/><circle cx="12" cy="11" r="3"/>
            </svg>
            ${t('device.ctl.identify')}
          </button>` : ''}
          ${can('system.self_update') && canUseAdminTools() ? `
          <button class="btn btn-secondary btn-sm" id="forceUpdateBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            ${isEmbeddedDevice(device) ? t('device.ctl.update_firmware') : t('device.ctl.force_update')}
          </button>
          ${isAndroidDevice(device) || isNativeDevice(device) ? `
          <button class="btn btn-secondary btn-sm" id="clearUpdateCacheBtn" title="${t('device.ctl.clear_update_cache_tip')}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
            </svg>
            ${t('device.ctl.clear_update_cache')}
          </button>` : ''}` : ''}
          ${/* Media on a USB drive / SD card (android MediaStorage.kt). Write tier, like the other
                commands an operator undoes by sending the opposite (device-command.js
                ADMIN_ONLY_COMMANDS). Gated on storage.media_location (no baseline), so only an
                Android build that can do it shows it. */ ''}
          ${can('storage.media_location') && canEditWorkspace() ? `
          <span class="media-storage-control" style="display:inline-flex;gap:6px;align-items:center" title="${esc(t('device.ctl.media_storage_tip'))}">
            <label for="mediaStorageSel" style="font-size:12px;color:var(--text-muted)">${t('device.ctl.media_storage')}</label>
            <select id="mediaStorageSel" class="input input-sm">
              <option value="internal"${(latestTelemetry.media_setting || 'internal') === 'internal' ? ' selected' : ''}>${t('device.ctl.media_storage_internal')}</option>
              <option value="external"${latestTelemetry.media_setting === 'external' ? ' selected' : ''}>${t('device.ctl.media_storage_external')}</option>
            </select>
            <button class="btn btn-secondary btn-sm" id="mediaStorageApply">${t('device.ctl.media_storage_apply')}</button>
          </span>` : ''}
          ${can('system.reboot') && !isEmbeddedDevice(device) ? `
          <button class="btn btn-danger btn-sm" id="shutdownBtn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>
            </svg>
            ${t('device.ctl.shutdown')}
          </button>` : ''}
          ${canUseAdminTools() && can('remote.set_server_url') ? `
          <button class="btn btn-secondary btn-sm" id="setServerUrlBtn" title="${t('device.ctl.set_server_url_tip')}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
            </svg>
            ${t('device.ctl.set_server_url')}
          </button>` : ''}
        </div>

        <div class="info-grid">
          <div class="info-card">
            <div class="info-card-label">${t('device.info.status')}</div>
            <div class="info-card-value" style="color:var(--${device.status === 'online' ? 'success' : 'danger'})">${device.status}</div>
          </div>
          <div class="info-card">
            <div class="info-card-label">${t('device.info.ip_address')}</div>
            <div class="info-card-value small">${esc(device.ip_address || '--')}</div>
          </div>
          <div class="info-card">
            <!-- Two different addresses, and conflating them confused a customer into reading their
                 ISP's address as the screen's. Above is where the connection comes FROM (public);
                 this is what the screen calls itself on its own network. -->
            <div class="info-card-label">${t('device.info.local_ip')}</div>
            <div class="info-card-value small" id="telLocalIp">${esc(device.local_ip || '--')}</div>
          </div>
          ${device.local_ip6 ? `
          <div class="info-card">
            <!-- Rendered only when the panel actually has one. A v6 address is long, and showing an
                 empty row for the overwhelmingly v4 fleet would cost every operator screen space to
                 tell them nothing. A dual-stack panel shows both cards; a v6-only panel used to
                 show a dash here and nothing else, because the player only ever collected v4. -->
            <div class="info-card-label">${t('device.info.local_ip6')}</div>
            <div class="info-card-value small" id="telLocalIp6">${esc(device.local_ip6)}</div>
          </div>` : ''}
          ${(device.android_version && !device.android_version.startsWith('Web/')) || latestTelemetry.battery_level != null || (isEmbeddedDevice(device) && device.power_source) ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.battery')}</div>
            <div class="info-card-value" id="telBattery">${
              // Charging / mains annotations are an embedded-panel reading; every other player keeps
              // the plain percentage it has always shown.
              !isEmbeddedDevice(device)
                ? (latestTelemetry.battery_level != null ? latestTelemetry.battery_level + '%' : '--')
                : latestTelemetry.battery_charging
                  ? (latestTelemetry.battery_level != null ? t('device.info.battery_charging_pct', { level: latestTelemetry.battery_level }) : t('device.info.battery_charging'))
                  : (device.power_source === 'usb' || latestTelemetry.power_source === 'usb')
                    ? (latestTelemetry.battery_level != null ? t('device.info.battery_mains_pct', { level: latestTelemetry.battery_level }) : t('device.info.battery_mains'))
                    : (latestTelemetry.battery_level != null ? `${esc(latestTelemetry.battery_level)}%` : '--')
            }</div>
            ${latestTelemetry.battery_level != null ? `
            <div class="progress-bar">
              <div class="progress-bar-fill ${latestTelemetry.battery_level > 50 ? 'success' : latestTelemetry.battery_level > 20 ? 'warning' : 'danger'}"
                   style="width:${esc(latestTelemetry.battery_level)}%"></div>
            </div>` : ''}
          </div>` : ''}
          ${device.android_version && !device.android_version.startsWith('Web/') ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.storage')}</div>
            <div class="info-card-value small" id="telStorage">${latestTelemetry.storage_free_mb ? t('device.info.size_free', { size: formatBytes(latestTelemetry.storage_free_mb) }) : '--'}</div>
            ${latestTelemetry.storage_total_mb ? `
            <div class="progress-bar">
              <div class="progress-bar-fill ${((latestTelemetry.storage_total_mb - latestTelemetry.storage_free_mb) / latestTelemetry.storage_total_mb) < 0.8 ? 'success' : 'warning'}"
                   style="width:${((latestTelemetry.storage_total_mb - latestTelemetry.storage_free_mb) / latestTelemetry.storage_total_mb * 100)}%"></div>
            </div>` : ''}
            <div class="info-card-value small" id="telMedia" style="color:var(--text-muted);margin-top:4px">${esc(mediaStorageLine(latestTelemetry))}</div>
          </div>
          ` : `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.player_type')}</div>
            <div class="info-card-value small">${isEmbeddedDevice(device) ? (String(device.screen_profile || '').includes('seeed-reterminal-sticky') ? t('device.info.reterminal_sticky_player') : t('device.info.embedded_player')) : isBrightSignDevice(device) ? t('device.info.brightsign_player') : isLinuxDevice(device) ? t('device.info.linux_player') : isWindowsDevice(device) ? t('device.info.windows_player') : isRokuDevice(device) ? t('device.info.roku_player') : t('device.info.web_player')}</div>
          </div>
          ${offlineCacheCard(device)}
          ${device.hardware_model ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.hardware_model')}</div>
            <div class="info-card-value small">${esc(device.hardware_model)}${device.output_index > 1 ? ` <span style="color:var(--text-muted)">${t('device.info.output_n', { n: device.output_index })}</span>` : ''}</div>
          </div>` : ''}
          ${device.hardware_os_version ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.os_version')}</div>
            <div class="info-card-value small">${esc(device.hardware_os_version)}</div>
          </div>` : ''}
          ${device.hardware_serial ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.serial')}</div>
            <div class="info-card-value small">${esc(device.hardware_serial)}</div>
          </div>` : ''}
          ${latestTelemetry.storage_total_mb ? `
          <div class="info-card">
            <!-- This used to be labelled "player storage" because the number WAS the widget's
                 cache quota rather than the disk — a real XT245 with a 119 GB NVMe reported
                 "1026 MB", and the label was the only thing stopping that being read as the disk
                 size. The bridge now reads the actual filesystem (statfs over the mounts under
                 /storage, largest wins), so it means the same thing as Android's figure and is
                 labelled the same. ⚠️ The bridge is served per page load, so a player that has not
                 re-fetched it yet still reports the quota — see the CDN caching note in
                 docs/player-parity.md before trusting a suspiciously round ~1 GB here. -->
            <div class="info-card-label">${t('device.info.storage')}</div>
            <div class="info-card-value small" id="telStorage">${latestTelemetry.storage_free_mb != null ? t('device.info.size_free', { size: formatBytes(latestTelemetry.storage_free_mb) }) : '--'}</div>
            <div class="progress-bar">
              <div class="progress-bar-fill ${((latestTelemetry.storage_total_mb - latestTelemetry.storage_free_mb) / latestTelemetry.storage_total_mb) < 0.8 ? 'success' : 'warning'}"
                   style="width:${((latestTelemetry.storage_total_mb - latestTelemetry.storage_free_mb) / latestTelemetry.storage_total_mb * 100)}%"></div>
            </div>
          </div>` : ''}
          `}
          <!-- The physical panel, from its EDID, and the mode the output is negotiated to. Shown
               only when the player reports them, like every other card here: a family that cannot
               read its own output must not grow an empty row. On a dual-output player each device
               row is one output, so this is THAT output's screen — not the box's first. -->
          <!-- ⚠️ BrightSign-only, like the two cards below. It renders for nobody on a fleet
               with no BrightSign players, which is not the same as being unused. -->
          ${latestTelemetry.temperature_c != null ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.temperature')}</div>
            <div class="info-card-value small" id="telTemp">${esc(latestTelemetry.temperature_c)}&deg;C</div>
          </div>` : ''}
          ${latestTelemetry.humidity != null ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.humidity')}</div>
            <div class="info-card-value small" id="telHumidity">${t('device.info.humidity_value', { n: latestTelemetry.humidity })}</div>
          </div>` : ''}
          ${latestTelemetry.attached_display ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.attached_display')}</div>
            <div class="info-card-value small" id="telDisplay">${esc(latestTelemetry.attached_display)}</div>
          </div>` : ''}
          ${latestTelemetry.video_mode ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.video_mode')}</div>
            <div class="info-card-value small" id="telVideoMode">${esc(latestTelemetry.video_mode)}</div>
          </div>` : ''}
          <!-- The panel's own EDID, parsed server-side from the raw block the player reported.
               Answers the questions the player's DWS answers and the dashboard previously could
               not: which panel is this, how old is it, what does it actually want to be driven at.
               Absent entirely on a device that never reported one, rather than an empty card. -->
          ${device.edid ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.edid')}</div>
            <div class="info-card-value small">${esc(device.edid.manufacturer || '')} ${esc(device.edid.monitorName || device.edid.productHex || '')}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px;line-height:1.5">
              ${device.edid.preferredMode ? `${t('device.info.edid_preferred')}: <strong>${esc(device.edid.preferredMode)}</strong><br>` : ''}
              ${device.edid.widthCm ? `${esc(device.edid.widthCm)}&times;${esc(device.edid.heightCm)} cm &middot; ` : ''}${device.edid.digital ? 'digital' : 'analog'} &middot; EDID ${esc(device.edid.edidVersion)}<br>
              ${device.edid.yearOfManufacture ? `${t('device.info.edid_made')}: ${esc(device.edid.yearOfManufacture)}w${String(device.edid.weekOfManufacture).padStart(2, '0')}<br>` : ''}
              ${device.edid.serialNumber ? `${t('device.info.edid_serial')}: ${esc(device.edid.serialNumber)} &middot; ` : ''}${t('device.info.edid_product')}: ${esc(device.edid.productHex)}
              ${device.edid.cea && (device.edid.cea.bt2020Rgb || device.edid.cea.bt2020Ycc) ? `<br>BT.2020${device.edid.cea.hdrSt2084 ? ' &middot; HDR10' : ''}` : ''}
              ${device.edid.checksumValid === false ? `<br><span style="color:var(--warning,#f59e0b)">${t('device.info.edid_checksum_bad')}</span>` : ''}
            </div>
          </div>` : ''}
          ${(device.android_version && !device.android_version.startsWith('Web/')) || (isNativeDevice(device) && latestTelemetry.wifi_rssi != null) || latestTelemetry.wifi_rssi != null ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.wifi')}</div>
            <!-- ⚠️ The network NAME is deliberately gone (Phase −1). An SSID is geolocatable
                 against public wardriving databases, so it could place a customer's premises
                 on a map — and 94% of the stored values were never SSIDs anyway. Signal
                 strength stays: it is what an installer actually acts on. -->
            <div class="info-card-value small" id="telRssi">${latestTelemetry.wifi_rssi != null ? latestTelemetry.wifi_rssi + ' dBm' : '--'}</div>
          </div>
          ` : ''}
          <div class="info-card">
            <div class="info-card-label">${t('device.info.uptime')}</div>
            <div class="info-card-value small" id="telUptime">${formatUptime(latestTelemetry.uptime_seconds)}</div>
          </div>
          <!-- Player version, on EVERY platform. This card used to sit inside the Android-only
               block below, so a BrightSign or Tizen panel never showed a version at all: they
               register android_version as "Web/<ua>", which fails that test. On a BrightSign
               app_version is the ON-DEVICE host package (autorun.brs, what OTA replaces) and
               client_version is the page we serve, which is always current — so where the two
               differ, both are worth showing: the pair is what tells you whether a panel is
               running a stale host against a fresh page. -->
          <div class="info-card">
            <div class="info-card-label">${t('device.info.app_version')}</div>
            <div class="info-card-value small">${esc(device.app_version || '--')}</div>
            ${device.client_version && device.client_version !== device.app_version ? `
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(device.client_version)}</div>` : ''}
            <div id="apkStatusLine">${apkFailureLine(device)}</div>
          </div>
          <!-- The Linux player sends android_version '' (it is not Android), so it never reaches the
               Android arm; its OS and model are on the hardware_os_version / hardware_model cards
               above. It DOES have an on-device settings menu behind the same PIN, so the PIN card
               is rendered for it too. The web family (browser web player, LG webOS, iOS) is added by
               isWebDevice: it reports android_version 'Web/...' so the Android arm skips it, yet it
               ENFORCES the PIN at the Esc/back unpair gate (server/player/unpair-gate.js) — without
               this it enforced a PIN the dashboard never showed or let you reset (#731). The nested
               android_version card below stays Android-only, so a web player shows only the PIN. -->
          ${(device.android_version && !device.android_version.startsWith('Web/')) || isNativeDevice(device) || isWebDevice(device) ? `
          ${device.android_version && !device.android_version.startsWith('Web/') ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.android_version')}</div>
            <div class="info-card-value small">${esc(device.android_version)}</div>
          </div>` : ''}
          <div class="info-card">
            <div class="info-card-label">${t('device.info.settings_pin')}</div>
            <div class="info-card-value small" style="font-family:monospace;letter-spacing:1px">${device.settings_pin || '--'}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px">${t('device.info.settings_pin_hint')}</div>
            <div style="display:flex;gap:6px;margin-top:6px">
              <button class="btn btn-secondary btn-sm" id="rotatePinBtn">${t('device.pin.rotate')}</button>
              <button class="btn btn-secondary btn-sm" id="setPinBtn">${t('device.pin.set')}</button>
            </div>
          </div>
          ` : ''}
          <div class="info-card">
            <div class="info-card-label">${t('device.info.screen_resolution')}</div>
            <div class="info-card-value small">${device.screen_width && device.screen_height
              ? esc(device.screen_width + 'x' + device.screen_height) +
                // #134: show the UI render surface alongside the HDMI output when they differ
                // (TV boxes that render at 720p and upscale to a 1080p signal).
                (device.render_width && device.render_height &&
                 (device.render_width !== device.screen_width || device.render_height !== device.screen_height)
                  ? ` (UI ${esc(device.render_width + 'x' + device.render_height)})` : '')
              : '--'}</div>
          </div>
          <div class="info-card">
            <div class="info-card-label">${t('device.clock.label')}</div>
            <div class="info-card-value small">${renderDeviceClock(device)}</div>
          </div>
          <!-- Shown for Android as before, and now for ANY player that actually reports the value.
               These were platform-gated when Android was the only family that could measure them;
               a BrightSign widget runs with nodejs_enabled and the bridge reads os.totalmem/freemem
               and the load average, so the numbers exist and were being thrown away by a gate that
               asked what the device IS instead of what it SENT. Keeping the Android arm means a
               panel that reports nothing still shows "--" there rather than losing its cards. -->
          ${(device.android_version && !device.android_version.startsWith('Web/')) || latestTelemetry.ram_free_mb != null ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.ram')}</div>
            <div class="info-card-value small" id="telRam">${latestTelemetry.ram_free_mb ? t('device.info.size_free', { size: formatBytes(latestTelemetry.ram_free_mb) }) : '--'}</div>
          </div>` : ''}
          ${(device.android_version && !device.android_version.startsWith('Web/')) || latestTelemetry.cpu_usage != null ? `
          <div class="info-card">
            <div class="info-card-label">${t('device.info.cpu_usage')}</div>
            <div class="info-card-value small" id="telCpu">${latestTelemetry.cpu_usage != null ? latestTelemetry.cpu_usage.toFixed(1) + '%' : '--'}</div>
          </div>
          ` : ''}
        </div>

        <!-- What this display can do.
             Controls are now hidden when the player cannot honour them, which on its own looks
             like the dashboard has lost features. This is the answer to "where did the reboot
             button go" — it names the exact set the panel reported, and says plainly when the set
             is a per-platform assumption rather than something the player actually declared. -->
        <div style="margin-top:20px">
          <h4 style="font-size:13px;margin-bottom:8px">${t('device.caps.title')}</h4>
          <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">
            ${caps ? t('device.caps.declared') : t('device.caps.assumed')}
          </div>
          <!-- #473: interactive web pages come in two strengths, and the difference is a privacy one -->
          <div style="font-size:12px;margin-bottom:8px">
            <strong>${t('device.caps.web_interactive')}</strong>
            ${can('playback.web_interactive') && caps ? esc(t('device.caps.web_interactive_full'))
              : can('playback.web_interactive_framed') && caps ? `<span style="color:#b45309">${esc(t('device.caps.web_interactive_framed'))}</span>`
              : esc(t('device.caps.web_interactive_none'))}
          </div>
          ${webNoH264Note(device)}
          <div style="display:flex;flex-wrap:wrap;gap:6px">
            ${(device.capabilities || []).map(c => `<span style="font-family:monospace;font-size:11px;background:var(--bg-input);border:1px solid var(--border);border-radius:4px;padding:2px 6px">${esc(c)}</span>`).join('')
              || `<span style="font-size:12px;color:var(--danger)">${t('device.caps.none')}</span>`}
          </div>
        </div>

        ${/* Triggers are LAN-fired interrupts no Roku or embedded panel implements (player-capabilities.js). */ ''}
        ${!isEmbeddedDevice(device) && !isRokuDevice(device) ? `
        ${renderTriggerConfig(device)}
        ${renderTriggerDiagnostics(device)}
        ` : ''}

        <div id="viewAccessCard"></div>

        <!-- Screen verification: what the panel is actually SHOWING (components/screen-verify.js) -->
        <div id="screenVerifyCard"></div>

        <!-- Uptime Timeline (24h) -->
        <div style="margin-top:20px">
          <h4 style="font-size:13px;margin-bottom:8px">${t('device.timeline.title')}</h4>
          <div id="uptimeTimeline" style="display:flex;height:32px;border-radius:4px;overflow:hidden;border:1px solid var(--border);background:var(--bg-primary)"></div>
          <div style="display:flex;justify-content:space-between;margin-top:4px">
            <span style="font-size:10px;color:var(--text-muted)">${t('device.timeline.h24_ago')}</span>
            <span style="font-size:10px;color:var(--text-muted)">${t('device.timeline.now')}</span>
          </div>
          <div style="display:flex;gap:12px;margin-top:8px;font-size:11px;color:var(--text-muted)">
            <span><span style="display:inline-block;width:10px;height:10px;background:var(--success);border-radius:2px;vertical-align:-1px"></span> ${t('device.timeline.online')}</span>
            <span><span style="display:inline-block;width:10px;height:10px;background:var(--danger);border-radius:2px;vertical-align:-1px"></span> ${t('device.timeline.offline')}</span>
            <span><span style="display:inline-block;width:10px;height:10px;background:var(--bg-primary);border:1px solid var(--border);border-radius:2px;vertical-align:-1px"></span> ${t('device.timeline.no_data')}</span>
            <span id="uptimePercent" style="margin-inline-start:auto;font-weight:600"></span>
          </div>
        </div>

        <!-- Recent incidents (device diagnostics / offline-cause log) -->
        <div style="margin-top:20px">
          <h4 style="font-size:13px;margin-bottom:8px">${t('device.incidents.title')}</h4>
          <div id="incidentsPanel"></div>
        </div>

        <div style="margin-top:24px;padding-top:16px;border-top:1px solid var(--border)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <h4 style="font-size:14px;font-weight:600;margin:0">${t('nav.settings')}</h4>
            <button class="btn btn-primary btn-sm" id="saveSettingsTopBtn">${t('device.form.save_settings')}</button>
          </div>
          <div style="display:flex;gap:12px;margin-bottom:12px">
            <div class="form-group" style="flex:1;margin:0">
              <label>${t('device.form.orientation_label')}</label>
              ${(() => {
                let effectiveOrientation = device.orientation || 'landscape';
                if (isEmbeddedDevice(device)) {
                  let pObj = null;
                  try {
                    if (typeof device.screen_profile === 'object' && device.screen_profile) {
                      pObj = device.screen_profile;
                    } else if (typeof device.screen_profile === 'string' && device.screen_profile.startsWith('{')) {
                      pObj = JSON.parse(device.screen_profile);
                    } else if (typeof device.screen_profile === 'string' && device.screen_profile) {
                      pObj = { preset: device.screen_profile };
                    }
                  } catch (_) {}
                  if (pObj && pObj.orientation) {
                    effectiveOrientation = pObj.orientation;
                  } else if (device.reported_orientation) {
                    effectiveOrientation = device.reported_orientation;
                  } else if (pObj && (pObj.preset === 'seeed-reterminal-e1004' || (pObj.width && pObj.height && pObj.height > pObj.width))) {
                    effectiveOrientation = 'portrait';
                  } else {
                    effectiveOrientation = device.orientation || 'landscape';
                  }
                }
                return `
              <select id="deviceOrientation" class="input" style="background:var(--bg-input)">
                <option value="landscape" ${'landscape' === effectiveOrientation ? 'selected' : ''}>${t('device.form.orientation.landscape')}</option>
                <option value="portrait" ${'portrait' === effectiveOrientation ? 'selected' : ''}>${t('device.form.orientation.portrait')}</option>
                <option value="landscape-flipped" ${'landscape-flipped' === effectiveOrientation ? 'selected' : ''}>${t('device.form.orientation.landscape_flipped')}</option>
                <option value="portrait-flipped" ${'portrait-flipped' === effectiveOrientation ? 'selected' : ''}>${t('device.form.orientation.portrait_flipped')}</option>
              </select>`;
              })()}
            </div>
              <div class="form-group">
                <label>${t('device.form.timezone_label')}</label>
                <select id="deviceTimezone" class="input" style="background:var(--bg-input)">${scheduleTimezoneOptions(device)}</select>
                <div style="font-size:11px;color:var(--text-muted);margin-top:4px">${t('device.form.timezone_hint')}</div>
              </div>
              <div class="form-group">
                <label>${t('device.form.background_label')}</label>
                <div style="display:flex;align-items:center;gap:8px">
                  <input type="color" id="devBackground" value="${device.background_color || '#000000'}" style="width:60px;height:32px;border:none;cursor:pointer">
                  <button type="button" class="btn btn-secondary btn-sm" id="devBackgroundReset">${t('device.form.background_reset')}</button>
                </div>
                <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('device.form.background_hint')}</div>
              </div>
              <div class="form-group" style="flex:1;margin:0">
                <label>${t('device.form.default_content_label')}</label>
                <select id="deviceDefaultContent" class="input" style="background:var(--bg-input)">
                  <option value="">${t('device.form.default_content_none')}</option>
                </select>
              </div>
            </div>
            ${isEmbeddedDevice(device) ? `
            ${/* SYNC with server/lib/embedded-profiles.js: show only for presets whose supportedColorModes has more than one entry */''}
            ${(currentPreset === 'seeed-reterminal-sticky' || currentPreset === 'seeed-reterminal-e1001') ? `
            <div class="form-group">
              <label>${t('device.form.color_mode_label')}</label>
              <select id="epdColorMode" class="input" style="background:var(--bg-input)">
                <option value="1bit" ${currentColorDepth === '1bit' ? 'selected' : ''}>${t('device.form.color_mode_1bit')}</option>
                <option value="gray4" ${currentColorDepth === 'gray4' ? 'selected' : ''}>${t('device.form.color_mode_gray4')}</option>
              </select>
              <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('device.form.color_mode_hint')}</div>
            </div>` : ''}
            ${/* SYNC with server/lib/embedded-profiles.js: show only for presets with supportsPartialRefresh: true */''}
            ${(currentPreset === 'seeed-reterminal-sticky' || currentPreset === 'seeed-reterminal-e1001' || currentPreset === 'seeed-reterminal-e1003') ? `
            <div class="form-group">
              <label>${t('device.form.refresh_mode_label')}</label>
              <select id="epdRefreshMode" class="input" style="background:var(--bg-input)">
                <option value="smart_partial" ${currentRefreshMode !== 'always_full' ? 'selected' : ''}>${t('device.form.refresh_mode_smart_partial')}</option>
                <option value="always_full" ${currentRefreshMode === 'always_full' ? 'selected' : ''}>${t('device.form.refresh_mode_always_full')}</option>
              </select>
              <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('device.form.refresh_mode_hint')}</div>
            </div>` : ''}
            ${(currentColorDepth !== '24bit-rgb888' && currentColorDepth !== '16bit-rgb565') ? `
            <div class="form-group">
              <label>${t('device.form.dither_label')}</label>
              <select id="epdDither" class="input" style="background:var(--bg-input)">
                <option value="floyd-steinberg" ${currentDither === 'floyd-steinberg' ? 'selected' : ''}>Floyd–Steinberg</option>
                <option value="atkinson" ${currentDither === 'atkinson' ? 'selected' : ''}>Atkinson</option>
                <option value="none" ${currentDither === 'none' ? 'selected' : ''}>${t('device.form.dither_none')}</option>
              </select>
              <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('device.form.dither_hint')}</div>
            </div>` : ''}
            ` : ''}
            <div class="form-group">
            <label>${t('device.form.tags_label')}</label>
            <input id="deviceTags" class="input" value="${esc((Array.isArray(device.tags) ? device.tags : []).join(', '))}" placeholder="${t('device.form.tags_placeholder')}">
            <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${t('device.form.tags_hint')}</div>
          </div>
          <div class="form-group">
            <label>${t('device.form.location_label')}</label>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <input id="deviceLocSearch" class="input" style="flex:1;min-width:200px" value="${esc(device.location_label || (device.latitude != null ? `${device.latitude}, ${device.longitude}` : ''))}" placeholder="${t('device.form.location_placeholder')}"
                data-lat="${device.latitude != null ? esc(String(device.latitude)) : ''}" data-lon="${device.longitude != null ? esc(String(device.longitude)) : ''}">
              <button type="button" class="btn btn-secondary btn-sm" id="deviceLocClear">${t('device.form.location_clear')}</button>
            </div>
            <div id="deviceLocResults" style="display:flex;flex-direction:column;gap:4px;margin-top:6px"></div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${device.local_weather
              ? esc(t('device.form.location_weather', { cond: t(`playlist.condition.wx.${device.local_weather.group || 'clear'}`), temp: Math.round(device.local_weather.temperature_c) }))
              : t('device.form.location_hint')}</div>
          </div>
          <div class="form-group">
            <label>${t('device.form.notes_label')}</label>
            <textarea id="deviceNotes" class="input" rows="3" placeholder="${t('device.form.notes_placeholder')}" style="resize:vertical">${esc(device.notes || '')}</textarea>
          </div>
          ${!isEmbeddedDevice(device) ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="otaToggle" ${device.ota_enabled === 0 ? '' : 'checked'}> ${t('device.ota.toggle')}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.ota.hint')}</div>
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;margin-top:8px">
                <input type="checkbox" id="otaBetaToggle" ${device.ota_beta === 1 ? 'checked' : ''}> ${t('device.ota.beta')}
              </label>
              <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.ota.beta_hint')}</div>
          </div>` : ''}
          ${liveVideoAvailable ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="liveVideoToggle" ${device.live_video_enabled === 1 ? 'checked' : ''}> ${t('device.live_video.toggle')}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.live_video.hint')}</div>
          </div>` : ''}
          ${!isEmbeddedDevice(device) ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="ignoreBatteryToggle" ${device.ignore_battery === 1 ? 'checked' : ''}> ${t('device.ignore_battery.toggle')}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.ignore_battery.hint')}</div>
          </div>` : ''}
          ${isAndroidDevice(device) ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="nativeVideoToggle" ${device.native_video === 1 ? 'checked' : ''}> ${t('device.native_video.toggle')}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.native_video.hint')}</div>
          </div>` : ''}
          ${!isEmbeddedDevice(device) ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="h264CopiesToggle" ${Number(device.h264_copies) === 1 ? 'checked' : ''}> ${esc(t('device.h264_copies.toggle'))}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${esc(t('device.h264_copies.hint'))}</div>
            ${reportedMissingCodecs(device).length ? `<div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${esc(t('device.h264_copies.reported', { codecs: reportedMissingCodecs(device).join(', ') }))}</div>` : ''}
          </div>` : ''}
          ${isWindowsDevice(device) ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="webview2Toggle" ${Number(device.webview2) === 1 ? 'checked' : ''}> ${esc(t('device.webview2.toggle'))}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${esc(t('device.webview2.hint'))}</div>
          </div>` : ''}
          ${preloadSupported(device) ? `
          <div class="form-group" style="max-width:360px">
            <label for="preloadModeSelect">${esc(t('device.preload.label'))}</label>
            <select id="preloadModeSelect" class="input" style="background:var(--bg-input)">
              <option value="" ${PRELOAD_STAGES.includes(device.preload_mode) ? '' : 'selected'}>${esc(preloadStandardLabel(device))}</option>
              ${PRELOAD_STAGES.map((s) => `<option value="${s}" ${device.preload_mode === s ? 'selected' : ''}>${esc(t(`device.preload.${s}`))}</option>`).join('')}
            </select>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 0">${esc(t('device.preload.hint'))}</div>
            ${preloadEffectiveNote(device)}
          </div>` : ''}
          ${(!isEmbeddedDevice(device) || device.power_source === 'usb') ? `
          <div class="form-group" style="max-width:280px">
            <label>${t('device.reboot_schedule.label')}</label>
            <input type="time" id="rebootSchedule" class="input" style="background:var(--bg-input)" value="${esc(device.reboot_schedule || '')}">
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 0">${t('device.reboot_schedule.hint')}</div>
          </div>
          ` : ''}
          ${can('system.os_update') || device.os_update_policy ? `
          <div class="form-group" style="max-width:420px">
            <label>${t('device.os_update.label')}</label>
            <div style="display:flex;gap:8px;align-items:center">
              <select id="osUpdatePolicy" class="input" style="background:var(--bg-input)">
                <option value="" ${!device.os_update_policy ? 'selected' : ''}>${t('device.os_update.inherit')}</option>
                <option value="notify" ${device.os_update_policy === 'notify' ? 'selected' : ''}>${t('device.os_update.notify')}</option>
                <option value="security" ${device.os_update_policy === 'security' ? 'selected' : ''}>${t('device.os_update.security')}</option>
                <option value="all" ${device.os_update_policy === 'all' ? 'selected' : ''}>${t('device.os_update.all')}</option>
              </select>
              <input type="time" id="osUpdateTime" class="input" style="background:var(--bg-input);max-width:130px" value="${esc(device.os_update_time || '')}" placeholder="03:00">
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 0">${osUpdateEffectiveText(device)} ${t('device.os_update.hint')}</div>
          </div>
          ` : ''}
          ${can('remote.screenshot') ? `
          <div class="form-group" style="max-width:420px;margin:12px 0">
            <label for="previewModeSelect">${t('device.preview_mode.label')}</label>
            <select id="previewModeSelect" class="input" style="background:var(--bg-input)">
              <option value="auto"${device.preview_mode !== 'manual' && device.preview_mode !== 'off' ? ' selected' : ''}>${t('device.preview_mode.auto')}</option>
              <option value="manual"${device.preview_mode === 'manual' ? ' selected' : ''}>${t('device.preview_mode.manual')}</option>
              <option value="off"${device.preview_mode === 'off' ? ' selected' : ''}>${t('device.preview_mode.off')}</option>
            </select>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 0">${t('device.preview_mode.hint')}</div>
            <div id="previewModeOffWarning" style="font-size:11px;color:var(--warning);margin:4px 0 0 0"${device.preview_mode === 'off' ? '' : ' hidden'}>${t('device.preview_mode.off_warning')}</div>
          </div>` : ''}
          ${(can('remote.stream') || can('remote.input')) ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="remoteEnabledToggle" ${device.remote_enabled === 0 ? '' : 'checked'}> ${t('device.remote_access.remote_toggle')}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.remote_access.remote_hint')}</div>
          </div>` : ''}
          ${canUseAdminTools() && (device.tier === 2 || can('system.shell') || can('system.pty')) ? `
          <div style="margin:12px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
              <input type="checkbox" id="terminalEnabledToggle" ${device.terminal_enabled === 0 ? '' : 'checked'}> ${t('device.remote_access.terminal_toggle')}
            </label>
            <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.remote_access.terminal_hint')}</div>
          </div>` : ''}
          <div style="margin-top:16px;display:flex;gap:8px;align-items:center">
            <button class="btn btn-primary" id="saveNotesBtn">${t('device.form.save_settings')}</button>
            <button class="btn btn-secondary btn-sm" id="reAdoptBtn" title="${t('device.readopt.button_hint')}">${t('device.readopt.button')}</button>
          </div>
        </div>

        ${isEmbeddedDevice(device) ? `
        <div style="margin-top:20px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div>
              <h4 style="font-size:13px;font-weight:600;margin:0">${t('device.embedded.logs_title')}</h4>
              <div style="font-size:11px;color:var(--text-muted);margin-top:2px">
                ${t('device.embedded.logs_hint')}
              </div>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-secondary btn-sm" id="requestDiagLogsBtn">${t('device.embedded.logs_request')}</button>
              <button class="btn btn-secondary btn-sm" id="copyDiagLogsBtn">${t('device.embedded.logs_copy')}</button>
            </div>
          </div>
          <div id="embeddedLogsMeta" style="font-size:11px;color:var(--text-muted);margin-bottom:6px"></div>
          <div id="embeddedLogsPanel" style="background:#0b0f1a;border:1px solid var(--border);border-radius:6px;padding:8px;height:220px;overflow-y:auto;font-family:monospace;font-size:11px;line-height:1.45;color:#cbd5e1;white-space:pre-wrap"></div>
        </div>
        ` : `
        <div style="margin-top:20px">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
            <input type="checkbox" id="debugLogToggle"> ${t('device.debug.toggle')}
          </label>
          <div style="font-size:11px;color:var(--text-muted);margin:4px 0 0 24px">${t('device.debug.hint')}</div>
          <!-- Freeze holds the view still WITHOUT dropping what arrives: a log you are reading
               scrolls the interesting line off the top, and pausing the stream instead would lose
               exactly the lines that follow the fault. Copy exists because the useful next step is
               pasting this into an issue. -->
          <div id="debugLogTools" style="display:none;margin-top:8px;gap:6px;align-items:center;flex-wrap:wrap">
            <button class="btn btn-secondary btn-sm" id="debugFreezeBtn">${t('device.debug.freeze')}</button>
            <button class="btn btn-secondary btn-sm" id="debugCopyBtn">${t('device.debug.copy')}</button>
            <button class="btn btn-secondary btn-sm" id="debugClearBtn">${t('device.debug.clear')}</button>
            <span id="debugLogStatus" style="font-size:11px;color:var(--text-muted)"></span>
          </div>
          <div id="debugLogPanel" style="display:none;margin-top:8px;background:#0b0f1a;border:1px solid var(--border);border-radius:6px;padding:8px;height:220px;overflow-y:auto;font-family:monospace;font-size:11px;line-height:1.45;color:#cbd5e1"></div>
        </div>
        `}


        <!-- #109: PiP overlay tester. Pushes device:pip-show/clear via POST /api/pip
             (real triggers are external via the API token; this is for testing). -->
        ${can('playback.pip') ? `
        <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
          <div style="font-weight:600;margin-bottom:8px">${esc(t('device.pip.title'))}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <select id="pipType" class="btn btn-secondary btn-sm" style="min-width:90px">
              <option value="image">${esc(t('device.pip.type_image'))}</option>
              <option value="web">${esc(t('device.pip.type_web'))}</option>
            </select>
            <input id="pipUri" type="url" placeholder="${esc(t('device.pip.uri_ph'))}" style="flex:1;min-width:240px;padding:6px 8px;background:#0b0f1a;border:1px solid var(--border);border-radius:6px;color:var(--text)">
            <select id="pipPosition" class="btn btn-secondary btn-sm" style="min-width:120px">
              <option value="top-right">${esc(t('device.pip.pos_top_right'))}</option>
              <option value="top-left">${esc(t('device.pip.pos_top_left'))}</option>
              <option value="bottom-right">${esc(t('device.pip.pos_bottom_right'))}</option>
              <option value="bottom-left">${esc(t('device.pip.pos_bottom_left'))}</option>
              <option value="center">${esc(t('device.pip.pos_center'))}</option>
            </select>
            <input id="pipDuration" type="number" min="0" value="30" title="${esc(t('device.pip.duration_tip'))}" style="width:90px;padding:6px 8px;background:#0b0f1a;border:1px solid var(--border);border-radius:6px;color:var(--text)">
            <button class="btn btn-primary btn-sm" id="sendPipBtn">${esc(t('device.pip.send'))}</button>
            <button class="btn btn-secondary btn-sm" id="clearPipBtn">${esc(t('device.pip.clear'))}</button>
          </div>
        </div>
        ` : ''}
      </div>

      <!-- Web player Tab (#313). 3.0: on every display that is not itself a mirror — one without a
           link offers to create one, and the display's mirrors are listed here. Outside the remote
           block below: a display without remote capabilities still has a link. -->
      ${!device.mirror_of ? `
      <div class="tab-content" id="tab-webplayer">
        <h3 style="font-size:16px;margin-bottom:4px">${t('device.enrol.label')}</h3>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:14px;max-width:70ch">${t('device.enrol.hint')}</div>
        <div id="enrolBody"></div>
        <div id="mirrorList" style="margin-top:22px"></div>
      </div>
      ` : ''}

      ${(can('remote.stream') || can('remote.input') || can('remote.screenshot')) ? `
      <!-- Remote Control Tab -->
      <div class="tab-content" id="tab-remote">
        <div class="remote-container">
          ${can('remote.stream') ? `
          <div class="remote-screen" id="remoteScreen">
            <!-- Deliberately NOT rotated with the rest of the previews (#238). This is a control
                 surface: taps and swipes are sent as fractions of THIS canvas, which is the raw
                 framebuffer the device replays them into, and it also shows the Android system UI —
                 which really is landscape on a portrait-hung panel. Turning the picture without
                 inverting the touch mapping would send every tap to the wrong place. -->
            <canvas id="remoteCanvas" width="960" height="540" style="background:#000;width:100%"></canvas>
            <div class="no-screenshot" id="remoteOverlay" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">
              <div style="text-align:center">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="margin:0 auto 12px">
                  <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
                  <line x1="8" y1="21" x2="16" y2="21"/>
                  <line x1="12" y1="17" x2="12" y2="21"/>
                </svg>
                <p style="color:var(--text-secondary)">${t('device.remote.start_prompt')}</p>
              </div>
            </div>
          </div>` : ''}
          <div class="remote-controls">
            ${can('remote.stream') ? `
            <button class="btn btn-primary" id="startRemoteBtn">${t('device.remote.start')}</button>
            <button class="btn btn-secondary" id="stopRemoteBtn" style="display:none">${t('device.remote.stop')}</button>
            <hr style="border-color:var(--border);margin:8px 0">` : ''}
            ${can('remote.input') ? `
            <!-- Key pad -->
            <button class="btn btn-secondary btn-sm" data-remote-key="KEYCODE_VOLUME_UP">${t('device.remote.vol_up')}</button>
            <button class="btn btn-secondary btn-sm" data-remote-key="KEYCODE_VOLUME_DOWN">${t('device.remote.vol_down')}</button>
            <hr style="border-color:var(--border);margin:8px 0">
            <!-- System View controls — auto-unlocked on a device owner (#161: full-screen via the
                 accessibility path, no MediaProjection consent); locked until enabled otherwise.

                 LOCKED ONLY ON ANDROID. tier is an Android device-owner concept: NOT NULL
                 DEFAULT 0 (db/database.js), written only from the APK's DeviceInfo. A BrightSign,
                 Tizen or web player never sends it, so it is structurally 0 for them and can never
                 reach 2 — which left this pad permanently click-blocked (pointer-events:none) on
                 those platforms for keys the player genuinely HANDLES: HOME, BACK, POWER, D-pad and
                 OK all have cases in server/player/index.html and tizen/js/app.js. Greying an
                 Android-only gate over a working control is the "button that cannot work" this
                 capability system exists to prevent, just inverted. Off Android there is no tier to
                 earn and nothing to unlock.

                 Expression kept INLINE rather than hoisted to a const, because
                 server/test/device-controls-hidden.test.js renders this template in a bare VM
                 sandbox that supplies device and isAndroidDevice but no locals from render().
                 NOTE: no backticks anywhere in this comment - it lives inside a template literal
                 and one would terminate the string. -->
            <div id="systemViewControls" style="opacity:${isAndroidDevice(device) && device.tier !== 2 ? '0.4' : '1'};pointer-events:${isAndroidDevice(device) && device.tier !== 2 ? 'none' : 'auto'}">
              <button class="btn btn-secondary btn-sm" data-remote-key="KEYCODE_HOME">${t('device.remote.home')}</button>
              <button class="btn btn-secondary btn-sm" data-remote-key="KEYCODE_BACK">${t('device.remote.back')}</button>
              ${isAndroidDevice(device) ? `
              <!-- KEYCODE_APP_SWITCH is handled only by the APK (WebSocketService.kt). The web
                   player and Tizen have no case for it, so off Android it is a dead button. -->
              <button class="btn btn-secondary btn-sm" data-remote-key="KEYCODE_APP_SWITCH">${t('device.remote.recents')}</button>` : ''}
              <button class="btn btn-danger btn-sm" data-remote-key="KEYCODE_POWER">${t('device.remote.power')}</button>
              <hr style="border-color:var(--border);margin:8px 0">
              <button class="btn btn-secondary btn-sm" data-remote-key="KEYCODE_DPAD_UP">&#9650;</button>
              <div style="display:flex;gap:4px">
                <button class="btn btn-secondary btn-sm" style="flex:1" data-remote-key="KEYCODE_DPAD_LEFT">&#9664;</button>
                <button class="btn btn-secondary btn-sm" style="flex:1" data-remote-key="KEYCODE_DPAD_RIGHT">&#9654;</button>
              </div>
              <button class="btn btn-secondary btn-sm" data-remote-key="KEYCODE_DPAD_DOWN">&#9660;</button>
              <button class="btn btn-primary btn-sm" data-remote-key="KEYCODE_DPAD_CENTER">${t('device.remote.ok')}</button>
              ${isAndroidDevice(device) ? `
              <hr style="border-color:var(--border);margin:8px 0">
              <!-- 'settings' opens the Android settings activity. It is not in COMMAND_CAPABILITY,
                   so the server forwards it to any player and a non-Android one silently drops it
                   (tizen/js/app.js falls through to "unknown command"). -->
              <button class="btn btn-secondary btn-sm" data-remote-cmd="settings">${t('device.remote.settings')}</button>` : ''}
              ${can('display.power') ? `
              <hr style="border-color:var(--border);margin:8px 0">
              <div style="display:flex;gap:4px">
                <button class="btn btn-secondary btn-sm" id="remoteScreenOffBtn" style="flex:1" data-remote-cmd="screen_off">${t('device.remote.scrn_off')}</button>
                <button class="btn btn-secondary btn-sm" style="flex:1" data-remote-cmd="screen_on">${t('device.remote.scrn_on')}</button>
              </div>` : ''}
            </div>` : ''}
            ${device.tier === 2 ? `
            <span style="font-size:10px;color:var(--success);line-height:1.2;display:block;margin-top:8px">${t('device.remote.system_view_owner')}</span>
            ` : `
            ${isAndroidDevice(device) ? `
            <button class="btn btn-primary btn-sm" id="enableSystemCaptureBtn" title="${t('device.remote.system_view_tooltip')}" style="margin-top:8px">
              ${t('device.remote.enable_system_view')}
            </button>
            <span id="systemViewHint" style="font-size:10px;color:var(--text-muted);line-height:1.2;display:block;margin-top:4px">${t('device.remote.system_view_hint')}</span>` : ''}
            ${captureModeNotice(device)}`}
          </div>
        </div>
      </div>` : ''}

      ${((can('audio.volume') || can('display.brightness') || can('system.brightness') || can('system.screen_timeout') || can('net.wifi')) || isEmbeddedDevice(device)) ? `
      <!-- Controls Tab (#160 Track-A system control — no device owner needed). ⚠️ ALSO for e-paper and
           other embedded panels, which have none of those controls but DO honour a device power
           schedule (the embedded renderer evaluates it and tells the panel how long to sleep). Without
           this the schedule editor below was unreachable for them: it lives only in this tab. Each
           control row is gated by its own capability, so a panel sees the schedule and nothing else. -->
      <div class="tab-content" id="tab-controls">
        <!--
          The weekly backlight schedule. Rendered EMPTY here and filled by loadPowerSchedule() after
          the view is on screen: it needs GET /effective, which answers the question the operator is
          actually asking ("what will THIS screen do"), including a schedule inherited from a group
          that this page knows nothing about.
        -->
        <div id="powerScheduleSection" style="margin-bottom:22px">
          <h4 style="margin:0 0 8px">${t('power.section_title')}</h4>
          <div id="powerScheduleHost" style="font-size:13px;color:var(--text-muted)">…</div>
        </div>
        ${can('display.presence_sensor') && canEditWorkspace() ? `
        <!-- #1311: a presence sensor on the Pi's own pins. The player keeps the setting; this shows what it reports. -->
        <div id="presenceSection" style="margin-bottom:22px;font-size:13px">
          <h4 style="margin:0 0 8px">${t('presence.title')} <span class="help-tip" data-tip="${esc(t('presence.tip'))}">?</span></h4>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <label for="presencePin">${t('presence.pin')}</label>
            <select id="presencePin" class="input input-sm" style="width:auto">
              <option value="">${t('presence.none')}</option>
              ${Array.from({ length: 26 }, (_, i) => i + 2).map((n) => `<option value="${n}"${presenceOf(device)?.pin === n ? ' selected' : ''}>GPIO ${n}</option>`).join('')}
            </select>
            <label for="presenceMin">${t('presence.minutes')}</label>
            <input type="number" id="presenceMin" class="input input-sm" min="1" max="240" step="1" value="${presenceOf(device)?.minutes || 10}" style="width:80px">
            <label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="presenceLow"${presenceOf(device)?.active_low ? ' checked' : ''}> ${t('presence.active_low')}</label>
            <button class="btn btn-secondary btn-sm" id="presenceApply">${t('device.ctl.media_storage_apply')}</button>
          </div>
          <div id="presenceState" style="margin-top:6px;font-size:12px;color:${['busy', 'no_access', 'error'].includes(presenceOf(device)?.state) ? 'var(--danger)' : 'var(--text-muted)'}">${presenceOf(device) ? t(`presence.state.${presenceOf(device).state}`) : ''}</div>
        </div>` : ''}
        ${can('net.wifi') ? `
        <!-- #720 Wi-Fi networks this screen manages. Filled by mountWifiNetworks() (components/wifi-networks.js). -->
        <div id="wifiSection" style="margin-bottom:22px">
          <h4 style="margin:0 0 8px">${t('wifi.section_title')} <span class="help-tip" data-tip="${t('wifi.section_title_tip')}">?</span></h4>
          <div id="wifiHost" style="font-size:13px;color:var(--text-muted)">…</div>
        </div>` : ''}
        ${isLedScreen(device) ? `
        <!-- LED screen settings. Filled by mountLedSettings() (components/led-settings.js). -->
        <div id="ledSection" style="margin-bottom:22px">
          <h4 style="margin:0 0 8px">${t('led.section_title')} <span class="help-tip" data-tip="${t('led.section_tip')}">?</span></h4>
          <div id="ledHost" style="font-size:13px;color:var(--text-muted)">…</div>
        </div>` : ''}
        ${!isEmbeddedDevice(device) ? `<div style="font-size:11px;color:var(--text-muted);margin-bottom:12px">${t('device.sysctl.subtitle')}</div>` : ''}
        <div style="display:grid;grid-template-columns:130px 1fr;gap:14px 14px;align-items:center;font-size:13px;max-width:480px">
          ${can('audio.volume') ? `
          <label>${t('device.sysctl.volume')}</label>
          <input type="range" min="0" max="100" value="${Math.round((device.media_volume != null ? device.media_volume : 0.5) * 100)}" id="sysVolume" style="width:100%">` : ''}
          ${can('display.brightness') ? `
          <label>${t('device.sysctl.brightness_window')}</label>
          <input type="range" min="5" max="100" value="${Math.round((device.window_brightness != null && device.window_brightness >= 0 ? device.window_brightness : 1) * 100)}" id="sysWinBrightness" style="width:100%">` : ''}
          ${(device.can_write_settings || device.tier === 2 || can('system.brightness') || can('system.screen_timeout')) ? `
          <label>${t('device.sysctl.brightness_system')}</label>
          <input type="range" min="5" max="100" value="${Math.round((device.system_brightness != null ? device.system_brightness : 0.8) * 100)}" id="sysBrightness" style="width:100%">
          <label>${t('device.sysctl.sleep')}</label>
          <select id="sysTimeout" class="input" style="background:var(--bg-input);max-width:160px">
            <option value="0" ${(!device.screen_off_timeout_ms || device.screen_off_timeout_ms > 3600000) ? 'selected' : ''}>${t('device.sysctl.never')}</option>
            <option value="60000" ${device.screen_off_timeout_ms === 60000 ? 'selected' : ''}>1 min</option>
            <option value="300000" ${device.screen_off_timeout_ms === 300000 ? 'selected' : ''}>5 min</option>
            <option value="900000" ${device.screen_off_timeout_ms === 900000 ? 'selected' : ''}>15 min</option>
            <option value="1800000" ${device.screen_off_timeout_ms === 1800000 ? 'selected' : ''}>30 min</option>
          </select>
          ` : `
          <div style="grid-column:1/-1;font-size:11px;color:var(--text-muted);line-height:1.4">${t('device.sysctl.write_hint')}</div>
          `}
        </div>
      </div>` : ''}

      ${canUseAdminTools() && (device.tier === 2 || can('system.shell') || can('system.pty')) ? `
      <!-- Terminal Tab. Admin-only, like the commands behind it (server/lib/device-command.js ADMIN_ONLY_COMMANDS). Android: the device-owner app-UID shell (tier 2). Linux: a one-shot shell
           (system.shell) and, where the player declares system.pty, an Interactive mode that is a
           real PTY relayed by server/lib/pty-relay.js into xterm.js. Each half is gated on its own
           capability, so a player may offer either without the other. -->
      <div class="tab-content" id="tab-terminal">
        ${/* The display's terminal switch (server lib/device-remote-access.js). Off: no shell and no
              interactive terminal; the package install below stays, it is not the terminal. */
          device.terminal_enabled === 0 ? `<div class="info-card" id="terminalOffNotice" style="margin-bottom:10px;padding:10px 14px">${t('device.remote_access.terminal_off')}</div>` : ''}
        ${device.terminal_enabled !== 0 && can('system.pty') && (device.tier === 2 || can('system.shell')) ? `
        <div style="display:flex;gap:6px;margin-bottom:10px">
          <button class="btn btn-primary btn-sm" id="termModeOneshot">${t('device.terminal.mode_oneshot')}</button>
          <button class="btn btn-secondary btn-sm" id="termModeInteractive">${t('device.terminal.mode_interactive')}</button>
        </div>` : ''}
        ${device.terminal_enabled !== 0 && (device.tier === 2 || can('system.shell')) ? `
        <div id="termOneshot">
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px">
            ${terminalPresets(device).map(p => `<button class="btn btn-secondary btn-sm term-preset" data-cmd="${esc(p.cmd)}" title="${esc(p.cmd)}">${esc(t(p.label))}</button>`).join('')}
          </div>
          <div id="termOut" style="background:#0b1020;color:#c8e1ff;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;line-height:1.45;padding:12px;border-radius:8px;height:360px;overflow:auto;white-space:pre-wrap;border:1px solid var(--border)">${isWindowsDevice(device) ? t('device.terminal.welcome_windows') : isLinuxDevice(device) ? t('device.terminal.welcome_linux') : t('device.terminal.welcome')}\n</div>
          <div style="display:flex;gap:6px;margin-top:8px;align-items:center">
            <span style="color:var(--success);font-family:monospace;font-weight:700">$</span>
            <input id="termCmd" class="input" style="flex:1;font-family:monospace;font-size:13px" placeholder="${isWindowsDevice(device) ? t('device.terminal.placeholder_windows') : isLinuxDevice(device) ? t('device.terminal.placeholder_linux') : t('device.terminal.placeholder')}" autocomplete="off" spellcheck="false"/>
            <button class="btn btn-primary btn-sm" id="termRun">${t('device.terminal.run')}</button>
            <button class="btn btn-secondary btn-sm" id="termClear">${t('device.terminal.clear')}</button>
          </div>
          <div style="font-size:10px;color:var(--text-muted);margin-top:4px">${isWindowsDevice(device) ? t('device.terminal.uid_note_windows') : isLinuxDevice(device) ? t('device.terminal.uid_note_linux') : t('device.terminal.uid_note')}</div>
        </div>` : ''}
        ${device.terminal_enabled !== 0 && can('system.pty') ? `
        <div id="termInteractive" style="display:${(device.tier === 2 || can('system.shell')) ? 'none' : 'block'}">
          <div style="display:flex;gap:6px;margin-bottom:8px;align-items:center">
            <button class="btn btn-primary btn-sm" id="ptyConnect">${t('device.terminal.pty_connect')}</button>
            <button class="btn btn-secondary btn-sm" id="ptyDisconnect" disabled>${t('device.terminal.pty_disconnect')}</button>
            <span id="ptyStatus" style="font-size:11px;color:var(--text-muted)"></span>
          </div>
          <div id="ptyHost" style="background:#0b1020;border-radius:8px;height:420px;padding:6px;border:1px solid var(--border);overflow:hidden"></div>
          <div style="font-size:10px;color:var(--text-muted);margin-top:4px">${t('device.terminal.pty_hint')}</div>
        </div>` : ''}
        ${(device.tier === 2 || can('system.install_apk')) ? `
        <hr style="border-color:var(--border);margin:14px 0 10px">
        <!-- Same install_apk command on every platform; a Linux player hands the URL to dpkg and a
             Windows player to its helper service, so the field names the package type each accepts
             rather than inviting an APK it would refuse. -->
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">${isWindowsDevice(device) ? t('device.terminal.push_exe') : isLinuxDevice(device) ? t('device.terminal.push_deb') : t('device.terminal.push_apk')}</div>
        <div style="display:flex;gap:6px">
          <input id="apkUrl" class="input" placeholder="${isWindowsDevice(device) ? t('device.terminal.exe_ph') : isLinuxDevice(device) ? t('device.terminal.deb_ph') : t('device.owner_tools.apk_ph')}" style="flex:1;font-size:12px"/>
          <button class="btn btn-secondary btn-sm" id="apkInstall">${isNativeDevice(device) ? t('device.terminal.deb_install') : t('device.owner_tools.install')}</button>
        </div>
        <div style="font-size:10px;color:var(--text-muted);margin-top:4px">${isWindowsDevice(device) ? t('device.terminal.push_exe_hint') : isLinuxDevice(device) ? t('device.terminal.push_deb_hint') : t('device.terminal.push_apk_hint')}</div>` : ''}
      </div>` : ''}
    `;
    // If this device is assigned the smoothness-diagnostic widget, poll THIS device's reported stats.
    if (diagWidget) startDiagPoll(diagWidget.widget_id, deviceId);
    // Hydrate authenticated thumbnail images in the playlist tab
    const pc = document.getElementById('playlistContainer');
    if (pc) hydrateAuthImages(pc);

    // Global key/command handlers for remote
    window._sendKey = (keycode) => {
      if (currentDevice) sendKey(currentDevice.id, keycode);
    };
    window._sendCmd = (type) => {
      if (!currentDevice) return;
      // A refusal (head office's screen, a gated command) must not vanish: say why.
      sendCommand(currentDevice.id, type, {}, (ack) => {
        if (ack && ack.reason === 'corporate') showToast(ack.error || t('corp.locked.title'), 'error');
        else reportCommandRefusal(type, ack);
      });
    };
    window._enableSystemView = () => {
      if (!currentDevice) return;
      sendCommand(currentDevice.id, 'enable_system_capture', {});
      // Unlock the system controls after a short delay (user needs to tap "Start now" on device)
      const btn = document.getElementById('enableSystemCaptureBtn');
      const hint = document.getElementById('systemViewHint');
      if (btn) { btn.textContent = t('device.remote.waiting_for_approval'); btn.disabled = true; }
      // Check periodically if the device granted it (we'll know because screenshots keep coming even after Home)
      setTimeout(() => {
        const controls = document.getElementById('systemViewControls');
        if (controls) { controls.style.opacity = '1'; controls.style.pointerEvents = 'auto'; }
        if (btn) { btn.textContent = t('device.remote.system_view_enabled'); btn.style.background = 'var(--success)'; }
        if (hint) hint.textContent = t('device.remote.unlocked_hint');
      }, 5000);
    };
    // The remote pad's buttons (data-remote-key / data-remote-cmd), bound here rather than inline
    // onclick: the dashboard's CSP has script-src-attr 'none'. They call the window._ helpers above.
    contentEl.querySelectorAll('[data-remote-key]').forEach((b) => b.addEventListener('click', () => {
      if (window._sendKey) window._sendKey(b.dataset.remoteKey);
    }));
    contentEl.querySelectorAll('[data-remote-cmd]').forEach((b) => b.addEventListener('click', () => {
      if (window._sendCmd) window._sendCmd(b.dataset.remoteCmd);
    }));
    contentEl.querySelector('#enableSystemCaptureBtn')?.addEventListener('click', () => {
      if (window._enableSystemView) window._enableSystemView();
    });

    // Terminal tab: #161 device-owner shell on Android (tier 2), or the Linux player's one-shot shell
    // (system.shell), plus push-a-package; and the Interactive PTY where system.pty is declared.
    const native = isNativeDevice(device);
    if (canUseAdminTools() && (device.tier === 2 || can('system.shell') || can('system.install_apk'))) {
      const termOut = document.getElementById('termOut');
      const append = (text) => { if (!termOut) return; termOut.textContent += text; termOut.scrollTop = termOut.scrollHeight; };
      const runCmd = (cmd) => { if (!cmd) return; append('\n$ ' + cmd + '\n'); sendCommand(device.id, 'shell', { cmd }); };
      const termCmd = document.getElementById('termCmd');
      document.getElementById('termRun')?.addEventListener('click', () => { const c = termCmd?.value?.trim(); if (c) { runCmd(c); termCmd.value = ''; } });
      termCmd?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const c = e.target.value.trim(); if (c) { runCmd(c); e.target.value = ''; } } });
      document.querySelectorAll('.term-preset').forEach(b => b.addEventListener('click', () => runCmd(b.dataset.cmd)));
      document.getElementById('termClear')?.addEventListener('click', () => { if (termOut) termOut.textContent = ''; });
      document.getElementById('apkInstall')?.addEventListener('click', () => {
        const url = document.getElementById('apkUrl')?.value?.trim();
        if (!url) return;
        if (!/^https?:\/\//.test(url)) { showToast(t('device.owner_tools.bad_url'), 'error'); return; }
        // Same command on every platform: a Linux player routes install_apk to dpkg, a Windows player
        // to the SYSTEM helper's `install` verb (which verifies the sha256 itself).
        sendCommand(device.id, 'install_apk', { url });
        append('\n# ' + (native ? t('device.terminal.echo_install', { url }) : t('device.terminal.echo_push_apk', { url })) + '\n');
        showToast(native ? t('device.terminal.deb_sent') : t('device.owner_tools.apk_sent'), 'success');
      });
      if (shellHandler) off('shell-result', shellHandler);
      shellHandler = (data) => {
        if (data.device_id !== device.id) return;
        append((data.output || '') + (data.exit != null && data.exit !== 0 ? '\n[exit ' + data.exit + ']\n' : '\n'));
      };
      on('shell-result', shellHandler);
    }
    if (canUseAdminTools() && can('system.pty')) setupInteractiveTerminal(device);

    // Render uptime timeline
    renderUptimeTimeline(device.uptimeData || [], device.statusLog || []);

    // Render the Recent incidents panel (merges typed device_events with
    // offline→online transitions derived from the status log).
    renderIncidents(device.deviceEvents || [], device.statusLog || [], device.reconnectSummary || null);

    frameNowPlaying();
    setupTabs();
    setupActions(device);
    setupRemote(device);
    // 3.0 screen share: the card explains why a screen cannot be shared to, and drives the header button.
    if (screenShareCardDispose) { try { screenShareCardDispose(); } catch (e) {} }
    const shareBtn = document.getElementById('shareScreenBtn');
    screenShareCardDispose = renderScreenShareCard(document.getElementById('screenShareCard'), device, {
      onAvailable: (ok) => { if (shareBtn) shareBtn.style.display = ok ? '' : 'none'; },
    });
    shareBtn?.addEventListener('click', () => startScreenShare(device));
    setupPlaylistActions(device);
    setupCorporateDevice(device);
    setupEnrolKey(device);
    setupViewAccess(device);
    mountScreenVerify(document.getElementById('screenVerifyCard'), device);
    setupForecast(device);

    /*
     * The checklist, at the end of its own trail.
     *
     * ⚠️ THE ASSIGN CONTROL IS BEHIND A TAB. Step 4 says "Open the screen and assign the playlist"
     * and lands here — on the Now Playing tab, with the playlist picker one tab over and nothing
     * pointing at it. So the action opens the Playlist tab and focuses the picker, rather than
     * falling back to `location.hash = '#/'`, which would bounce the user back to the dashboard
     * they just came from.
     */
    gettingStarted.mount(document.getElementById('gettingStarted'), {
      onAction: (a) => {
        if (a !== 'assign') return false;
        document.querySelector('.tab[data-tab="playlist"]')?.click();
        const picker = document.getElementById('playlistPicker');
        if (picker) { picker.scrollIntoView({ block: 'center' }); picker.focus(); }
        return true;
      },
      ctaFor: { assign: t('gs.assign.cta_here') },
    }).catch(() => {});

    // Restore active tab if specified (e.g. after layout change)
    if (activeTab) {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
      // Both loops above just cleared every tab, so a requested tab that no longer renders (its
      // capability went away, or the page was reloaded against a player that has since declared a
      // smaller set) would leave NO tab selected and the page blank. Fall back to Info, which is
      // never gated.
      const wanted = document.getElementById(`tab-${activeTab}`) ? activeTab : 'info';
      const tab = document.querySelector(`.tab[data-tab="${wanted}"]`);
      if (tab) tab.classList.add('active');
      const content = document.getElementById(`tab-${wanted}`);
      if (content) content.classList.add('active');
    }

    // Request a fresh screenshot on page load + poll periodically. #159: the preview used to go stale
    // because nothing re-requested it — the device only sends a frame on an explicit request or during
    // a live Remote session. Poll every 5s while this page is open so the Now Playing preview stays
    // current (cleared on view teardown). A Remote session streams at its own faster rate on top.
    // Only for a display whose preview mode is 'auto': 'manual' and 'off' take no picture on their own.
    applyPreviewPolling(device);

  } catch (err) {
    contentEl.innerHTML = `<div class="empty-state"><h3>${t('device.failed_load')}</h3><p>${esc(err.message)}</p></div>`;
  }
}

/*
 * Trigger diagnostics.
 *
 * ⚠️ THIS PANEL EXISTS TO ANSWER ONE QUESTION: an installer standing in a lobby pressing a button
 * that does nothing needs to know whether packets are reaching this screen. If they are, it is the
 * token or the secret and they fix it from a laptop. If they are not, it is the network and they
 * need whoever owns the switch. Those are different afternoons, and every other number here is
 * secondary to telling them apart.
 */
/*
 * The listener settings — the half that makes triggers reachable at all.
 *
 * ⚠️ Until this existed the feature was INERT on any system configured through the product: nothing
 * wrote trigger_secret or the accept flags, so the secret was always NULL, every payload was
 * rejected as bad_secret, and no listener bound. The diagnostics panel below it would faithfully
 * report "nothing has arrived" forever, which was true and useless.
 *
 * Both doors default OFF and are shown as separate switches on purpose: UDP is the larger risk of
 * the two, because one datagram to a broadcast or multicast address reaches EVERY player on the
 * segment at once, which is categorically more than a unicast POST at one host.
 */
function renderTriggerConfig(device) {
  const secretSet = !!device.trigger_secret;
  // ⚠️ A viewer is never sent trigger_secret / trigger_clear_all_token (stripSecretsForReadOnly),
  // so for them an empty value means "hidden", not "not set — triggers cannot fire".
  const credsHidden = !canEditWorkspace();
  const box = 'padding:6px 8px;background:#0b0f1a;border:1px solid var(--border);border-radius:6px;color:var(--text)';
  return `
      <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
        <div style="font-weight:600;margin-bottom:4px">${t('device.trigcfg.title')}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px">${esc(t('device.trigcfg.intro'))}</div>
        ${headOfficeTriggerNotes(device)}

        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          <label style="display:flex;gap:6px;align-items:center;font-size:13px">
            <input type="checkbox" id="trigHttp" ${device.triggers_accept_http ? 'checked' : ''}>
            ${t('device.trigcfg.accept_http')}
          </label>
          <input id="trigHttpPort" type="number" min="1024" max="65534" placeholder="8079"
                 value="${device.trigger_http_port || ''}" style="width:100px;${box}">
          <label style="display:flex;gap:6px;align-items:center;font-size:13px">
            <input type="checkbox" id="trigUdp" ${device.triggers_accept_udp ? 'checked' : ''}>
            ${t('device.trigcfg.accept_udp')}
          </label>
          <input id="trigUdpPort" type="number" min="1024" max="65534" placeholder="7847"
                 value="${device.trigger_udp_port || ''}" style="width:100px;${box}">
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          <input id="trigGroup" type="text" placeholder="${t('device.trigcfg.group_ph')}"
                 value="${esc(device.trigger_multicast_group || '')}" style="width:180px;${box}">
          <input id="trigClearAll" type="text" placeholder="${credsHidden ? esc(t('device.creds_hidden')) : t('device.trigcfg.clear_all_ph')}"
                 value="${esc(device.trigger_clear_all_token || '')}" style="width:180px;${box}">
          <button class="btn btn-primary btn-sm" id="saveTrigCfgBtn">${t('device.trigcfg.save')}</button>
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <span style="font-size:13px">${t('device.trigcfg.secret')}:</span>
          <code id="trigSecretVal" style="font-size:12px;background:var(--bg-input);color:var(--text-primary);border:1px solid var(--border);
                border-radius:6px;padding:4px 8px">${secretSet ? esc(device.trigger_secret) : credsHidden ? esc(t('device.creds_hidden')) : t('device.trigcfg.secret_unset')}</code>
          <button class="btn btn-secondary btn-sm" id="rotateTrigSecretBtn">
            ${secretSet ? t('device.trigcfg.rotate') : t('device.trigcfg.generate')}</button>
        </div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:6px">${esc(t('device.trigcfg.secret_note'))}</div>
      </div>`;
}

function renderTriggerDiagnostics(device) {
  let st = null;
  try { st = device.trigger_status ? JSON.parse(device.trigger_status) : null; } catch (e) { st = null; }
  if (!st) return '';

  const chip = (label, tone) => `<span style="font-family:monospace;font-size:11px;background:var(--bg-input);` +
    `border:1px solid var(--${tone || 'border'});color:var(--${tone === 'border' ? 'text' : (tone || 'text')});` +
    `border-radius:4px;padding:2px 6px">${esc(label)}</span>`;

  const mc = st.multicast || {};
  const rej = st.rejected || {};
  const rejTotal = Object.values(rej).reduce((n, v) => n + (Number(v) || 0), 0);

  /*
   * The verdict line. Deliberately a sentence rather than a number, because the number is only
   * meaningful next to the other one: traffic arriving with zero accepts is a credential problem,
   * nothing arriving at all is a network problem, and an operator should not have to derive that.
   */
  let verdict, tone;
  if (!st.received) { verdict = t('device.trig.none_seen'); tone = 'text-muted'; }
  else if (!st.accepted) { verdict = t('device.trig.arriving_refused'); tone = 'warning'; }
  else { verdict = t('device.trig.working'); tone = 'success'; }

  const loop = mc.loopback === 'ok' ? chip(t('device.trig.self_ok'), 'success')
    : mc.loopback === 'fail' ? chip(t('device.trig.self_fail'), 'danger')
    : mc.loopback ? chip(String(mc.loopback)) : '';

  return `
      <div style="margin-top:20px">
        <h4 style="font-size:13px;margin-bottom:8px">${t('device.trig.title')}</h4>
        <div style="font-size:12px;color:var(--${tone});margin-bottom:8px">${esc(verdict)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">
          ${st.listeners && st.listeners.http ? chip('HTTP :' + st.listeners.http) : ''}
          ${st.listeners && st.listeners.udp ? chip('UDP :' + st.listeners.udp) : ''}
          ${mc.group ? chip(mc.group + (mc.iface ? ' @ ' + mc.iface : '')) : ''}
          ${loop}
          ${mc.rejoin_count ? chip(t('device.trig.rejoins', { n: mc.rejoin_count })) : ''}
        </div>
        <div style="font-size:11px;color:var(--text-muted)">
          ${esc(t('device.trig.counts', { received: st.received || 0, accepted: st.accepted || 0, rejected: rejTotal }))}
          ${st.last_datagram_at ? ' · ' + esc(t('device.trig.last_seen', { when: new Date(st.last_datagram_at).toLocaleString() })) : ''}
          · ${esc(t('device.trig.definitions', { n: st.definitions || 0 }))}
        </div>
        ${rejTotal ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px">${
          Object.entries(rej).filter(([, v]) => v).map(([k, v]) => esc(k + ' ' + v)).join(' · ')}</div>` : ''}
        ${st.active ? `<div style="font-size:12px;margin-top:8px">${
          esc(t('device.trig.showing', { name: st.active.name, source: st.active.source }))}</div>` : ''}
        ${mc.last_join_error ? `<div style="font-size:11px;color:var(--danger);margin-top:4px">${
          esc(t('device.trig.join_error', { err: mc.last_join_error }))}</div>` : ''}
      </div>`;
}

/*
 * Where this screen's playlist came from.
 *
 * Until inheritance existed the dashboard could not answer this: devices.playlist_id was COPIED
 * down from the group or wall, so a chosen playlist and an inherited one were the same byte and
 * the UI had nothing to distinguish. The operator's question — "why is this screen showing that?"
 * — had no answer on the page. Now playlist_source says which, and playlist_source_name says
 * which group or wall, so the badge can name it rather than shrug.
 *
 * The revert only appears on an override, because it is the only state there is something to
 * revert FROM. It clears the override; it does not blank the screen.
 */
function playlistSourceBadge(device) {
  const chip = (text, title, color) =>
    `<span title="${esc(title)}" style="font-size:11px;padding:2px 8px;border-radius:10px;`
    + `background:var(--bg-input);color:${color};white-space:nowrap">${esc(text)}</span>`;

  /*
   * Head office (corporate) decides what plays here. The playlist is NAMED, as plain text — not a
   * link: a store user cannot open head office's workspace, so a link would 404. A dark mandate
   * says the screen was turned off by head office rather than looking unassigned.
   */
  if (device.playlist_source === 'corporate') {
    const corp = device.corporate || {};
    if (corp.dark) return chip(t('corp.badge.dark'), t('corp.tip.dark'), 'var(--warning, #f59e0b)');
    const name = corp.playlist_name;
    return chip(t('corp.badge.locked'), t('corp.tip.locked'), 'var(--warning, #f59e0b)')
      + (name ? ` <span class="corp-playlist-name" style="font-size:12px;color:var(--text-secondary)">${esc(name)}</span>` : '');
  }

  if (device.playlist_source === 'device') {
    return chip(t('device.playlist.overridden'), t('device.playlist.overridden_tip'), 'var(--text-secondary)')
      + `<button class="btn btn-secondary btn-sm" id="revertPlaylistBtn" title="${esc(t('device.playlist.revert_tip'))}"`
      + ` style="font-size:11px;padding:2px 8px">${t('device.playlist.revert')}</button>`;
  }
  if (device.playlist_source === 'group' || device.playlist_source === 'wall') {
    const name = device.playlist_source_name;
    return chip(
      name ? t('device.playlist.inherited_from', { name }) : t('device.playlist.inherited_generic'),
      name ? t('device.playlist.inherited_tip', { name }) : t('device.playlist.inherited_generic'),
      'var(--text-secondary)',
    );
  }
  return '';
}

/*
 * A video wall panel plays the wall's content: the server refuses a playlist or added content on the
 * panel itself (409 WALL_PANEL), and the wall's layout replaces the panel's own. So the page says
 * which wall, links to it, and turns off the controls that would only bounce. Head office outranks
 * a wall, and its own section already covers that case.
 */
function isWallPanel(device) {
  return !!device.wall_id && device.playlist_source !== 'corporate';
}

function wallPanelNotice(device) {
  if (!isWallPanel(device)) return '';
  const name = device.wall_name || device.wall_id;
  const link = `<a href="#/wall/${encodeURIComponent(device.wall_id)}">${esc(name)}</a>`;
  // The sentence is translated with the name in it; split on the placeholder so the translation
  // is escaped as text and only the link is markup.
  const [before, after = ''] = t('device.wall_panel.notice', { name: '\u0000' }).split('\u0000');
  return `<div class="wall-panel-notice" role="note" style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:var(--radius);padding:10px 16px;margin-bottom:12px;font-size:13px">
    ${esc(before)}${link}${esc(after)}
    <a class="btn btn-secondary btn-sm" style="margin-inline-start:8px" href="#/wall/${encodeURIComponent(device.wall_id)}">${esc(t('device.wall_panel.open'))}</a>
  </div>`;
}

function lockWallPanelControls(device) {
  if (!isWallPanel(device)) return;
  const why = t('device.wall_panel.locked');
  for (const id of ['playlistPicker', 'addContentBtn', 'deviceLayoutSelect', 'applyLayoutBtn']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.disabled = true;
    el.title = why;
  }
}

/* ── Head office (corporate) on the device page (spec §7.9) ───────────────────────────────────
 *
 * A store manager must be able to answer "why can't I change this?" and "what CAN I change?" from
 * this page. Head office's items are listed locked (a click explains, and points at the slot), each
 * local slot is a section with this screen's content for it and where that content is set, and
 * Add content asks which slot and for how many screens BEFORE adding (no 409 round trip, no silent
 * fork — critique U1). Everything comes from the `corporate` block of GET /api/devices/:id.
 */
function corporatePlaylistTab(device) {
  const corp = device.corporate || {};
  const target = corp.mandate ? corp.mandate.target_label : '';
  if (corp.dark) {
    return `<div class="corp-notice">${cui.chip(t('corp.badge.dark'), 'dark', '', { lock: true })} ${esc(t('corp.dev.dark', { target }))}
      ${corp.can_change ? `<a class="btn btn-secondary btn-sm" href="#/corporate/where">${esc(t('corp.dev.change_in_corporate'))}</a>` : ''}</div>`;
  }
  const slots = corp.slots || [];
  const items = corp.items || [];
  const slotName = (id) => (slots.find((x) => x.id === id) || {}).name || '';
  return `
    <div class="corp-notice">
      ${cui.chip(t('corp.badge.locked'), 'hq', t('corp.tip.locked'), { lock: true })}
      ${esc(t('corp.dev.plays_here', { name: corp.playlist_name || '', target }))}
      · ${esc(corp.layout_id ? t('corp.dev.layout_hq') : t('corp.dev.layout_full'))}
      ${corp.can_change ? `<a class="btn btn-secondary btn-sm" href="#/corporate/where">${esc(t('corp.dev.change_in_corporate'))}</a>` : ''}
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0">
      <h3 style="font-size:16px">${esc(t('corp.dev.loop_title'))}</h3>
      <button class="btn btn-primary btn-sm" id="corpAddContentBtn">${esc(t('device.playlist.add_content_btn'))}</button>
    </div>
    <div class="playlist-container" id="corpLoop">
      ${items.length ? items.map((a, i) => `
        <div class="playlist-item ${a.locked ? 'corp-locked-item' : ''}" data-corp-item="${i}" ${a.locked ? 'role="button" tabindex="0"' : ''}>
          <div class="playlist-item-info">
            <div class="playlist-item-name">${a.locked ? cui.LOCK_SVG + ' ' : ''}${esc(a.filename || t('common.unknown'))}</div>
            <div class="playlist-item-meta">${a.origin === 'slot' ? cui.chip(t('corp.dev.from_slot', { slot: slotName(a.slot_id) }), 'slot') : a.origin === 'fallback' ? cui.chip(t('corp.preview.tag_fallback'), 'muted') : cui.chip(t('corp.preview.tag_corporate'), 'hq')}
              ${a.duration_sec ? ` &middot; ${esc(cui.formatSec(a.duration_sec))}` : ''}</div>
          </div>
        </div>`).join('') : `<div class="empty-state"><p>${esc(t('corp.preview.empty'))}</p></div>`}
    </div>
    <h3 style="font-size:16px;margin:18px 0 10px">${esc(t('corp.store.slots'))}</h3>
    ${slots.length ? slots.map((sl) => corporateSlotSection(sl)).join('') : `<div class="corp-help">${esc(t('corp.err.CORPORATE_NO_SLOT', { name: corp.playlist_name || '' }))}</div>`}`;
}

function corporateSlotSection(sl) {
  const f = sl.fill;
  const level = f ? cui.levelLabel(f.scope_kind, f.scope_name, { thisScreen: f.scope_kind === 'device' }) : '';
  return `
    <div class="corp-card corp-slot-card" data-corp-slot="${esc(sl.id)}">
      <div class="corp-card-head">
        <strong class="corp-card-title">${esc(t('corp.store.slot_title', { slot: sl.name }))}</strong>
        <span class="corp-help">${esc(cui.limitsText(sl.limits))}</span>
      </div>
      ${sl.help_text ? `<div class="corp-hq-note">${esc(t('corp.store.hq_says'))} ${esc(sl.help_text)}</div>` : ''}
      ${f ? `
        <div class="corp-card-meta">${esc(t('corp.dev.from_level', { level }))} · ${esc(tn('corp.n_screens', f.screens || 0))}</div>
        ${f.fill_state === 'over_limit' ? `<div class="corp-notice corp-notice-danger">${esc(t('corp.slot.over_limit'))}</div>` : ''}
        ${f.status === 'draft' ? `<div class="corp-notice">${esc(f.has_published ? t('corp.dev.unpublished') : t('corp.dev.never_published'))}
          <button class="btn btn-primary btn-sm" data-corp-publish="${esc(f.fill_playlist_id)}">${esc(tn('corp.hq.publish_n', f.screens || 0))}</button></div>` : ''}
        ${sl.own ? `<div class="corp-notice">${esc(t('corp.slot.own_chip_here', { slot: sl.name }))}
          <button class="btn btn-secondary btn-sm" data-corp-unown="${esc(f.fill_id)}">${esc(t('corp.slot.use_shared'))}</button></div>` : ''}`
        : `<div class="corp-help">${esc(sl.has_fallback ? t('corp.dev.empty_fallback') : t('corp.store.empty_slot_skip'))}</div>`}
      <div class="corp-card-actions">
        <button class="btn btn-secondary btn-sm" data-corp-add="${esc(sl.id)}">${esc(t('device.playlist.add_content_btn'))}</button>
        ${f ? `<a class="btn btn-secondary btn-sm" href="#/playlists/${esc(f.fill_playlist_id)}">${esc(t('corp.locked.edit_slot'))}</a>` : ''}
        ${!sl.own ? `<button class="btn btn-secondary btn-sm" data-corp-own="${esc(sl.id)}">${esc(t('corp.slot.give_own'))}</button>` : ''}
      </div>
    </div>`;
}

/** Trigger panel: why head office's emergency alerts cannot reach this screen, and who manages it. */
function headOfficeTriggerNotes(device) {
  const h = device.head_office_triggers;
  if (!h) return '';
  return `${h.listeners_off ? `<div class="corp-notice corp-notice-warn">${esc(t('corp.em.device_warn'))}</div>` : ''}
    ${h.settings_locked ? `<div class="corp-notice">${cui.LOCK_SVG} ${esc(t('corp.em.locked_settings'))}</div>` : ''}`;
}

/* #1311: the sensor as the player last reported it, or null. */
function presenceOf(device) {
  try { return JSON.parse(device.presence_sensor || 'null'); } catch { return null; }
}

/*
 * D13: the device controls only org admins may use on a screen head office drives. Each carries a
 * lock, and a click explains instead of sending a command the server refuses. Restart, volume and
 * the other everyday controls stay as they are.
 */
const CORP_GATED_CONTROLS = {
  setServerUrlBtn: 'set_server_url', termRun: 'shell', apkInstall: 'install_apk', ptyConnect: 'shell', forceUpdateBtn: 'update',
  launchAppBtn: 'launch', t2KioskOff: 'kiosk_unlock', screenOffBtn: 'screen_off', remoteScreenOffBtn: 'screen_off', shutdownBtn: 'shutdown',
  sysTimeout: 'set_screen_timeout', presenceApply: 'set_presence_sensor', sendPipBtn: 'pip', blockDeviceBtn: 'block', powerSave: 'power',
};
const CORP_TRIGGER_CONTROLS = ['trigHttp', 'trigUdp', 'trigHttpPort', 'trigUdpPort', 'trigClearAll', 'saveTrigCfgBtn', 'rotateTrigSecretBtn'];
let corpLockHandler = null;
let corpLockObserver = null;

function teardownCorporateLocks() {
  if (corpLockHandler) { ['click', 'mousedown', 'keydown'].forEach((ev) => document.removeEventListener(ev, corpLockHandler, true)); corpLockHandler = null; }
  if (corpLockObserver) { corpLockObserver.disconnect(); corpLockObserver = null; }
}

function setupCorporateDevice(device) {
  teardownCorporateLocks();
  const corp = device.corporate;
  const gated = corp && corp.controls_locked ? CORP_GATED_CONTROLS : {};
  const trig = device.head_office_triggers && device.head_office_triggers.settings_locked ? CORP_TRIGGER_CONTROLS : [];
  const ids = [...Object.keys(gated), ...trig];
  if (ids.length) {
    const mark = () => ids.forEach((id) => {
      const el = document.getElementById(id);
      if (!el || el.dataset.corpLocked) return;
      el.dataset.corpLocked = gated[id] ? 'mandate' : 'emergency';
      el.title = t('corp.locked.title');
      if (el.tagName === 'INPUT' && el.type !== 'checkbox') el.readOnly = true;
    });
    mark();
    // Some sections (power schedule, terminal) render after this runs.
    const host = document.getElementById('deviceContent') || document.getElementById('app');
    if (host && window.MutationObserver) { corpLockObserver = new MutationObserver(mark); corpLockObserver.observe(host, { childList: true, subtree: true }); }
    corpLockHandler = (e) => {
      const el = e.target && e.target.closest && e.target.closest('[data-corp-locked]');
      if (!el) return;
      if (e.type === 'keydown' && !['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // One explanation per gesture: a select opens on mousedown (so it explains there and its click
      // is swallowed); everything else explains on the click that follows the mousedown.
      const isSelect = el.tagName === 'SELECT';
      if (e.type === 'mousedown' && !isSelect) return;
      if (e.type === 'click' && isSelect) return;
      const emergency = el.dataset.corpLocked === 'emergency';
      const action = t(`corp.ctl.${gated[el.id] || 'other'}`);
      const name = corp && corp.playlist_name ? corp.playlist_name : '';
      cui.explainLocked({ text: emergency ? t('corp.em.locked_settings') : t('corp.dev.control_locked', { name, action }) });
    };
    ['click', 'mousedown', 'keydown'].forEach((ev) => document.addEventListener(ev, corpLockHandler, true));
  }
  if (!corp || device.playlist_source !== 'corporate') return;

  // Locked items: one explanation, with the way to what the store CAN change.
  document.querySelectorAll('[data-corp-item]').forEach((row) => {
    const it = (corp.items || [])[Number(row.dataset.corpItem)];
    if (!it || !it.locked) return;
    const open = () => cui.explainLocked({
      text: t('corp.err.CORPORATE_LOCKED', { name: corp.playlist_name || '' }) + ' ' + t('corp.locked.volume'),
      actions: (corp.slots || []).length ? [{ label: t('corp.locked.edit_slot'), primary: true, onClick: () => document.querySelector('[data-corp-slot]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }] : [],
    });
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
  document.getElementById('corpAddContentBtn')?.addEventListener('click', () => corporateAdd(device, null));
  document.querySelectorAll('[data-corp-add]').forEach((b) => b.addEventListener('click', () => corporateAdd(device, b.dataset.corpAdd)));
  document.querySelectorAll('[data-corp-publish]').forEach((b) => b.addEventListener('click', async () => {
    try { b.disabled = true; await api.publishPlaylist(b.dataset.corpPublish); showToast(t('corp.dev.published'), 'success'); loadDevice(device.id, 'playlist'); }
    catch (e) { b.disabled = false; showToast(e.message, 'error'); }
  }));
  document.querySelectorAll('[data-corp-own]').forEach((b) => b.addEventListener('click', async () => {
    const sl = (corp.slots || []).find((x) => x.id === b.dataset.corpOwn);
    const ok = await cui.ask({ title: t('corp.slot.give_own'), text: t('corp.slot.give_own_confirm', { slot: sl ? sl.name : '' }), confirmLabel: t('corp.slot.give_own') });
    if (!ok) return;
    try {
      const f = await api.createFill(sl.id, { scope_kind: device.wall_id ? 'wall' : 'device', scope_id: device.wall_id || device.id });
      showToast(t('corp.slot.own_created'), 'success');
      window.location.hash = `#/playlists/${f.fill_playlist_id}`;
    } catch (e) { showToast(e.message, 'error'); }
  }));
  document.querySelectorAll('[data-corp-unown]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await cui.ask({ title: t('corp.slot.use_shared'), text: t('corp.slot.use_shared_confirm'), confirmLabel: t('corp.slot.use_shared'), danger: true });
    if (!ok) return;
    try { await api.deleteFill(b.dataset.corpUnown); showToast(t('corp.slot.level_removed'), 'success'); loadDevice(device.id, 'playlist'); }
    catch (e) { showToast(e.message, 'error'); }
  }));
}

/*
 * Add content on a screen head office drives: it goes into one of head office's local slots. The
 * question is asked first — which slot, and for whom: the level this screen already takes its slot
 * content from ("Everyone in Store 1 (12 screens)") or only this screen.
 */
async function corporateAdd(device, slotId) {
  const corp = device.corporate || {};
  const slots = corp.slots || [];
  if (!slots.length) { cui.explainLocked({ text: t('corp.err.CORPORATE_NO_SLOT', { name: corp.playlist_name || '' }) }); return; }
  let slot = slotId ? slots.find((x) => x.id === slotId) : slots.length === 1 ? slots[0] : null;
  if (!slot) {
    slot = await new Promise((resolve) => {
      let picked = null;
      const m = cui.openModal({
        title: t('corp.slot.which'),
        body: `<select id="corpWhich" class="input" style="width:100%">${slots.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>`,
        footer: `<button class="btn btn-secondary" data-corp-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" id="corpWhichGo">${esc(t('corp.slot.next'))}</button>`,
        onClose: () => resolve(picked),
      });
      m.q('#corpWhichGo').addEventListener('click', () => { picked = slots.find((x) => x.id === m.q('#corpWhich').value) || null; m.close(); });
    });
    if (!slot) return;
  }
  const f = slot.fill;
  const level = f ? cui.levelLabel(f.scope_kind, f.scope_name, { thisScreen: f.scope_kind === 'device' }) : t('corp.level.this_workspace');
  const scope = await new Promise((resolve) => {
    let chosen = null;
    const shared = f && f.scope_kind !== 'device' && f.scope_kind !== 'wall';
    const m = cui.openModal({
      title: t('corp.slot.add_title', { slot: slot.name }),
      body: `<p class="corp-explain">${esc(f ? tn('corp.slot.confirm_add', f.screens || 0, { slot: slot.name, level }) : t('corp.slot.confirm_add_new', { slot: slot.name }))}</p>
             <p class="corp-help">${esc(t('corp.slot.draft_note'))}</p>`,
      footer: `<button class="btn btn-secondary" data-corp-close>${esc(t('common.cancel'))}</button>
               ${!f || shared ? `<button class="btn btn-secondary" id="corpOnlyThis">${esc(t('corp.slot.only_this'))}</button>` : ''}
               <button class="btn btn-primary" id="corpForLevel">${esc(f ? t('corp.slot.add_for', { level }) : t('corp.slot.add_for_ws'))}</button>`,
      onClose: () => resolve(chosen),
    });
    m.q('#corpOnlyThis')?.addEventListener('click', () => { chosen = 'device'; m.close(); });
    m.q('#corpForLevel').addEventListener('click', () => { chosen = 'nearest'; m.close(); });
  });
  if (!scope) return;
  const lim = slot.limits || {};
  let toastShown = false;
  await openContentPicker({
    title: t('corp.slot.add_title', { slot: slot.name }),
    targetPlaylistId: f ? f.fill_playlist_id : null,
    slotMode: { allowVideo: !(lim.allow_video === 0 || lim.allow_video === false), allowWidgets: !(lim.allow_widgets === 0 || lim.allow_widgets === false) },
    add: async (item) => {
      const body = { ...(item.type === 'widget' ? { widget_id: item.id } : { content_id: item.id }), slot_id: slot.id, fill_scope: scope };
      const r = await api.addAssignment(device.id, body);
      const to = r && r.redirected_to;
      if (to && !toastShown) {
        toastShown = true;
        showToast(tn('corp.slot.added', to.screens || 0, { slot: to.slot_name || slot.name, level: cui.levelLabel(to.scope_kind, to.scope_name, { thisScreen: to.scope_kind === 'device' }) }), 'success');
      }
      return r;
    },
    onClose: (changed) => { if (changed) loadDevice(device.id, 'playlist'); },
  });
}

function renderPlaylist(assignments) {
  if (!assignments.length) {
    return `<div class="empty-state"><h3>${t('device.playlist.empty_title')}</h3><p>${t('device.playlist.empty_desc')}</p></div>`;
  }
  return assignments.map((a, i) => `
    <div class="playlist-item${a.enabled === 0 ? ' pl-item-disabled' : ''}" data-assignment-id="${a.id}" draggable="true" data-sort="${i}"${a.enabled === 0 ? ' style="opacity:0.55"' : ''}>
      <div style="cursor:grab;padding:4px;color:var(--text-muted);display:flex;align-items:center" class="drag-handle">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="18" x2="16" y2="18"/>
        </svg>
      </div>
      ${a.child_playlist_id
        ? `<div class="playlist-item-thumb" style="display:flex;align-items:center;justify-content:center;font-size:18px;color:var(--text-muted)">☰</div>`
        : a.widget_id && !a.content_id
        ? `<div class="playlist-item-thumb" style="display:flex;align-items:center;justify-content:center;font-size:20px">
            ${{clock:'&#128339;',weather:'&#9925;',rss:'&#128240;',text:'&#128221;',webpage:'&#127760;',social:'&#128172;',slide:'&#128444;',template:'&#10024;'}[a.widget_type] || '&#9881;'}
          </div>`
        : a.thumbnail_path
          ? `<img class="playlist-item-thumb" data-auth-src="/api/content/${a.content_id}/thumbnail" alt="">`
          : `<div class="playlist-item-thumb" style="display:flex;align-items:center;justify-content:center">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polygon points="5 3 19 12 5 21 5 3"/>
              </svg>
            </div>`
      }
      <div class="playlist-item-info">
        <div class="playlist-item-name">${esc(a.filename || a.widget_name || t('common.unknown'))}${a.enabled === 0 ? ` <span class="pl-disabled-badge" title="${esc(t('device.pl_item.disabled_tip'))}" style="font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;background:var(--danger);color:#fff;vertical-align:middle">${esc(t('device.pl_item.disabled'))}</span>` : ''}</div>
        <div class="playlist-item-meta">
          ${a.child_playlist_id ? esc(tn('device.pl_item.playlist_with_count', a.child_item_count || 0)) : a.widget_id && !a.content_id ? t('device.pl_item.widget_with_type', { type: a.widget_type || 'custom' }) : a.mime_type === 'video/youtube' ? t('device.pl_item.youtube') : a.mime_type?.startsWith('video/') ? t('device.pl_item.video') : t('device.pl_item.image')}
          ${a.zone_id ? ` &middot; <span class="pl-zone-label" data-zone-id="${esc(a.zone_id)}" style="color:var(--accent)">${t('device.pl_item.zone_label', { id: a.zone_id.slice(0,8) })}</span>` : ''}
          ${a.content_duration ? ` &middot; ${Math.floor(a.content_duration / 60)}:${String(Math.floor(a.content_duration % 60)).padStart(2, '0')}` : ''}
          ${!a.content_duration && !a.mime_type?.startsWith('video/') && a.duration_sec ? ` &middot; ${a.duration_sec}s` : ''}
          ${a.schedule_start ? ` &middot; ${a.schedule_start}-${a.schedule_end}` : ''}
        </div>
        ${a.orphan ? `<div class="pl-orphan-warning" data-orphan-assignment="${a.id}" title="${t('device.pl_item.orphan_zone_tip')}" style="margin-top:4px;font-size:11px;color:var(--danger);cursor:pointer;display:inline-flex;align-items:center;gap:4px">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          ${t('device.pl_item.orphan_zone')}
        </div>` : ''}
      </div>
      <div class="playlist-item-actions" style="display:flex;align-items:center;gap:4px">
        <select class="input zone-select" data-assignment-id="${a.id}" data-current-zone-id="${a.zone_id || ''}" style="width:100px;font-size:11px;padding:2px 4px;background:var(--bg-input);display:none">
          <option value="">${t('device.pl_item.no_zone')}</option>
        </select>
        ${a.enabled === 0 ? `<button class="btn btn-sm btn-secondary" data-enable-assignment="${a.id}" style="font-size:11px;padding:2px 8px">${esc(t('device.pl_item.enable'))}</button>` : ''}
        <button class="btn-icon mute-toggle" data-mute-assignment="${a.id}" data-muted="${a.muted ? '1' : '0'}" title="${a.muted ? t('device.pl_item.unmute') : t('device.pl_item.mute')}" style="color:${a.muted ? 'var(--danger)' : 'var(--text-muted)'}">
          ${a.muted
            ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
            : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>'
          }
        </button>
        <button class="btn-icon" title="${t('device.pl_item.remove')}" data-remove-assignment="${a.id}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
          </svg>
        </button>
      </div>
    </div>
  `).join('');
}

/*
 * #313 — the web player URL an operator pastes into vMix.
 *
 * ⚠️ WHY IT IS NOT MINTED AUTOMATICALLY. Nearly every display keeps its own credentials and needs
 * none of this. A key created for all of them would be a durable secret sitting on rows that never
 * use one, for no benefit. So the operator asks for it on the screen that needs it.
 */
/*
 * The Terminal tab (one-shot shell, interactive PTY, package install) and "Change server URL" are
 * for a workspace admin, an org admin or platform staff acting-as: the server refuses them to
 * everyone else (server/lib/device-command.js ADMIN_ONLY_COMMANDS), so an editor is not offered a
 * button that only ever answers "forbidden". utils.canWrite('admin') is that rule.
 */
function canUseAdminTools() { return canWrite('admin'); }

/* A view-only member (workspace_viewer) can look but not change. The server enforces it. */
function canEditWorkspace() {
  try { const u = JSON.parse(localStorage.getItem('user') || 'null'); return !(u && u.current_workspace_role === 'workspace_viewer' && !u.acting_as); } catch { return true; }
}

/*
 * 3.0 display-link mirrors: everywhere else this display's link is open right now (or was). Each is
 * a screen of its own — status, where it is, last seen — and Remove disconnects that opening for
 * good (only opening the link afresh there brings it back).
 */
function renderMirrors(device) {
  const el = document.getElementById('mirrorList');
  if (!el) return;
  const list = Array.isArray(device.mirrors) ? device.mirrors : [];
  if (!list.length) {
    el.innerHTML = `<div style="font-size:12px;color:var(--text-muted);max-width:70ch">${esc(t('device.mirrors.none'))}</div>`;
    return;
  }
  const seen = (ts) => (ts ? new Date(ts * 1000).toLocaleString() : t('device.mirrors.never'));
  el.innerHTML = `
    <h3 style="font-size:15px;margin-bottom:4px">${esc(t('device.mirrors.title', { n: list.length }))}</h3>
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;max-width:70ch">${esc(t('device.mirrors.hint'))}</div>
    <div class="mirror-rows" style="display:flex;flex-direction:column;gap:6px">
      ${list.map((m) => { const b = livenessBadge(m); return `
      <div class="mirror-row" data-mirror-id="${esc(m.id)}" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--border);border-radius:8px">
        <a href="#/device/${esc(m.id)}" style="font-weight:600">${esc(m.name)}</a>
        <span class="device-status-badge ${esc(b.state)}">${esc(b.label)}</span>
        <span style="font-size:12px;color:var(--text-muted)">${esc(m.location || '')}</span>
        <span style="font-size:12px;color:var(--text-muted)">${esc(t('device.mirrors.last_seen', { when: seen(m.last_heartbeat) }))}</span>
        ${canEditWorkspace() ? `<button class="btn btn-danger btn-sm" data-remove-mirror="${esc(m.id)}" style="margin-inline-start:auto">${esc(t('device.mirrors.remove'))}</button>` : ''}
      </div>`; }).join('')}
    </div>`;
  el.querySelectorAll('[data-remove-mirror]').forEach((btn) => btn.addEventListener('click', async () => {
    const id = btn.getAttribute('data-remove-mirror');
    const m = list.find((x) => x.id === id);
    if (!(await confirmDialog({ message: t('device.mirrors.confirm_remove', { name: m ? m.name : '' }), danger: true }))) return;
    try {
      await api.deleteDevice(id);
      device.mirrors = list.filter((x) => x.id !== id);
      renderMirrors(device);
      showToast(t('device.mirrors.removed'));
    } catch (err) { showToast(err.message, 'error'); }
  }));
}

function setupEnrolKey(device) {
  const host = document.getElementById('enrolBody');
  if (!host) return;

  const draw = () => {
    renderMirrors(device);
    /*
     * 3.0: a display paired by code (or any display without a link) can be given one here. The
     * key is just another way to identify the same display — its player keeps its own token and is
     * not disturbed — so this is safe to offer on every original. Editors and up.
     *
     * ⚠️ A view-only member is never sent enrol_key (stripSecretsForReadOnly), so an empty key tells
     * them nothing — saying "no link yet" was wrong whenever a link existed. Say it is hidden.
     */
    if (!device.enrol_key) {
      host.innerHTML = canEditWorkspace()
        ? `<button class="btn btn-primary btn-sm" id="enrolCreateBtn">${esc(t('device.enrol.create'))}</button>
           <div style="font-size:12px;color:var(--text-muted);margin-top:6px;max-width:70ch">${esc(t('device.enrol.create_hint'))}</div>`
        : `<div style="font-size:13px;color:var(--text-muted)">${esc(t('device.creds_hidden'))}</div>`;
      host.querySelector('#enrolCreateBtn')?.addEventListener('click', () => mint(false));
      return;
    }
    const url = `${window.location.origin}/player?k=${encodeURIComponent(device.enrol_key)}`;
    host.innerHTML = `
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <input class="input" id="enrolUrl" readonly value="${esc(url)}"
               style="flex:1;min-width:260px;font-family:monospace;font-size:11px">
        <button class="btn btn-secondary btn-sm" id="enrolCopyBtn">${t('device.enrol.copy')}</button>
        ${canEditWorkspace() ? `<button class="btn btn-secondary btn-sm" id="enrolRollBtn">${t('device.enrol.roll')}</button>` : ''}
      </div>
      <div style="font-size:11px;color:#fbbf24;margin-top:6px">${t('device.enrol.warning')}</div>`;

    host.querySelector('#enrolCopyBtn').addEventListener('click', () => {
      const el = host.querySelector('#enrolUrl');
      el.select();
      // execCommand rather than navigator.clipboard: the dashboard is served over plain HTTP on
      // plenty of self-hosted LANs, where the async clipboard API is unavailable.
      try { document.execCommand('copy'); showToast(t('device.enrol.copied')); }
      catch { showToast(t('device.enrol.copy_failed'), 'error'); }
    });
    host.querySelector('#enrolRollBtn')?.addEventListener('click', async () => {
      if (!(await confirmDialog({ message: t('device.enrol.confirm_roll'), danger: true }))) return;
      mint(true);
    });
    /*
     * ⚠️ THERE IS DELIBERATELY NO REVOKE BUTTON HERE, and the API route that can do it is not
     * wired to one. This display exists BECAUSE its player cannot remember credentials: the URL is
     * the only way it ever gets back. Revoking would brick it at its next restart, with the
     * dashboard still showing a perfectly healthy-looking screen. "New URL" is the recovery for a
     * leak — it invalidates the old link without stranding anything — and a display that should
     * genuinely stop existing is removed with Remove, up in the header, which says what it does.
     */
  };

  async function mint(rolled) {
    try {
      const r = await api.createEnrolKey(device.id);
      device.enrol_key = r.enrol_key;
      showToast(rolled ? t('device.enrol.rolled') : t('device.enrol.created'));
      draw();
    } catch (err) { showToast(err.message, 'error'); }
  }

  draw();
}

/*
 * Interactive terminal (system.pty) — xterm.js on a PTY that the player spawns, relayed through
 * server/lib/pty-relay.js. The server never interprets the bytes; this side only turns keystrokes
 * into base64 frames and base64 frames back into bytes for xterm.
 *
 * xterm.js is vendored (frontend/vendor/xterm, MIT) and imported lazily on the first Connect, so the
 * ~340 KB never loads for an operator who does not open a terminal. Loaded as ES modules from 'self',
 * which the dashboard CSP already allows — no inline script, no CDN.
 *
 * ⚠️ One session per tab and per page render. loadDevice() re-renders the whole view (rename, assign
 * a playlist…), which throws the terminal's DOM away; the session is closed on the device rather than
 * left running behind a terminal nobody can see. The server enforces the same on socket loss.
 */
const PTY_CHUNK_BYTES = 32 * 1024;   // raw bytes per frame; base64 grows it to ~43 KiB, under the relay's 64 KiB cap
let xtermModules = null;

async function loadXterm() {
  if (xtermModules) return xtermModules;
  if (!document.getElementById('xtermCss')) {
    const link = document.createElement('link');
    link.id = 'xtermCss'; link.rel = 'stylesheet'; link.href = '/vendor/xterm/xterm.css';
    document.head.appendChild(link);
  }
  const [x, f] = await Promise.all([import('/vendor/xterm/xterm.mjs'), import('/vendor/xterm/addon-fit.mjs')]);
  xtermModules = { Terminal: x.Terminal, FitAddon: f.FitAddon };
  return xtermModules;
}

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function teardownPty(notifyServer) {
  const st = ptyState;
  if (!st) return;
  ptyState = null;
  for (const [ev, fn] of st.listeners) off(ev, fn);
  if (st.resizeObs) { try { st.resizeObs.disconnect(); } catch (e) { /* */ } }
  if (notifyServer && st.sessionId) { try { ptyClose(st.sessionId); } catch (e) { /* */ } }
  if (st.term) { try { st.term.dispose(); } catch (e) { /* */ } }
}

function setupInteractiveTerminal(device) {
  teardownPty(true);   // a re-render must not strand the previous session
  const oneshot = document.getElementById('termOneshot');
  const inter = document.getElementById('termInteractive');
  const btnOne = document.getElementById('termModeOneshot');
  const btnInt = document.getElementById('termModeInteractive');
  const setMode = (interactive) => {
    if (oneshot) oneshot.style.display = interactive ? 'none' : 'block';
    if (inter) inter.style.display = interactive ? 'block' : 'none';
    if (btnOne) btnOne.className = 'btn btn-sm ' + (interactive ? 'btn-secondary' : 'btn-primary');
    if (btnInt) btnInt.className = 'btn btn-sm ' + (interactive ? 'btn-primary' : 'btn-secondary');
    if (interactive && ptyState && ptyState.fit) { try { ptyState.fit.fit(); } catch (e) { /* */ } }
  };
  btnOne?.addEventListener('click', () => setMode(false));
  btnInt?.addEventListener('click', () => setMode(true));

  const host = document.getElementById('ptyHost');
  const status = document.getElementById('ptyStatus');
  const connectBtn = document.getElementById('ptyConnect');
  const disconnectBtn = document.getElementById('ptyDisconnect');
  const setStatus = (text) => { if (status) status.textContent = text || ''; };
  const setConnected = (on) => {
    if (connectBtn) connectBtn.disabled = on;
    if (disconnectBtn) disconnectBtn.disabled = !on;
  };

  connectBtn?.addEventListener('click', async () => {
    if (ptyState || !host) return;
    setConnected(true);
    setStatus(t('device.terminal.pty_connecting'));
    let mods;
    try { mods = await loadXterm(); } catch (e) {
      setConnected(false); setStatus(t('device.terminal.pty_load_failed')); return;
    }
    host.innerHTML = '';
    const term = new mods.Terminal({ cursorBlink: true, fontSize: 13, convertEol: false, scrollback: 5000,
      fontFamily: 'ui-monospace, Menlo, Consolas, monospace', theme: { background: '#0b1020' } });
    const fit = new mods.FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try { fit.fit(); } catch (e) { /* hidden host — the observer refits once it has a size */ }
    const st = { term, fit, sessionId: null, listeners: [], resizeObs: null, deviceId: device.id };
    ptyState = st;
    const listen = (ev, fn) => { on(ev, fn); st.listeners.push([ev, fn]); };

    const ended = (msg) => {
      term.write('\r\n\x1b[33m' + msg + '\x1b[0m\r\n');
      setStatus(msg);
      setConnected(false);
      // Keep the scrollback visible; only the wiring goes.
      for (const [ev, fn] of st.listeners) off(ev, fn);
      st.listeners = [];
      if (st.resizeObs) { try { st.resizeObs.disconnect(); } catch (e) { /* */ } }
      st.sessionId = null;
      if (ptyState === st) ptyState = null;
    };

    listen('pty-opened', (d) => {
      if (!d || d.device_id !== device.id || st.sessionId) return;
      st.sessionId = d.session_id;
      setStatus('');
      term.focus();
    });
    listen('pty-data', (d) => {
      if (!d || d.session_id !== st.sessionId || typeof d.data !== 'string') return;
      try { term.write(b64ToBytes(d.data)); } catch (e) { /* a malformed frame is dropped, not fatal */ }
    });
    listen('pty-exit', (d) => {
      if (!d || d.session_id !== st.sessionId) return;
      ended(t('device.terminal.pty_closed', { reason: d.reason || (d.code != null ? 'exit ' + d.code : 'closed') }));
    });
    listen('pty-error', (d) => {
      if (!d || d.device_id !== device.id || st.sessionId) return;
      ended(t('device.terminal.pty_error', { error: d.error || 'unknown' }));
    });

    const enc = new TextEncoder();
    const send = (bytes) => {
      if (!st.sessionId) return;
      for (let i = 0; i < bytes.length; i += PTY_CHUNK_BYTES) ptyInput(st.sessionId, bytesToB64(bytes.subarray(i, i + PTY_CHUNK_BYTES)));
    };
    term.onData((str) => send(enc.encode(str)));
    // onBinary carries raw bytes as a "binary string" (one char per byte), e.g. some mouse reports.
    term.onBinary((str) => { const b = new Uint8Array(str.length); for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff; send(b); });
    term.onResize(({ cols, rows }) => { if (st.sessionId) ptyResize(st.sessionId, cols, rows); });
    if (typeof ResizeObserver !== 'undefined') {
      st.resizeObs = new ResizeObserver(() => { try { fit.fit(); } catch (e) { /* */ } });
      st.resizeObs.observe(host);
    }
    ptyOpen(device.id, term.cols, term.rows);
  });

  disconnectBtn?.addEventListener('click', () => {
    const st = ptyState;
    if (!st) return;
    if (st.sessionId) ptyClose(st.sessionId);
    // The server answers with dashboard:pty-exit (closed_by_user), which runs ended(); if the socket
    // is gone that never arrives, so tear down locally regardless.
    setTimeout(() => { if (ptyState === st) { teardownPty(false); setConnected(false); setStatus(''); } }, 1500);
  });
}

/*
 * Preview at… tab. Mounted the first time the tab is opened, not on page load: it costs a forecast
 * and a timeline on the server, and most visits to a screen page never look at it.
 */
let forecastCleanup = null;
function setupForecast(device) {
  const tab = document.querySelector('.tab[data-tab="forecast"]');
  const host = document.getElementById('forecastHost');
  if (!tab || !host) return;
  if (forecastCleanup) { forecastCleanup(); forecastCleanup = null; }
  tab.addEventListener('click', () => {
    if (!forecastCleanup && document.contains(host)) forecastCleanup = mountPreviewAtTime(host, device);
  });
  const details = document.getElementById('forecastGroup');
  const sel = document.getElementById('forecastGroupSel');
  details?.addEventListener('toggle', async () => {
    if (!details.open || sel.options.length > 1) return;
    try {
      const groups = await api.getGroups();
      for (const g of (Array.isArray(groups) ? groups : [])) {
        const o = document.createElement('option');
        o.value = g.id;
        o.textContent = g.name;
        sel.appendChild(o);
      }
    } catch { /* the picker simply stays empty */ }
  });
  document.getElementById('forecastGroupGo')?.addEventListener('click', () => {
    if (!sel.value) return;
    // Same moment as the picker above, so "this screen" and "its group" are compared like for like.
    const when = host.querySelector('#patWhen');
    const iso = when && when.dataset.atIso ? when.dataset.atIso : new Date().toISOString();
    renderGroupAt(document.getElementById('forecastGroupOut'), sel.value, iso);
  });
}

function setupTabs() {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });
}

// #104: device preview — reuse the player in device-free preview mode, iframed
// same-origin (dashboard CSP frame-src 'self' allows it). Shows the device's CURRENT
// playlist in the device's OWN layout/orientation (server payload). wall members
// preview full-frame (server forces wall_config:null in v1).
//
// #238: the iframe is the panel's FRAMEBUFFER, not its face. It used to be given the as-displayed
// 9/16 shape directly, so on a portrait device the player rotated content a second time inside a
// box that was already the finished picture and the preview came out sideways — while the panel
// itself was right, which is the worst possible split for someone trying to verify their work.
// The stage is the face; the frame is landscape underneath it and the mount turns it back.
function showDevicePreview(device) {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px';
  overlay.innerHTML = `
    <div style="background:var(--bg-card);border-radius:8px;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--border);max-width:95vw;max-height:92vh">
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 16px;border-bottom:1px solid var(--border);gap:12px">
        <strong style="color:var(--text-primary)">${t('device.preview_btn')} — ${esc(device.name)}</strong>
        <button class="btn btn-secondary btn-sm" id="dpvClose">${t('widget.close')}</button>
      </div>
      <div style="padding:16px;display:flex;align-items:center;justify-content:center;background:#000">
        <div id="dpvStage" style="height:78vh;max-width:92vw;aspect-ratio:${displayAspectRatio(device.orientation)};background:#000">
          <iframe style="border:0;background:#000" src="/player?preview=1&device=${encodeURIComponent(device.id)}&t=${Date.now()}"></iframe>
        </div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  frameDeviceOutput(overlay.querySelector('#dpvStage'), overlay.querySelector('#dpvStage iframe'), device.orientation);
  const close = () => overlay.remove();
  overlay.querySelector('#dpvClose').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  document.addEventListener('keydown', function esc2(ev) {
    if (ev.key === 'Escape') { close(); document.removeEventListener('keydown', esc2); }
  });
}

// #150 re-adopt fallback: browse the workspace's previously-removed device snapshots and
// apply one onto THIS (usually blank, just-re-paired) device. Primary restore is the silent
// fingerprint-match on re-pair; this is for factory-reset / new-hardware / changed-fingerprint.
const ORIENT_LABELS = {
  'landscape': 'device.form.orientation.landscape',
  'portrait': 'device.form.orientation.portrait',
  'landscape-flipped': 'device.form.orientation.landscape_flipped',
  'portrait-flipped': 'device.form.orientation.portrait_flipped',
};
const orientLabel = (o) => t(ORIENT_LABELS[o] || ORIENT_LABELS.landscape);
const fmtTs = (ts) => (ts ? new Date(ts * 1000).toLocaleString() : '—');

// #161: device-owner provisioning helper — QR (scan after factory-reset, tap welcome 6×) + the ADB
// one-liner. Device owner is optional; it unlocks silent updates, reboot, kiosk, time control.

async function showReAdoptModal(device) {
  let snapshots, playlists;
  try {
    [snapshots, playlists] = await Promise.all([
      api.getRemovedDevices(),
      api.getPlaylists().catch(() => []),   // best-effort: only used to label the restored playlist
    ]);
  } catch (err) { showToast(err.message || t('device.readopt.error'), 'error'); return; }

  const plById = new Map((playlists || []).map(p => [p.id, p.name]));
  const playlistLabel = (s) => !s.playlist_id
    ? t('device.readopt.playlist_none')
    : (plById.get(s.playlist_id) || t('device.readopt.playlist_removed'));

  const rowsHtml = (snapshots || []).map((s, i) => {
    const blockedBadge = s.blocked
      ? `<span style="background:var(--danger,#dc2626);color:#fff;padding:1px 7px;border-radius:4px;font-size:11px;margin-inline-start:8px;vertical-align:middle">${t('device.readopt.blocked')}</span>`
      : '';
    // The server names a snapshot by an opaque ref (the fingerprint is a device credential).
    const fpShort = (s.ref || '').slice(0, 8);
    return `
      <div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:8px;display:flex;align-items:center;gap:12px">
        <div style="flex:1;min-width:0">
          <div style="font-weight:600">${esc(s.device_name || t('device.readopt.unnamed'))}${blockedBadge}</div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:3px">
            ${t('device.readopt.summary_orientation')}: ${esc(orientLabel(s.orientation))}
            &nbsp;·&nbsp; ${t('device.readopt.summary_timezone')}: ${esc(s.timezone || 'UTC')}
            &nbsp;·&nbsp; ${t('device.readopt.summary_playlist')}: ${esc(playlistLabel(s))}
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px" title="fp ${esc(fpShort)}…">
            ${t('device.readopt.last_seen')}: ${esc(fmtTs(s.last_seen))} &nbsp;·&nbsp; ${t('device.readopt.removed')}: ${esc(fmtTs(s.removed_at))}
          </div>
        </div>
        <button class="btn btn-primary btn-sm readopt-apply" data-i="${i}">${t('device.readopt.apply')}</button>
      </div>`;
  }).join('');

  const emptyHtml = `<div style="text-align:center;color:var(--text-muted);padding:36px 12px">${t('device.readopt.empty')}</div>`;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.display = 'flex';
  overlay.innerHTML = `
    <div class="modal" style="max-width:600px;width:95vw">
      <div class="modal-header">
        <h3>${t('device.readopt.title')}</h3>
        <button class="btn-icon" id="readoptClose">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <p style="color:var(--text-muted);font-size:13px;margin-top:0">${t('device.readopt.help', { name: esc(device.name || '') })}</p>
        ${(snapshots && snapshots.length) ? rowsHtml : emptyHtml}
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('#readoptClose').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };

  overlay.querySelectorAll('.readopt-apply').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = snapshots[parseInt(btn.dataset.i, 10)];
      let msg = t('device.readopt.confirm', { source: s.device_name || t('device.readopt.unnamed'), target: device.name || '' });
      if (s.blocked) msg += '\n\n⚠ ' + t('device.readopt.confirm_blocked');   // explicit: target will go dark
      if (!(await confirmDialog({ message: msg, danger: !!s.blocked }))) return;
      btn.disabled = true;
      try {
        await api.reAdoptDevice(device.id, s.ref);
        showToast(t('device.readopt.success', { orientation: orientLabel(s.orientation) }), 'success');
        close();
        loadDevice(device.id);   // refresh so restored orientation/name/etc show immediately
      } catch (err) {
        // Server messages: 404 no snapshot, 403 cross-workspace, 400 bad request.
        showToast(err.message || t('device.readopt.error'), 'error');
        btn.disabled = false;
      }
    });
  });
}

function setupActions(device) {
  // #104 Preview button
  // PIN rotate / set. The response says whether the panel took it LIVE: an offline display
  // applies it on its next reconnect, and an operator rotating a leaked PIN needs to know
  // which of those happened rather than assuming access is already revoked.
  async function applyPin(body, confirmMsg) {
    if (confirmMsg && !(await confirmDialog({ message: confirmMsg, danger: true }))) return;
    try {
      const r = await api.setDevicePin(device.id, body);
      device.settings_pin = r.settings_pin;
      const el = document.querySelector('#rotatePinBtn')?.closest('.info-card')?.querySelector('.info-card-value');
      if (el) el.textContent = r.settings_pin;
      showToast(r.delivered ? t('device.pin.updated_live') : t('device.pin.updated_offline'), 'success');
    } catch (e) {
      showToast(e?.message || t('device.pin.failed'), 'error');
    }
  }

  document.getElementById('rotatePinBtn')?.addEventListener('click', () =>
    applyPin({ rotate: true }, t('device.pin.rotate_confirm')));

  document.getElementById('setPinBtn')?.addEventListener('click', async () => {
    const pin = await promptDialog({ label: t('device.pin.set_prompt') });
    if (pin === null) return;
    applyPin({ pin });
  });

  document.getElementById('devicePreviewBtn')?.addEventListener('click', () => showDevicePreview(device));

  // Screenshot button — pass a callback so the server's verdict surfaces as a toast
  // instead of the request silently going nowhere (offline device, or a player type
  // that can't capture at all, e.g. BrightSign).
  document.getElementById('screenshotBtn')?.addEventListener('click', () => {
    // manual: a person pressed the button, which a 'manual' display still answers (lib/device-preview.js).
    requestScreenshot(device.id, (ack) => {
      if (ack?.delivered) showToast(t('device.toast.screenshot_requested'), 'info');
      else if (ack?.reason === 'preview_off') showToast(t('device.preview_mode.toast_off'), 'warning');
      else if (ack?.reason === 'unsupported') showToast(t('device.toast.screenshot_unsupported'), 'warning');
      else if (ack?.reason === 'offline') showToast(t('device.toast.screenshot_offline'), 'warning');
      else showToast(t('device.toast.screenshot_failed'), 'error');
    }, { manual: true });
  });

  // Rename
  document.getElementById('renameBtn')?.addEventListener('click', async () => {
    const name = await promptDialog({ label: t('device.prompt_new_name'), value: device.name });
    if (name && name !== device.name) {
      try {
        await api.updateDevice(device.id, { name });
        document.getElementById('deviceName').textContent = name;
        currentDevice.name = name;
        showToast(t('device.toast.renamed'), 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Populate default content dropdown (async, non-blocking — same .then() pattern as the
  // playlist picker below). setupActions is a SYNCHRONOUS function; awaiting here made the whole
  // file fail to parse ("Unexpected reserved word") AND would have deferred every listener below
  // (save, #150 re-adopt, delete) until this fetch resolved. .then() keeps them registering immediately.
  // ⚠️ getAllContent — see #417. A bare getContent() caps this dropdown at the newest 100 files,
  // so on a real library the standby content you want is simply not in the list.
  api.getAllContent().then(({ items: content }) => {
    const defaultSelect = document.getElementById('deviceDefaultContent');
    if (defaultSelect) {
      content.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.id; opt.textContent = c.filename;
        if (device.default_content_id === c.id) opt.selected = true;
        defaultSelect.appendChild(opt);
      });
    }
  }).catch(() => {});

  // Save settings (notes + orientation + default content)
  // Debug logging toggle: sends a transient set_debug command to the device and
  // reveals the live log panel. State is per-session (resets on device reconnect).
  document.getElementById('debugLogToggle')?.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    const panel = document.getElementById('debugLogPanel');
    if (panel) panel.style.display = enabled ? 'block' : 'none';
    const tools = document.getElementById('debugLogTools');
    if (tools) tools.style.display = enabled ? 'flex' : 'none';
    debugStreamOn = enabled;
    // Unticking and reticking should not resume into a frozen panel the operator forgot about.
    if (!enabled) { debugFrozen = false; debugHeld = []; }
    updateDebugTools();
    sendCommand(device.id, 'set_debug', { enabled });
  });

  document.getElementById('debugFreezeBtn')?.addEventListener('click', () => setDebugFrozen(!debugFrozen));

  document.getElementById('debugClearBtn')?.addEventListener('click', () => {
    const panel = document.getElementById('debugLogPanel');
    if (panel) panel.textContent = '';
    debugHeld = [];
    updateDebugTools();
  });

  document.getElementById('debugCopyBtn')?.addEventListener('click', async () => {
    const panel = document.getElementById('debugLogPanel');
    // Copy what is ON SCREEN. Anything held while frozen is deliberately excluded — the operator
    // is copying the capture they are looking at, and silently appending lines they have not seen
    // would make the paste disagree with the panel.
    const text = panel ? [...panel.children].map((el) => el.textContent).join('\n') : '';
    if (!text) { showToast(t('device.debug.copy_empty'), 'error'); return; }
    const header = `${device.name || device.id} — ${device.platform || ''} ${device.hardware_model || ''} — ${new Date().toISOString()}`.trim();
    const ok = await copyToClipboard(`${header}\n${'-'.repeat(header.length)}\n${text}\n`);
    showToast(ok ? t('device.debug.copied', { n: panel.childElementCount }) : t('device.debug.copy_failed'), ok ? 'success' : 'error');
  });

  if (isEmbeddedDevice(device)) {
    const showNoLogs = () => {
      const panelEl = document.getElementById('embeddedLogsPanel');
      if (panelEl) panelEl.textContent = t('device.embedded.logs_none_hint');
    };
    if (device.diagnostic_logs_latest) {
      refreshEmbeddedLogs(device.id).then((found) => { if (!found) showNoLogs(); });
    } else {
      showNoLogs();
    }

    document.getElementById('requestDiagLogsBtn')?.addEventListener('click', () => {
      sendCommand(device.id, 'upload_logs', {}, (ack) => {
        if (ack && ack.delivered === false && ack.reason && ack.reason !== 'offline') {
          showToast(t('device.embedded.logs_request_failed', { reason: ack.error || ack.reason }), 'error');
        } else {
          showToast(t('device.embedded.logs_requested'));
        }
      });
    });

    document.getElementById('copyDiagLogsBtn')?.addEventListener('click', async () => {
      const panelEl = document.getElementById('embeddedLogsPanel');
      const text = panelEl ? panelEl.textContent : '';
      if (!text) { showToast(t('device.embedded.logs_nothing_to_copy'), 'error'); return; }
      const header = `${device.name || device.id} — ${t('device.embedded.logs_title')} — ${new Date().toISOString()}`.trim();
      const ok = await copyToClipboard(`${header}\n${'-'.repeat(header.length)}\n${text}\n`);
      showToast(ok ? t('device.embedded.logs_copied') : t('device.embedded.logs_copy_failed'), ok ? 'success' : 'error');
    });
  }

  wireLocationSearch();

  const orientSelect = document.getElementById('deviceOrientation');
  if (orientSelect && !orientSelect.dataset.wired) {
    orientSelect.dataset.wired = '1';
    orientSelect.addEventListener('change', () => { orientSelect.dataset.changed = '1'; });
  }

  document.getElementById('saveSettingsTopBtn')?.addEventListener('click', () => {
    document.getElementById('saveNotesBtn')?.click();
  });
  // Say what 'off' costs while it is being chosen, not after the save.
  document.getElementById('previewModeSelect')?.addEventListener('change', (e) => {
    const warn = document.getElementById('previewModeOffWarning');
    if (warn) warn.hidden = e.target.value !== 'off';
  });

  document.getElementById('saveNotesBtn')?.addEventListener('click', async () => {
    try {
  // #325: "Use the default" clears the override. A colour input cannot be empty, so the intent is
  // recorded on the element and read at save time.
  const bgReset = document.getElementById('devBackgroundReset');
  const bgInput = document.getElementById('devBackground');
  if (bgReset && bgInput && !bgReset.dataset.wired) {
    bgReset.dataset.wired = '1';
    bgReset.addEventListener('click', () => {
      bgInput.value = '#000000';
      bgInput.dataset.cleared = '1';
    });
    bgInput.addEventListener('input', () => { bgInput.dataset.cleared = ''; });
  }

      const loc = document.getElementById('deviceLocSearch');
      const locBody = loc && loc.dataset.changed === '1'
        ? (loc.dataset.lat ? { latitude: Number(loc.dataset.lat), longitude: Number(loc.dataset.lon), location_label: loc.value.trim() || null }
          : { latitude: null, longitude: null, location_label: null })
        : {};

      let epdProfileUpdate = undefined;
      const ditherEl = document.getElementById('epdDither');
      const colorModeEl = document.getElementById('epdColorMode');
      const refreshModeEl = document.getElementById('epdRefreshMode');
      const orientationEl = document.getElementById('deviceOrientation');
      const orientationChanged = orientationEl && orientationEl.dataset.changed === '1';
      if (ditherEl || colorModeEl || refreshModeEl || (isEmbeddedDevice(device) && orientationEl)) {
        let existingProfileObj = {};
        try {
          if (typeof device.screen_profile === 'string') {
            if (device.screen_profile.startsWith('{')) {
              existingProfileObj = JSON.parse(device.screen_profile);
            } else if (device.screen_profile) {
              existingProfileObj = { preset: device.screen_profile };
            }
          } else if (typeof device.screen_profile === 'object' && device.screen_profile) {
            existingProfileObj = { ...device.screen_profile };
          }
        } catch (_) {}
        const isParamPreset = existingProfileObj.preset === 'seeed-xiao-led';
        if (isParamPreset && (!existingProfileObj.width || !existingProfileObj.height) && device.screen_width && device.screen_height) {
          const w = parseInt(device.screen_width);
          const h = parseInt(device.screen_height);
          if (w > 0 && h > 0) {   // the preset's own default size included: writing it is harmless
            existingProfileObj.width = w;
            existingProfileObj.height = h;
          }
        }
        const shouldWriteOrientation = orientationChanged || Boolean(existingProfileObj.orientation);
        // ⚠️ No colorDepth/refreshMode/dither defaults here: this runs for EVERY embedded screen
        // (anything with an orientation field), and a default would override the preset's own value
        // whenever the stored profile does not name it, e.g. turn a generic RGB565 TFT into a 1-bit
        // panel on an unrelated Save. Only what is stored and what the page shows is written.
        epdProfileUpdate = {
          preset: 'seeed-reterminal-sticky',
          ...existingProfileObj,
          ...(colorModeEl ? { colorDepth: colorModeEl.value } : {}),
          ...(ditherEl ? { dither: ditherEl.value || 'floyd-steinberg' } : {}),
          ...(refreshModeEl ? { refreshMode: refreshModeEl.value || 'smart_partial' } : {}),
          ...(orientationEl && shouldWriteOrientation ? { orientation: orientationEl.value } : {}),
        };
      }

      const saved = await api.updateDevice(device.id, {
        ...locBody,
        tags: document.getElementById('deviceTags')?.value ?? undefined,
        // '' clears the override, so the screen's own reported zone is used again (server stores 'UTC').
        // Sent only when changed: a stored zone the server now refuses must not fail every Save.
        ...(() => {
          const el = document.getElementById('deviceTimezone');
          return el && el.value !== scheduleOverride(device) ? { timezone: el.value } : {};
        })(),
        notes: document.getElementById('deviceNotes').value,
        orientation: isEmbeddedDevice(device)
          ? (orientationChanged ? orientationEl?.value : undefined)
          : document.getElementById('deviceOrientation')?.value,
        // #325: the reset button clears the field, which sends '' and the API stores NULL, putting
        // the screen back on the player's own default rather than pinning it to black.
        background_color: (document.getElementById('devBackground')?.dataset.cleared === '1')
          ? '' : (document.getElementById('devBackground')?.value || ''),
        default_content_id: document.getElementById('deviceDefaultContent').value || null,
        // OTA toggles and the reboot time are not rendered for an embedded panel. Send each one only
        // when its control is on the page, so a save never writes a value the operator could not see.
        ...(document.getElementById('otaToggle')
          ? { ota_enabled: document.getElementById('otaToggle').checked ? 1 : 0 } : {}),
        ...(document.getElementById('otaBetaToggle')
          ? { ota_beta: document.getElementById('otaBetaToggle').checked ? 1 : 0 } : {}),
        ...(document.getElementById('rebootSchedule')
          ? { reboot_schedule: document.getElementById('rebootSchedule').value || null } : {}),
        // OS update policy: only when its controls rendered (a player that can update its OS).
        ...(document.getElementById('osUpdatePolicy')
          ? { os_update_policy: document.getElementById('osUpdatePolicy').value || null,
              os_update_time: document.getElementById('osUpdateTime').value || null } : {}),
        // Only present when the live-video toggle rendered (server master on); otherwise omitted so
        // a save never flips a flag the operator could not see.
        ...(document.getElementById('liveVideoToggle')
          ? { live_video_enabled: document.getElementById('liveVideoToggle').checked ? 1 : 0 } : {}),
        // #724: "mains powered, ignore battery" override. Only sent when its control rendered.
        ...(document.getElementById('ignoreBatteryToggle')
          ? { ignore_battery: document.getElementById('ignoreBatteryToggle').checked ? 1 : 0 } : {}),
        // Android native video plane. Only sent when its control rendered (Android players).
        ...(document.getElementById('nativeVideoToggle')
          ? { native_video: document.getElementById('nativeVideoToggle').checked ? 1 : 0 } : {}),
        // #1174: H.264 copies of AV1/VP9/HEVC videos. Only sent when its control rendered.
        ...(document.getElementById('h264CopiesToggle')
          ? { h264_copies: document.getElementById('h264CopiesToggle').checked ? 1 : 0 } : {}),
        // #1281: WebView2 for web content (native Windows player). Only sent when its control rendered.
        ...(document.getElementById('webview2Toggle')
          ? { webview2: document.getElementById('webview2Toggle').checked ? 1 : 0 } : {}),
        // Preview mode. Only sent when its control rendered (a player that can take screenshots).
        ...(document.getElementById('previewModeSelect')
          ? { preview_mode: document.getElementById('previewModeSelect').value } : {}),
        // Remote and Terminal switches. Each only sent when its control rendered (the terminal one
        // only for workspace admins, whom the server requires for it).
        ...(document.getElementById('remoteEnabledToggle')
          ? { remote_enabled: document.getElementById('remoteEnabledToggle').checked ? 1 : 0 } : {}),
        ...(document.getElementById('terminalEnabledToggle')
          ? { terminal_enabled: document.getElementById('terminalEnabledToggle').checked ? 1 : 0 } : {}),
        // Preload the next item. Only sent when its control rendered; "" (Standard) is sent as null.
        ...(document.getElementById('preloadModeSelect')
          ? { preload_mode: document.getElementById('preloadModeSelect').value || null } : {}),
        ...(epdProfileUpdate !== undefined ? { screen_profile: epdProfileUpdate } : {}),
      });
      if (saved && saved.screen_profile !== undefined) {
        device.screen_profile = saved.screen_profile;
      }
      // A redraw of this card reads the stored stage, not the one the select showed before Save.
      if (saved && saved.preload_mode !== undefined) device.preload_mode = saved.preload_mode;
      // A Remote or Terminal switch shows or hides a whole tab: draw the page again, on this tab.
      const remoteChanged = saved && saved.remote_enabled !== undefined && Number(saved.remote_enabled) !== (device.remote_enabled === 0 ? 0 : 1);
      const terminalChanged = saved && saved.terminal_enabled !== undefined && Number(saved.terminal_enabled) !== (device.terminal_enabled === 0 ? 0 : 1);
      if (remoteChanged || terminalChanged) {
        showToast(t('device.toast.settings_saved'), 'success');
        loadDevice(device.id, 'info');
        return;
      }
      // A new preview mode takes effect on this page now: polling and live video start or stop. The
      // page is drawn again because the effective mode (a mirror follows its original) is the server's.
      if (saved && saved.preview_mode && saved.preview_mode !== normPreviewMode(device.preview_mode)) {
        showToast(t('device.toast.settings_saved'), 'success');
        loadDevice(device.id, 'info');
        return;
      }
      // The next Save compares against what is stored now. The server stores the canonical spelling,
      // so the select is put on that value (Etc/UTC for an explicit UTC, '' for unset).
      if (saved && typeof saved.timezone === 'string' && saved.timezone !== device.timezone) {
        device.timezone = saved.timezone;
        const el = document.getElementById('deviceTimezone');
        if (el) el.innerHTML = scheduleTimezoneOptions(device);
      }
      if (orientationEl) delete orientationEl.dataset.changed;
      showToast(t('device.toast.settings_saved'), 'success');
      // A tag change can move the screen into or out of dynamic groups; say which.
      for (const c of (saved && saved.groups_changed) || []) {
        showToast(t(c.op === 'add' ? 'device.toast.joined_group' : 'device.toast.left_group', { name: c.name }), 'info');
      }
      if (saved && Array.isArray(saved.tags)) {
        const el = document.getElementById('deviceTags');
        if (el) el.value = saved.tags.join(', ');   // show what was stored (normalised), not what was typed
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // #150 re-adopt: apply a previously-removed device's saved settings onto THIS device (the
  // fallback for when the fingerprint changed and automatic restore couldn't fire).
  document.getElementById('reAdoptBtn')?.addEventListener('click', () => showReAdoptModal(device));

  // #632: the Now Playing notice opens the Playlist tab, where Publish and Discard live.
  document.getElementById('deviceDraftReviewBtn')?.addEventListener('click', () => {
    document.querySelector('.tab[data-tab="playlist"]')?.click();
    document.getElementById('deviceDraftBanner')?.scrollIntoView({ block: 'center' });
  });

  // Publish / Discard from device detail
  const devicePublishBtn = document.getElementById('devicePublishBtn');
  if (devicePublishBtn && device.playlist_id) {
    devicePublishBtn.addEventListener('click', async () => {
      try {
        devicePublishBtn.disabled = true;
        devicePublishBtn.textContent = t('device.draft.publishing');
        // QA pass 3 (journey-6): the same path as Publish on the playlist page: the accessibility
        // check first, and a workspace that requires review gets a submission, not a 403.
        const outcome = await publishOrSubmit(device.playlist_id);
        showToast(outcome === 'review' ? t('device.simple.needs_review') : t('device.toast.published'), outcome === 'review' ? 'info' : 'success');
        loadDevice(device.id, 'playlist');
      } catch (err) {
        devicePublishBtn.disabled = false;
        devicePublishBtn.textContent = t('device.draft.publish');
        // "Go back and fix" in the accessibility check: nothing went out, and the dialog said so.
        if (err && err.code === 'a11y_cancelled') return;
        showToast(err.message, 'error');
      }
    });
  }
  const deviceDiscardBtn = document.getElementById('deviceDiscardDraftBtn');
  if (deviceDiscardBtn && device.playlist_id) {
    deviceDiscardBtn.addEventListener('click', async () => {
      if (!(await confirmDialog({ message: t('device.confirm_discard_draft'), danger: true }))) return;
      try {
        await api.discardPlaylistDraft(device.playlist_id);
        showToast(t('device.toast.draft_discarded'));
        loadDevice(device.id, 'playlist');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  // Populate playlist picker
  const playlistPicker = document.getElementById('playlistPicker');
  if (playlistPicker) {
    api.getPlaylists().then(playlists => {
      playlists.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.is_auto_generated
          ? tn('device.playlist_picker.with_auto', p.item_count || 0, { name: p.name })
          : tn('device.playlist_picker.with_count', p.item_count || 0, { name: p.name });
        if (p.id === device.playlist_id) opt.selected = true;
        playlistPicker.appendChild(opt);
      });
      // If device has no playlist, keep "No playlist" selected
      if (!device.playlist_id) playlistPicker.value = '';
    }).catch(() => {});

    playlistPicker.addEventListener('change', async () => {
      const newPlaylistId = playlistPicker.value;
      try {
        // Empty value is the "No playlist" option. It used to be discarded right here, so the
        // option was offered, selecting it did nothing, and nothing said so (#234).
        if (newPlaylistId) {
          await api.assignPlaylistToDevice(newPlaylistId, device.id);
        } else {
          await api.clearDevicePlaylist(device.id);
        }
        device.playlist_id = newPlaylistId || null;
        showToast(t('device.toast.playlist_changed'));
        /*
         * ⚠️ RE-RENDER THE PAGE, NOT JUST THE ITEM LIST.
         *
         * This used to patch #playlistContainer by hand, which repaints the items and nothing
         * else — and the "Unpublished changes" banner is rendered from device.playlist_status,
         * which only the page render reads. So assigning a playlist that had never been published
         * left the screen dark with the one banner that explains why NOT IN THE DOM AT ALL. It
         * appeared on the next full load, which is also when the getting-started checklist
         * vanishes, so it read as "the warning only shows up once the steps go away".
         *
         * loadDevice re-reads the device (playlist_status, playlist_has_published included) and
         * restores the Playlist tab — the same thing the discard handler above does, for the same
         * reason.
         */
        loadDevice(device.id, 'playlist');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  // Revert an override: clear it and let the group or wall take over again. The server's DELETE
  // clears playlist_source too, so this is "stop being special", not "go blank".
  document.getElementById('revertPlaylistBtn')?.addEventListener('click', async () => {
    try {
      await api.clearDevicePlaylist(device.id);
      showToast(t('device.toast.playlist_reverted'));
      loadDevice(device.id, 'playlist');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Copy playlist to another device
  document.getElementById('copyPlaylistBtn')?.addEventListener('click', async () => {
    try {
      const devices = await api.getDevices();
      const others = devices.filter(d => d.id !== device.id);
      if (!others.length) { showToast(t('device.copy.no_other_devices'), 'info'); return; }

      const targetId = await promptDialog({ label: t('device.copy.prompt', { list: others.map((d, i) => `${i + 1}. ${d.name}`).join('\n') }) });
      if (!targetId) return;
      const target = others[parseInt(targetId) - 1];
      if (!target) { showToast(t('device.copy.invalid_selection'), 'error'); return; }

      const token = localStorage.getItem('token');
      const res = await fetch(`/api/assignments/device/${device.id}/copy-to/${target.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ replace: false })
      });
      const data = await res.json();
      if (res.ok) showToast(tn('device.copy.toast', data.copied || 0, { device: target.name }), 'success');
      else showToast(data.error, 'error');
    } catch (err) { showToast(err.message, 'error'); }
  });

  // #146 Item D: operator block/unblock — takes effect on the device's next register,
  // no restart. Server enforces even a device_id-less reconnect via the identity chain.
  document.getElementById('deviceOwnerBtn')?.addEventListener('click', () => showDeviceOwnerQRModal());

  // #161 Tier-2 controls (rendered only for device-owner panels).
  const t2 = async (type, confirmMsg) => {
    if (confirmMsg && !(await confirmDialog({ message: confirmMsg, danger: true }))) return;
    sendCommand(device.id, type, {});
    showToast(t('device.tier2.sent'), 'success');
  };
  document.getElementById('t2Reboot')?.addEventListener('click', () => t2('reboot', t('device.tier2.reboot_confirm')));
  document.getElementById('t2Lock')?.addEventListener('click', () => t2('lock_now'));
  document.getElementById('t2KioskOn')?.addEventListener('click', () => t2('kiosk_lock'));
  document.getElementById('t2KioskOff')?.addEventListener('click', () => t2('kiosk_unlock'));
  document.getElementById('t2PowerMenu')?.addEventListener('click', () => t2('power_menu'));

  // #160 Track-A system control — send on release ('change', not 'input') so we don't spam the panel.
  const bindLevel = (id, cmd) => {
    const el = document.getElementById(id);
    el?.addEventListener('change', () => sendCommand(device.id, cmd, { level: parseInt(el.value, 10) / 100 }));
  };
  bindLevel('sysVolume', 'set_volume');
  bindLevel('sysWinBrightness', 'set_brightness');
  bindLevel('sysBrightness', 'set_system_brightness');
  document.getElementById('sysTimeout')?.addEventListener('change', (e) =>
    sendCommand(device.id, 'set_screen_timeout', { ms: parseInt(e.target.value, 10) }));

  wirePowerSchedule(device);
  // #720: the screen's managed Wi-Fi list (only rendered when the player declares net.wifi).
  const wifiHost = document.getElementById('wifiHost');
  if (wifiDispose) { wifiDispose(); wifiDispose = null; }   // a reload of the page re-runs this
  if (wifiHost) wifiDispose = mountWifiNetworks(wifiHost, device);
  // LED screens: brightness, power limit, wiring (components/led-settings.js).
  const ledHost = document.getElementById('ledHost');
  if (ledDispose) { ledDispose(); ledDispose = null; }
  if (ledHost) ledDispose = mountLedSettings(ledHost, device);

  const blockBtn = document.getElementById('blockDeviceBtn');
  blockBtn?.addEventListener('click', async () => {
    blockBtn.disabled = true;
    try {
      if (device.blocked) { await api.unblockDevice(device.id); device.blocked = 0; showToast(t('device.block.unblocked'), 'success'); }
      else { await api.blockDevice(device.id); device.blocked = 1; showToast(t('device.block.blocked'), 'success'); }
      blockBtn.textContent = device.blocked ? t('device.block.unblock') : t('device.block.block');
    } catch (err) { showToast(err.message, 'error'); }
    finally { blockBtn.disabled = false; }
  });

  // #980 copy or swap configuration with another screen (components/device-config-copy-dialog.js).
  // Either way this screen's settings may have changed, so the page draws itself again.
  document.getElementById('configCopyBtn')?.addEventListener('click', () => openConfigCopyDialog(device, {
    onDone: () => { if (window.location.hash.startsWith(`#/device/${device.id}`)) loadDevice(device.id); },
  }));

  // Move to another workspace of the organization (components/device-move-dialog.js). Once moved
  // the screen is no longer in this workspace, so the page goes back to the dashboard.
  document.getElementById('moveDeviceBtn')?.addEventListener('click', () => openDeviceMoveDialog([device.id], {
    currentWorkspaceId: device.workspace_id,
    onMoved: () => { window.location.hash = '/'; },
  }));

  // Delete (double-click to confirm)
  const deleteBtn = document.getElementById('deleteDeviceBtn');
  let deleteConfirming = false;
  let deleteTimeout = null;
  deleteBtn?.addEventListener('click', async () => {
    if (deleteConfirming) {
      try {
        deleteBtn.textContent = t('device.toast.removing');
        deleteBtn.disabled = true;
        await api.deleteDevice(device.id);
        showToast(t('device.toast.removed'), 'success');
        window.location.hash = '/';
      } catch (err) {
        showToast(err.message, 'error');
        deleteBtn.textContent = t('device.remove');
        deleteBtn.disabled = false;
        deleteConfirming = false;
      }
      return;
    }
    deleteConfirming = true;
    deleteBtn.textContent = t('device.click_to_confirm');
    deleteBtn.style.background = 'var(--danger)';
    deleteBtn.style.color = 'white';
    clearTimeout(deleteTimeout);
    deleteTimeout = setTimeout(() => {
      deleteConfirming = false;
      deleteBtn.textContent = t('device.remove');
      deleteBtn.style.background = '';
      deleteBtn.style.color = '';
    }, 3000);
  });

  // Send a command and surface the ack as a toast.
  // - delivered: device received it (green/success)
  // - queued: device is offline, will deliver on reconnect (amber/warning)
  // - unsupported: the player cannot do this at all (red/error, names the capability)
  // - no_ack / fallback: server didn't respond or queue unavailable (red/error)
  function sendWithFeedback(type, cmdLabel, successKey) {
    sendCommand(device.id, type, {}, (ack) => {
      if (ack?.delivered) showToast(t(successKey), 'success');
      // Reachable from a stale tab rendered before the panel declared its capabilities: the
      // button was there when the page loaded and is gone on reload. Say why rather than
      // showing the generic "undeliverable", which reads as a network problem.
      else if (ack?.reason === 'unsupported') showToast(t('device.toast.command_unsupported', { cmd: cmdLabel, cap: ack.capability || '' }), 'error');
      else if (ack?.queued) showToast(t('device.toast.command_queued', { cmd: cmdLabel }), 'warning');
      else if (ack?.reason === 'no_ack') showToast(t('device.toast.command_no_ack', { cmd: cmdLabel }), 'error');
      else showToast(t('device.toast.command_undeliverable', { cmd: cmdLabel }), 'error');
    });
  }

  // Reboot (double-click to confirm)
  const rebootBtn = document.getElementById('rebootBtn');
  let rebootConfirming = false;
  let rebootTimeout = null;
  rebootBtn?.addEventListener('click', () => {
    if (rebootConfirming) {
      sendWithFeedback('reboot', t('device.ctl.reboot_device'), 'device.toast.reboot_sent');
      rebootConfirming = false;
      rebootBtn.textContent = t('device.ctl.reboot_device');
      return;
    }
    rebootConfirming = true;
    rebootBtn.textContent = t('device.click_to_confirm');
    clearTimeout(rebootTimeout);
    rebootTimeout = setTimeout(() => {
      rebootConfirming = false;
      rebootBtn.textContent = t('device.ctl.reboot_device');
    }, 3000);
  });

  // Shutdown (double-click to confirm)
  const shutdownBtn = document.getElementById('shutdownBtn');
  let shutdownConfirming = false;
  let shutdownTimeout = null;
  shutdownBtn?.addEventListener('click', () => {
    if (shutdownConfirming) {
      sendWithFeedback('shutdown', t('device.ctl.shutdown'), 'device.toast.shutdown_sent');
      shutdownConfirming = false;
      shutdownBtn.textContent = t('device.ctl.shutdown');
      return;
    }
    shutdownConfirming = true;
    shutdownBtn.textContent = t('device.click_to_confirm');
    shutdownBtn.style.background = 'var(--danger)';
    shutdownBtn.style.color = 'white';
    clearTimeout(shutdownTimeout);
    shutdownTimeout = setTimeout(() => {
      shutdownConfirming = false;
      shutdownBtn.textContent = t('device.ctl.shutdown');
      shutdownBtn.style.background = '';
      shutdownBtn.style.color = '';
    }, 3000);
  });

  // #312 follow-up: point this device at a new server URL. The panel VERIFIES the address before
  // committing and rolls back if unreachable, but a typo still costs a round-trip and (on a healthy
  // switch) a reconnect, so confirm the exact old -> new here first.
  document.getElementById('setServerUrlBtn')?.addEventListener('click', async () => {
    const suggested = window.location.origin;
    const url = ((await promptDialog({ label: t('device.ctl.set_server_url_prompt'), value: suggested })) || '').trim().replace(/\/+$/, '');
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) { showToast(t('device.ctl.set_server_url_bad'), 'error'); return; }
    if (!(await confirmDialog({ message: t('device.ctl.set_server_url_confirm', { url }) }))) return;
    sendCommand(device.id, 'set_server_url', { url }, (ack) => {
      if (ack?.delivered) showToast(t('device.ctl.set_server_url_dispatched', { url }), 'success');
      else if (ack?.reason === 'unsupported') showToast(t('device.toast.command_unsupported', { cmd: t('device.ctl.set_server_url'), cap: ack.capability || '' }), 'error');
      else if (ack?.reason === 'invalid') showToast(ack.error || t('device.ctl.set_server_url_bad'), 'error');
      else if (ack?.reason === 'forbidden') showToast(ack.error || t('device.toast.command_undeliverable', { cmd: t('device.ctl.set_server_url') }), 'error');
      else if (ack?.queued) showToast(t('device.toast.command_queued', { cmd: t('device.ctl.set_server_url') }), 'warning');
      else showToast(t('device.toast.command_undeliverable', { cmd: t('device.ctl.set_server_url') }), 'error');
    });
  });

  // Screen Off
  document.getElementById('screenOffBtn')?.addEventListener('click', () => {
    sendWithFeedback('screen_off', t('device.ctl.screen_off'), 'device.toast.screen_off_sent');
  });

  // Screen On
  document.getElementById('screenOnBtn')?.addEventListener('click', () => {
    sendWithFeedback('screen_on', t('device.ctl.screen_on'), 'device.toast.screen_on_sent');
  });

  // Launch Player
  document.getElementById('launchAppBtn')?.addEventListener('click', () => {
    sendWithFeedback('launch', t('device.ctl.launch_player'), 'device.toast.launch_sent');
  });

  // Reload player (#632): reload the player on the screen, which re-fetches its playlist.
  document.getElementById('reloadPlayerBtn')?.addEventListener('click', () => {
    sendWithFeedback('refresh', t('device.ctl.reload_player'), 'device.toast.reload_sent');
  });

  // Identify (#964): the screen shows its name and a QR to this page for a few seconds.
  document.getElementById('identifyBtn')?.addEventListener('click', () => {
    sendWithFeedback('identify', t('device.ctl.identify'), 'device.toast.identify_sent');
  });

  // Force Update
  document.getElementById('forceUpdateBtn')?.addEventListener('click', () => {
    if (isEmbeddedDevice(device)) { sendFirmwareUpdate(); return; }
    sendWithFeedback('update', t('device.ctl.force_update'), 'device.toast.update_triggered');
  });

  /*
   * An embedded panel has no socket: `update` is QUEUED and offered on its next poll, so "update
   * check triggered" (or "device offline") would both be false. Say what will happen, and say when
   * the panel has not reported its board, because then the firmware is chosen from its screen
   * profile alone. A panel with no firmware here is refused with the reason (lib/embedded-firmware.js).
   */
  function sendFirmwareUpdate() {
    sendCommand(device.id, 'update', {}, (ack) => {
      const fw = ack && ack.firmware;
      if (ack?.queued && fw) {
        if (fw.board_verified) showToast(t('device.toast.fw_queued', { version: fw.version }), 'success');
        else showToast(t('device.toast.fw_queued_unverified', { version: fw.version, preset: fw.preset }), 'warning');
      } else if (ack?.reason === 'rejected') {
        showToast(ack.code === 'EMBEDDED_BOARD_MISMATCH' ? t('device.toast.fw_board_mismatch') : t('device.toast.fw_no_firmware'), 'error');
      } else if (ack?.reason === 'corporate') {
        showToast(ack.error || t('device.toast.command_undeliverable', { cmd: t('device.ctl.update_firmware') }), 'error');
      } else if (ack?.reason === 'unsupported') {
        showToast(t('device.toast.command_unsupported', { cmd: t('device.ctl.update_firmware'), cap: ack.capability || '' }), 'error');
      } else if (ack?.reason === 'no_ack') {
        showToast(t('device.toast.command_no_ack', { cmd: t('device.ctl.update_firmware') }), 'error');
      } else {
        showToast(t('device.toast.command_undeliverable', { cmd: t('device.ctl.update_firmware') }), 'error');
      }
    });
  }

  // Drops every staged APK on the panel so the next check downloads afresh. The escape hatch for a
  // player holding a bad download — a cached file that cannot install but is reused every attempt.
  wireHealthCard(device);
  fillApkBehind(device);   // #1165

  document.getElementById('clearUpdateCacheBtn')?.addEventListener('click', () => {
    sendWithFeedback('clear_update_cache', t('device.ctl.clear_update_cache'), 'device.toast.update_cache_cleared');
  });

  // Media storage location. Choosing "USB drive or SD card" on a screen with none mounted is
  // allowed (the panel keeps the choice and moves the media when one is plugged in), but say so.
  document.getElementById('mediaStorageApply')?.addEventListener('click', () => {
    const location = document.getElementById('mediaStorageSel')?.value === 'external' ? 'external' : 'internal';
    const label = t('device.ctl.media_storage');
    sendCommand(device.id, 'set_media_storage', { location }, (ack) => {
      if (ack?.delivered) {
        const noDrive = location === 'external' && Number((device.telemetry?.[0] || {}).media_external) !== 1;
        showToast(t(noDrive ? 'device.toast.media_storage_no_drive' : 'device.toast.media_storage_set'), noDrive ? 'warning' : 'success');
      } else if (ack?.reason === 'unsupported') showToast(t('device.toast.command_unsupported', { cmd: label, cap: ack.capability || '' }), 'error');
      else if (ack?.queued) showToast(t('device.toast.command_queued', { cmd: label }), 'warning');
      else if (ack?.reason === 'no_ack') showToast(t('device.toast.command_no_ack', { cmd: label }), 'error');
      else showToast(t('device.toast.command_undeliverable', { cmd: label }), 'error');
    });
  });

  document.getElementById('presenceApply')?.addEventListener('click', () => {
    const pin = Number(document.getElementById('presencePin').value), minutes = Number(document.getElementById('presenceMin').value), label = t('presence.title');
    if (pin && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 240)) { showToast(t('presence.bad_minutes'), 'error'); return; }
    const sensor = pin ? { pin, minutes, active_low: document.getElementById('presenceLow').checked } : null;
    sendCommand(device.id, 'set_presence_sensor', { sensor }, (ack) => {
      if (ack?.delivered) showToast(t('presence.saved'), 'success');
      else if (ack?.reason === 'unsupported') showToast(t('device.toast.command_unsupported', { cmd: label, cap: ack.capability || '' }), 'error');
      else if (ack?.queued) showToast(t('device.toast.command_queued', { cmd: label }), 'warning');
      else if (ack?.reason === 'no_ack') showToast(t('device.toast.command_no_ack', { cmd: label }), 'error');
      else showToast(t('device.toast.command_undeliverable', { cmd: label }), 'error');
    });
  });

  // #109: PiP overlay tester — pushes/clears an overlay via the public API (POST /api/pip).
  document.getElementById('sendPipBtn')?.addEventListener('click', async () => {
    const uri = (document.getElementById('pipUri')?.value || '').trim();
    if (!uri) { showToast(t('device.pip.uri_required'), 'error'); return; }
    try {
      const res = await api.sendPip(device.id, {
        type: document.getElementById('pipType').value,
        uri,
        position: document.getElementById('pipPosition').value,
        duration: Number(document.getElementById('pipDuration').value) || 0,
      });
      showToast(t('device.pip.sent', { sent: res.sent, offline: res.offline }), res.sent ? 'success' : 'warning');
    } catch (err) { showToast(err.message, 'error'); }
  });
  document.getElementById('clearPipBtn')?.addEventListener('click', async () => {
    try { await api.clearPip(device.id); showToast(t('device.pip.cleared'), 'success'); }
    catch (err) { showToast(err.message, 'error'); }
  });

  // Trigger listener settings. `delivered` distinguishes "the panel has this now" from "it will
  // pick it up when it reconnects" — the operator is told which, rather than left to assume.
  document.getElementById('saveTrigCfgBtn')?.addEventListener('click', async () => {
    const num = (id) => {
      const v = (document.getElementById(id)?.value || '').trim();
      return v === '' ? null : Number(v);
    };
    const str = (id) => {
      const v = (document.getElementById(id)?.value || '').trim();
      return v === '' ? null : v;
    };
    try {
      const res = await api.setTriggerConfig(device.id, {
        accept_http: !!document.getElementById('trigHttp')?.checked,
        accept_udp: !!document.getElementById('trigUdp')?.checked,
        http_port: num('trigHttpPort'),
        udp_port: num('trigUdpPort'),
        multicast_group: str('trigGroup'),
        clear_all_token: str('trigClearAll'),
      });
      showToast(res.delivered ? t('device.trigcfg.saved_live') : t('device.trigcfg.saved_queued'),
        res.delivered ? 'success' : 'warning');
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Whether the screen has a secret yet: the first Generate has nothing to invalidate.
  let trigSecretSet = !!device.trigger_secret;
  const trigSecretBtn = document.getElementById('rotateTrigSecretBtn');
  trigSecretBtn?.addEventListener('click', async () => {
    // ⚠️ Rotating invalidates whatever the integrator already typed into their control system, and
    // there is no way to un-rotate. Confirm rather than treating it as an ordinary button.
    if (trigSecretSet && !(await confirmDialog({ message: t('device.trigcfg.rotate_confirm'), danger: true }))) return;
    try {
      const res = await api.setTriggerSecret(device.id, { rotate: true });
      if (res.secret) {
        const el = document.getElementById('trigSecretVal');
        if (el) el.textContent = res.secret;
        trigSecretSet = true;
        trigSecretBtn.textContent = t('device.trigcfg.rotate');
      }
      showToast(res.delivered ? t('device.trigcfg.saved_live') : t('device.trigcfg.saved_queued'),
        res.delivered ? 'success' : 'warning');
    } catch (err) { showToast(err.message, 'error'); }
  });
}

function setupRemote(device) {
  const startBtn = document.getElementById('startRemoteBtn');
  const stopBtn = document.getElementById('stopRemoteBtn');
  const overlay = document.getElementById('remoteOverlay');
  const canvas = document.getElementById('remoteCanvas');

  startBtn?.addEventListener('click', () => {
    console.log('Start Remote clicked for device:', device.id);
    startBtn.disabled = true;
    startRemote(device.id, (ack) => {
      startBtn.disabled = false;
      // Say what happened, like every other action on this page. An offline screen used to get
      // "Remote session started" and a set of key buttons that went nowhere.
      if (ack && !ack.delivered && ack.reason === 'offline') { showToast(t('device.toast.remote_offline'), 'warning'); return; }
      if (ack && !ack.delivered && ack.reason === 'unsupported') { showToast(t('device.toast.remote_unsupported'), 'warning'); return; }
      if (ack && !ack.delivered && ack.reason === 'forbidden') { showToast(t('device.toast.remote_forbidden'), 'warning'); return; }
      if (ack && !ack.delivered && ack.reason === 'remote_disabled') { showToast(t('device.toast.remote_disabled'), 'warning'); return; }
      if (ack && !ack.delivered && ack.reason === 'preview_off') { showToast(t('device.preview_mode.toast_remote_off'), 'warning'); return; }
      // Confirmed, or no answer at all (a server from before the answer existed): as before.
      remoteActive = true;
      requestScreenshot(device.id, null, { manual: true });   // a person started the session
      startBtn.style.display = 'none';
      stopBtn.style.display = '';
      overlay.style.display = 'none';
      showToast(t('device.toast.remote_started'), 'info');
    });
  });

  stopBtn?.addEventListener('click', () => {
    remoteActive = false;
    stopRemote(device.id);
    stopBtn.style.display = 'none';
    startBtn.style.display = '';
    overlay.style.display = 'flex';
  });

  // #talk: two-way voice intercom. Start = tell the device to join (socket) AND open the operator's
  // mic/speaker peer connections (talk-client). The click satisfies the browser's getUserMedia +
  // autoplay gesture requirement. Stop tears both down; a failure falls back cleanly (no audio).
  const talkStartBtn = document.getElementById('startTalkBtn');
  const talk2wayBtn = document.getElementById('start2wayBtn');
  const talkStopBtn = document.getElementById('stopTalkBtn');
  const talkMuteBtn = document.getElementById('muteTalkBtn');
  let talkMuted = false;
  const showTalk = (live) => {
    if (talkStartBtn) talkStartBtn.style.display = live ? 'none' : '';
    if (talk2wayBtn) talk2wayBtn.style.display = live ? 'none' : '';
    if (talkStopBtn) talkStopBtn.style.display = live ? '' : 'none';
    if (talkMuteBtn) talkMuteBtn.style.display = live ? '' : 'none';
  };
  // #talk: duplex=false is one-way (your mic+webcam -> the device, works on any screen); duplex=true
  // is 2-way (the device sends its mic back too).
  //
  // ⚠️ THE SCREEN MAY NOT HAVE A MICROPHONE, and that is no longer known in advance. The player used
  // to probe at startup and declare remote.mic, but that probe put a media-permission prompt on top
  // of the pairing code on a fresh Pi, so it is gone. The player now asks for the mic when the
  // operator clicks this button — the one moment a dialog is expected — and falls back to a one-way
  // session if there is none, reporting `listen_only_no_mic` back. Listened for below, because a
  // session that is quietly one-way looks identical to a screen that just is not talking.
  /*
   * Watch for the screen reporting that it could not get a microphone. One-shot: the state arrives
   * once per session, and a toast that could fire twice for one click is worse than none.
   */
  let noMicOff = null;
  const armNoMicNotice = () => {
    if (noMicOff) return;
    const handler = (data) => {
      if (!data || data.device_id !== device.id) return;
      if (data.state !== 'listen_only_no_mic') return;
      showToast(t('device.talk.no_mic'), 'warning');
      disarmNoMicNotice();
    };
    on('talk-state', handler);
    noMicOff = () => off('talk-state', handler);
  };
  const disarmNoMicNotice = () => { if (noMicOff) { noMicOff(); noMicOff = null; } };

  const beginTalk = async (duplex) => {
    if (talkStartBtn) talkStartBtn.disabled = true;
    if (talk2wayBtn) talk2wayBtn.disabled = true;
    try {
      startTalk(device.id, duplex, (ack) => {
        if (ack && ack.delivered === false) showToast(t('device.talk.device_unreachable'), 'warning');
      });
      talkClient = new TalkClient(device.id, {
        duplex,
        onError: (e) => { showToast((t('device.talk.failed')) + (e?.message ? ': ' + e.message : ''), 'error'); },
      });
      await talkClient.start();
      talkMuted = false;
      if (talkMuteBtn) talkMuteBtn.textContent = t('device.talk.mute');
      showTalk(true);
      showToast(t('device.talk.started'), 'info');
      if (duplex) armNoMicNotice();
    } catch (e) {
      stopTalkSession(device.id);
      showTalk(false);
      disarmNoMicNotice();
      showToast((t('device.talk.failed')) + (e?.message ? ': ' + e.message : ''), 'error');
    } finally {
      if (talkStartBtn) talkStartBtn.disabled = false;
      if (talk2wayBtn) talk2wayBtn.disabled = false;
    }
  };
  talkStartBtn?.addEventListener('click', () => beginTalk(false));
  talk2wayBtn?.addEventListener('click', () => beginTalk(true));
  talkStopBtn?.addEventListener('click', () => {
    stopTalkSession(device.id);
    showTalk(false);
    // The listener belongs to one session. Leaving it armed means the next session's state — or a
    // stale one — fires a toast for a click that already finished.
    disarmNoMicNotice();
  });
  talkMuteBtn?.addEventListener('click', () => {
    talkMuted = !talkMuted;
    try { talkClient?.setMuted(talkMuted); } catch (_) {}
    talkMuteBtn.textContent = talkMuted ? t('device.talk.unmute') : t('device.talk.mute');
  });

  // #159: mouse-as-finger. A click = tap; a drag = swipe (scroll). Pointer events so a press-move-
  // release maps to a gesture with the same normalized start/end + duration the device replays.
  let drag = null;
  const norm = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height, cx: e.clientX - rect.left, cy: e.clientY - rect.top };
  };
  const feedback = (cx, cy) => {
    const ctx = canvas.getContext('2d');
    ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(59, 130, 246, 0.5)'; ctx.fill();
  };
  canvas?.addEventListener('pointerdown', (e) => {
    if (!remoteActive) return;
    const p = norm(e);
    drag = { ...p, t: Date.now() };
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    feedback(p.cx, p.cy);
  });
  canvas?.addEventListener('pointerup', (e) => {
    if (!remoteActive || !drag) return;
    const p = norm(e);
    const dist = Math.hypot(p.x - drag.x, p.y - drag.y);
    const dur = Math.min(1200, Math.max(120, Date.now() - drag.t));
    if (dist > 0.02) {
      sendSwipe(device.id, drag.x, drag.y, p.x, p.y, dur);   // drag → scroll
      const ctx = canvas.getContext('2d');
      ctx.strokeStyle = 'rgba(59,130,246,0.6)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(drag.cx, drag.cy); ctx.lineTo(p.cx, p.cy); ctx.stroke();
    } else {
      sendTouch(device.id, drag.x, drag.y, 'tap');
    }
    drag = null;
  });
  canvas?.addEventListener('pointercancel', () => { drag = null; });
}

async function setupPlaylistActions(device) {
  // Load layouts into selector
  try {
    const layoutsRes = await fetch('/api/layouts', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }});
    const layouts = await layoutsRes.json();
    const select = document.getElementById('deviceLayoutSelect');
    if (select) {
      layouts.filter(l => !l.is_template).forEach(l => {
        const opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = tn('device.layout.zones_count', l.zones?.length || 0, { name: l.name });
        if (device.layout_id === l.id) opt.selected = true;
        select.appendChild(opt);
      });
      // Add templates too
      layouts.filter(l => l.is_template).forEach(l => {
        const opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = tn('device.layout.template_zones_count', l.zones?.length || 0, { name: l.name });
        if (device.layout_id === l.id) opt.selected = true;
        select.appendChild(opt);
      });
    }
  } catch (err) {
    console.warn('Failed to load layouts:', err);
  }

  lockWallPanelControls(device);

  // Apply layout button
  document.getElementById('applyLayoutBtn')?.addEventListener('click', async () => {
    const layoutId = document.getElementById('deviceLayoutSelect').value;
    try {
      /*
       * ⚠️ api.put, NOT a bare fetch. fetch only rejects on a network failure, so the old handler
       * showed "Layout applied" for a 403 (viewer, cross-workspace layout) or a 400 (bad id) and then
       * reloaded onto the unchanged layout with no explanation. request() throws the server's own
       * error for a non-2xx, and it also applies the linked-server routing a bare fetch skipped —
       * which sent this write to the LOCAL server while a customer's server was on screen.
       */
      await api.put(`/layouts/device/${device.id}`, { layout_id: layoutId || null });
      showToast(layoutId ? t('device.toast.layout_applied') : t('device.toast.switched_to_fullscreen'), 'success');
      // Reload the device page to show updated zone selectors, stay on playlist tab
      loadDevice(device.id, 'playlist');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  /*
   * Add content: the SAME picker as Playlists → + Add Content (components/content-picker.js) —
   * folders, search, sort, multi-select, widgets, nested playlists and kiosk pages. Only the zone
   * and duration fields are the display's own, and every pick goes through the display's route
   * (routes/assignments.js), which creates or forks the display's playlist and checks the zone
   * against the display's layout.
   */
  document.getElementById('addContentBtn')?.addEventListener('click', async () => {
    const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
    // The zone list, told apart from "the layout genuinely has no zones": fetch only rejects on
    // network errors, so a 403/404 must throw here or zones would silently be [].
    let zones = [];
    let zonesFetchFailed = false;
    if (activeLayoutIdOf(device)) {
      try {
        const res = await fetch(`/api/layouts/${activeLayoutIdOf(device)}`, { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        zones = (await res.json()).zones || [];
      } catch (e) {
        console.warn('Failed to load layout for zone picker:', e.message);
        zonesFetchFailed = true;
      }
    }
    const zoneHtml = zones.length > 0 ? `
        <select id="assignZone" class="input" style="background:var(--bg-input)">
          <option value="">${t('device.assign.zone_default')}</option>
          ${zones.map(z => `<option value="${esc(z.id)}">${esc(z.name)} (${Math.round(z.width_percent)}% x ${Math.round(z.height_percent)}%)</option>`).join('')}
        </select>`
      : `<div style="font-size:12px;color:${zonesFetchFailed ? 'var(--danger)' : 'var(--text-muted)'};padding:6px 0;line-height:1.5">${
        !activeLayoutIdOf(device) ? t('device.assign.zone_no_layout') : zonesFetchFailed ? t('device.assign.zone_load_failed') : t('device.assign.zone_empty_layout')}</div>`;
    const extraFieldsHtml = `
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">
        <div class="form-group" style="flex:1;min-width:200px;margin:0"><label>${t('device.assign.zone_label')}</label>${zoneHtml}</div>
        <div class="form-group" style="width:190px;margin:0">
          <label>${t('device.assign.duration_label')}</label>
          <!-- max is the server's absurd-duration ceiling (12h). -->
          <input type="number" id="assignDuration" class="input" value="10" min="1" max="43200">
        </div>
      </div>`;

    /*
     * #237: a picked video should land with its own length, not a 10s cut. If the operator never
     * touched the field, the duration is left to the server (resolveItemDuration: the clip's own
     * length for a video, the default otherwise); the field only previews that for the last pick.
     * Anything the operator typed is theirs and is always sent.
     */
    let durationTouched = false;
    const readExtras = (modal) => {
      const dur = parseInt(modal.querySelector('#assignDuration')?.value, 10);
      return {
        zone_id: modal.querySelector('#assignZone')?.value || null,
        duration_sec: durationTouched && dur > 0 ? dur : undefined,
      };
    };
    const payload = (item, extras) => {
      const base = item.type === 'widget' ? { widget_id: item.id }
        : item.type === 'playlist' ? { child_playlist_id: item.id } : { content_id: item.id };
      // A kiosk page is interactive: it stays up until skipped (KIOSK_DWELL_SEC, content-picker.js),
      // unless the operator typed a duration.
      if (item.kiosk) return { ...base, duration_sec: extras.duration_sec ?? item.duration_sec, zone_id: extras.zone_id };
      return { ...base, ...extras };
    };

    // 3.0: the playlist the adds landed in (the first add creates the screen's own one).
    let addedTo = device.playlist_id || null;
    const remember = (r) => { if (r && r.playlist_id) addedTo = r.playlist_id; return r; };
    const picker = await openContentPicker({
      title: t('device.assign.modal_title'),
      targetPlaylistId: device.playlist_id || null,
      extraFieldsHtml,
      readExtras,
      add: (item, extras) => api.addAssignment(device.id, payload(item, extras)).then(remember),
      // In the order shown, one at a time through the display's own route, so each item gets
      // the same zone check and duration rule as a single add. What is refused is named.
      addBulk: async (ids, extras) => {
        const added = []; const skipped = [];
        for (const id of ids) {
          try { added.push(remember(await api.addAssignment(device.id, payload({ type: 'content', id }, extras)))); }
          catch (e) { skipped.push({ id, error: e.message }); }
        }
        return { added, skipped };
      },
      onPick: (item, modal) => {
        const input = modal.querySelector('#assignDuration');
        if (input && !durationTouched) input.value = item.duration > 0 ? item.duration : 10;
      },
      onClose: async (changed) => {
        if (!changed) return;
        if (isSimpleMode() && addedTo) await publishForSimpleMode(addedTo);
        // #632: Advanced keeps the add as a draft. Say so, or "the screen never changed" reads as a fault.
        else showToast(t('device.toast.added_publish_to_update'), 'info', 7000);
        loadDevice(device.id, 'playlist');
      },
    });
    picker.modal.querySelector('#assignDuration')?.addEventListener('input', () => { durationTouched = true; });
  });

  attachRemoveHandlers(device);
}

/*
 * 3.0, simple menu mode: "add to this screen" means "show it on this screen". The draft/publish
 * split is a power-user safety net (stage several edits, publish once), and to someone who has not
 * met it, it looks like the add did nothing — the screen stays as it was behind an amber banner.
 *
 * Publishing goes through the ordinary endpoint, so the release policy still decides: with review
 * turned on for the workspace it refuses (approval_required), and the draft and its Submit banner
 * are left exactly as the full mode would show them. Full mode is unchanged.
 */
async function publishForSimpleMode(playlistId) {
  try {
    if (await publishOrSubmit(playlistId) === 'review') { showToast(t('device.simple.needs_review'), 'info'); return; }
    showToast(t('device.simple.sent_to_screen'), 'success');
    api.trackEvent('first_publish', { from: 'device_page' });
  } catch (err) {
    showToast(err.message || t('device.simple.publish_failed'), 'error');
  }
}

/*
 * 3.0: the layout this screen actually draws — its own, a schedule's, or (new) the layout of the
 * playlist it plays (docs/layouts-and-campaigns.md). Zone pickers offer THAT layout's zones; the
 * device's own setting is only the fallback for a playlist without one.
 */
function activeLayoutIdOf(device) {
  return (device && device.resolved_layout && device.resolved_layout.id) || (device && device.layout_id) || null;
}

/* A line under the layout picker when something other than this setting decides the layout. */
function layoutSourceNote(device) {
  const r = device && device.resolved_layout;
  if (!r || r.source === 'device') return '';
  const key = r.source === 'playlist' ? 'layoutpl.device_from_playlist' : r.source === 'schedule' ? 'layoutpl.device_from_schedule' : 'layoutpl.device_from_mandate';
  return `<div id="layoutSourceNote" style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(t(key, { name: r.name || '' }))}</div>`;
}

/*
 * The zone items without a zone play in: the one marked main, else the largest (the first of equal
 * ones). Same rule as server/lib/playlist-layout.js mainZone and every player's orphan fallback.
 */
function mainZoneOf(zones) {
  if (!Array.isArray(zones) || !zones.length) return null;
  const marked = zones.find(z => Number(z.is_main) === 1);
  if (marked) return marked;
  const area = z => (Number(z.width_percent) || 0) * (Number(z.height_percent) || 0);
  return zones.reduce((a, b) => (area(b) > area(a) ? b : a), zones[0]);
}

function attachRemoveHandlers(device) {
  // Populate zone selectors if device has a layout. The current zone_id for
  // each assignment is read from data-current-zone-id on the .zone-select
  // element (stashed at render time from a.zone_id); no DOM-scraping.
  // Fetch errors are logged - the dropdowns simply stay hidden (display:none
  // is the default from the render), same end-state as before but no longer
  // silent.
  // Inline per-item zone reassign dropdowns. A device WITH a layout always gets them;
  // visibility is NOT gated on whether the zone list arrived (gating on that silently hid
  // the selector when the server payload lacked active_layout_zones — e.g. a stale server
  // during a deploy skew). Only a genuinely fullscreen device (no layout_id) has no zones.
  if (activeLayoutIdOf(device)) {
    // Show the selectors immediately; they become usable once zones populate below.
    document.querySelectorAll('.zone-select').forEach(s => { s.style.display = ''; });
    // Clicking an item's orphan warning badge scrolls to + focuses its zone-select.
    document.querySelectorAll('.pl-orphan-warning').forEach(w => {
      w.addEventListener('click', () => {
        const sel = document.querySelector('.zone-select[data-assignment-id="' + w.dataset.orphanAssignment + '"]');
        if (sel) { sel.scrollIntoView({ block: 'center', behavior: 'smooth' }); sel.focus(); }
      });
    });

    const populateZoneSelects = (zones) => {
      const activeIds = new Set((zones || []).map(z => z.id));
      // Name things the way the playlist editor does: the empty choice is "Main zone (<name>)"
      // and an item's zone shows its name, not the first 8 characters of its id.
      const main = mainZoneOf(zones);
      const byId = new Map((zones || []).map(z => [z.id, z]));
      document.querySelectorAll('.pl-zone-label').forEach(el => {
        const z = byId.get(el.dataset.zoneId);
        if (z) el.textContent = t('device.pl_item.zone_label', { id: z.name });
      });
      document.querySelectorAll('.zone-select').forEach(select => {
        select.style.display = '';
        while (select.options.length > 1) select.remove(1); // keep the "no zone" placeholder, drop stale options
        if (main) select.options[0].textContent = t('layoutpl.zone_main_auto', { name: main.name });
        const assignmentId = select.dataset.assignmentId;
        const currentZoneId = select.dataset.currentZoneId || '';
        (zones || []).forEach(z => {
          const opt = document.createElement('option');
          opt.value = z.id;
          opt.textContent = z.name;
          select.appendChild(opt);
        });
        const orphan = !!currentZoneId && !activeIds.has(currentZoneId);
        if (currentZoneId && !orphan) select.value = currentZoneId; // can't select a zone the layout lacks
        if (orphan) { select.style.borderColor = 'var(--danger)'; select.style.color = 'var(--danger)'; }
        select.onchange = async () => {
          try {
            await api.updateAssignment(assignmentId, { zone_id: select.value || null }, device.id);
            showToast(t('device.toast.zone_updated'), 'success');
            loadDevice(device.id, 'playlist');
          } catch (err) { showToast(err.message, 'error'); }
        };
      });
    };

    if (device.active_layout_zones && device.active_layout_zones.length) {
      // Fast path: zones already in the device payload — no round-trip.
      populateZoneSelects(device.active_layout_zones);
      // #1094: per-zone playlists for this screen.
      mountZoneOverrides(document.getElementById('zoneOverridesCard'), {
        kind: 'device', targetId: device.id, zones: device.active_layout_zones, canEdit: canWrite(),
      }).catch(() => {});
    } else {
      // Fallback: payload field absent/empty (server/frontend version skew, or a payload
      // change) — fetch the layout so the dropdowns still populate. A missing field must
      // never make the selector silently vanish.
      const token = localStorage.getItem('token');
      fetch(`/api/layouts/${activeLayoutIdOf(device)}`, { headers: { Authorization: `Bearer ${token}` } })
        .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then(layout => populateZoneSelects(layout.zones || []))
        .catch(e => console.warn('Zone dropdowns: layout fetch fallback failed:', e.message));
    }
  }

  // Mute toggle buttons
  document.querySelectorAll('.mute-toggle').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.muteAssignment;
      const currentlyMuted = btn.dataset.muted === '1';
      try {
        await api.updateAssignment(id, { muted: !currentlyMuted }, device.id);
        showToast(currentlyMuted ? t('device.toast.unmuted') : t('device.toast.muted'), 'success');
        loadDevice(device.id, 'playlist');
      } catch (err) { showToast(err.message, 'error'); }
    });
  });

  // Enable buttons: a disabled item is kept in the playlist but left out of what is published, so
  // it never reaches the screen. Before this the tab drew it like any other item.
  document.querySelectorAll('[data-enable-assignment]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await api.updateAssignment(btn.dataset.enableAssignment, { enabled: true }, device.id);
        showToast(t('device.toast.item_enabled'), 'success');
        loadDevice(device.id, 'playlist');
      } catch (err) { showToast(err.message, 'error'); }
    });
  });

  // Remove buttons
  document.querySelectorAll('[data-remove-assignment]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.removeAssignment;
      try {
        await api.deleteAssignment(id, device.id);
        // #632: a removal is a draft in both views; the screen keeps the item until Publish.
        showToast(t('device.toast.removed_publish_to_update'), 'info', 7000);
        loadDevice(device.id, 'playlist');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // Drag-and-drop reorder
  const container = document.getElementById('playlistContainer');
  if (!container) return;
  let dragItem = null;

  container.querySelectorAll('.playlist-item[draggable]').forEach(item => {
    item.addEventListener('dragstart', (e) => {
      dragItem = item;
      item.style.opacity = '0.4';
      e.dataTransfer.effectAllowed = 'move';
    });
    item.addEventListener('dragend', () => {
      item.style.opacity = '1';
      dragItem = null;
      container.querySelectorAll('.playlist-item').forEach(i => i.style.borderTop = '');
    });
    item.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      container.querySelectorAll('.playlist-item').forEach(i => i.style.borderTop = '');
      if (item !== dragItem) item.style.borderTop = '2px solid var(--accent)';
    });
    item.addEventListener('drop', async (e) => {
      e.preventDefault();
      item.style.borderTop = '';
      if (!dragItem || dragItem === item) return;

      // Get new order
      const items = [...container.querySelectorAll('.playlist-item[data-assignment-id]')];
      const fromIdx = items.indexOf(dragItem);
      const toIdx = items.indexOf(item);
      if (fromIdx < 0 || toIdx < 0) return;

      // Reorder in DOM
      if (fromIdx < toIdx) item.after(dragItem);
      else item.before(dragItem);

      // Get new order of assignment IDs
      const newOrder = [...container.querySelectorAll('.playlist-item[data-assignment-id]')]
        .map(el => parseInt(el.dataset.assignmentId));

      try {
        await api.reorderAssignments(device.id, newOrder);
        showToast(t('device.toast.playlist_reordered'), 'success');
        loadDevice(device.id, 'playlist');
      } catch (err) {
        showToast(err.message, 'error');
        loadDevice(device.id, 'playlist');
      }
    });
  });
}

function renderUptimeTimeline(uptimeData, statusLog = []) {
  const timeline = document.getElementById('uptimeTimeline');
  const percentEl = document.getElementById('uptimePercent');
  if (!timeline) return;

  const now = Math.floor(Date.now() / 1000);
  const dayAgo = now - 86400;
  const slots = 96; // 15-minute slots over 24 hours
  const slotDuration = 86400 / slots; // 900 seconds = 15 min

  // Build slot status: 'online', 'offline', or 'unknown'
  const slotStatus = new Array(slots).fill('unknown');
  // Parallel array: for offline slots, the {reason, detail} of the covering offline event
  // (why the device was offline) — surfaced in the slot's hover title.
  const slotReason = new Array(slots).fill(null);

  // First pass: mark slots that have heartbeat telemetry as online
  for (const ts of uptimeData) {
    const slotIdx = Math.floor((ts - dayAgo) / slotDuration);
    if (slotIdx >= 0 && slotIdx < slots) slotStatus[slotIdx] = 'online';
  }

  // Second pass: use status log events to paint ranges
  // Walk through events and fill slots between online/offline transitions
  for (let i = 0; i < statusLog.length; i++) {
    const event = statusLog[i];
    const nextEvent = statusLog[i + 1];
    const startSlot = Math.max(0, Math.floor((event.timestamp - dayAgo) / slotDuration));
    const endSlot = nextEvent
      ? Math.min(slots - 1, Math.floor((nextEvent.timestamp - dayAgo) / slotDuration))
      : (event.status === 'online' ? slots - 1 : startSlot);

    const isOnline = event.status === 'online';
    const reason = isOnline ? null : { reason: event.reason || null, detail: event.detail || null };
    for (let s = startSlot; s <= endSlot && s < slots; s++) {
      if (s >= 0) {
        slotStatus[s] = isOnline ? 'online' : 'offline';
        slotReason[s] = reason;
      }
    }
  }

  // Third pass: the offline periods, by the same rule as Recent incidents (offline row -> next
  // online row, or now). The passes above leave a slot with the colour of its LAST event, so a
  // drop and recovery inside one 15-minute slot was drawn all green and counted as 100% uptime,
  // right above an incident that said "down 4m". Any downtime in a slot now marks it, and the
  // percentage is time-weighted, not a count of slots.
  const slotOfflineSec = new Array(slots).fill(0);
  for (const p of offlinePeriods(statusLog, now)) {
    const from = Math.max(p.start, dayAgo), to = Math.min(p.end, now);
    if (to <= from) continue;
    for (let s = Math.floor((from - dayAgo) / slotDuration); s < slots && dayAgo + s * slotDuration < to; s++) {
      if (s < 0) continue;
      const a = Math.max(from, dayAgo + s * slotDuration), b = Math.min(to, dayAgo + (s + 1) * slotDuration);
      if (b <= a) continue;
      slotOfflineSec[s] += b - a;
      slotStatus[s] = 'offline';
      slotReason[s] = { reason: p.reason, detail: p.detail };
    }
  }

  // Mark future slots as unknown
  const nowSlot = Math.floor((now - dayAgo) / slotDuration);
  for (let i = nowSlot + 1; i < slots; i++) slotStatus[i] = 'unknown';

  // Calculate uptime percentage (only over known slots, by time; the current slot counts up to now)
  const knownSlots = slotStatus.filter(s => s !== 'unknown').length;
  let knownSec = 0, offlineSec = 0;
  for (let i = 0; i < slots; i++) {
    if (slotStatus[i] === 'unknown') continue;
    knownSec += Math.max(0, Math.min(slotDuration, now - (dayAgo + i * slotDuration)));
    offlineSec += slotOfflineSec[i];
  }
  const uptimePct = knownSec > 0 ? Math.round((Math.max(0, knownSec - offlineSec) / knownSec) * 100) : 0;
  if (percentEl) {
    percentEl.textContent = knownSlots > 0
      ? t('device.timeline.uptime_pct_tracked', { pct: uptimePct, n: knownSlots * 15 })
      : t('device.timeline.uptime_pct_no_data', { pct: uptimePct });
  }

  // Color map
  const colors = {
    online: 'var(--success)',
    offline: 'var(--danger)',
    unknown: 'var(--bg-secondary)'
  };
  const opacities = { online: 0.8, offline: 0.6, unknown: 0.3 };

  // Render bars
  timeline.innerHTML = slotStatus.map((status, i) => {
    const time = new Date((dayAgo + i * slotDuration) * 1000);
    const label = time.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    const statusLabel = status === 'unknown' ? t('device.timeline.no_data') : status === 'online' ? t('device.timeline.online') : t('device.timeline.offline');
    let title = `${label} - ${statusLabel}`;
    if (status === 'offline' && slotReason[i]) {
      const r = slotReason[i];
      title = `${label} – ${statusLabel} · ${eventLabel(r.reason)}${r.detail ? ` (${r.detail})` : ''}`;
    }
    return `<div style="flex:1;background:${colors[status]};opacity:${opacities[status]}" title="${esc(title)}"></div>`;
  }).join('');
}

// Map an event/reason token to a friendly label via i18n, falling back to the raw
// token if no translation exists. Null → "Unknown cause".
function eventLabel(key) {
  if (!key) return t('device.event.silent');
  const full = t('device.event.' + key);
  return full === ('device.event.' + key) ? key : full;
}

// Dot color by incident type. Amber (#f59e0b) matches the warning accent used
// elsewhere in this view; the rest use the shared CSS vars.
function incidentColor(type) {
  if (type === 'online' || type === 'display_on') return 'var(--success)';
  if (type === 'display_off') return 'var(--text-muted)';
  if (type === 'reboot') return '#f59e0b';
  return 'var(--danger)'; // offline, network, crash, app_error
}

// Compact duration ("4m", "1h 5m", "2d 3h") for an offline period.
function formatDur(seconds) {
  seconds = Math.max(0, Math.floor(seconds));
  if (seconds < 60) return seconds + 's';
  const m = Math.floor(seconds / 60);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 24) return rm ? `${h}h ${rm}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

// Compact relative time ("2h ago").
function relTime(tsSec, nowSec = Math.floor(Date.now() / 1000)) {
  const diff = Math.max(0, nowSec - tsSec);
  if (diff < 60) return t('device.seconds_ago', { n: diff });
  const m = Math.floor(diff / 60);
  if (m < 60) return t('common.minutes_ago', { n: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('common.hours_ago', { n: h });
  const d = Math.floor(h / 24);
  return t('common.days_ago', { n: d });
}

// Offline periods from the status log: one starts on each offline transition and closes at the
// next 'online' row (or now, if it has not come back). Shared by the Uptime Timeline and Recent
// incidents so the two can never disagree about when a screen was down.
function offlinePeriods(statusLog, nowSec) {
  const out = [];
  const log = (statusLog || []).slice().sort((a, b) => a.timestamp - b.timestamp);
  for (let i = 0; i < log.length; i++) {
    const ev = log[i];
    if (ev.status === 'online') continue;
    // Collapse a repeated offline row (e.g. offline followed by offline_timeout).
    if (i > 0 && log[i - 1].status !== 'online') continue;
    let end = null;
    for (let j = i + 1; j < log.length; j++) {
      if (log[j].status === 'online') { end = log[j].timestamp; break; }
    }
    out.push({
      start: ev.timestamp,
      end: end != null ? end : nowSec,
      ongoing: end == null,
      reason: ev.reason || null,
      detail: ev.detail || null,
    });
  }
  return out;
}

// "Recent incidents" panel: a newest-first, time-sorted merge of typed device_events
// (display sleep, crash, reboot, network, app_error) with offline→online periods
// derived from the status log (so a device with only server-side offline data still
// shows incidents, and downtime carries a duration).
function renderIncidents(deviceEvents = [], statusLog = [], reconnectSummary = null) {
  const panel = document.getElementById('incidentsPanel');
  if (!panel) return;
  // A finished offline period this short is a socket coming back, not an incident (the server
  // applies the same line to reconnect reports: server/lib/reconnect-incidents.js BRIEF_MS).
  // Inside the function: tests extract renderIncidents on its own.
  const BRIEF_OFFLINE_SEC = 60;

  const nowSec = Math.floor(Date.now() / 1000);
  const incidents = [];
  let briefPeriods = 0;

  // Offline periods from the status log (server-side ground truth).
  for (const p of offlinePeriods(statusLog, nowSec)) {
    if (!p.ongoing && p.end - p.start < BRIEF_OFFLINE_SEC) { briefPeriods++; continue; }
    incidents.push({
      type: 'offline',
      reason: p.reason,
      detail: p.detail,
      timestamp: p.start,
      durationSec: p.end - p.start,
      ongoing: p.ongoing,
    });
  }

  // Typed incidents from device_events. offline/online are already represented as
  // periods above, so skip them here to avoid double-listing the same event.
  for (const ev of (deviceEvents || [])) {
    if (!ev || ev.type === 'offline' || ev.type === 'online') continue;
    incidents.push({
      type: ev.type,
      reason: ev.reason || null,
      detail: ev.detail || null,
      timestamp: ev.timestamp,
    });
  }

  // Short drops and our own maintenance, counted rather than listed. The server's count covers
  // reconnect reports; the status-log periods above are the same drops seen from the server, so
  // the larger of the two is shown, never their sum.
  const brief = Math.max(briefPeriods, (reconnectSummary && reconnectSummary.brief) || 0);
  const maint = (reconnectSummary && reconnectSummary.maintenance) || 0;
  const quiet = (brief || maint)
    ? `<div style="font-size:11px;color:var(--text-muted);padding:6px 0">${esc(t('device.incidents.quiet_summary', { brief, maint }))}</div>`
    : '';

  if (!incidents.length) {
    panel.innerHTML = `<div style="font-size:12px;color:var(--text-muted);padding:8px 0">${t('device.incidents.none')}</div>` + quiet;
    return;
  }

  incidents.sort((a, b) => b.timestamp - a.timestamp);

  panel.innerHTML = incidents.slice(0, 15).map(inc => {
    const label = eventLabel(inc.reason || inc.type);
    const detail = inc.detail
      ? `<span style="color:var(--text-muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(inc.detail)}</span>`
      : '';
    const dur = (inc.durationSec != null)
      ? `<span style="color:var(--text-muted);font-size:11px;flex:none">${esc(t('device.incidents.down_for', { dur: formatDur(inc.durationSec) }) + (inc.ongoing ? '…' : ''))}</span>`
      : '';
    return `
      <div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border);font-size:12px">
        <span title="${esc(eventLabel(inc.type))}" style="flex:none;width:9px;height:9px;border-radius:50%;background:${incidentColor(inc.type)}"></span>
        <span style="font-weight:600;color:var(--text-primary);flex:none">${esc(label)}</span>
        ${detail}
        <span style="margin-inline-start:auto;display:flex;gap:8px;align-items:center;flex:none">
          ${dur}
          <span style="color:var(--text-muted);font-size:11px">${esc(relTime(inc.timestamp, nowSec))}</span>
        </span>
      </div>`;
  }).join('') + quiet;
}

function updateTelemetryDisplay(telemetry) {
  const update = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  if (!isEmbeddedDevice(currentDevice)) {
    if (telemetry.battery_level != null) update('telBattery', telemetry.battery_level + '%');
  } else if (telemetry.battery_level != null || telemetry.power_source || telemetry.battery_charging) {
    let text = '--';
    if (telemetry.battery_charging) {
      text = telemetry.battery_level != null ? t('device.info.battery_charging_pct', { level: telemetry.battery_level }) : t('device.info.battery_charging');
    } else if (telemetry.power_source === 'usb' || currentDevice?.power_source === 'usb') {
      text = telemetry.battery_level != null ? t('device.info.battery_mains_pct', { level: telemetry.battery_level }) : t('device.info.battery_mains');
    } else if (telemetry.battery_level != null) {
      text = telemetry.battery_level + '%';
    }
    update('telBattery', text);
  }
  if (telemetry.storage_free_mb) update('telStorage', t('device.info.size_free', { size: formatBytes(telemetry.storage_free_mb) }));
  { const line = mediaStorageLine(telemetry); if (line) update('telMedia', line); }
  if (telemetry.local_ip) update('telLocalIp', telemetry.local_ip);
  // update() no-ops when the card is absent, which is the case for a v4-only panel — a screen that
  // acquires a v6 address mid-session picks the card up on the next full render, not this path.
  if (telemetry.local_ip6) update('telLocalIp6', telemetry.local_ip6);
  if (telemetry.wifi_rssi) update('telRssi', telemetry.wifi_rssi + ' dBm');
  if (telemetry.uptime_seconds) update('telUptime', formatUptime(telemetry.uptime_seconds));
  if (telemetry.ram_free_mb) update('telRam', t('device.info.size_free', { size: formatBytes(telemetry.ram_free_mb) }));
  if (telemetry.cpu_usage != null) update('telCpu', telemetry.cpu_usage.toFixed(1) + '%');
  if (telemetry.temperature_c != null) update('telTemp', telemetry.temperature_c + '°C');
  if (telemetry.humidity != null) update('telHumidity', t('device.info.humidity_value', { n: telemetry.humidity }));
}

// ----- diag-smoothness widget: show the frame stats it reports from the panel -----
function renderDiagPanel(w) {
  return `
    <div class="info-card" id="diagCard" style="grid-column:1/-1;margin-bottom:16px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px">
        <div class="info-card-label">${esc(t('device.diag.title'))}${w.widget_name ? ' · ' + esc(w.widget_name) : ''}</div>
        <span id="diagVerdict" style="font-weight:700;font-size:15px;color:var(--text-muted)">${esc(t('device.diag.waiting'))}</span>
      </div>
      <div class="info-grid" style="grid-template-columns:repeat(4,minmax(0,1fr));gap:10px">
        <div class="info-card"><div class="info-card-label">FPS</div><div class="info-card-value" id="diagFps">--</div></div>
        <div class="info-card"><div class="info-card-label">${esc(t('device.diag.refresh'))}</div><div class="info-card-value" id="diagHz">--</div></div>
        <div class="info-card"><div class="info-card-label">${esc(t('device.diag.long_frames'))}</div><div class="info-card-value" id="diagLong">--</div></div>
        <div class="info-card"><div class="info-card-label">${esc(t('device.diag.worst_stall'))}</div><div class="info-card-value" id="diagWorst">--</div></div>
      </div>
      <div style="margin-top:10px;font-size:12px;color:var(--text-muted)" id="diagMeta">${esc(t('device.diag.meta_intro'))}</div>
      <div style="margin-top:6px;font-size:12px;color:var(--danger);font-family:ui-monospace,Menlo,monospace" id="diagStalls"></div>
    </div>`;
}

function startDiagPoll(widgetId, deviceId) {
  if (diagPollTimer) clearInterval(diagPollTimer);
  const url = `/api/widgets/${encodeURIComponent(widgetId)}/telemetry?device=${encodeURIComponent(deviceId)}`;
  const tick = async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      updateDiagPanel(res.ok ? await res.json() : null);
    } catch (e) { /* transient — keep last shown */ }
  };
  tick();
  diagPollTimer = setInterval(tick, 2500);
}

function updateDiagPanel(d) {
  const v = document.getElementById('diagVerdict');
  if (!v) { if (diagPollTimer) { clearInterval(diagPollTimer); diagPollTimer = null; } return; } // navigated away
  const set = (id, val, color) => { const el = document.getElementById(id); if (el) { el.textContent = val; if (color) el.style.color = color; } };
  if (!d) {
    v.textContent = t('device.diag.no_report'); v.style.color = 'var(--text-muted)';
    set('diagMeta', t('device.diag.no_data'));
    return;
  }
  const age = d.receivedAt ? Math.max(0, Math.round((Date.now() - d.receivedAt) / 1000)) : null;
  const stale = age != null && age > 15;
  const verdict = d.verdict || t('device.diag.measuring');
  const vcolor = verdict === 'SMOOTH' ? 'var(--success)' : (verdict === 'STALLING' ? 'var(--danger)' : 'var(--text-muted)');
  // If we haven't heard from THIS panel recently, say so plainly rather than showing stale numbers as live.
  if (stale) { v.textContent = t('device.diag.no_live_report'); v.style.color = 'var(--text-muted)'; }
  else { v.textContent = verdict; v.style.color = vcolor; }
  set('diagFps', d.fps != null ? String(d.fps) : '--');
  set('diagHz', d.refreshHz != null ? d.refreshHz + ' Hz' : '--');
  set('diagLong', d.longFrames != null ? String(d.longFrames) : '--', d.longFrames > 0 ? 'var(--danger)' : 'var(--success)');
  set('diagWorst', d.worstStallMs != null ? d.worstStallMs + ' ms' : '--', d.worstStallMs > 50 ? 'var(--danger)' : 'var(--text)');
  const meta = [];
  if (d.vp) meta.push(t('device.diag.viewport', { vp: d.vp }));
  if (d.dpr) meta.push('dpr ' + d.dpr);
  if (d.elapsedS != null) meta.push(t('device.diag.running', { s: d.elapsedS }));
  if (age != null) meta.push(t('device.diag.last_report', { s: age }));
  set('diagMeta', meta.join(' · '));
  set('diagStalls', Array.isArray(d.recent) && d.recent.length ? t('device.diag.recent_stalls', { list: d.recent.join('   ') }) : '');
}

export function cleanup() {
  if (forecastCleanup) { forecastCleanup(); forecastCleanup = null; }
  if (diagPollTimer) { clearInterval(diagPollTimer); diagPollTimer = null; }
  if (statusHandler) off('device-status', statusHandler);
  if (healthHandler) { off('device-health', healthHandler); healthHandler = null; }
  if (otaHandler) { off('device-ota', otaHandler); otaHandler = null; }
  if (screenshotHandler) off('screenshot-ready', screenshotHandler);
  if (playbackHandler) off('playback-state', playbackHandler);
  if (logHandler) off('device-log', logHandler);
  if (embeddedLogsHandler) off('embedded-logs', embeddedLogsHandler);
  embeddedLogsHandler = null;
  if (shellHandler) off('shell-result', shellHandler);   // #161 owner-tools listener
  if (wifiDispose) { wifiDispose(); wifiDispose = null; }
  teardownPty(true);   // leaving the page ends the interactive terminal on the device too
  if (screenshotInterval) clearInterval(screenshotInterval);
  stopLiveTile();
  if (remoteActive && currentDevice) stopRemote(currentDevice.id);
  // #talk: leaving the view ends any intercom (and tells the device to stop capturing its mic).
  if (talkClient && currentDevice) stopTalkSession(currentDevice.id);
  // 3.0 screen share: stop polling the card. A running share is NOT ended here — it belongs to the
  // page (its bar follows you around the dashboard) and ends when you stop it or close the tab.
  if (screenShareCardDispose) { try { screenShareCardDispose(); } catch (e) {} screenShareCardDispose = null; }
  // Same reasoning as stopRemote above: an operator who navigates away has stopped watching, so
  // the display should stop talking. Must run BEFORE currentDevice is cleared.
  if (debugStreamOn && currentDevice) sendCommand(currentDevice.id, 'set_debug', { enabled: false });
  debugStreamOn = false;
  debugFrozen = false;
  debugHeld = [];
  remoteActive = false;
  teardownCorporateLocks();
  currentDevice = null;
  window._sendKey = null;
}
