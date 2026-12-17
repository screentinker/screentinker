'use strict';

/**
 * Universal Data Sources Service for ScreenTinker.
 *
 * Handles fetching, caching, refreshing, and evaluating data sources.
 */

const { db } = require('../../db/database');
const { resolveIcalData } = require('./ical-resolver');
const { resolveWeatherData, weatherIntervalMin } = require('./weather-resolver');
const pluginRegistry = require('../plugins/registry');
const { makePluginFetch } = require('../plugins/egress');
const { decryptSecrets, fieldsForDataSource } = require('../plugins/secrets');
const { LOCAL_ROWS_SQL } = require('../replica-proxy');
const { getBuiltinType } = require('./builtin-types');

// Bound how many remote calendar feeds may be in flight at once across the whole
// process. Data source syncs (and `/test`) can fire several fetches near-simultaneously;
// without a cap a single busy workspace could exhaust sockets/descriptors against
// third-party calendar hosts.
const FETCH_CONCURRENCY = 4;
let activeFetches = 0;
const fetchWaiters = [];

async function withFetchSlot(fn) {
  if (activeFetches >= FETCH_CONCURRENCY) {
    await new Promise((resolve) => fetchWaiters.push(resolve));
  } else {
    activeFetches += 1;
  }
  try {
    return await fn();
  } finally {
    const next = fetchWaiters.shift();
    if (next) {
      // Hand the slot directly to the next waiter without decrementing/re-incrementing
      next();
    } else {
      activeFetches -= 1;
    }
  }
}

// How often a source may be re-fetched. Weather is floored at 10 minutes: Open-Meteo's current
// conditions only move every 15 minutes and it is a free, keyless service we must not hammer.
function syncIntervalMin(type, config) {
  if (type === 'weather') return weatherIntervalMin(config);
  const builtin = getBuiltinType(type);
  if (builtin) return builtin.interval(config);
  return Math.max(1, parseInt(config && config.interval_min, 10) || 15);
}

let pollTimer = null;
let ioInstance = null;

/**
 * Periodically poll and sync all due data sources across all workspaces.
 */
// Sources with a sync in flight. The poller re-selected every stale row on each tick, so fifty
// black-holing feeds (10s each, four at a time) queued fifty MORE waiters every minute behind
// the ones still waiting; an operator's own refresh then sat minutes behind background retries.
// A COUNT per source, not a flag: "Sync now" hands its image pass to the background (below), and a
// second sync of the same source that finishes first must not clear the mark while the first
// one's pass is still running.
const inFlight = new Map();
const enterFlight = (id) => inFlight.set(id, (inFlight.get(id) || 0) + 1);
const leaveFlight = (id) => { const n = (inFlight.get(id) || 1) - 1; if (n > 0) inFlight.set(id, n); else inFlight.delete(id); };

function pollDueDataSources() {
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    // Scale-out: a copied data source is fetched by the primary; its cached_data arrives by
    // replication. The replica could not decrypt its credentials anyway.
    const rows = db.prepare(`SELECT id, workspace_id, slug, name, type, config, last_fetched_at, last_status FROM data_sources WHERE ${LOCAL_ROWS_SQL('data_sources')}`).all();
    // #940: images no slide has shown for a while (or whose source is gone) are retired.
    try { require('./images').maybeSweep(); } catch (_) { /* never stops the poller */ }
    for (const row of rows) {
      if (inFlight.has(row.id)) continue;
      let config = {};
      try { config = JSON.parse(row.config || '{}'); } catch (_) {}
      const intervalMin = syncIntervalMin(row.type, config);
      const isDue = !row.last_fetched_at || (nowSec - row.last_fetched_at >= intervalMin * 60);
      if (isDue) {
        syncDataSource(row.id, true).catch(err => {
          console.warn(`[data-sources] background sync error for '${row.slug}':`, err.message);
        });
      }
    }
  } catch (e) {
    console.warn('[data-sources] pollDueDataSources error:', e.message);
  }
}

