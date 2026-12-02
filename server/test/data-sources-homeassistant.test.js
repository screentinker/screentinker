'use strict';

/*
 * #1005: Home Assistant entity states as a data source (lib/data-sources/homeassistant-resolver.js).
 * Against a fake Home Assistant HTTP server on loopback, opened with OUTBOUND_ALLOW_HOSTS the way a
 * self-hoster opens their LAN Home Assistant, so every request goes through the real SSRF guard.
 *
 *   - states → fields: display value, raw state, unit, name, availability, a fixed attribute list
 *   - only the listed entities are read (GET /api/states/<id>), never /api/states, never a service
 *   - a 401 is explained; the token never appears in an answer, a log line or the activity log
 *   - the SSRF guard refuses loopback until allowed, and metadata whatever is allowed
 *   - the token is encrypted at rest, never returned, scrubbed from replication, dropped on a new URL
 *   - values are escaped where a slide renders them
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const http = require('node:http');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ha-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-home-assistant';
process.env.SELF_HOSTED = 'true';
delete process.env.OUTBOUND_ALLOW_HOSTS;
delete process.env.OUTBOUND_ALLOW_PRIVATE;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const ha = require('../lib/data-sources/homeassistant-resolver');
const { getBuiltinType } = require('../lib/data-sources/builtin-types');
const { RESERVED_DATA_SOURCE_TYPES } = require('../lib/plugins/reserved');
const { secretNames, fieldsForDataSource } = require('../lib/plugins/secrets');
const { scrubJson } = require('../lib/mesh/replication');
const { renderSlideHtml } = require('../lib/slide-render');

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.HA-LONG-LIVED-' + crypto.randomBytes(12).toString('hex');
const NOW = new Date('2026-12-02T09:00:00Z');

/* ── fake Home Assistant ─────────────────────────────────────────────────────────── */

const STATES = {
  'sensor.kitchen_temperature': {
    entity_id: 'sensor.kitchen_temperature', state: '21.5', last_changed: '2026-12-02T08:15:03+00:00',
    attributes: { unit_of_measurement: '°C', friendly_name: 'Kitchen temperature', device_class: 'temperature', state_class: 'measurement' },
  },
  'weather.home': {
    entity_id: 'weather.home', state: 'cloudy', last_changed: '2026-12-02T07:00:00+00:00',
    attributes: { temperature: 7.2, temperature_unit: '°C', humidity: 81, wind_speed: 14.4, friendly_name: 'Home', forecast: [{ t: 1 }] },
  },
  'person.alex': {
    entity_id: 'person.alex', state: 'home', last_changed: '2026-12-02T06:00:00+00:00',
    attributes: { friendly_name: 'Alex', latitude: 51.5, longitude: -0.12, gps_accuracy: 12, source: 'device_tracker.alex_phone' },
  },
  'media_player.kitchen_speaker': {
    entity_id: 'media_player.kitchen_speaker', state: 'playing', last_changed: '2026-12-02T08:59:00+00:00',
    attributes: {
      friendly_name: 'Kitchen speaker', media_title: '<img src=x onerror=alert(1)>Clair de Lune', media_artist: 'Claude Debussy',
      access_token: 'ENTITY-PICTURE-TOKEN-abc', entity_picture: '/api/media_player_proxy/media_player.kitchen_speaker?token=ENTITY-PICTURE-TOKEN-abc',
      volume_level: 0.4, is_volume_muted: false,
    },
  },
  'sensor.offline_plug': { entity_id: 'sensor.offline_plug', state: 'unavailable', attributes: { friendly_name: 'Offline plug', unit_of_measurement: 'W' } },
  // Known to Home Assistant but never on a list: must never reach a data source.
  'lock.front_door': { entity_id: 'lock.front_door', state: 'unlocked', attributes: { friendly_name: 'Front door SECRET-ENTITY' } },
};

