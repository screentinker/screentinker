'use strict';

/*
 * A widget's config as the API accepts it, and the repair of rows stored before it was checked.
 *
 * config is an object. GET /api/widgets returns it JSON-encoded (a string, see the Widget schema),
 * so the usual integrator round trip (GET, change a field, PUT) sends that string back. POST and
 * PUT used to store JSON.stringify(whatever arrived): the string was encoded a second time, the
 * renderer read a string instead of an object and the screen lost the widget's content. A string
 * that parses to an object is therefore taken as that object (stored once); anything else that is
 * not an object (a plain string, a number, an array, a boolean) is refused.
 */

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The config a request body carries: { value } (undefined or null when absent, which the caller
 * treats as "not sent") or { error }.
 */
function configFromBody(config) {
  if (config === undefined || config === null) return { value: config };
  if (isPlainObject(config)) return { value: config };
  if (typeof config === 'string') {
    let parsed;
    try { parsed = JSON.parse(config); } catch { parsed = undefined; }
    if (isPlainObject(parsed)) return { value: parsed };
  }
  return { error: 'config must be an object' };
}

/**
 * A stored config column that holds a JSON string of an object (encoded twice, or more), decoded
 * to the object's JSON text; null when the value is anything else, which is left as it is.
 */
function decodeOverEncoded(text) {
  if (typeof text !== 'string') return null;
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (typeof v !== 'string') return null;
  for (let i = 0; i < 5 && typeof v === 'string'; i++) {
    try { v = JSON.parse(v); } catch { return null; }
  }
  return isPlainObject(v) ? JSON.stringify(v) : null;
}

/**
 * Repair widgets.config, and the config inside widgets.draft_config, where it was stored as a JSON
 * string of an object. Anything else is left untouched. Returns the number of rows changed.
 */
function repairOverEncodedConfigs(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(widgets)').all().map((c) => c.name));
  if (!cols.has('config')) return 0;
  let changed = 0;
  const setConfig = db.prepare('UPDATE widgets SET config = ? WHERE id = ?');
  const setDraft = cols.has('draft_config') ? db.prepare('UPDATE widgets SET draft_config = ? WHERE id = ?') : null;
  db.transaction(() => {
    // A JSON string starts with a double quote; an object (the normal case) never does.
    for (const r of db.prepare(`SELECT id, config FROM widgets WHERE config LIKE '"%'`).all()) {
      const fixed = decodeOverEncoded(r.config);
      if (fixed !== null) { setConfig.run(fixed, r.id); changed++; }
    }
    if (setDraft) {
      for (const r of db.prepare(`SELECT id, draft_config FROM widgets WHERE draft_config IS NOT NULL`).all()) {
        let d;
        try { d = JSON.parse(r.draft_config); } catch { continue; }
        if (!isPlainObject(d) || typeof d.config !== 'string') continue;
        const fixed = decodeOverEncoded(JSON.stringify(d.config));
        if (fixed === null) continue;
        d.config = JSON.parse(fixed);
        setDraft.run(JSON.stringify(d), r.id);
        changed++;
      }
    }
  })();
  return changed;
}

module.exports = { configFromBody, decodeOverEncoded, repairOverEncodedConfigs, isPlainObject };
