'use strict';

/*
 * Home Assistant data source (#1005): the state of a few named entities (a sensor, the weather, who
 * is home, what a media player is playing) as {{ds:slug.<field>}} values for slides and widgets.
 *
 * READ-ONLY. The only request this file ever makes is `GET <base>/api/states/<entity_id>`, once per
 * entity on the list. No service calls, no websocket, no template rendering, never `GET /api/states`
 * (that answers with EVERY entity, and the list is the operator's statement of what may be shown).
 *
 * config:
 *   url           the Home Assistant address, e.g. http://homeassistant.local:8123
 *   access_token  a long-lived access token (profile, Security tab)              (secret)
 *   entities      the allow-list: entity ids, as an array or "a.b, c.d" text (≤ MAX_ENTITIES)
 *   interval_min  refresh, floored at 1 minute, or 5 with more than BUSY_ENTITIES entities
 *
 * The token is encrypted at rest, redacted on every read and scrubbed from replication by the
 * generic data-source machinery (builtin-types `fields`, plugins/secrets.js, mesh scrubJson). Here
 * the rules are: it only ever travels to the configured origin (redirects are refused, so it is
 * never re-sent anywhere else), and no message built here contains it.
 *
 * Every request goes through lib/data-sources/http.js → lib/ssrf-guard.js. A Home Assistant on the
 * LAN is reachable only when an administrator allowed it (OUTBOUND_ALLOW_HOSTS, see
 * docs/outbound-requests.md); nothing here widens that.
 *
 * FIELDS. An entity id `sensor.kitchen_temperature` becomes the prefix `sensor_kitchen_temperature`:
 *   <prefix>            the state with its unit, ready to show ("21.5 °C"); '' when unavailable
 *   <prefix>_state      the raw state ("21.5", "on", "home", "playing")
 *   <prefix>_unit       unit_of_measurement, or ''
 *   <prefix>_name       friendly_name, or the entity id
 *   <prefix>_available  'yes' or 'no' (state is unavailable / unknown, or the entity is missing)
 *   <prefix>_changed    last_changed (ISO time)
 *   <prefix>_<attr>     each attribute on ATTRIBUTES below that the entity has, scalars only
 * plus entity_count, missing (entity ids Home Assistant did not know) and updated.
 * If two names ever clash, the earlier kind in that list wins, and an earlier entity wins a tie.
 */

const { fetchText, checkHttpUrl, UserFacingError } = require('./http');

const MAX_ENTITIES = 40;
const MAX_VALUE = 500;
const PARALLEL = 4;
// A whole sync runs inside one of the service's few process-wide fetch slots (service.js
// withFetchSlot), so it must not hold one for long: every GET is capped at GET_TIMEOUT_MS and the
// whole sync at DEADLINE_MS. At the deadline the sync fails (and so gives the slot back) at once and
// starts no more requests; each GET's own timeout is clipped to the time left, so ssrf-guard tears
// down any still open at about the same moment (fetchText takes no AbortSignal).
const GET_TIMEOUT_MS = 8000;
const DEADLINE_MS = 20000;
// Each sync is one request per entity, so a long list may not be asked for every minute.
const BUSY_ENTITIES = 10;
const BUSY_MIN_INTERVAL = 5;
// Home Assistant's own rule (homeassistant/core.py valid_entity_id): lowercase letters, digits
// and underscores, one dot, no leading / trailing / double underscore. The path we build is made
// of this and nothing else, so no entity id can reach another endpoint.
const ENTITY_RE = /^(?!.*__)(?!_)[a-z0-9_]+(?<!_)\.(?!_)[a-z0-9_]+(?<!_)$/;
// Long-lived access tokens are JWTs. Blank on an edit means "keep the saved one".
const TOKEN_RE = /^[A-Za-z0-9_\-.]{20,2048}$/;

/*
 * The attributes passed on. A fixed list rather than "every attribute": a camera or media player
 * carries `access_token` and an `entity_picture` URL with a token in it, a person or device tracker
 * carries GPS coordinates. None of those belongs on a screen, so only these names are read.
 * Left out on purpose, besides those: a zone's latitude/longitude/radius (where the home is), a
 * person's user_id and device_trackers, a calendar event's description and location (meeting links,
 * dial-in codes, addresses), media_content_id (a path or URL, sometimes signed) and an alarm
 * panel's changed_by (a person's name). Weather forecasts are not an attribute any more (Home
 * Assistant 2024.3 moved them behind a service call, which this read-only source never makes).
 */
