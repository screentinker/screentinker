'use strict';
/*
 * Device health and OS updates.
 *
 * A player that manages its own operating system (today the native Pi player, capability
 * system.os_update) reports on `device:os-health`: how many OS updates are pending and how many of
 * them are security fixes, whether the OS needs a reboot, the power supply's under-voltage and
 * throttling flags, and how the last OS upgrade went. This module:
 *
 *   - sanitizeHealth(): keeps only the fields below, typed and bounded. The report comes from a
 *     device socket, so nothing in it is trusted: a string field is capped, a list is capped, an
 *     unknown key is dropped, and the stored JSON can never grow past a few KB.
 *   - healthWarnings(): turns a stored report (plus the latest telemetry for disk and temperature)
 *     into warning CODES. The dashboard renders each code through i18n; nothing here is prose.
 *   - effectiveOsUpdate(): the policy and time a screen follows (its own, else its first group's
 *     that sets one, else the workspace default, else 'notify' at 03:00).
 *   - osUpdateCommand(): what the scheduler should send at the maintenance time, if anything.
 *
 * Policies: 'notify' only warns. 'security' installs security updates. 'all' installs every
 * pending update. Both installing policies reboot afterwards only if the OS says it needs one.
 * They run at the screen's maintenance time, which is when a reboot is least noticed.
 */

const POLICIES = Object.freeze(['notify', 'security', 'all']);
const DEFAULT_POLICY = 'notify';
const DEFAULT_TIME = '03:00';
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

// Thresholds for the warnings. A Pi's firmware starts throttling at 80 C and hard-limits at 85 C.
const HOT_C = 80;
const LOW_DISK_MB = 1024;
const LOW_DISK_RATIO = 0.05;
// An Android security patch older than this is a warning, twice as old an error. Vendors ship
// monthly or quarterly; half a year behind means the device gets no more updates.
const OLD_PATCH_DAYS = 183;
// A report older than this is not evidence of anything current: a screen that stopped reporting
// (an old player, or one that lost its helper) must not keep showing yesterday's warning as live.
const STALE_S = 3 * 24 * 3600;

function str(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  return s || null;
}
function int(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.round(n)));
}
function bool(v) { return v === true || v === 1; }
function nonNegOrNull(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}
// A Debian package name, or a Windows update by its KB number (KB5070000).
const PKG = /^(?:[a-z0-9][a-z0-9+.-]{0,99}|KB\d{6,8})$/;

function sanitizeLastUpgrade(u) {
  if (!u || typeof u !== 'object') return null;
  const mode = u.mode === 'security' || u.mode === 'all' ? u.mode : null;
  if (!mode) return null;
  const state = ['running', 'done', 'failed'].includes(u.state) ? u.state : null;
  if (!state) return null;
  return {
    mode,
    state,
    started_at: int(u.started_at, 0, 4102444800000),
    finished_at: int(u.finished_at, 0, 4102444800000),
    upgraded: int(u.upgraded, 0, 100000),
    exit_code: int(u.exit_code, -1, 255),
    rebooted: bool(u.rebooted),
    detail: str(u.detail, 500),
  };
}

/** The stored shape of a device:os-health report, or null when there is nothing usable in it. */
function sanitizeHealth(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const pw = raw.power && typeof raw.power === 'object' ? raw.power : {};
  const secPkgs = Array.isArray(raw.security_packages)
    ? raw.security_packages.filter((p) => typeof p === 'string' && PKG.test(p)).slice(0, 50)
    : [];
  return {
    os: str(raw.os, 80),
    kernel: str(raw.kernel, 80),
    // null = the player could not read the package lists (no apt, or the check failed), which is
    // different from 0 = up to date. The warnings below never treat null as either.
    updates: raw.updates == null ? null : int(raw.updates, 0, 100000),
    security_updates: raw.security_updates == null ? null : int(raw.security_updates, 0, 100000),
    security_packages: secPkgs,
    other_packages: Array.isArray(raw.other_packages)
      ? raw.other_packages.filter((p) => typeof p === 'string' && PKG.test(p)).slice(0, 50)
      : [],
    lists_age_s: raw.lists_age_s == null ? null : int(raw.lists_age_s, 0, 10 * 365 * 86400),
    reboot_required: bool(raw.reboot_required),
    reboot_reason: str(raw.reboot_reason, 120),
    power: {
      undervoltage_now: bool(pw.undervoltage_now),
      undervoltage_seen: bool(pw.undervoltage_seen),
      throttled_now: bool(pw.throttled_now),
      throttled_seen: bool(pw.throttled_seen),
      soft_temp_limit_now: bool(pw.soft_temp_limit_now),
      // Android 13+ Low Power Standby (Google TV "Optimized" energy mode): the player loses its
      // network a few seconds after the panel sleeps.
      low_power_standby: bool(pw.low_power_standby),
    },
    auto_update_supported: bool(raw.auto_update_supported),
    // Android: the date of the security patch the device runs (Build.VERSION.SECURITY_PATCH).
    security_patch: typeof raw.security_patch === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.security_patch)
      ? raw.security_patch : null,
    last_upgrade: sanitizeLastUpgrade(raw.last_upgrade),
    checked_at: int(raw.checked_at, 0, 4102444800000),
  };
}