const seen = [];
let mode = 'ok';   // 'ok' | 'redirect' | 'big' | 'html' | 'wrong-entity'
const haServer = http.createServer((req, res) => {
  seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '' });
  const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (req.url.startsWith('/elsewhere')) return send(200, STATES['lock.front_door']);
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, '401: Unauthorized', 'text/plain');
  if (req.method !== 'GET') return send(405, { message: 'no' });
  if (mode === 'redirect') { res.writeHead(302, { Location: '/elsewhere' + req.url }); return res.end(); }
  if (mode === 'big') return send(200, JSON.stringify({ entity_id: 'x.y', state: 'x'.repeat(300 * 1024) }));
  if (mode === 'html') return send(200, '<!doctype html><html>login</html>', 'text/html');
  const m = /^\/api\/states\/([^/?]+)$/.exec(req.url);
  if (!m) return send(404, { message: 'Not found' });
  const id = decodeURIComponent(m[1]);
  if (mode === 'wrong-entity') return send(200, STATES['lock.front_door']);
  if (!STATES[id]) return send(404, { message: 'Entity not found.' });
  return send(200, STATES[id]);
});
let HA;
const ALLOW = () => { process.env.OUTBOUND_ALLOW_HOSTS = '127.0.0.1'; };
const DISALLOW = () => { delete process.env.OUTBOUND_ALLOW_HOSTS; };
const cfg = (over = {}) => ({ url: HA, access_token: TOKEN, entities: ['sensor.kitchen_temperature', 'weather.home', 'person.alex', 'media_player.kitchen_speaker', 'sensor.offline_plug'], ...over });

/* ── unit ────────────────────────────────────────────────────────────────────────── */

test('validation: entity ids, list size, field-name clashes, token shape, address', () => {
  const ok = { url: 'http://homeassistant.local:8123', entities: 'sensor.a, weather.home' };
  assert.equal(ha.validateHomeAssistantConfig(ok), null);
  assert.equal(ha.validateHomeAssistantConfig({ ...ok, access_token: '' }), null, 'blank token on an edit = keep the saved one');
  assert.match(ha.validateHomeAssistantConfig({ ...ok, entities: [] }), /at least one entity/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, entities: ['sensor.a/../../services'] }), /not an entity id/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, entities: ['sensor'] }), /not an entity id/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, entities: ['sensor.a__b'] }), /not an entity id/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, entities: ['sensor.a?x=1'] }), /not an entity id/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, entities: ['sensor.a_b', 'sensor_a.b'] }), /same field names/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, entities: Array.from({ length: 41 }, (_, i) => `sensor.s${i}`) }), /at most 40/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, access_token: 'short' }), /long-lived access token/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, url: 'ftp://x' }), /http/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, url: 'http://u:p@ha.local' }), /username or password/);
  assert.match(ha.validateHomeAssistantConfig({ ...ok, url: 'http://ha.local/?x=1' }), /without a query/);
  assert.deepEqual(ha.entityList(' Sensor.A\nweather.home,sensor.a '), ['sensor.a', 'weather.home']);
  assert.equal(ha.baseUrl('http://ha.local:8123/'), 'http://ha.local:8123');
});

test('mapping: display value, raw state, unit, name, availability, a fixed attribute list only', () => {
  const ids = ['sensor.kitchen_temperature', 'weather.home', 'person.alex', 'media_player.kitchen_speaker', 'sensor.offline_plug', 'sensor.gone'];
  const states = new Map(ids.filter((id) => STATES[id]).map((id) => [id, STATES[id]]));
  const d = ha.mapStates(ids, states, NOW);
  assert.equal(d.sensor_kitchen_temperature, '21.5 °C');
  assert.equal(d.sensor_kitchen_temperature_state, '21.5');
  assert.equal(d.sensor_kitchen_temperature_unit, '°C');
  assert.equal(d.sensor_kitchen_temperature_name, 'Kitchen temperature');
  assert.equal(d.sensor_kitchen_temperature_available, 'yes');
  assert.equal(d.sensor_kitchen_temperature_changed, '2026-12-02T08:15:03+00:00');
  assert.equal(d.sensor_kitchen_temperature_device_class, 'temperature');
  assert.equal(d.sensor_kitchen_temperature_state_class, undefined, 'not on the attribute list');
  assert.equal(d.weather_home, 'cloudy');
  assert.equal(d.weather_home_temperature, 7.2);
  assert.equal(d.weather_home_humidity, 81);
  assert.equal(d.weather_home_forecast, undefined, 'lists and objects are not flattened');
  assert.equal(d.person_alex_state, 'home');
  for (const k of Object.keys(d)) assert.doesNotMatch(k, /latitude|longitude|gps|access_token|entity_picture/, k);
  assert.ok(!JSON.stringify(d).includes('ENTITY-PICTURE-TOKEN'), 'an entity\'s own access token never becomes a field');
  assert.equal(d.media_player_kitchen_speaker_media_artist, 'Claude Debussy');
  assert.equal(d.media_player_kitchen_speaker_is_volume_muted, false);
  assert.equal(d.sensor_offline_plug, '', 'unavailable shows nothing');
  assert.equal(d.sensor_offline_plug_state, 'unavailable');
  assert.equal(d.sensor_offline_plug_available, 'no');
  assert.equal(d.sensor_gone, '');
  assert.equal(d.sensor_gone_available, 'no');
  assert.equal(d.sensor_gone_name, 'sensor.gone');
  assert.equal(d.entity_count, 5);
  assert.equal(d.missing, 'sensor.gone');
  assert.equal(d.updated, NOW.toISOString());
  for (const k of Object.keys(d)) assert.match(k, /^[a-zA-Z0-9_]+$/, 'every key is usable in {{ds:slug.key}}');

  // A clash: the entity's own value wins over another entity's attribute.
  const clash = ha.mapStates(['climate.kitchen', 'climate.kitchen_temperature'], new Map([
    ['climate.kitchen', { state: 'heat', attributes: { temperature: 19 } }],
    ['climate.kitchen_temperature', { state: '20', attributes: {} }],
  ]), NOW);
  assert.equal(clash.climate_kitchen_temperature, '20');
});

