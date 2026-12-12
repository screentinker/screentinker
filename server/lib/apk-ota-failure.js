'use strict';
/*
 * #1167: an Android player's APK update that cannot install, shown on the dashboard.
 *
 * Today one reason is reported: the served APK is signed by a different key than the installed
 * app (Android refuses to install it over the top; it happens when a fleet switches between a
 * local build and the release build). The player says so two ways:
 *
 *   - device:ota-status with { ota_failure: 'signature_mismatch', ota_failure_version } after any
 *     attempt, automatic or forced (players from this change on);
 *   - the device:log line "Force update: <version> not installed (dash) APK is signed by a different
 *     key than the installed app", which every 3.x player already sends after Force Update. Reading it
 *     here gives the same feedback on the players already in the field.
 *
 * The stored failure is current only while the screen still runs an app OLDER than the version
 * that failed: once it reports that version or newer, the failure is history and not shown.
 */

const FAILURES = Object.freeze(['signature_mismatch']);
const VERSION = /^\d+(?:\.\d+){1,3}$/;
const SIG_LINE = /APK is signed by a different key than the installed app/;
const FORCE_VERSION = /Force update: (\d+(?:\.\d+){1,3}) not installed/;

function cleanVersion(v) {
  return typeof v === 'string' && VERSION.test(v.trim()) ? v.trim() : null;
}

/** { code, version } from a device:log message, or null when it is not a known failure line. */
function failureFromLog(tag, message) {
  if (tag !== 'ota' || typeof message !== 'string' || !SIG_LINE.test(message)) return null;
  const m = message.match(FORCE_VERSION);
  return { code: 'signature_mismatch', version: m ? m[1] : null };
}

/** { code, version } from a device:ota-status payload; undefined when it says nothing about failures. */
function failureFromStatus(data) {
  if (!data || !Object.prototype.hasOwnProperty.call(data, 'ota_failure')) return undefined;
  if (data.ota_failure == null) return null;
  if (!FAILURES.includes(data.ota_failure)) return undefined;
  return { code: data.ota_failure, version: cleanVersion(data.ota_failure_version) };
}

/** Write it (or clear it, failure = null). Returns true when the stored failure changed. */
function record(db, deviceId, failure) {
  const before = db.prepare('SELECT ota_failure, ota_failure_version FROM devices WHERE id = ?').get(deviceId);
  if (!before) return false;
  if (!failure) {
    if (!before.ota_failure) return false;
    db.prepare('UPDATE devices SET ota_failure = NULL, ota_failure_version = NULL, ota_failure_at = NULL WHERE id = ?').run(deviceId);
    return true;
  }
  db.prepare("UPDATE devices SET ota_failure = ?, ota_failure_version = ?, ota_failure_at = strftime('%s','now') WHERE id = ?")
    .run(failure.code, failure.version, deviceId);
  return before.ota_failure !== failure.code || before.ota_failure_version !== failure.version;
}

function cmp(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10));
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return null;
    if (x !== y) return x - y;
  }
  return 0;
}

/** The failure to show for a device row, { code, version, at }, or null. */
function currentFailure(device) {
  if (!device || !FAILURES.includes(device.ota_failure)) return null;
  const v = device.ota_failure_version;
  if (v && device.app_version) {
    const c = cmp(device.app_version, v);
    if (c !== null && c >= 0) return null; // it has that version (or newer) now
  }
  return { code: device.ota_failure, version: v || null, at: device.ota_failure_at ? Number(device.ota_failure_at) : null };
}

module.exports = { FAILURES, failureFromLog, failureFromStatus, record, currentFailure };
