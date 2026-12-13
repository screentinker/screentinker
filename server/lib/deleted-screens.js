'use strict';

/*
 * Screens whose rows a tenant delete took (an account, a workspace, an organization:
 * lib/user-deletion.js afterCommit) are told at once, exactly as DELETE /api/devices/:id tells one:
 * device:unpaired { reason: 'deleted' }. That reason is what lets a player wipe its downloads and go
 * back to pairing. The not_found a later register gets is also what a restored backup or an
 * unreplicated edge says, so players never wipe on that, and without this a connected screen played
 * the deleted tenant's content until it happened to restart.
 *
 * ws/deviceSocket.js hands over the /device namespace when the socket server starts; before that (and
 * in scripts and tests without sockets) this does nothing.
 */

let deviceNs = null;

function setDeviceNamespace(ns) { deviceNs = ns || null; }

function tellDeleted(deviceIds) {
  if (!deviceNs || !Array.isArray(deviceIds)) return 0;
  let told = 0;
  for (const id of deviceIds) {
    if (typeof id !== 'string' || !id) continue;
    try { deviceNs.to(id).emit('device:unpaired', { reason: 'deleted' }); told++; } catch (_) { /* best effort */ }
  }
  return told;
}

module.exports = { setDeviceNamespace, tellDeleted };