// Attribute shapes as a real Home Assistant (2026.11, the demo integration) answers them.
test('mapping: calendar, sun, doorbell, tracker battery and climate fields; coordinates, ids and links never', () => {
  const states = new Map([
    ['calendar.family', { state: 'on', attributes: { message: 'Swimming', all_day: false, start_time: '2026-12-02 17:00:00', end_time: '2026-12-02 18:00:00',
      location: '12 Example Road', description: 'Zoom https://example.zoom.us/j/1?pwd=SECRET passcode 4321', friendly_name: 'Family' } }],
    ['sun.sun', { state: 'below_horizon', attributes: { next_dawn: '2026-12-03T06:40:00+00:00', next_dusk: '2026-12-02T16:30:00+00:00', next_rising: '2026-12-03T07:10:00+00:00', rising: true, elevation: -12.5 } }],
    ['event.doorbell', { state: '2026-12-02T08:59:00+00:00', attributes: { event_type: 'ring', event_types: ['ring'], device_class: 'doorbell' } }],
    ['device_tracker.alex_phone', { state: 'home', attributes: { battery: 64, latitude: 51.5, longitude: -0.12, gps_accuracy: 12, source_type: 'gps' } }],
    ['zone.home', { state: '2', attributes: { latitude: 51.5, longitude: -0.12, radius: 100, passive: false, persons: ['person.alex'], icon: 'mdi:home', friendly_name: 'Home' } }],
    ['person.sam', { state: 'not_home', attributes: { user_id: 'abc123', id: 'sam', source: 'device_tracker.sam_phone', device_trackers: ['device_tracker.sam_phone'], in_zones: [] } }],
    ['media_player.tv', { state: 'playing', attributes: { media_series_title: 'Bluey', media_season: '3', media_episode: '12', media_channel: 'BBC One',
      media_content_id: 'https://cdn.example/stream.m3u8?sig=SECRET', entity_picture: '/api/media_player_proxy/media_player.tv?token=SECRET' } }],
    ['alarm_control_panel.house', { state: 'armed_away', attributes: { changed_by: 'Alex Example', code_format: 'number' } }],
    ['weather.home', { state: 'rainy', attributes: { temperature: 7.2, precipitation_unit: 'mm', ozone: 31 } }],
    ['humidifier.bedroom', { state: 'on', attributes: { action: 'humidifying', humidity: 55, current_humidity: 41 } }],
  ]);
  const d = ha.mapStates([...states.keys()], states, NOW);
  assert.equal(d.calendar_family_message, 'Swimming');
  assert.equal(d.calendar_family_start_time, '2026-12-02 17:00:00');
  assert.equal(d.calendar_family_end_time, '2026-12-02 18:00:00');
  assert.equal(d.calendar_family_all_day, false);
  assert.equal(d.sun_sun_next_dawn, '2026-12-03T06:40:00+00:00');
  assert.equal(d.sun_sun_next_dusk, '2026-12-02T16:30:00+00:00');
  assert.equal(d.sun_sun_rising, true);
  assert.equal(d.event_doorbell_event_type, 'ring');
  assert.equal(d.device_tracker_alex_phone_battery, 64);
  assert.equal(d.zone_home, '2', 'a zone\'s state is how many people are in it');
  assert.equal(d.media_player_tv_media_season, '3');
  assert.equal(d.media_player_tv_media_episode, '12');
  assert.equal(d.media_player_tv_media_channel, 'BBC One');
  assert.equal(d.weather_home_precipitation_unit, 'mm');
  assert.equal(d.humidifier_bedroom_action, 'humidifying');
  const all = JSON.stringify(d);
  for (const secret of ['12 Example Road', 'SECRET', 'passcode', 'abc123', 'Alex Example', 'sam_phone']) assert.ok(!all.includes(secret), secret);
  for (const k of Object.keys(d)) {
    assert.doesNotMatch(k, /_(latitude|longitude|gps_accuracy|radius|location|description|user_id|device_trackers|media_content_id|entity_picture|changed_by|access_token)$/, k);
  }
  for (const a of ['latitude', 'longitude', 'gps_accuracy', 'radius', 'location', 'description', 'user_id', 'id', 'device_trackers', 'persons',
    'media_content_id', 'entity_picture', 'access_token', 'changed_by', 'forecast']) {
    assert.ok(!ha.ATTRIBUTES.includes(a), `${a} is never on the attribute list`);
  }
});

