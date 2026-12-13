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
 * A config value already parsed from storage (a revision state's config, a draft's config): a
 * string that decodes, once or more, to an object is that object, by the same rule as
 * decodeOverEncoded. Anything else is returned as it is.
 */
function configObject(v) {
  if (typeof v !== 'string') return v;
  const fixed = decodeOverEncoded(JSON.stringify(v));
  return fixed === null ? v : JSON.parse(fixed);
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

/**
 * Repair the config inside widget revision states (revisions.state, resource_type 'widget') stored
 * as a JSON string of an object, so restoring such a revision and publishing it cannot write the
 * double-encoded config back. The state hash is recomputed, and a submission bound to that
 * revision with its old hash is moved to the new one in the same transaction: the reviewed content
 * is the same, only its encoding changed, so a pending review is neither lost nor transferred to
 * anything else. Returns the number of revisions changed.
 */
function repairOverEncodedRevisionConfigs(db, hashState) {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'revisions'").get();
  if (!has) return 0;
  const hasSubs = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'submissions'").get();
  const setRev = db.prepare('UPDATE revisions SET state = ?, state_hash = ? WHERE id = ?');
  const setSub = hasSubs ? db.prepare('UPDATE submissions SET state_hash = ? WHERE revision_id = ? AND state_hash = ?') : null;
  let changed = 0;
  db.transaction(() => {
    for (const r of db.prepare("SELECT id, state, state_hash FROM revisions WHERE resource_type = 'widget'").all()) {
      let st;
      try { st = JSON.parse(r.state); } catch { continue; }
      if (!isPlainObject(st) || typeof st.config !== 'string') continue;
      const cfg = configObject(st.config);
      if (!isPlainObject(cfg)) continue;
      st.config = cfg;
      const hash = hashState(st);
      setRev.run(JSON.stringify(st), hash, r.id);
      if (setSub) setSub.run(hash, r.id, r.state_hash);
      changed++;
    }
  })();
  return changed;
}

module.exports = {
  configFromBody, decodeOverEncoded, configObject, repairOverEncodedConfigs, repairOverEncodedRevisionConfigs, isPlainObject,
};
