'use strict';

/*
 * "Preload the next item", a per-display setting (devices.preload_mode, docs/player-preload.md).
 *
 *   null     Standard: the player does what it did before the setting existed (the web player
 *            decodes the next image ahead, Android preloads nothing). Every existing screen.
 *   'off'    Nothing is prepared ahead.
 *   'images' The next image is decoded and the next slide built ahead, its videos showing their
 *            first frame (lib/video-poster.js) without loading.
 *   'all'    As 'images', and the next video is warmed up as well.
 *
 * Group sync keeps its own double buffer whatever this says: that one is part of staying in step.
 */

const PRELOAD_MODES = Object.freeze(['off', 'images', 'all']);

/*
 * A value from the API or the database. Returns the stage, null for Standard (null, undefined or
 * ''), or undefined for anything else, so a caller can refuse it instead of guessing.
 */
function parsePreloadMode(v) {
  if (v === null || v === undefined || v === '') return null;
  return typeof v === 'string' && PRELOAD_MODES.includes(v) ? v : undefined;
}

module.exports = { PRELOAD_MODES, parsePreloadMode };