function startDataSourcesPoller(socketIo, intervalMs = 60000) {
  if (pollTimer) return;
  if (socketIo) { ioInstance = socketIo; try { require('./images').setIo(socketIo); } catch (_) { /* */ } }
  const initial = setTimeout(pollDueDataSources, 5000);
  initial.unref?.();
  pollTimer = setInterval(pollDueDataSources, intervalMs);
  pollTimer.unref?.();
}

function stopDataSourcesPoller() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

// Per-workspace forced refresh limiter. Protects background slots from being monopolized
// by rapid manual syncs in a single workspace while allowing multitenant fairness.
const forcedSyncs = new Map(); // workspaceId -> { winStart, count }
const FORCED_SYNC_WINDOW_MS = 60000;
const FORCED_SYNC_MAX_PER_WINDOW = 30; // 30 forced syncs per minute per workspace

function checkForcedSyncBudget(workspaceId, now = Date.now()) {
  if (!workspaceId) return true;
  let b = forcedSyncs.get(workspaceId);
  if (!b || (now - b.winStart) >= FORCED_SYNC_WINDOW_MS) {
    b = { winStart: now, count: 0 };
    forcedSyncs.set(workspaceId, b);
  }
  b.count++;
  return b.count <= FORCED_SYNC_MAX_PER_WINDOW;
}

/**
 * Fetch and refresh a data source by ID or row object.
 *
 * @param {string|object} sourceOrId ID or row from data_sources table
 * @param {boolean} [force=false] Force refresh ignoring cache interval
 * @returns {Promise<object>} Updated data source row with parsed cached_data
 */
/**
 * @param {object} [opts]
 * @param {boolean} [opts.imagesInBackground=false] Answer once the data is stored and let the
 *   source's image pass (#940) finish in the background; the result says `images_pending`. For
 *   "Sync now", which a person waits on: an image pass may take minutes on slow hosts.
 */
async function syncDataSource(sourceOrId, force = false, opts = {}) {
  const row = typeof sourceOrId === 'string'
    ? db.prepare('SELECT * FROM data_sources WHERE id = ?').get(sourceOrId)
    : sourceOrId;

  if (!row) {
    throw new Error('Data source not found');
  }
  // The outbound ledger attributes this refresh's requests to the source's workspace, including the
  // background poller's, which serves no request (lib/outbound-ledger.js).
  return require('../outbound-ledger').withContext({ workspaceId: row.workspace_id || null }, () => syncDataSourceRow(row, force, opts));
}

