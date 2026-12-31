/*
 * Device health (server lib/device-health.js), shared by the screens list and the screen's page:
 * the text of each warning code and the mark that says how bad the worst one is.
 *
 * The mark: a red ✕ for an error (power failing now, a failed OS update, a security patch over a
 * year old: the screen needs someone), an orange ⚠ for a warning. Plain "updates available" is an
 * info and gets no mark. Every value goes through t() with numbers, and callers esc() the text.
 */
import { t } from '../i18n.js';

export const HEALTH_COLOR = { error: 'danger', warn: 'warning', info: 'text-muted' };

export function healthWarningText(w) {
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  // A size reported in MB, shown in GB from 1 GB up (content sizes run to gigabytes).
  const size = (mb) => (n(mb) >= 1024 ? `${(n(mb) / 1024).toFixed(1)} GB` : `${Math.round(n(mb))} MB`);
  switch (w.code) {
    case 'os_security_updates': return t('device.health.w.os_security_updates', { count: n(w.count), total: n(w.total) });
    case 'os_updates': return t('device.health.w.os_updates', { count: n(w.count) });
    case 'low_disk': return w.cache_mb != null
      ? t('device.health.w.low_disk_cache', { mb: n(w.free_mb), cache: size(w.cache_mb) })
      : t('device.health.w.low_disk', { mb: n(w.free_mb) });
    case 'content_too_big': return t('device.health.w.content_too_big', { content: size(w.content_mb), room: size(w.room_mb) });
    case 'hot': return t('device.health.w.hot', { c: n(w.temperature_c) });
    case 'os_upgrade_failed': return t('device.health.w.os_upgrade_failed', { code: n(w.exit_code) });
    case 'old_security_patch': return t('device.health.w.old_security_patch', { patch: String(w.patch || ''), months: n(w.months) });
    default: return t('device.health.w.' + String(w.code).replace(/[^a-z_]/g, ''));
  }
}

/** Someone already dealt with it: snoozed, or covered by the organization's risk acceptance (lib/os-risk.js). */
const settled = (w) => !!w.risk && (w.risk.state === 'snoozed' || w.risk.state === 'accepted');

/**
 * The warnings that deserve a mark (errors and warnings, not infos), or []. A snoozed or accepted one
 * does not, until the snooze or the acceptance ends (#1375). The Health tab still lists it.
 */
export function markedWarnings(device) {
  return Array.isArray(device && device.health_warnings)
    ? device.health_warnings.filter((w) => w && (w.level === 'error' || w.level === 'warn') && !settled(w))
    : [];
}

/** 'error', 'warn' or null: the worst level among the marked warnings. */
export function worstLevel(device) {
  const ws = markedWarnings(device);
  if (!ws.length) return null;
  return ws.some((w) => w.level === 'error') ? 'error' : 'warn';
}

/** The ✕ (error) or ⚠ (warn) icon as an inline SVG, in the level's colour. '' for no level. */
export function healthIcon(level, size = 14) {
  if (level === 'error') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" style="flex:none;color:var(--danger)"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="M8 8l8 8M16 8l-8 8" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>`;
  }
  if (level === 'warn') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" style="flex:none;color:var(--warning)"><path d="M12 2L1 21h22L12 2z" fill="currentColor"/><path d="M12 9v5" stroke="#000" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.5" r="1.4" fill="#000"/></svg>`;
  }
  return '';
}