const ATTRIBUTES = Object.freeze([
  'device_class', 'icon',
  // sensors, batteries (device trackers say `battery`), climate, humidifiers
  'battery_level', 'battery', 'action', 'current_temperature', 'temperature', 'target_temp_high', 'target_temp_low',
  'current_humidity', 'humidity', 'hvac_action', 'hvac_mode', 'preset_mode', 'fan_mode',
  // weather
  'pressure', 'wind_speed', 'wind_bearing', 'wind_gust_speed', 'visibility', 'dew_point',
  'cloud_coverage', 'uv_index', 'apparent_temperature', 'temperature_unit', 'pressure_unit',
  'wind_speed_unit', 'visibility_unit', 'precipitation_unit', 'ozone', 'attribution',
  // media players
  'media_title', 'media_artist', 'media_album_name', 'media_series_title', 'media_season', 'media_episode',
  'media_channel', 'app_name', 'source',
  'volume_level', 'is_volume_muted',
  // lights, covers, fans
  'brightness', 'color_temp_kelvin', 'current_position', 'percentage',
  // calendars: the current or next event (its title and times; never its description or location)
  'message', 'start_time', 'end_time', 'all_day',
  // events (a doorbell's last press)
  'event_type',
  // sun, timers, counters, inputs
  'next_rising', 'next_setting', 'next_dawn', 'next_dusk', 'rising', 'elevation', 'azimuth', 'remaining', 'duration', 'finishes_at',
  'minimum', 'maximum', 'step', 'min', 'max',
]);

/** "a.b, c.d" or ['a.b'] → trimmed, lowercased, de-duplicated ids (validity checked separately). */
function entityList(v) {
  const raw = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[\s,;]+/);
  const out = [];
  for (const x of raw) {
    const s = String(x == null ? '' : x).trim().toLowerCase();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

const prefixOf = (id) => id.replace('.', '_');

/** The base URL to call, or null: http(s), no credentials, no query or fragment, no trailing slash. */
function baseUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (u.search || u.hash) return null;
  return u.origin + u.pathname.replace(/\/+$/, '');
}

function validateHomeAssistantConfig(c) {
  if (!c || typeof c !== 'object') return 'Config must be an object';
  const bad = checkHttpUrl(c.url, 'The Home Assistant address');
  if (bad) return bad;
  if (!baseUrl(c.url)) return 'Enter the Home Assistant address without a query, e.g. http://homeassistant.local:8123';
  if (c.access_token != null && c.access_token !== '' && !TOKEN_RE.test(String(c.access_token).trim())) {
    return 'That does not look like a Home Assistant long-lived access token. Copy it again from your profile (Security tab).';
  }
  const ids = entityList(c.entities);
  if (!ids.length) return 'List at least one entity id, e.g. sensor.kitchen_temperature';
  if (ids.length > MAX_ENTITIES) return `List at most ${MAX_ENTITIES} entities`;
  const prefixes = new Map();
  for (const id of ids) {
    if (id.length > 255 || !ENTITY_RE.test(id)) return `"${id.slice(0, 80)}" is not an entity id. It looks like sensor.kitchen_temperature.`;
    const p = prefixOf(id);
    if (prefixes.has(p)) return `${prefixes.get(p)} and ${id} would have the same field names. Remove one of them.`;
    prefixes.set(p, id);
  }
  if (c.interval_min != null && c.interval_min !== '') {
    const n = parseInt(c.interval_min, 10);
    if (!(n >= 1)) return 'The refresh interval must be at least 1 minute';
    if (n < minIntervalMin(c)) return `With more than ${BUSY_ENTITIES} entities the refresh interval must be at least ${BUSY_MIN_INTERVAL} minutes: each sync asks Home Assistant once per entity.`;
  }
  return null;
}

