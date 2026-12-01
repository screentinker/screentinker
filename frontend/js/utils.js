import { t } from './i18n.js';

// HTML escape helper — prevents XSS when inserting user data into innerHTML
export function esc(str) {
  if (str == null) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

/**
 * A price as shown after its "$": whole amounts stay whole ($99, $1) and anything with cents always
 * has two digits, so a 90% sale shows $9.90 and $38.90, never $9.9 / $38.9. Matches money() on the
 * landing page. Pure so a test can run it.
 */
export function amount(n) {
  const v = Number(n);
  if (!isFinite(v)) return '0';
  return v % 1 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString('en-US');
}

// v4 liveness badge. The patch4 server derives a 3-state liveness — 'healthy' / 'degraded'
// (temporarily reconnecting) / 'offline' — and emits it as `data.liveness` on dashboard:device-status.
// It is present on SOME emits only (the plain reconnect + disconnect emits, and any device object read
// from the DB, carry just the binary `status`), so we DEGRADE to the binary status when liveness is
// absent — nothing ever renders blank. 'provisioning' is a lifecycle state (never-paired), kept
// distinct from liveness. livenessState() is pure (unit-testable); livenessBadge() adds the i18n label.
const LIVENESS_LABEL_KEY = {
  healthy: 'device.liveness.healthy',
  degraded: 'device.liveness.degraded',
  offline: 'device.liveness.offline',
  provisioning: 'dashboard.awaiting_pairing',
};
export function livenessState(data) {
  const lv = data && data.liveness;
  if (lv === 'healthy' || lv === 'degraded' || lv === 'offline') return lv;  // 3-state signal present
  const st = data && data.status;                     // backward-compat: derive from binary status
  if (st === 'provisioning') return 'provisioning';
  if (st === 'online') return 'healthy';
  if (st === 'offline') return 'offline';
  return 'offline';                                   // unknown / no data yet -> safe default, never blank
}
// Exit-signal contract §8/§10 — honest, reliability-aware manner-of-death sub-label for an Offline
// device. clean_exit is RELIABLE only on the browser /player (pagehide+sendBeacon); best-effort on
// APK/.wgt, so we qualify it there rather than overstate certainty. crashed/silent are labeled plainly.
// Returns null when no reason is known (old data / never went offline) -> plain "Offline".
// short=true -> concise LIST label (drops the parenthetical qualifiers, which the tooltip still carries);
// full (default) -> DETAIL label with the reliability qualifier. Honesty is preserved either way: the
// full meaning lives in the tooltip (both views) and in the detail label.
function offlineReasonLabel(reason, clientType, short) {
  if (reason === 'crashed') return t('device.exit.crashed');
  if (reason === 'clean_exit') {
    if (short) return t('device.exit.clean');                         // list: "clean exit" (tooltip carries best-effort)
    return clientType === 'player' ? t('device.exit.clean') : t('device.exit.clean_besteffort');
  }
  if (reason === 'silent') return short ? t('device.exit.silent_short') : t('device.exit.silent');
  return null;
}
// Honest hover explanation of the manner of death — carries the contract's reliability (esp. 'silent'
// = external/violent, and best-effort clean_exit) so an operator isn't misled by a terse badge label.
function offlineReasonTip(reason, clientType) {
  if (reason === 'crashed') return t('device.exit.crashed.tip');
  if (reason === 'clean_exit') return clientType === 'player' ? t('device.exit.clean.tip') : t('device.exit.clean_besteffort.tip');
  if (reason === 'silent') return t('device.exit.silent.tip');
  return '';
}
export function livenessBadge(data, opts = {}) {
  const state = livenessState(data);
  let label = t(LIVENESS_LABEL_KEY[state]);
  let title = '', reason = '';
  if (state === 'offline') {                      // annotate Offline with the manner of death, if known
    const r = data && data.offline_reason, ct = data && data.client_type;
    const sub = offlineReasonLabel(r, ct, opts.short);
    if (sub) { label += ' · ' + sub; title = offlineReasonTip(r, ct); reason = r || ''; }
  }
  return { state, label, title, reason };        // reason -> data-offline-reason (filter drill-in); '' unless offline+known
}

// Phase 2.1: the Phase 1 schema migration renamed the legacy 'superadmin'
// role to 'platform_admin'. Existing frontend checks still match the old
// string; this helper accepts both so we don't have to splatter the array
// at every call site. Use everywhere the UI gates on platform-level access.
/*
 * 3.0: running inside the ScreenTinker Manager Android app (android-admin/). The app appends
 * "ScreenTinkerManager/<version>" to its WebView user agent and exposes window.STManager. Inside
 * the app the dashboard is always the Simple view; everything else opens in the phone's browser.
 */
/** A phone or tablet (touch, no hover): "tap" rather than "click", and no drag-and-drop to offer. */
export function isTouchFirst() {
  try { return window.matchMedia('(hover: none) and (pointer: coarse)').matches; } catch { return false; }
}

export function inManagerApp() {
  return typeof navigator !== 'undefined' && /\bScreenTinkerManager\//.test(navigator.userAgent || '');
}

/** Open a page of THIS server outside the app (the phone's browser), or navigate normally on the web. */
export function openOutsideApp(path) {
  const bridge = typeof window !== 'undefined' ? window.STManager : null;
  if (inManagerApp() && bridge && typeof bridge.openInBrowser === 'function') {
    bridge.openInBrowser(window.location.origin + path);
    return true;
  }
  window.location.href = path;
  return false;
}

// Can the signed-in user change things in the active workspace? The same rules the server applies
// (server/lib/tenancy.js): platform staff or an org admin acting-as may always; otherwise
// level 'editor' (the default, denyReadOnly) refuses only a workspace_viewer, and level 'admin'
// (alert channels, automation, emergency feeds) needs a workspace_admin. The server enforces every
// write; this only hides the controls the user could not use, so they are not offered a button
// that answers 403.
export function canWrite(level = 'editor') {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    if (!u || u.acting_as || !('current_workspace_role' in u)) return true;
    if (level === 'admin') return u.current_workspace_role === 'workspace_admin';
    return u.current_workspace_role !== 'workspace_viewer';
  } catch (_) { return true; }
}