async function syncDataSourceRow(row, force, { imagesInBackground = false } = {}) {
  if (force && row.workspace_id && !checkForcedSyncBudget(row.workspace_id)) {
    // status 429 is what lib/api-errors.js answers with, so "Sync now" says why instead of a bare 500.
    throw Object.assign(new Error(`Too many manual syncs in this workspace (${FORCED_SYNC_MAX_PER_WINDOW} a minute). Wait a minute and try again.`),
      { code: 'rate-limit', status: 429 });
  }

  let config = {};
  try {
    // Decrypt secret fields for use (they are stored encrypted at rest).
    config = decryptSecrets(JSON.parse(row.config || '{}'), fieldsForDataSource(row.type));
  } catch (_) {}

  const intervalMin = syncIntervalMin(row.type, config);
  const nowSec = Math.floor(Date.now() / 1000);

  // Return existing cache if not expired and not forced
  if (!force && row.cached_data && row.last_status === 'ok' && (nowSec - row.last_fetched_at < intervalMin * 60)) {
    let parsedData = null;
    try { parsedData = JSON.parse(row.cached_data); } catch (_) {}
    return {
      ...row,
      data: parsedData,
    };
  }

  enterFlight(row.id);
  // Set when the image pass was handed to the background: it releases inFlight when it ends, so the
  // poller does not start this source again while its images are still downloading.
  let handedOff = false;
  try {
    let resolvedData = null;

    const builtin = getBuiltinType(row.type);
    if (builtin) {
      const out = await withFetchSlot(() => builtin.resolve(config, { now: new Date() }));
      resolvedData = keepUpdatedStamp(out.data, row.cached_data);
    } else if (row.type === 'ical') {
      resolvedData = await withFetchSlot(() => resolveIcalData(config));
    } else if (row.type === 'weather') {
      resolvedData = await withFetchSlot(() => resolveWeatherData(config, { now: new Date() }));
    } else {
      const plugin = pluginRegistry.getDataSource(row.type);
      if (!plugin) throw new Error(`Unsupported data source type: ${row.type}`);
      resolvedData = await withFetchSlot(() => plugin.resolve(config, {
        workspaceId: row.workspace_id,
        now: new Date(),
        log: (...args) => console.warn(`[plugin:${plugin.pluginId}]`, ...args),
        fetch: makePluginFetch(plugin.network && plugin.network.allow, { timeoutMs: 10000, maxBytes: 512 * 1024, responseType: 'text' }),
      }));
      if (resolvedData == null) {
        // Plugin signal for 304 / unchanged. Keep the previous cache; do not
        // write a sentinel and do not bump widget revisions.
        const doneSec = Math.floor(Date.now() / 1000);
        db.prepare(`
          UPDATE data_sources
          SET last_fetched_at = ?, last_status = 'ok', last_error = NULL
          WHERE id = ?
        `).run(doneSec, row.id);
        let parsedData = null;
        try { parsedData = JSON.parse(row.cached_data || 'null'); } catch (_) {}
        return {
          ...row,
          last_fetched_at: doneSec,
          last_status: 'ok',
          last_error: null,
          data: parsedData,
        };
      }
      if (typeof resolvedData !== 'object' || Array.isArray(resolvedData)) {
        throw new Error('data-source plugin must return a plain object');
      }
    }

    // Stamped when the fetch FINISHED. The pre-queue timestamp made a source that waited
    // minutes for a slot look due again on the very next tick.
    const doneSec = Math.floor(Date.now() / 1000);
    const cachedJson = JSON.stringify(resolvedData);
    const dataChanged = !row.cached_data || cachedJson !== row.cached_data;
    // All of them for the calendar widget (showsChange), the first MAX_CHANGED_KEYS for everything else.
    const allKeysChanged = dataChanged ? changedKeys(row.cached_data, resolvedData, Infinity) : [];
    const keysChanged = allKeysChanged.slice(0, MAX_CHANGED_KEYS);
    let slidesUpdated = 0;

    if (dataChanged) {
      // Data changed: update cached data and advance updated_at
      db.prepare(`
        UPDATE data_sources
        SET cached_data = ?, last_fetched_at = ?, last_status = 'ok', last_error = NULL, updated_at = ?
        WHERE id = ?
      `).run(cachedJson, doneSec, doneSec, row.id);

      // #790: for live field patch, the scalar new values of the changed keys (null on a first fill,
      // so those widgets just reload). See scalarFieldDeltas for the keying and what it leaves out.
      // The COMPLETE change list, not keysChanged: a table source changes five or six keys per column
      // (the value, sum/avg/min/max, rows_text), so two or three moving numbers passed the 10-key cap
      // and every such change skipped the patch and reloaded the slide.
      const deltaFields = row.cached_data ? scalarFieldDeltas(row.slug, allKeysChanged, resolvedData) : null;
      // Only the widgets that SHOW a changed field (#790). A first fill (no previous cache) moves them all.
      slidesUpdated = bumpDependentWidgets(row, doneSec, row.cached_data ? keysChanged : null, deltaFields, { allChanged: allKeysChanged }).length;
    } else {
      // Data did not change: update heartbeat/fetch timestamp only, do not defeat immutable cache
      db.prepare(`
        UPDATE data_sources
        SET last_fetched_at = ?, last_status = 'ok', last_error = NULL
        WHERE id = ?
      `).run(doneSec, row.id);
    }

    /*
     * #940: the images slides bind from this data (lib/data-sources/images.js), AFTER the data is
     * stored, so a slow or hostile image host can never hold back the text. A new picture therefore
     * reaches the screen one step after its words (on a changed address the slide shows the new words
     * over the last picture until the download lands, then reloads once more). Fields whose image
     * changed move the slides showing them. Never fails the sync.
     *
     * With imagesInBackground ("Sync now") the answer does not wait for it: the pass can take up to
     * the image module's syncBudgetMs plus one download when hosts are slow or the shared fetch slots
     * are busy, which is past what a proxy holds a request open for. The same pass runs, under the
     * same per-organization slots and per-minute ceiling; only the caller stops waiting.
     */
    const imagePass = async () => {
      try {
        const img = await require('./images').syncImages(row, resolvedData);
        const imageFields = img && Array.isArray(img.changedFields) ? img.changedFields : [];
        if (!imageFields.length) return 0;
        // A revision strictly after the text bump above: the same second would be the same rev, and a
        // screen that fetched the page in between would keep the old picture under it.
        const at = Math.max(Math.floor(Date.now() / 1000), dataChanged ? doneSec + 1 : 0);
        return bumpDependentWidgets(row, at, imageFields, null, { strictlyAfter: true }).length;
      } catch (e) {
        console.warn(`[data-sources] images for "${row.slug}": ${e && e.message}`);
        return 0;
      }
    };
    let imagesPending = false;
    if (imagesInBackground) {
      let work = false;
      try { work = require('./images').hasImageWork(row); } catch (_) { work = false; }
      if (work) {
        handedOff = true;
        imagesPending = true;
        imagePass().finally(() => leaveFlight(row.id));
      }
    } else {
      slidesUpdated = Math.max(slidesUpdated, await imagePass());
    }

    return {
      ...row,
      cached_data: cachedJson,
      last_fetched_at: nowSec,
      last_status: 'ok',
      last_error: null,
      updated_at: dataChanged ? doneSec : row.updated_at,
      data: resolvedData,
      changed: dataChanged,
      changed_keys: keysChanged,
      // Widgets that got a new revision, i.e. will reload on the screens playing them.
      slides_updated: slidesUpdated,
      // The image pass is still running (imagesInBackground); its slides reload when it lands.
      images_pending: imagesPending,
    };
  } catch (err) {
    console.warn(`[data-sources] Sync failed for "${row.name}" (${row.id}): ${cleanErrorText(err && err.message, 500)}`);
    const publicError = describeSyncError(err);
    const doneSec = Math.floor(Date.now() / 1000);

    // Never update updated_at on error: an upstream outage must not defeat the player's immutable cache
    db.prepare(`
      UPDATE data_sources
      SET last_status = 'error', last_error = ?, last_fetched_at = ?
      WHERE id = ?
    `).run(publicError, doneSec, row.id);

    // If we have stale cached data, return it with error status so displays keep showing something
    let staleData = null;
    if (row.cached_data) {
      try { staleData = JSON.parse(row.cached_data); } catch (_) {}
    }

    return {
      ...row,
      last_status: 'error',
      last_error: publicError,
      data: staleData,
    };
  } finally {
    if (!handedOff) leaveFlight(row.id);
  }
}

