'use strict';

/*
 * Per-display switches for the two ways a dashboard user can operate a screen from afar
 * (devices.remote_enabled, devices.terminal_enabled).
 *
 *   remote_enabled    the Remote tab: a remote session, touches and keys. Off: the tab is hidden
 *                     and the server refuses remote-start, remote-touch and remote-key. Stopping a
 *                     session is never refused, so one that was running can always end.
 *   terminal_enabled  the Terminal tab: the one-shot `shell` command and the interactive terminal
 *                     (system.pty). Off: both parts of the tab are hidden and the server refuses the
 *                     `shell` command on every path (lib/device-command.js) and every pty-open.
 *
 * Both default to on (1), which is what every display had before these switches existed. Only an
 * explicit 0 switches a capability off, so a row from before the migration behaves as before.
 */

function remoteAllowed(device) {
  return !(device && Number(device.remote_enabled) === 0);
}

function terminalAllowed(device) {
  return !(device && Number(device.terminal_enabled) === 0);
}

/** Read one switch straight from the database, for paths that hold only a device id. */
function readFlags(db, deviceId) {
  try {
    return db.prepare('SELECT remote_enabled, terminal_enabled FROM devices WHERE id = ?').get(deviceId) || null;
  } catch (_) {
    // A database without the columns yet (boot before the migration) behaves like before.
    return null;
  }
}

module.exports = { remoteAllowed, terminalAllowed, readFlags };