// A short "you can look but not change" note for the top of a page, or '' when canWrite(level).
export function readOnlyNote(level = 'editor') {
  if (canWrite(level)) return '';
  const key = level === 'admin' && canWrite() ? 'common.admin_only_note' : 'common.read_only_note';
  return `<p class="corp-notice">${esc(t(key))}</p>`;
}

/**
 * Is "All organizations" (#/organizations) worth offering? Platform staff, and anyone who can reach
 * more than one workspace (several businesses, or several locations of one). The server decides
 * what the page shows; this only decides whether the entry is there.
 */
export function showOrgOverview(user) {
  if (!user) return false;
  if (['platform_admin', 'platform_operator', 'superadmin'].includes(user.role)) return true;
  return Array.isArray(user.accessible_workspaces) && user.accessible_workspaces.length > 1;
}

export function isPlatformAdmin(user) {
  return !!(user && (user.role === 'superadmin' || user.role === 'platform_admin'));
}

// Lazy-load authenticated images. A plain <img> can't send the Bearer token,
// and thumbnail/file endpoints require auth — a just-uploaded item's thumbnail
// 403's without it. We fetch with the token and swap in an object URL, revoked
// after load.
let _authImgObserver = null;
export function loadAuthImage(img) {
  const url = img.dataset.authSrc;
  if (!url) return;
  delete img.dataset.authSrc;
  // A live screenshot frame (inline data: URL from the socket) can land while this fetch is in
  // flight; the stored image must not then paint over the newer frame.
  const srcAtStart = img.getAttribute('src');
  fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })
    .then(r => (r.ok ? r.blob() : Promise.reject(r.status)))
    .then(blob => {
      const obj = URL.createObjectURL(blob);
      if (img.getAttribute('src') !== srcAtStart) { URL.revokeObjectURL(obj); return; }
      img.addEventListener('load', () => URL.revokeObjectURL(obj), { once: true });
      img.src = obj;
    })
    .catch(() => { img.style.opacity = '0.25'; });
}
// Hydrate <img data-auth-src> under `root`. Lazy by default: an
// IntersectionObserver loads each thumbnail only as it scrolls into view, so a
// large grid (content library, etc.) doesn't fire a fetch per thumbnail on
// render. Pass { eager: true } for small, transient surfaces (pickers/modals)
// where every item is on screen and immediate load reads better.
export function hydrateAuthImages(root, { eager = false } = {}) {
  const imgs = root.querySelectorAll('img[data-auth-src]');
  if (!imgs.length) return;

  // Eager path (opt-in) and the no-IntersectionObserver fallback both load now.
  if (eager || typeof IntersectionObserver === 'undefined') {
    imgs.forEach(loadAuthImage);
    return;
  }

  if (!_authImgObserver) {
    _authImgObserver = new IntersectionObserver((entries, obs) => {
      for (const e of entries) if (e.isIntersecting) { obs.unobserve(e.target); loadAuthImage(e.target); }
    }, { rootMargin: '300px' });
  }
  imgs.forEach(img => _authImgObserver.observe(img));
}


/*
 * Where a screen's picture comes from.
 *
 * ⚠️ A REMOTE SCREEN'S IMAGE IS NOT AT A LOCAL PATH, and pointing an <img> at one is how a remote
 * device page ends up with an empty frame and no error. The row said a screenshot existed — the
 * mirror carries the metadata — but the FILE lives on the other server's disk, so the browser asked
 * this server for an image it has never had.
 *
 * The mesh proxy fetches the bytes from the machine that owns them; the child still applies the
 * display-capture grant, so this is a different route to the same permission, never around it.
 *
 * ⚠️ GHSA-rvxj (D): THE URL CARRIES NO CREDENTIAL. It used to end in `&token=<session JWT>` so a
 * plain <img src> could load it — which put a 7-day full session into reverse-proxy access logs,
 * browser history and every copied image link. Both routes now take the Authorization header only,
 * so callers render `<img data-auth-src="${screenshotUrl(...)}">` and run hydrateAuthImages(), which
 * fetches with the Bearer header and swaps in a blob URL.
 */
export function screenshotUrl(deviceId, stamp) {
  let org = null;
  try { org = JSON.parse(localStorage.getItem('st_remote_org') || 'null'); } catch (e) { org = null; }
  if (org && org.nodeId) {
    return `/api/mesh/screenshot/${encodeURIComponent(org.nodeId)}/${encodeURIComponent(deviceId)}` +
           `?t=${encodeURIComponent(stamp || '')}`;
  }
  return `/api/devices/${encodeURIComponent(deviceId)}/screenshot?t=${encodeURIComponent(stamp || '')}`;
}

/**
 * Compare two player version strings ("1.9.6", "2.3.0", "2.3.0-beta2", "v2.2"). Returns <0, 0, >0,
 * or null when either is not a version at all. A pre-release sorts BELOW its release, as semver
 * says and as the OTA server treats it (#234). Used by the Displays page to mark players behind
 * the APK this server serves (#467).
 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+](.*))?$/.exec(String(v || '').trim());
    return m ? { n: [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)], pre: m[4] || '' } : null;
  };
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] - y.n[i];
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}