/*
 * What a sync failure looks like to the dashboard. The raw message is for the server log:
 * `blocked: blocked-ip:10.0.0.5` names the internal address a hostname resolved to,
 * `connect ECONNREFUSED 203.0.113.5:443` names a port, and both were stored in last_error and
 * shown to every workspace member, viewers included, while /test deliberately answers with a
 * fixed string for exactly that reason. One vocabulary, no addresses.
 */
/*
 * Built-in types stamp `updated` into their data. Stamped with the fetch time it would differ on
 * every sync, so every sync would look like a change, bump every bound widget's revision and
 * defeat the players' immutable render cache. It means "when this data last CHANGED": if nothing
 * else moved, the previous stamp is kept.
 */
function keepUpdatedStamp(data, prevJson) {
  if (!data || typeof data !== 'object' || !('updated' in data) || !prevJson) return data;
  let prev;
  try { prev = JSON.parse(prevJson); } catch (_) { return data; }
  if (!prev || typeof prev !== 'object' || !('updated' in prev)) return data;
  const strip = (o) => { const c = { ...o }; delete c.updated; return JSON.stringify(c); };
  return strip(data) === strip(prev) ? { ...data, updated: prev.updated } : data;
}

/*
 * Which variables a sync changed, for the dashboard's "Sync now" answer. A changed source re-renders
 * every slide bound to it, and a slide that reloads on every sync almost always means the response
 * carries something that moves on every call (a timestamp, a request id, a counter). Naming those
 * keys is what lets an operator see that without diffing JSON by hand (#790). Capped: a table
 * source can change hundreds of row keys at once and the toast only needs the first few.
 */
