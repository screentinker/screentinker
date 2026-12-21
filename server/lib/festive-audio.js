'use strict';

/*
 * Christmas playlist audio for the app and native players (HolidayTinker, see
 * plugins/holidaytinker/docs/PLAYLIST-AUDIO.md).
 *
 * The web player keeps one soundtrack across a run of HolidayTinker and TimeTinker items itself
 * (server/player/index.html, the #st-holiday-v1 frames). Android, Tizen and the native Linux,
 * Windows and macOS players already play a slide deck's music "bed" continuously while
 * consecutive playlist items name the same music_id (SlideAudioPlayer, ui/extras.py, ...). So for
 * those players the server gives each item of a fullscreen Christmas run the same bed, and the
 * widget page itself stays silent there (playerOwnsAudio), or the radio would play twice.
 *
 * A run is consecutive fullscreen items whose type is holidaytinker-* or timetinker-*. The first
 * HolidayTinker item with a source (a radio station or a library audio item) starts the bed; later
 * items without a source inherit it; a muted HolidayTinker item (mute, or volume 0) ends it; any
 * other item ends the run. The plugin says what a widget plays (registry widget.playlistAudio):
 * core never lists stations or reads plugin settings itself.
 */

const { db } = require('../db/database');

// Players that run the web player do their own thing (and must not get a second bed); players that
// draw a picture (Roku, e-paper) play no audio at all.
const OWN_MECHANISM = new Set(['player', 'roku', 'embedded']);
const FESTIVE = /^(holidaytinker|timetinker)-/;

// Prepared on first use, never at load: a render or a payload must not fail because of a sound.
let deviceStmt = null, widgetStmt = null, contentStmt = null;
const deviceOf = { get: (id) => (deviceStmt = deviceStmt || db.prepare('SELECT * FROM devices WHERE id = ?')).get(id) };
const widgetOf = { get: (id) => (widgetStmt = widgetStmt || db.prepare('SELECT widget_type, config, workspace_id FROM widgets WHERE id = ?')).get(id) };
const contentOf = {
  get: (id, ws) => (contentStmt = contentStmt || db.prepare('SELECT id, filepath, remote_url, mime_type FROM content WHERE id = ? AND workspace_id = ?')).get(id, ws),
};

/* Does this device play the server's bed? Its own capabilities say so (playback.slide_audio). */
function deviceTakesBed(deviceId) {
  if (!deviceId) return false;
  let dev;
  try { dev = deviceOf.get(String(deviceId)); } catch (_) { return false; }
  if (!dev || OWN_MECHANISM.has(String(dev.client_type || ''))) return false;
  try {
    const caps = require('./player-capabilities');
    return !!caps.supports(dev, 'playback.slide_audio');
  } catch (_) {
    return false;
  }
}

/*
 * What a plugin widget plays in a playlist: { stop: true }, { id, url, volume }, or null (nothing of
 * its own: inherit). Never throws.
 */
function widgetSource(widgetId) {
  let w;
  try { w = widgetOf.get(String(widgetId)); } catch (_) { return null; }
  if (!w) return null;
  let spec;
  try { spec = require('./plugins/registry').getWidget(w.widget_type); } catch (_) { spec = null; }
  if (!spec || typeof spec.playlistAudio !== 'function') return null;
  let cfg = {};
  try { cfg = JSON.parse(w.config || '{}') || {}; } catch (_) { cfg = {}; }
  let s;
  try { s = spec.playlistAudio(cfg); } catch (_) { return null; }
  if (!s || typeof s !== 'object') return null;
  if (s.stop) return { stop: true };
  const volume = Number(s.volume);
  if (!(volume > 0 && volume <= 1)) return { stop: true };
  if (typeof s.url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(s.url) && typeof s.id === 'string' && s.id) {
    return { id: s.id, url: s.url, volume };
  }
  if (typeof s.content_id === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(s.content_id)) {
    // The widget's own workspace only: another workspace's item answers nothing.
    let row;
    try { row = contentOf.get(s.content_id, w.workspace_id); } catch (_) { row = null; }
    if (!row || (row.mime_type && !/^audio\//.test(row.mime_type))) return null;
    const url = row.remote_url && /^https?:\/\//.test(row.remote_url) ? row.remote_url
      : (row.filepath ? `/uploads/content/${row.filepath}` : null);
    if (!url) return null;
    return { id: `content:${row.id}`, url, volume };
  }
  return null;
}

/* Give every item of each fullscreen Christmas run its bed (in place). Items that already carry
 * slide audio, zone items and everything else are left exactly as they were. */
function attachFestiveAudio(assignments, deviceId) {
  if (!Array.isArray(assignments) || !assignments.length || !deviceTakesBed(deviceId)) return;
  let bed = null;
  for (const a of assignments) {
    const festive = a && a.widget_id && !a.zone_id && FESTIVE.test(String(a.widget_type || '')) && !a.audio;
    if (!festive) { bed = null; continue; }
    if (/^holidaytinker-/.test(a.widget_type)) {
      const s = widgetSource(a.widget_id);
      if (s && s.stop) { bed = null; continue; }
      if (s) bed = s;
    }
    if (bed) a.audio = { music_id: `festive:${bed.id}`, music_url: bed.url, music_volume: bed.volume, festive: 1 };
  }
}

/* Should this widget page leave its audio to the player? (The page asked for by this device.) */
function playerOwnsAudio(deviceId, widgetType) {
  try { return /^holidaytinker-/.test(String(widgetType || '')) && deviceTakesBed(deviceId); } catch (_) { return false; }
}

module.exports = { attachFestiveAudio, playerOwnsAudio, deviceTakesBed };