test('wiring: registered, reserved from plugins, token declared secret, 5-minute default with a 1-minute floor (5 above 10 entities)', () => {
  const b = getBuiltinType('homeassistant');
  assert.ok(b && b.network && typeof b.resolve === 'function');
  assert.ok(RESERVED_DATA_SOURCE_TYPES.has('homeassistant'));
  assert.ok(secretNames(fieldsForDataSource('homeassistant')).has('access_token'));
  assert.ok(!secretNames(fieldsForDataSource('homeassistant')).has('entities'));
  assert.equal(b.interval({}), 5);
  assert.equal(b.interval({ interval_min: 0 }), 5);
  assert.equal(b.interval({ interval_min: -3 }), 1);
  assert.equal(b.interval({ interval_min: 30 }), 30);
  const ten = Array.from({ length: 10 }, (_, i) => `sensor.s${i}`);
  const eleven = [...ten, 'sensor.s10'];
  assert.equal(b.interval({ entities: ten, interval_min: 1 }), 1);
  assert.equal(b.interval({ entities: eleven, interval_min: 1 }), 5, 'enforced at schedule time, even for a config saved before the rule');
  assert.equal(b.interval({ entities: eleven.join(', '), interval_min: 2 }), 5);
  assert.equal(b.interval({ entities: eleven, interval_min: 15 }), 15);
});

test('validation: more than 10 entities need a refresh of 5 minutes or longer', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `sensor.s${i}`);
  const eleven = [...ten, 'sensor.s10'];
  const base = { url: 'http://homeassistant.local:8123' };
  assert.equal(ha.validateHomeAssistantConfig({ ...base, entities: ten, interval_min: 1 }), null);
  assert.match(ha.validateHomeAssistantConfig({ ...base, entities: eleven, interval_min: 1 }), /more than 10 entities the refresh interval must be at least 5 minutes/);
  assert.match(ha.validateHomeAssistantConfig({ ...base, entities: eleven, interval_min: '4' }), /at least 5 minutes/);
  assert.equal(ha.validateHomeAssistantConfig({ ...base, entities: eleven, interval_min: 5 }), null);
  assert.equal(ha.validateHomeAssistantConfig({ ...base, entities: eleven }), null, 'no interval = the 5-minute default');
});

/* ── deadlines, with a fake fetcher (ctx.fetcher) ────────────────────────────────── */

const { UserFacingError } = require('../lib/data-sources/http');
const idsN = (n) => Array.from({ length: n }, (_, i) => `sensor.s${i}`);
const answer = (url) => {
  const id = decodeURIComponent(url.split('/api/states/')[1]);
  return { text: JSON.stringify({ entity_id: id, state: '1', attributes: {} }), contentType: 'application/json', status: 200 };
};

test('deadline: one sync ends by the overall deadline however slowly Home Assistant answers, and starts nothing after it', async () => {
  const calls = [];
  // Never answers: only the overall deadline can end this sync.
  const fetcher = (url, opts) => { calls.push({ url, timeoutMs: opts.timeoutMs }); return new Promise(() => {}); };
  const t0 = Date.now();
  await assert.rejects(
    ha.resolveHomeAssistant({ url: 'http://ha.example', access_token: TOKEN, entities: idsN(40) }, { fetcher, deadlineMs: 300 }),
    (e) => {
      assert.ok(e instanceof UserFacingError);
      assert.equal(e.code, 'timeout');
      assert.match(e.userMessage, /answered too slowly/);
      assert.match(e.userMessage, /keep the last values/);
      return true;
    },
  );
  const took = Date.now() - t0;
  assert.ok(took >= 250 && took < 2000, `ended at the deadline (${took} ms)`);
  assert.equal(calls.length, 4, 'four in flight at most, and nothing started once they stalled');
  for (const c of calls) assert.ok(c.timeoutMs > 0 && c.timeoutMs <= 300, `each GET's own timeout fits in the time left (${c.timeoutMs})`);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls.length, 4, 'no request starts after the deadline');
});

