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
 *   interval_min  refresh, floored at 1 minute like the REST source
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
 */
const ATTRIBUTES = Object.freeze([
  'device_class', 'icon',
  // sensors, batteries, climate
  'battery_level', 'current_temperature', 'temperature', 'target_temp_high', 'target_temp_low',
  'current_humidity', 'humidity', 'hvac_action', 'hvac_mode', 'preset_mode', 'fan_mode',
  // weather
  'pressure', 'wind_speed', 'wind_bearing', 'wind_gust_speed', 'visibility', 'dew_point',
  'cloud_coverage', 'uv_index', 'apparent_temperature', 'temperature_unit', 'pressure_unit',
  'wind_speed_unit', 'visibility_unit', 'attribution',
  // media players
  'media_title', 'media_artist', 'media_album_name', 'media_series_title', 'app_name', 'source',
  'volume_level', 'is_volume_muted',
  // lights, covers, fans
  'brightness', 'color_temp_kelvin', 'current_position', 'percentage',
  // sun, timers, counters, inputs
  'next_rising', 'next_setting', 'elevation', 'azimuth', 'remaining', 'duration', 'finishes_at',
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
  if (c.interval_min != null && c.interval_min !== '' && !(parseInt(c.interval_min, 10) >= 1)) return 'The refresh interval must be at least 1 minute';
  return null;
}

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
  for (const a of ATTRIBUTES) {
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

/** GET one entity's state. Returns the parsed object, or null when Home Assistant does not know it. */
async function getState(base, token, id, ctx) {
  let res;
  try {
    res = await fetchText(`${base}/api/states/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      // The token goes to the address the operator typed and nowhere else.
      maxRedirects: 0,
      maxBytes: 256 * 1024,
      timeoutMs: 10000,
      fetcher: ctx && ctx.fetcher,
    });
  } catch (err) {
    const sc = statusIn(err);
    if (sc === 404) return null;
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

  const states = new Map();
  for (let i = 0; i < ids.length; i += PARALLEL) {
    const batch = ids.slice(i, i + PARALLEL);
    const got = await Promise.all(batch.map((id) => getState(base, token, id, ctx)));
    batch.forEach((id, j) => { if (got[j]) states.set(id, got[j]); });
  }
  if (!states.size) throw new UserFacingError('Home Assistant does not know any of these entities. Check the entity ids (Settings → Devices & services → Entities).', 'not-found');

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

module.exports = { ATTRIBUTES, MAX_ENTITIES, ENTITY_RE, entityList, prefixOf, baseUrl, validateHomeAssistantConfig, mapStates, resolveHomeAssistant };
