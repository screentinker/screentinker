'use strict';

/*
 * A screen imported from another server's export takes a real player (QA verify-2).
 *
 * Workspace import (routes/status.js) creates each exported screen as a row in the workspace with
 * no player behind it: its name, tags, playlist, wall seat, groups and schedules are there, but no
 * device ever registered on it. It used to hold a fresh pairing code that the dashboard told the
 * operator to "enter on each device". No player can be told a code (every player makes its own),
 * a player that happened to generate the same code was refused with register_failed for ever (the
 * UNIQUE pairing_code index), and claiming the code in the dashboard "paired" the empty row.
 *
 * So pairing is the ordinary pairing every player supports: the operator types the code the new
 * player shows, in Add screen (or on the waiting screen's card), and names the imported screen it
 * takes the place of. The new player's row is claimed as usual; then the waiting screen's whole
 * configuration moves onto it with the #980 swap (lib/device-config-copy.js: name, tags, playlist,
 * layout, wall seat and leader, groups, schedules, triggers), inside the same transaction and the
 * same corporate checks, and the emptied placeholder is deleted. The player keeps its own id and
 * token, so nothing about the player changes.
 */

const configCopy = require('./device-config-copy');

/*
 * A screen no player has ever registered on: no device token was ever issued to it and it has never
 * been seen. A workspace import creates these as 'provisioning'; a whole-server restore
 * (lib/trust/import-restore.js) as 'offline' (QA pass 7, fresh7-2: the restored organization's
 * screens showed "Offline, Never" with no way to pair a player into them). Keyed on "never had a
 * player", not on the status, so a real screen that is offline (it has a token, and a last
 * heartbeat) is never taken for one.
 */
function isWaitingForPlayer(d) {
  return !!d && (d.status === 'provisioning' || d.status === 'offline') && !!d.workspace_id && !d.device_token && !d.last_heartbeat;
}

/*
 * QA pass 7 friction: replacing a dead screen or wall panel. A screen that HAS had a player and is
 * offline now can be replaced by a new player from Add screen ("Takes the place of"): the same
 * swap as a waiting screen (name, playlist, layout, wall seat and leader role, groups, schedules,
 * triggers, overrides), then the old row goes. A mirror plays its original, so it is never one.
 */
function isReplaceableOffline(d) {
  return !!d && d.status === 'offline' && !!d.workspace_id && !d.mirror_of && !isWaitingForPlayer(d);
}

/**
 * Move the waiting screen's configuration onto the just-claimed player and delete the placeholder.
 * Runs inside the caller's transaction (the claim), which a refusal rolls back. Throws a
 * ConfigCopyRefusal (status, code, message) or a corporate refusal.
 */
function adopt(db, req, waitingId, playerId, { replaceOffline = false } = {}) {
  const v = configCopy.validate(db, req, { from_device_id: waitingId, to_device_id: playerId, mode: 'swap' });
  if (v.error) throw new configCopy.ConfigCopyRefusal(v.status, v.code, v.error);
  const replacing = replaceOffline && isReplaceableOffline(v.from);
  if (!isWaitingForPlayer(v.from) && !replacing) {
    throw new configCopy.ConfigCopyRefusal(409, 'NOT_WAITING', `"${v.from.name}" already has a player.`);
  }
  if (replacing && require('./mirrors').mirrorsOf(waitingId).length) {
    throw new configCopy.ConfigCopyRefusal(409, 'HAS_MIRRORS', `"${v.from.name}" has mirrors. Remove them first, then replace it.`);
  }
  configCopy.corporateChecks(db, req, v);
  const result = require('./corporate/guard').assertNoMandateLoss(req, [waitingId, playerId],
    () => configCopy.applyChange(db, v), configCopy.membershipText(v));
  // The placeholder now holds the new player's (empty) configuration. Nothing else names a row no
  // player ever registered on, but every table a screen delete clears is cleared here too.
  for (const sql of [
    'DELETE FROM schedules WHERE device_id = ?',
    'DELETE FROM video_wall_devices WHERE device_id = ?',
    'DELETE FROM device_group_members WHERE device_id = ?',
    "DELETE FROM trigger_assignments WHERE target_type = 'device' AND target_id = ?",
    // A replaced screen had a player: what it reported goes with its row, as a screen delete does
    // (routes/devices.js DELETE /:id). Proof of play stays, under the old id, like any deleted screen's.
    'DELETE FROM screenshots WHERE device_id = ?',
    'DELETE FROM device_telemetry WHERE device_id = ?',
    'DELETE FROM device_diagnostic_logs WHERE device_id = ?',
    'DELETE FROM device_wifi_networks WHERE device_id = ?',
  ]) {
    try { db.prepare(sql).run(waitingId); } catch (_) { /* table not on this schema */ }
  }
  require('./corporate/cleanup').removeTargets(db, 'device', waitingId);
  db.prepare('DELETE FROM devices WHERE id = ?').run(waitingId);
  return { replaced: { id: waitingId, name: v.from.name, had_player: replacing }, audience: configCopy.audience(db, [playerId]), result };
}

module.exports = { isWaitingForPlayer, isReplaceableOffline, adopt };