const MAX_CHANGED_KEYS = 10;
/** #790: the most changed fields one live patch carries; a bigger change reloads the slide instead. */
const MAX_PATCH_FIELDS = 64;
function changedKeys(prevJson, next, limit = MAX_CHANGED_KEYS) {
  let prev = {};
  try { prev = prevJson ? JSON.parse(prevJson) : {}; } catch (_) { prev = {}; }
  if (!prev || typeof prev !== 'object') prev = {};
  if (!next || typeof next !== 'object') return [];
  const out = [];
  const seen = new Set();
  for (const k of [...Object.keys(next), ...Object.keys(prev)]) {
    if (seen.has(k)) continue;
    seen.add(k);
    if (JSON.stringify(next[k]) !== JSON.stringify(prev[k])) {
      out.push(k);
      if (out.length >= limit) break;
    }
  }
  return out;
}

// "Not allowed", plus how to allow it where the operator can (a hosted tenant cannot set env).
function notAllowedMessage() {
  const config = require('../../config');
  return config.selfHosted ? 'The address is not allowed. ' + require('../ssrf-guard').privateAddressHint() : 'The address is not allowed';
}

/*
 * QA pass 9: an error can quote the data (a CSV that came back as a ZIP named its "columns"
 * \u0000\u0001PK\u0003\u0004...). Control characters (C0, DEL, C1) and lone surrogates become a
 * space, runs of whitespace one space, and the result is capped, for the Data sources page and the
 * server log alike.
 */
function cleanErrorText(v, max = 300) {
  let out = String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufffd]/g, ' ')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length > max) out = out.slice(0, Math.max(0, max - 3)).trimEnd() + '...';
  return out;
}

function describeSyncError(err) {
  if (!err) return 'Sync failed';
  // Written for the operator by the built-in resolvers (lib/data-sources/http.js UserFacingError).
  if (typeof err.userMessage === 'string' && err.userMessage) return cleanErrorText(err.userMessage, 300) || 'Sync failed';
  const m = String(err.message || '');
  if (err.name === 'SsrfError' || err.code === 'ssrf' || /^blocked:/i.test(m)) {
    return notAllowedMessage();
  }
  if (err.code === 'timeout' || /timed out/i.test(m)) {
    return 'The host did not respond in time';
  }
  if (err.code === 'size-limit' || /size limit/i.test(m)) {
    return 'The response is too large';
  }
  if (err.code === 'upstream-status' || err.statusCode || /responded (\d{3})|HTTP (\d{3})/i.test(m)) {
    const sc = err.statusCode || (m.match(/responded (\d{3})/i) || [])[1] || (m.match(/HTTP (\d{3})/i) || [])[1] || (m.match(/(\d{3})/) || [])[1];
    return sc ? `The host responded with HTTP ${sc}` : 'The host responded with an error';
  }
  if (err.code === 'too-many-redirects' || err.code === 'bad-redirect') {
    return 'The host could not be reached';
  }
  if (/No valid iCal URL/i.test(m)) {
    return 'No calendar URL or data configured';
  }
  if (err.code === 'weather-location' || /^Location not found/i.test(m)) {
    return 'The location could not be found';
  }
  if (err.code === 'weather-config' || /^Invalid weather configuration/i.test(m)) {
    return 'The weather configuration is invalid';
  }
  if (err.code === 'egress-not-allowed') {
    return notAllowedMessage();
  }
  if (/could not be parsed|parse/i.test(m)) {
    return 'The data could not be parsed';
  }
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|certificate/i.test(m)) {
    return 'The host could not be reached';
  }
  if (/Unsupported data source type/i.test(m)) {
    return 'Unsupported data source type';
  }
  return 'Sync failed';
}

