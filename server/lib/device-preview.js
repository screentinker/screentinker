'use strict';

/*
 * Per-display preview mode (devices.preview_mode). Decides who may take a picture of a screen.
 *
 *   auto    the default and what every display did before: the dashboard refreshes the preview on
 *           its own (device page every 5 s, Displays grid every 30 s, after a content change) and
 *           shows live video where it is enabled.
 *   manual  no automatic pictures and no live video. A person pressing the Screenshot button still
 *           gets one, and screen verification (an opt-in check of its own) keeps working.
 *   off     no pictures at all: requests are refused, frames a player sends anyway are dropped, and
 *           the stored picture is deleted when the mode is switched on. For screens that show
 *           something nobody at the dashboard should see. Screen verification and the Remote view's
 *           picture stop with it.
 *
 * Enforced on the server, not only in the dashboard: a dashboard request counts as automatic unless
 * it says it came from the button (manual: true), so an old or scripted client that keeps polling is
 * refused too.
 */

const MODES = Object.freeze(['auto', 'manual', 'off']);
const DEFAULT_MODE = 'auto';

/** The stored value of a device row, with anything unknown read as the default. */
function modeOf(device) {
  const m = device && device.preview_mode;
  return MODES.includes(m) ? m : DEFAULT_MODE;
}

/** A value from a request body: the mode, or null when it is not one. */
function parseMode(value) {
  return typeof value === 'string' && MODES.includes(value) ? value : null;
}

/** May something that runs on its own (polling, refresh after a change, live video) take a picture? */
function allowsAutomatic(device) {
  return modeOf(device) === 'auto';
}

/** May a person asking for one picture get it? */
function allowsManual(device) {
  return modeOf(device) !== 'off';
}

/** Read the mode straight from the database, for paths that hold only a device id. */
function modeForId(db, deviceId) {
  try {
    return modeOf(db.prepare('SELECT preview_mode FROM devices WHERE id = ?').get(deviceId));
  } catch (_) {
    // A database without the column yet (boot before the migration) behaves like before.
    return DEFAULT_MODE;
  }
}

module.exports = { MODES, DEFAULT_MODE, modeOf, parseMode, allowsAutomatic, allowsManual, modeForId };