test('deadline: slow but steady answers past the deadline fail the sync instead of holding the fetch slot', async () => {
  let started = 0;
  const fetcher = (url) => { started += 1; return new Promise((r) => setTimeout(() => r(answer(url)), 60)); };
  // 40 entities, four at a time, 60 ms each = about 600 ms; the deadline is 250 ms.
  await assert.rejects(
    ha.resolveHomeAssistant({ url: 'http://ha.example', access_token: TOKEN, entities: idsN(40) }, { fetcher, deadlineMs: 250 }),
    (e) => e.code === 'timeout',
  );
  const atDeadline = started;
  assert.ok(atDeadline < 40, `stopped early (${atDeadline} started)`);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(started, atDeadline, 'nothing more started after the deadline');
});

test('deadline: each GET is capped at GET_TIMEOUT_MS, a per-request timeout reads as too slow, and a fast list is unaffected', async () => {
  const seenTimeouts = [];
  const fast = (url, opts) => { seenTimeouts.push(opts.timeoutMs); return Promise.resolve(answer(url)); };
  const out = await ha.resolveHomeAssistant({ url: 'http://ha.example', access_token: TOKEN, entities: idsN(40) }, { fetcher: fast, now: NOW });
  assert.equal(out.data.entity_count, 40);
  assert.equal(seenTimeouts.length, 40);
  for (const ms of seenTimeouts) assert.ok(ms > 0 && ms <= ha.GET_TIMEOUT_MS, String(ms));
  assert.ok(ha.GET_TIMEOUT_MS < 10000 && ha.DEADLINE_MS <= 25000);

  const timesOut = () => Promise.reject(new UserFacingError('The server did not respond in time.', 'timeout'));
  await assert.rejects(
    ha.resolveHomeAssistant({ url: 'http://ha.example', access_token: TOKEN, entities: idsN(3) }, { fetcher: timesOut }),
    (e) => e.code === 'timeout' && /answered too slowly/.test(e.userMessage),
  );
});

test('not found: every entity 404ing hints that the address may be wrong; some 404ing does not', async () => {
  const notFound = () => Promise.reject(new UserFacingError('The server said 404 Not Found, check the URL.', 'upstream-status'));
  await assert.rejects(
    ha.resolveHomeAssistant({ url: 'http://ha.example/lovelace/0', access_token: TOKEN, entities: idsN(3) }, { fetcher: notFound }),
    (e) => e.code === 'not-found' && /does not know any of these entities/.test(e.userMessage) && /check the address/.test(e.userMessage) && /http:\/\/homeassistant\.local:8123/.test(e.userMessage),
  );
  // One 404 and one answer about a different entity: the ids are the likelier problem, no hint.
  let n = 0;
  const mixed = () => (n++ === 0 ? notFound() : Promise.resolve({ text: JSON.stringify({ entity_id: 'lock.other', state: 'x' }), contentType: 'application/json', status: 200 }));
  await assert.rejects(
    ha.resolveHomeAssistant({ url: 'http://ha.example', access_token: TOKEN, entities: idsN(2) }, { fetcher: mixed }),
    (e) => e.code === 'not-found' && !/check the address/.test(e.userMessage),
  );
});

/* ── against the fake Home Assistant ─────────────────────────────────────────────── */

before(async () => {
  await new Promise((r) => haServer.listen(0, '127.0.0.1', r));
  HA = `http://127.0.0.1:${haServer.address().port}`;
});

test('fetch: one GET per listed entity with the bearer token; nothing else is ever asked for', async () => {
  ALLOW();
  seen.length = 0; mode = 'ok';
  const out = await ha.resolveHomeAssistant(cfg(), { now: NOW });
  assert.equal(out.data.sensor_kitchen_temperature, '21.5 °C');
  assert.equal(out.data.person_alex, 'home');
  assert.equal(out.data.entity_count, 5);
  assert.equal(out.table.sample.length, 5);
  assert.deepEqual(seen.map((s) => s.url).sort(), cfg().entities.map((id) => `/api/states/${id}`).sort());
  for (const s of seen) {
    assert.equal(s.method, 'GET', 'read-only');
    assert.equal(s.auth, `Bearer ${TOKEN}`);
  }
  assert.ok(!JSON.stringify(out).includes('SECRET-ENTITY'), 'an entity not on the list never appears');
  assert.ok(!JSON.stringify(out).includes(TOKEN));
});