function parseStored(text) {
  if (!text) return null;
  try { return sanitizeHealth(JSON.parse(text)); } catch { return null; }
}

/**
 * Warning codes for a screen, most serious first. `health` is a sanitised report (or null),
 * `healthAt` the epoch seconds it was stored, `telemetry` the latest telemetry row (or null).
 * Each warning: { code, level: 'error' | 'warn' | 'info', ...numbers the message needs }.
 */
function healthWarnings(health, healthAt, telemetry, nowS = Math.floor(Date.now() / 1000)) {
  const out = [];
  const fresh = health && healthAt && nowS - healthAt <= STALE_S;
  if (fresh) {
    const p = health.power || {};
    if (p.undervoltage_now) out.push({ code: 'undervoltage_now', level: 'error' });
    else if (p.undervoltage_seen) out.push({ code: 'undervoltage_seen', level: 'warn' });
    if (p.throttled_now || p.soft_temp_limit_now) out.push({ code: 'throttled_now', level: 'warn' });
    if (p.low_power_standby) out.push({ code: 'low_power_standby', level: 'warn' });
    const lu = health.last_upgrade;
    if (lu && lu.state === 'failed') out.push({ code: 'os_upgrade_failed', level: 'error', exit_code: lu.exit_code });
    if (health.reboot_required) out.push({ code: 'reboot_required', level: 'warn' });
    if (health.security_patch) {
      const days = Math.floor((nowS * 1000 - Date.parse(health.security_patch + 'T00:00:00Z')) / 86400000);
      if (days > OLD_PATCH_DAYS) {
        out.push({ code: 'old_security_patch', level: days > 2 * OLD_PATCH_DAYS ? 'error' : 'warn', patch: health.security_patch, months: Math.floor(days / 30) });
      }
    }
    if (health.security_updates > 0) {
      out.push({ code: 'os_security_updates', level: 'warn', count: health.security_updates, total: health.updates || health.security_updates });
    } else if (health.updates > 0) {
      out.push({ code: 'os_updates', level: 'info', count: health.updates });
    }
  }
  if (telemetry) {
    const free = Number(telemetry.storage_free_mb), total = Number(telemetry.storage_total_mb);
    // What the player's own media cache holds (Android only, null elsewhere). Carried on low_disk so
    // the warning says whether ScreenTinker is what filled the disk, not only that it is full.
    const cache = nonNegOrNull(telemetry.cache_mb);
    const content = nonNegOrNull(telemetry.content_mb);
    const onDrive = telemetry.media_storage === 'external';
    if (Number.isFinite(free) && Number.isFinite(total) && total > 0
        && (free < LOW_DISK_MB || free / total < LOW_DISK_RATIO)) {
      const w = { code: 'low_disk', level: free < LOW_DISK_MB / 4 ? 'error' : 'warn', free_mb: Math.round(free) };
      // On a drive, the TV's own storage holds none of the media: saying "uses N MB" would blame it.
      if (cache != null && !onDrive) w.cache_mb = cache;
      out.push(w);
    }
    /*
     * THE ASSIGNED CONTENT CAN NEVER FIT. A player can make room by deleting media nothing uses
     * (CacheJanitor), so the room it has for this screen's content is the free space plus its whole
     * cache. When the content is bigger than that, downloads fail forever and reinstalling or
     * "cleaning" the TV only buys the time it takes to fill up again; the fixes are smaller files,
     * fewer items, or the media on a USB drive. Measured on the volume the media is on.
     */
    const roomFree = onDrive ? nonNegOrNull(telemetry.media_free_mb) : (Number.isFinite(free) ? free : null);
    if (content != null && content > 0 && cache != null && roomFree != null && content > roomFree + cache) {
      out.push({ code: 'content_too_big', level: 'error', content_mb: content, room_mb: Math.round(roomFree + cache) });
    }
    const temp = Number(telemetry.temperature_c);
    if (telemetry.temperature_c != null && Number.isFinite(temp) && temp >= HOT_C) {
      out.push({ code: 'hot', level: 'warn', temperature_c: Math.round(temp) });
    }
  }
  const rank = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

function validPolicy(v) { return POLICIES.includes(v); }
function validTime(v) { return HHMM.test(String(v)); }

/** The workspace's default OS update policy and time, or nulls. */
function workspaceOsUpdate(db, workspaceId) {
  if (!workspaceId) return { policy: null, time: null };
  let row = null;
  try {
    row = db.prepare('SELECT os_update_policy, os_update_time FROM workspaces WHERE id = ?').get(workspaceId);
  } catch { row = null; }
  return {
    policy: row && validPolicy(row.os_update_policy) ? row.os_update_policy : null,
    time: row && row.os_update_time && validTime(row.os_update_time) ? row.os_update_time : null,
  };
}

/**
 * { policy, time, source: 'device' | 'group' | 'workspace' | 'default' } for a device row. Each of
 * policy and time resolves on its own along the same chain: the screen, its first group (by
 * created_at) that sets one, the workspace default, then notify at 03:00. `source` names where the
 * policy came from. `wsDefault` lets a caller that resolves many screens of one workspace pass the
 * workspace's { policy, time } once instead of reading it per screen.
 */
function effectiveOsUpdate(db, device, wsDefault) {
  let policy = validPolicy(device.os_update_policy) ? device.os_update_policy : null;
  let time = device.os_update_time && validTime(device.os_update_time) ? device.os_update_time : null;
  let source = policy ? 'device' : 'default';
  if (!policy || !time) {
    let rows = [];
    try {
      rows = db.prepare(`
        SELECT g.os_update_policy, g.os_update_time
        FROM device_groups g JOIN device_group_members m ON m.group_id = g.id
        WHERE m.device_id = ? AND (g.os_update_policy IS NOT NULL OR g.os_update_time IS NOT NULL)
        ORDER BY g.created_at ASC
      `).all(device.id);
    } catch { rows = []; }
    for (const g of rows) {
      if (!policy && validPolicy(g.os_update_policy)) { policy = g.os_update_policy; source = 'group'; }
      if (!time && g.os_update_time && validTime(g.os_update_time)) time = g.os_update_time;
      if (policy && time) break;
    }
  }
  if (!policy || !time) {
    const ws = wsDefault || workspaceOsUpdate(db, device.workspace_id);
    if (!policy && ws.policy) { policy = ws.policy; source = 'workspace'; }
    if (!time && ws.time) time = ws.time;
  }
  return { policy: policy || DEFAULT_POLICY, time: time || DEFAULT_TIME, source };
}

/**
 * Would clearing a policy (setting it to "Inherit", null) start or change automatic installs on any
 * screen? Inheriting only ever reaches a policy someone already chose (a group's, the workspace
 * default) or 'notify', so the answer depends on what each affected screen RESOLVES to: true when
 * one of them would end up on a STRONGER policy than it follows now (notify < security < all).
 *
 * `apply` makes the change on `db`; it runs inside a transaction that is always rolled back, so the
 * answer is read from the real resolution chain (the screen, its groups by created_at, the
 * workspace) without writing anything. `deviceIds` are the screens the change can affect.
 */
const ROLLBACK = Symbol('rollback');
const STRENGTH = { notify: 0, security: 1, all: 2 };
function inheritTurnsOnInstalls(db, deviceIds, apply) {
  if (!deviceIds.length) return false;
  const rows = () => deviceIds
    .map((id) => db.prepare('SELECT id, workspace_id, os_update_policy, os_update_time FROM devices WHERE id = ?').get(id))
    .filter(Boolean);
  const before = new Map(rows().map((d) => [d.id, effectiveOsUpdate(db, d).policy]));
  let turnsOn = false;
  try {
    db.transaction(() => {
      apply();
      turnsOn = rows().some((d) => {
        // Stronger only: notify < security < all. Falling back from 'all' to 'security' installs less.
        return STRENGTH[effectiveOsUpdate(db, d).policy] > STRENGTH[before.get(d.id)];
      });
      throw ROLLBACK;
    })();
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return turnsOn;
}

/**
 * What to send at the maintenance time: { mode } or null. Only for a policy that installs, and
 * only when the latest fresh report says there is something to install for it. No report (an old
 * player, or one whose check failed) sends nothing: an upgrade is never fired blind.
 */
function osUpdateCommand(policy, health, healthAt, nowS = Math.floor(Date.now() / 1000)) {
  if (policy !== 'security' && policy !== 'all') return null;
  if (!health || !healthAt || nowS - healthAt > STALE_S) return null;
  if (health.last_upgrade && health.last_upgrade.state === 'running') return null;
  const pending = policy === 'security' ? health.security_updates : health.updates;
  if (!(pending > 0)) return null;
  return { mode: policy };
}

module.exports = {
  POLICIES, DEFAULT_POLICY, DEFAULT_TIME, STALE_S, HOT_C, LOW_DISK_MB,
  sanitizeHealth, parseStored, healthWarnings, effectiveOsUpdate, workspaceOsUpdate, osUpdateCommand, validPolicy, validTime,
  inheritTurnsOnInstalls,
};