/*
 * Does this widget config show any of the `changed` top-level keys of source `slugLower`?
 *
 * #790: an API that stamps "state as of <now>" on every call changed the cached data on every
 * sync, and every slide bound to the source reloaded even though it never showed that field. A
 * `{{ds:slug.key}}` tag reads exactly one top-level key (slide-render.js interpolateDataSources,
 * same key pattern as TAG_KEY_RE), so a widget whose tags all name unchanged keys has nothing new
 * to draw and keeps its revision.
 *
 * Anything we cannot see field by field moves on ANY change, as before:
 *   - `changed` null (first fill, delete, slug rename) or at the changedKeys cap (the list is cut
 *     short, so a shown key may be missing from it);
 *   - a whole-source binding (`"slug":"<slug>"`: template ds_refs, table and menu bindings);
 *   - a `{{ds:slug.` that is not a plain `{{ds:slug.key}}` tag.
 *
 * Except the calendar widget (#1002), whose whole-source binding reads only the event list
 * (lib/calendar-widget.js SHOWN_KEY_RE): it moves when one of those keys changed. `allChanged` is the
 * uncapped list when the caller has it (a sync); without it a capped list still means "maybe".
 */
// The key of a tag, `key}}` or (QA pass 9, a fallback text) `key|text}}`: m[1] is the key.
const TAG_KEY_RE = /^([a-zA-Z0-9_]+)(?:\|[^{}\r\n]{0,100})?\}\}/;
function showsChange(config, slugLower, changed, { widgetType = null, allChanged = null } = {}) {
  const cfg = String(config);
  const lower = cfg.toLowerCase();
  const tag = `{{ds:${slugLower}.`;
  const whole = lower.includes(`"slug":"${slugLower}"`);
  if (!whole && !lower.includes(tag)) return false;
  if (widgetType === 'calendar' && whole && changed != null) {
    const all = Array.isArray(allChanged) ? allChanged : changed.length < MAX_CHANGED_KEYS ? changed : null;
    if (all) {
      const { SHOWN_KEY_RE } = require('../calendar-widget');
      return all.some((k) => SHOWN_KEY_RE.test(k));
    }
  }
  if (changed == null || changed.length >= MAX_CHANGED_KEYS || whole) return true;
  // A toLowerCase that changed the length (some non-ASCII letters) would misalign the indexes below.
  if (lower.length !== cfg.length) return true;
  const keys = new Set(changed);
  // Indexes come from the lowercased copy; the key itself is read from the original, because the
  // resolver looks keys up case-sensitively (`Temp` and `temp` are different fields).
  for (let i = lower.indexOf(tag); i !== -1; i = lower.indexOf(tag, i + tag.length)) {
    const m = TAG_KEY_RE.exec(cfg.slice(i + tag.length, i + tag.length + 200));
    if (!m) return true;
    if (keys.has(m[1])) return true;
  }
  return false;
}

