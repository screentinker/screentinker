'use strict';

/*
 * "Now serving" queues and curbside locations carried by an export, created again on import.
 *
 * QA pass 8 (fresh8-2) for the workspace export (routes/status.js handleImport), QA pass 9
 * (verify9-3) for the organization and whole-server restore (lib/trust/import-restore.js). Both use
 * these, so the two moves cannot disagree:
 *
 *   - Only the settings travel (name, timezone, daily limit, sound; spots and words). Never the
 *     customer and staff links (credentials: the export drops them by name), never tickets or
 *     check-ins. A queue or location is created with the normal service, so it gets new links and
 *     today's numbers start again at 1.
 *   - A "Now serving" or curbside widget is pointed at the queue or location created from the one it
 *     showed. One that showed something not created here loses the id (it shows nothing until one is
 *     picked) rather than keep an id of the old server, which could name nothing or, on a server that
 *     has it, someone else's queue.
 */

const { isRealTimezone } = require('./device-timezone');

/** Create a queue from an exported row's settings. `id` (optional) is the id it must get. */
function recreateQueue(db, q, { workspaceId, userId, id }) {
  const made = require('./queue/service').create(db, {
    id, workspaceId, name: q.name, timezone: isRealTimezone(q.timezone) ? q.timezone : undefined, maxPerDay: q.max_per_day, userId,
  });
  if (q.sound_on === 0 || q.sound_on === false) db.prepare('UPDATE queues SET sound_on = 0 WHERE id = ?').run(made.id);
  return made;
}

/** Create a curbside location from an exported row's settings. `id` (optional) as above. */
function recreateLocation(db, l, { workspaceId, userId, id }) {
  const csvc = require('./curbside/service');
  const base = { id, workspaceId, name: l.name, timezone: isRealTimezone(l.timezone) ? l.timezone : undefined, userId };
  let spots = l.spots;
  if (typeof spots === 'string') { try { spots = JSON.parse(spots); } catch (_) { spots = undefined; } }
  let made;
  try { made = csvc.create(db, { ...base, spots: Array.isArray(spots) && spots.length ? spots : undefined }); } catch (_) { made = csvc.create(db, base); }   // spots this server refuses: 1..10
  let texts = l.texts;
  if (typeof texts === 'string') { try { texts = JSON.parse(texts); } catch (_) { texts = null; } }
  if (texts && typeof texts === 'object' && !Array.isArray(texts) && Object.keys(texts).length) {
    try { made = csvc.update(db, made, { texts }); } catch (_) { /* invalid texts: the defaults */ }
  }
  return made;
}

/* The config key of each widget type that names a queue or a location. */
const WIDGET_KEYS = { queue: 'queue_id', curbside: 'location_id' };

/**
 * Point a queue or curbside widget's config at what was created here. `lookup(id)` gives the id to
 * use, or a falsy value when nothing was created for it. Returns { config, dropped }: `dropped` is
 * the id the widget named when it was removed (null otherwise). Other widget types, and configs
 * without the key or that are not JSON, come back unchanged.
 */
function relinkWidgetConfig(type, config, lookup) {
  const key = WIDGET_KEYS[type];
  if (!key) return { config, dropped: null };
  let obj;
  try { obj = typeof config === 'string' ? JSON.parse(config) : config; } catch (_) { return { config, dropped: null }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !obj[key]) return { config, dropped: null };
  const from = String(obj[key]);
  const to = lookup(from);
  const out = { ...obj };
  let dropped = null;
  if (to) out[key] = to;
  else { delete out[key]; dropped = from; }
  return { config: JSON.stringify(out), dropped };
}

module.exports = { recreateQueue, recreateLocation, relinkWidgetConfig, WIDGET_KEYS };
