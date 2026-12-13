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

/** An imported screen no player has ever registered on. */
function isWaitingForPlayer(d) {
  return !!d && d.status === 'provisioning' && !!d.workspace_id && !d.device_token && !d.last_heartbeat;
}

/**
 * Move the waiting screen's configuration onto the just-claimed player and delete the placeholder.
 * Runs inside the caller's transaction (the claim), which a refusal rolls back. Throws a
 * ConfigCopyRefusal (status, code, message) or a corporate refusal.
 */
function adopt(db, req, waitingId, playerId) {
  const v = configCopy.validate(db, req, { from_device_id: waitingId, to_device_id: playerId, mode: 'swap' });
  if (v.error) throw new configCopy.ConfigCopyRefusal(v.status, v.code, v.error);
  if (!isWaitingForPlayer(v.from)) {
    throw new configCopy.ConfigCopyRefusal(409, 'NOT_WAITING', `"${v.from.name}" already has a player.`);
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
  ]) {
    try { db.prepare(sql).run(waitingId); } catch (_) { /* table not on this schema */ }
  }
  require('./corporate/cleanup').removeTargets(db, 'device', waitingId);
  db.prepare('DELETE FROM devices WHERE id = ?').run(waitingId);
  return { replaced: { id: waitingId, name: v.from.name }, audience: configCopy.audience(db, [playerId]), result };
}

module.exports = { isWaitingForPlayer, adopt };