/*
 * Advance the revision of every widget bound to this source's slug, and push to the displays
 * playing them. widgets.updated_at IS the player's widget_rev (the snapshot copies it, the
 * device socket refreshes it at send time, the embedded cache keys on it), so this one write is
 * what makes a data change reach a screen through the immutable render cache. Used by a sync
 * that changed data and by DELETE, which used to leave players on the deleted source's last
 * values indefinitely.
 */
/*
 * #790: the scalar field deltas to push for live patching, keyed EXACTLY as the slide's data-ds
 * markers are (lowercased slug + exact key, since slugs match case-insensitively but keys do not).
 * Only scalars: an object or array is a whole-source or list binding that cannot be patched node by
 * node, so it is left out and its widgets take the normal rev reload. Returns null when nothing is
 * patchable, which the caller reads as "no field-patch, just the reload".
 */
function scalarFieldDeltas(slug, keys, data) {
  const slugLower = (slug || '').toLowerCase();
  const out = {};
  /*
   * ⚠️ ALL OR NOTHING. A patch is not additive to the reload: the player adopts the new widget_rev
   * the moment any field acks, so the playlist-update that follows is a no-op. A patch that left a
   * changed key out (an array/object, a key that became null or was removed, or a list cut short at
   * MAX_CHANGED_KEYS) therefore left that part of the slide stale until a cold reload. Any change we
   * cannot patch means no patch at all — the widgets take the normal rev reload.
   *
   * So `keys` must be the COMPLETE list of changed keys (syncDataSource passes allKeysChanged), never
   * the capped one. MAX_PATCH_FIELDS only bounds the message; more than that is a reload.
   */
  if (!keys || !keys.length || keys.length > MAX_PATCH_FIELDS) return null;
  for (const k of keys) {
    const v = data ? data[k] : undefined;
    if (v === null || v === undefined || typeof v === 'object') return null;
    // Same per-field cap the slide applies at render (slide-render MAX_FIELD_CHARS).
    out[`${slugLower}.${k}`] = String(v).slice(0, 2000);
  }
  return Object.keys(out).length ? out : null;
}

/*
 * `strictlyAfter` (#940 image passes): the revision becomes MAX(nowSec, current + 1), so a second
 * bump inside the same second as the one before still gives the screens a new revision.
 */