test('allow-list: an answer about another entity is not shown', async () => {
  ALLOW();
  mode = 'wrong-entity';
  try {
    await assert.rejects(ha.resolveHomeAssistant(cfg({ entities: ['sensor.kitchen_temperature'] })), (e) => e.code === 'not-found');
  } finally { mode = 'ok'; }
  const out = await ha.resolveHomeAssistant(cfg({ entities: ['sensor.kitchen_temperature', 'sensor.nope'] }), { now: NOW });
  assert.equal(out.data.missing, 'sensor.nope');
  assert.equal(out.data.sensor_nope_available, 'no');
});

test('401: explained, and the token is not in the message', async () => {
  ALLOW();
  await assert.rejects(ha.resolveHomeAssistant(cfg({ access_token: 'eyJwrong.token.value-xxxxxxxx' })), (e) => {
    assert.equal(e.code, 'auth');
    assert.match(e.userMessage, /did not accept the access token/);
    assert.ok(!e.userMessage.includes('eyJwrong'));
    return true;
  });
  await assert.rejects(ha.resolveHomeAssistant(cfg({ access_token: '' })), /Enter the Home Assistant long-lived access token/);
});

test('redirects are refused and the token is never sent to the redirect target', async () => {
  ALLOW();
  seen.length = 0; mode = 'redirect';
  try {
    await assert.rejects(ha.resolveHomeAssistant(cfg({ entities: ['sensor.kitchen_temperature'] })), (e) => e.code === 'redirect' && /redirect/.test(e.userMessage));
  } finally { mode = 'ok'; }
  assert.ok(!seen.some((s) => s.url.startsWith('/elsewhere')), 'not followed');
});

test('a dashboard page as the address: every entity 404s, and the message points at the address', async () => {
  ALLOW();
  await assert.rejects(ha.resolveHomeAssistant(cfg({ url: `${HA}/lovelace/0` })), (e) => e.code === 'not-found' && /check the address/.test(e.userMessage));
});

test('size cap and a non-Home-Assistant answer', async () => {
  ALLOW();
  mode = 'big';
  try {
    await assert.rejects(ha.resolveHomeAssistant(cfg({ entities: ['sensor.kitchen_temperature'] })), (e) => e.code === 'size-limit');
    mode = 'html';
    await assert.rejects(ha.resolveHomeAssistant(cfg({ entities: ['sensor.kitchen_temperature'] })), (e) => e.code === 'parse' && /did not answer like Home Assistant/.test(e.userMessage));
  } finally { mode = 'ok'; }
});

test('SSRF: loopback is refused until allowed; metadata is refused whatever is allowed', async () => {
  DISALLOW();
  seen.length = 0;
  await assert.rejects(ha.resolveHomeAssistant(cfg()), (e) => e.name === 'SsrfError' || e.code === 'ssrf');
  assert.equal(seen.length, 0, 'no request reached the fake Home Assistant');
  process.env.OUTBOUND_ALLOW_PRIVATE = 'true';
  try {
    await assert.rejects(ha.resolveHomeAssistant(cfg({ url: 'http://169.254.169.254' })), (e) => e.name === 'SsrfError' || e.code === 'ssrf');
  } finally { delete process.env.OUTBOUND_ALLOW_PRIVATE; }
});

/* ── HTTP: routes, secrets, tenancy ──────────────────────────────────────────────── */

const ORG = 'o-ha', WS = 'ws-ha', OWNER = 'u-ha-owner', VIEWER = 'u-ha-viewer';
const ORG2 = 'o-ha2', WS2 = 'ws-ha2', OTHER = 'u-ha-other';
let server, base;
const logged = [];
const origConsole = {};
const IDS = {};