/** The shortest refresh allowed: 1 minute, or BUSY_MIN_INTERVAL for a list longer than BUSY_ENTITIES. */
function minIntervalMin(c) {
  return entityList(c && c.entities).length > BUSY_ENTITIES ? BUSY_MIN_INTERVAL : 1;
}

/** The refresh actually used (builtin-types `interval`): 5 minutes by default, never below the floor. */
function homeAssistantIntervalMin(c) {
  return Math.max(minIntervalMin(c), parseInt(c && c.interval_min, 10) || 5);
}

const tooSlow = () => new UserFacingError('Home Assistant answered too slowly. The screens keep the last values; the next sync tries again.', 'timeout');

const clip = (v) => (typeof v === 'string' ? v.slice(0, MAX_VALUE) : v);
const scalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const UNAVAILABLE = new Set(['unavailable', 'unknown', '']);

/** One entity's answer → its fields, in the three priority groups the header describes. */
function entityFields(id, st) {
  const p = prefixOf(id);
  const attrs = st && st.attributes && typeof st.attributes === 'object' && !Array.isArray(st.attributes) ? st.attributes : {};
  const state = st && scalar(st.state) && st.state !== null ? String(st.state) : '';
  const unit = typeof attrs.unit_of_measurement === 'string' ? attrs.unit_of_measurement : '';
  const available = !!st && !UNAVAILABLE.has(state);
  const display = available ? (unit ? `${state} ${unit}`.trim() : state) : '';
  const own = {
    [`${p}_state`]: clip(state),
    [`${p}_unit`]: clip(unit),
    [`${p}_name`]: clip(typeof attrs.friendly_name === 'string' && attrs.friendly_name ? attrs.friendly_name : id),
    [`${p}_available`]: available ? 'yes' : 'no',
    [`${p}_changed`]: st && typeof st.last_changed === 'string' ? clip(st.last_changed) : '',
  };
  const extra = {};
  // A person's `source` is the device_tracker entity locating them (a phone's id): media players only.
  const domain = id.split('.')[0];
  for (const a of ATTRIBUTES) {
    if (a === 'source' && (domain === 'person' || domain === 'device_tracker')) continue;
    if (!Object.prototype.hasOwnProperty.call(attrs, a)) continue;
    const v = attrs[a];
    if (v === null || v === undefined || !scalar(v)) continue;
    extra[`${p}_${a}`] = clip(v);
  }
  return { display: { [p]: clip(display) }, own, extra };
}

/** Merge the per-entity groups: every display value first, then the own fields, then attributes. */
function mapStates(ids, states, now = new Date()) {
  const data = {};
  const put = (obj) => { for (const [k, v] of Object.entries(obj)) if (!Object.prototype.hasOwnProperty.call(data, k)) data[k] = v; };
  const per = ids.map((id) => entityFields(id, states.get(id) || null));
  per.forEach((f) => put(f.display));
  per.forEach((f) => put(f.own));
  per.forEach((f) => put(f.extra));
  const missing = ids.filter((id) => !states.has(id));
  put({ entity_count: ids.length - missing.length, missing: missing.join(', '), updated: now.toISOString() });
  return data;
}

const statusIn = (err) => {
  if (!err || err.code !== 'upstream-status') return 0;
  const m = /\b([45]\d\d)\b/.exec(err.userMessage || err.message || '');
  return m ? Number(m[1]) : 0;
};

// getState's answer for an entity Home Assistant answered 404 for.
const NOT_FOUND = Symbol('not-found');

/**
 * GET one entity's state. Returns the parsed object, NOT_FOUND on a 404, or null when the answer
 * is about another entity.
 */