function bumpDependentWidgets(row, nowSec, changed = null, deltaFields = null, { strictlyAfter = false, allChanged = null } = {}) {
  try {
    const slugLower = (row.slug || '').toLowerCase();
    if (!slugLower || !row.workspace_id) return [];
    const candidateWidgets = db.prepare(`
      SELECT id, widget_type, config FROM widgets
      WHERE workspace_id = ?
    `).all(row.workspace_id);

    // `{{ds:slug.` and not `{{ds:slug`: 'room' must not bump the widgets bound to 'room-b'.
    const dependentWidgets = candidateWidgets.filter(w => {
      if (!w.config) return false;
      return showsChange(w.config, slugLower, changed, { widgetType: w.widget_type, allChanged: changed == null ? null : allChanged });
    });
    if (dependentWidgets.length === 0) return [];

    const widgetIds = dependentWidgets.map(w => w.id);
    const placeholders = widgetIds.map(() => '?').join(',');
    /*
     * #790 follow-up: each widget's updated_at before AND after the bump, for the live field patch.
     * A player's widget_rev is not updated_at: the payload adds the render epoch and media/location
     * salts (ws/deviceSocket.js), so the player cannot use the new updated_at as its rev. It shifts
     * the rev it already holds by (after - before), which a data-only change leaves exact. Read per
     * widget because strictlyAfter can give each widget a different new value.
     */
    const revsOf = () => new Map(db.prepare(`SELECT id, updated_at FROM widgets WHERE id IN (${placeholders})`).all(...widgetIds).map(r => [r.id, r.updated_at]));
    const revsBefore = revsOf();
    if (strictlyAfter) db.prepare(`UPDATE widgets SET updated_at = MAX(?, updated_at + 1) WHERE id IN (${placeholders})`).run(nowSec, ...widgetIds);
    else db.prepare(`UPDATE widgets SET updated_at = ? WHERE id IN (${placeholders})`).run(nowSec, ...widgetIds);
    const revsAfter = revsOf();
    const revs = {};
    for (const id of widgetIds) {
      const from = Number(revsBefore.get(id)), to = Number(revsAfter.get(id));
      if (Number.isFinite(from) && Number.isFinite(to)) revs[id] = [from, to];
    }

    // Push the revision change to all displays currently playing any of these widgets
    const io = ioInstance;
    const deviceNs = io?.of?.('/device');
    if (deviceNs) {
      const { buildPlaylistPayload } = require('../../ws/deviceSocket');
      const commandQueue = require('../command-queue');
      const { devicesPlayingWidget } = require('../devices-playing');

      const affectedDeviceIds = new Set();
      for (const wId of widgetIds) {
        for (const dId of devicesPlayingWidget(wId)) {
          affectedDeviceIds.add(dId);
        }
      }
      // #790: when the org has live field patch on and the change is a set of scalar field values,
      // tell the ONLINE displays the new values so they can patch the field in place. The rev bump
      // and playlist-update below still run, so offline devices, a cold reload and the immutable
      // cache all stay correct; the patch only spares an online screen the visible slide reload.
      let liveFieldPatch = false;
      if (deltaFields && Object.keys(deltaFields).length) {
        try {
          const r = db.prepare('SELECT COALESCE(o.live_field_patch, 0) AS v FROM organizations o JOIN workspaces w ON w.organization_id = o.id WHERE w.id = ?').get(row.workspace_id);
          liveFieldPatch = !!(r && r.v);
        } catch (_) { liveFieldPatch = false; }
      }
      for (const devId of affectedDeviceIds) {
        if (liveFieldPatch) {
          try {
            const r = deviceNs.adapter.rooms.get(devId);
            // `rev` stays for players that predate `revs`: they behave exactly as before.
            if (r && r.size > 0) deviceNs.to(devId).emit('device:field-patch', { rev: nowSec, revs, widgetIds, fields: deltaFields });
          } catch (_) { /* best effort; the playlist-update below is the reliable fallback */ }
        }
        commandQueue.queueOrEmitPlaylistUpdate(deviceNs, devId, buildPlaylistPayload);
      }
    }
    return widgetIds;
  } catch (bumpErr) {
    console.warn(`[data-sources] Could not push updates for dependent widgets: ${bumpErr.message}`);
    return [];
  }
}

/**
 * Get all data sources for a workspace mapped by slug synchronously from cache.
 *
 * @param {string} workspaceId Workspace ID
 * @returns {Record<string, object>} Object of slug -> dictionary data
 */
function getWorkspaceDataMapSync(workspaceId) {
  if (!workspaceId) return {};

  const rows = db.prepare('SELECT slug, cached_data FROM data_sources WHERE workspace_id = ?').all(workspaceId);
  const map = {};

  for (const r of rows) {
    try {
      const data = r.cached_data ? JSON.parse(r.cached_data) : {};
      map[r.slug] = data;
      map[r.slug.toLowerCase()] = data;
    } catch (_) {}
  }

  return map;
}

module.exports = {
  syncDataSource,
  isInFlight: (id) => inFlight.has(id),   // tests, diagnostics
  bumpDependentWidgets,
  showsChange,
  changedKeys,
  scalarFieldDeltas,
  describeSyncError,
  cleanErrorText,
  notAllowedMessage,
  getWorkspaceDataMapSync,
  withFetchSlot,
  syncIntervalMin,
  keepUpdatedStamp,
  pollDueDataSources,
  startDataSourcesPoller,
  stopDataSourcesPoller,
};