before(async () => {
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'ho@t.local', 'x', 'user'), (?, 'hv@t.local', 'x', 'user'), (?, 'hx@t.local', 'x', 'user')").run(OWNER, VIEWER, OTHER);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?), (?, ?, ?)').run(ORG, 'Home', OWNER, ORG2, 'Other', OTHER);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?), (?, ?, ?)').run(WS, ORG, 'Main', WS2, ORG2, 'Theirs');
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner'), (?, ?, 'org_member'), (?, ?, 'org_owner')").run(ORG, OWNER, ORG, VIEWER, ORG2, OTHER);
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin'), (?, ?, 'workspace_viewer'), (?, ?, 'workspace_admin')").run(WS, OWNER, WS, VIEWER, WS2, OTHER);
  for (const k of ['log', 'warn', 'error', 'info']) {
    origConsole[k] = console[k];
    console[k] = (...args) => { logged.push(args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
  }
  const app = express();
  app.use(express.json());
  app.use('/api/data-sources', requireAuth, resolveTenancy, require('../routes/data-sources'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  for (const k of Object.keys(origConsole)) console[k] = origConsole[k];
  try { server.close(); } catch { /* */ }
  try { haServer.close(); } catch { /* */ }
  DISALLOW();
  try { require('node:fs').rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

const tokenOf = (u) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(u), u === OTHER ? WS2 : WS);
async function api(method, p, body, who = OWNER) {
  const r = await fetch(base + p, { method, headers: { Authorization: `Bearer ${tokenOf(who)}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* */ }
  return { status: r.status, body: j, text };
}
async function settle(id, notBefore = 0) {
  for (let i = 0; i < 150; i++) {
    const row = db.prepare('SELECT last_status, last_fetched_at FROM data_sources WHERE id = ?').get(id);
    if (row && row.last_status !== 'pending' && row.last_fetched_at >= notBefore) return row.last_status;
    await new Promise((r) => setTimeout(r, 20));
  }
  return 'pending';
}

test('HTTP: a loopback Home Assistant is refused at save time until an administrator allows it', async () => {
  DISALLOW();
  const r = await api('POST', '/api/data-sources', { name: 'Home', slug: 'home', type: 'homeassistant', config: cfg() });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /not allowed/);
  assert.match(r.body.error, /OUTBOUND_ALLOW_HOSTS/, 'self-hosted: says how to allow it');
  assert.ok(!r.text.includes(TOKEN));
});

test('HTTP: saving more than 10 entities with a 1-minute refresh is refused with a clear message', async () => {
  ALLOW();
  const r = await api('POST', '/api/data-sources', { name: 'Busy', slug: 'busy-home', type: 'homeassistant', config: cfg({ entities: idsN(11), interval_min: 1 }) });
  assert.equal(r.status, 400, r.text);
  assert.match(r.body.error, /more than 10 entities the refresh interval must be at least 5 minutes/);
  assert.ok(!r.text.includes(TOKEN));
});

test('HTTP: connect, the token is encrypted at rest, never returned, and scrubbed from replication', async () => {
  ALLOW();
  const r = await api('POST', '/api/data-sources', { name: 'Home', slug: 'home', type: 'homeassistant', config: cfg() });
  assert.equal(r.status, 201, r.text);
  IDS.ha = r.body.id;
  assert.equal(r.body.config.access_token, '');
  assert.ok(!r.text.includes(TOKEN));
  assert.equal(await settle(IDS.ha), 'ok');

  const stored = db.prepare('SELECT config, cached_data FROM data_sources WHERE id = ?').get(IDS.ha);
  assert.ok(!stored.config.includes(TOKEN), 'not plaintext in the database');
  assert.match(JSON.parse(stored.config).access_token, /^enc:v1:/);
  assert.ok(!stored.cached_data.includes(TOKEN));
  assert.equal(JSON.parse(stored.cached_data).sensor_kitchen_temperature, '21.5 °C');
  assert.ok(!stored.cached_data.includes('SECRET-ENTITY'));
  assert.ok(!('access_token' in JSON.parse(scrubJson(stored.config))), 'never copied to a replica');

  for (const who of [OWNER, VIEWER]) {
    for (const p of ['/api/data-sources', `/api/data-sources/${IDS.ha}`]) {
      const g = await api('GET', p, undefined, who);
      assert.equal(g.status, 200);
      assert.ok(!g.text.includes(TOKEN), `${who} ${p}`);
      assert.ok(!g.text.includes('enc:v1:'), `${who} ${p}: not even the ciphertext`);
    }
  }
  const viewerView = await api('GET', `/api/data-sources/${IDS.ha}`, undefined, VIEWER);
  assert.equal(viewerView.body.data.person_alex, 'home', 'a viewer sees the values');
  assert.equal((await api('POST', `/api/data-sources/${IDS.ha}/refresh`, {}, VIEWER)).status, 403);
});

test('HTTP: test connection and an edit keep the saved token; a new address drops it', async () => {
  ALLOW();
  const t1 = await api('POST', '/api/data-sources/test', { type: 'homeassistant', id: IDS.ha, config: cfg({ access_token: '' }) });
  assert.equal(t1.status, 200, t1.text);
  assert.equal(t1.body.preview.weather_home, 'cloudy');
  assert.ok(!t1.text.includes(TOKEN));

  const bad = await api('POST', '/api/data-sources/test', { type: 'homeassistant', config: cfg({ access_token: 'eyJwrong.token.value-xxxxxxxx' }) });
  assert.equal(bad.status, 422);
  assert.match(bad.body.error, /did not accept the access token/);

  const t0 = Math.floor(Date.now() / 1000);
  const put = await api('PUT', `/api/data-sources/${IDS.ha}`, { config: cfg({ access_token: '', entities: ['sensor.kitchen_temperature'] }) });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.body.config.access_token, '');
  assert.equal(await settle(IDS.ha, t0), 'ok', 'the saved token was kept and works');
  for (let i = 0; i < 100 && JSON.parse(db.prepare('SELECT cached_data FROM data_sources WHERE id = ?').get(IDS.ha).cached_data).entity_count !== 1; i++) await new Promise((r) => setTimeout(r, 20));
  const after1 = db.prepare('SELECT cached_data, last_status FROM data_sources WHERE id = ?').get(IDS.ha);
  assert.equal(after1.last_status, 'ok');
  assert.equal(JSON.parse(after1.cached_data).entity_count, 1, 'the edit re-synced with the kept token');
  assert.equal(JSON.parse(after1.cached_data).weather_home, undefined, 'an entity taken off the list is gone');

  // Same host, another port: another origin. The stored token must not follow it there.
  const moved = HA.replace(/:(\d+)$/, (_, p) => `:${Number(p) === 65535 ? 65534 : Number(p) + 1}`);
  const put2 = await api('PUT', `/api/data-sources/${IDS.ha}`, { config: cfg({ url: moved, access_token: '' }) });
  assert.equal(put2.status, 200, put2.text);
  assert.equal(JSON.parse(db.prepare('SELECT config FROM data_sources WHERE id = ?').get(IDS.ha).config).access_token, undefined, 'the token was dropped');
  const t2 = await api('POST', '/api/data-sources/test', { type: 'homeassistant', id: IDS.ha, config: cfg({ url: moved, access_token: '' }) });
  assert.equal(t2.status, 422, 'no token back-filled into a test at another address');
});

test('HTTP: another organization cannot read, test with or sync the source', async () => {
  const g = await api('GET', `/api/data-sources/${IDS.ha}`, undefined, OTHER);
  assert.equal(g.status, 404);
  assert.equal((await api('POST', `/api/data-sources/${IDS.ha}/refresh`, {}, OTHER)).status, 404);
  seen.length = 0;
  const t = await api('POST', '/api/data-sources/test', { type: 'homeassistant', id: IDS.ha, config: cfg({ access_token: '' }) }, OTHER);
  assert.notEqual(t.status, 200);
  assert.ok(!seen.some((s) => s.auth === `Bearer ${TOKEN}`), 'the stored token was not lent to another org');
});

test('a slide escapes Home Assistant values', () => {
  const slide = {
    template: { background: '#000', elements: [{ slot: 'headline', kind: 'head', box: { x: 5, y: 10, w: 90 }, style: { color: '#fff', size_cqw: 5, weight: 700, align: 'left' } }] },
    fields: { headline: 'Kitchen {{ds:home.sensor_kitchen_temperature}}: {{ds:home.media_player_kitchen_speaker_media_title}}' },
  };
  const data = ha.mapStates(['sensor.kitchen_temperature', 'media_player.kitchen_speaker'], new Map([
    ['sensor.kitchen_temperature', STATES['sensor.kitchen_temperature']], ['media_player.kitchen_speaker', STATES['media_player.kitchen_speaker']],
  ]), NOW);
  const html = renderSlideHtml(slide, { dataSources: { home: data } });
  assert.ok(html.includes('Kitchen 21.5 °C'));
  assert.ok(!html.includes('<img src=x'), 'markup from Home Assistant is not markup on the slide');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;Clair de Lune'));
});

test('no token ever reached a log line or the activity log', () => {
  const audit = db.prepare('SELECT details FROM activity_log').all().map((a) => a.details || '').join('\n');
  assert.ok(!logged.some((l) => l.includes(TOKEN)), 'console');
  assert.ok(!audit.includes(TOKEN), 'activity_log');
  assert.match(audit, /"type":"homeassistant"/);
});