async function getState(base, token, id, ctx, timeoutMs) {
  let res;
  try {
    res = await fetchText(`${base}/api/states/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      // The token goes to the address the operator typed and nowhere else.
      maxRedirects: 0,
      maxBytes: 256 * 1024,
      timeoutMs,
      fetcher: ctx && ctx.fetcher,
    });
  } catch (err) {
    const sc = statusIn(err);
    if (sc === 404) return NOT_FOUND;
    if (err && err.code === 'timeout') throw tooSlow();
    if (sc === 401 || sc === 403) throw new UserFacingError('Home Assistant did not accept the access token. Create a long-lived access token in your Home Assistant profile (Security tab) and paste it again.', 'auth');
    if (err && err.code === 'redirect') throw new UserFacingError('Home Assistant answered with a redirect. Enter the address you open Home Assistant at (often https:// rather than http://); the token is never sent to a redirect.', 'redirect');
    if (sc >= 500) throw new UserFacingError(`Home Assistant is having trouble right now (HTTP ${sc}). The screens keep the last values.`, 'upstream');
    throw err;
  }
  let parsed;
  try { parsed = JSON.parse(res.text); } catch {
    throw new UserFacingError('That address did not answer like Home Assistant. Check it is the Home Assistant address, e.g. http://homeassistant.local:8123.', 'parse');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UserFacingError('That address did not answer like Home Assistant. Check it is the Home Assistant address, e.g. http://homeassistant.local:8123.', 'parse');
  }
  // Only ever the entity asked for: an answer about a different one is not shown.
  if (typeof parsed.entity_id === 'string' && parsed.entity_id.toLowerCase() !== id) return null;
  return parsed;
}

async function resolveHomeAssistant(config, ctx = {}) {
  const c = config || {};
  const err = validateHomeAssistantConfig(c);
  if (err) throw new UserFacingError(err, 'config');
  const token = String(c.access_token || '').trim();
  if (!token) throw new UserFacingError('Enter the Home Assistant long-lived access token.', 'config');
  const base = baseUrl(c.url);
  const ids = entityList(c.entities);

  // PARALLEL workers take the next entity off the list until it is done or the deadline passes.
  // ctx.deadlineMs is for tests; the service always gets DEADLINE_MS.
  const deadline = Date.now() + (ctx.deadlineMs > 0 ? ctx.deadlineMs : DEADLINE_MS);
  const states = new Map();
  let notFound = 0;
  let next = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped && next < ids.length) {
      const id = ids[next++];
      const left = deadline - Date.now();
      if (left <= 0) throw tooSlow();
      const st = await getState(base, token, id, ctx, Math.min(GET_TIMEOUT_MS, left));
      if (stopped) return;
      if (st === NOT_FOUND) notFound += 1;
      else if (st) states.set(id, st);
    }
  };
  let timer = null;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => { stopped = true; reject(tooSlow()); }, Math.max(0, deadline - Date.now()));
  });
  const all = Promise.all(Array.from({ length: Math.min(PARALLEL, ids.length) }, worker));
  // Whichever loses the race below still settles later; nobody waits for it.
  all.catch(() => {});
  expired.catch(() => {});
  try {
    await Promise.race([all, expired]);
  } finally {
    // On an error or the deadline, start nothing more (requests in flight end by their own timeout).
    stopped = true;
    clearTimeout(timer);
  }
  if (!states.size) {
    // Every request 404ing usually means the address is not the base address (a dashboard page,
    // a path under it), not that every id on the list is wrong.
    const hint = notFound === ids.length ? ' If they are right, check the address: it should be the Home Assistant base address, e.g. http://homeassistant.local:8123, not a dashboard page.' : '';
    throw new UserFacingError(`Home Assistant does not know any of these entities. Check the entity ids (Settings → Devices & services → Entities).${hint}`, 'not-found');
  }

  const now = ctx.now || new Date();
  const data = mapStates(ids, states, now);
  const table = {
    columns: [
      { name: 'Entity', key: 'entity' }, { name: 'Name', key: 'name' }, { name: 'State', key: 'state' }, { name: 'Field', key: 'field' },
    ],
    sample: ids.slice(0, 20).map((id) => {
      const p = prefixOf(id);
      return { entity: id, name: data[`${p}_name`], state: states.has(id) ? data[p] || data[`${p}_state`] : '(not found)', field: p };
    }),
  };
  return { data, table };
}

module.exports = { ATTRIBUTES, MAX_ENTITIES, ENTITY_RE, GET_TIMEOUT_MS, DEADLINE_MS, BUSY_ENTITIES, BUSY_MIN_INTERVAL, entityList, minIntervalMin, homeAssistantIntervalMin, prefixOf, baseUrl, validateHomeAssistantConfig, mapStates, resolveHomeAssistant };
