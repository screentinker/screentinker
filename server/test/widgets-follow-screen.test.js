'use strict';

/*
 * Weather, clock and radar widgets that follow the screen they are on (lib/widget-location.js), and
 * the radar widget (lib/radar/widget.js).
 *
 * A weather widget showed the place typed into it, so one widget could not serve screens in two
 * cities and a screen moved in Device Info kept the old city. The screen's place is resolved on the
 * server from the ?device=<id> every player sends, and goes into the rev so a cached page reloads
 * when the screen moves, and only then.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-follow-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const wl = require('../lib/widget-location');
const radar = require('../lib/radar/widget');

const { db } = require('../db/database');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const O = 'o-fs', WS = 'ws-fs', WS2 = 'ws-fs-other', U = 'u-fs';
const KENOSHA = 'dev-kenosha', BARE = 'dev-bare', OTHER = 'dev-other-tenant';
let server, base, token;

before(async () => {
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'fs@t.local', 'x', 'user')").run(U);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(O, 'Org', U);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, O, 'WS');
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS2, O, 'Other');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_editor')").run(WS, U);
  const dev = db.prepare(`INSERT INTO devices (id, user_id, name, workspace_id, latitude, longitude, location_label, timezone, reported_timezone)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  dev.run(KENOSHA, U, 'Lobby', WS, 42.58474, -87.82119, 'Kenosha, Wisconsin, United States', 'UTC', 'America/Chicago');
  dev.run(BARE, U, 'Unplaced', WS, null, null, null, 'UTC', null);
  dev.run(OTHER, U, 'Someone else', WS2, 51.5, -0.12, 'London, England, United Kingdom', 'Europe/London', null);
  token = generateToken(db.prepare('SELECT * FROM users WHERE id = ?').get(U), WS);
  const app = express();
  app.use(express.json());
  app.use('/api/widgets', (req, res, next) => (/\/render$/.test(req.path) ? next() : requireAuth(req, res, () => resolveTenancy(req, res, next))), require('../routes/widgets'));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { try { server.close(); } catch { /* */ } });

const post = async (body) => {
  const r = await fetch(`${base}/api/widgets`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Workspace-Id': WS }, body: JSON.stringify(body) });
  assert.equal(r.status, 201, await r.clone().text());
  return r.json();
};
const page = (id, device) => fetch(`${base}/api/widgets/${id}/render?rev=1${device ? `&device=${device}` : ''}`);

/* ── the place ─────────────────────────────────────────────────────────────────────────────── */

test("the screen's place: rounded point, short label, and its own zone when the dashboard's is the UTC default", () => {
  assert.deepEqual(wl.screenPlace(db, KENOSHA, WS), { lat: 42.5847, lon: -87.8212, label: 'Kenosha, Wisconsin', timezone: 'America/Chicago', timezoneKnown: true });
  assert.deepEqual(wl.screenPlace(db, BARE, WS), { lat: null, lon: null, label: '', timezone: 'UTC', timezoneKnown: false });
  db.prepare("UPDATE devices SET timezone = 'America/Denver' WHERE id = ?").run(KENOSHA);
  try {
    assert.equal(wl.screenPlace(db, KENOSHA, WS).timezone, 'America/Denver', 'a zone somebody chose wins over the reported one');
  } finally { db.prepare("UPDATE devices SET timezone = 'UTC' WHERE id = ?").run(KENOSHA); }
});

test('a device in another workspace, an unknown one or junk is never read (the render route is public)', () => {
  assert.equal(wl.screenPlace(db, OTHER, WS), null);
  assert.equal(wl.screenPlace(db, 'nope', WS), null);
  assert.equal(wl.screenPlace(db, { id: KENOSHA }, WS), null);
  assert.equal(wl.screenPlace(db, 'x'.repeat(200), WS), null);
});

test('only a widget set to follow the screen changes; radar follows by default, weather and a zoned clock do not', () => {
  const place = wl.screenPlace(db, KENOSHA, WS);
  assert.equal(wl.followsScreen('weather', {}), false);
  // hands-4: a clock with no zone and no source follows the screen; a typed zone or 'widget' stays.
  assert.equal(wl.followsScreen('clock', {}), true);
  assert.equal(wl.followsScreen('clock', { timezone: 'Asia/Tokyo' }), false);
  assert.equal(wl.followsScreen('clock', { timezone_source: 'widget' }), false);
  assert.equal(wl.followsScreen('radar', {}), true);
  assert.equal(wl.followsScreen('radar', { location_source: 'fixed' }), false);
  assert.equal(wl.followsScreen('rss', { location_source: 'screen' }), false);
  assert.deepEqual(wl.applyPlace('weather', { location: 'Paris' }, place), { location: 'Paris' });

  const w = wl.applyPlace('weather', { location: 'Paris', location_source: 'screen' }, place);
  assert.equal(w.location, 'Kenosha, Wisconsin');
  assert.equal(w.__place_query, '42.5847,-87.8212');
  assert.equal(wl.applyPlace('clock', { timezone: 'Asia/Tokyo', timezone_source: 'screen' }, place).timezone, 'America/Chicago');
  const r = wl.applyPlace('radar', {}, place);
  assert.equal(r.latitude, 42.5847);
  assert.equal(r.label, 'Kenosha, Wisconsin');

  // No place: the widget's own setting stands. A stored __place_query is never trusted.
  assert.equal(wl.applyPlace('weather', { location: 'Paris', location_source: 'screen', __place_query: 'evil' }, wl.screenPlace(db, BARE, WS)).__place_query, undefined);
});

test('the rev salt changes when the place does and only then; 0 when the widget does not follow', () => {
  const place = wl.screenPlace(db, KENOSHA, WS);
  const a = wl.revSalt('weather', { location_source: 'screen' }, place);
  assert.ok(a > 0 && a < 1e6);
  assert.equal(wl.revSalt('weather', { location_source: 'screen' }, { ...place }), a);
  assert.notEqual(wl.revSalt('weather', { location_source: 'screen' }, { ...place, lat: 42.6 }), a);
  assert.equal(wl.revSalt('weather', {}, place), 0);
  assert.equal(wl.revSalt('radar', {}, null), 0);
  assert.equal(wl.revSalt('radar', {}, wl.screenPlace(db, BARE, WS)), 0);
  assert.notEqual(wl.revSalt('clock', { timezone_source: 'screen' }, place), wl.revSalt('clock', { timezone_source: 'screen' }, { ...place, timezone: 'Asia/Tokyo' }));
});

/* ── through the render route ──────────────────────────────────────────────────────────────── */

test('a weather widget following the screen renders that screen; another tenant\'s device falls back', async () => {
  const w = await post({ widget_type: 'weather', name: 'Weather', config: { location: 'Paris', location_source: 'screen' } });
  const here = await (await page(w.id, KENOSHA)).text();
  assert.ok(here.includes('Kenosha, Wisconsin'));
  assert.ok(here.includes('wttr.in/42.5847%2C-87.8212'), 'fetched by the screen\'s coordinates');
  for (const dev of [OTHER, BARE, null]) {
    const html = await (await page(w.id, dev)).text();
    assert.ok(html.includes('wttr.in/Paris'), `falls back to the widget's place for ${dev}`);
    assert.ok(!html.includes('London'));
  }
});

test('a clock following the screen shows the screen\'s zone', async () => {
  const w = await post({ widget_type: 'clock', name: 'Clock', config: { timezone: 'Asia/Tokyo', timezone_source: 'screen' } });
  assert.ok((await (await page(w.id, KENOSHA)).text()).includes('America/Chicago'));
  assert.ok((await (await page(w.id, null)).text()).includes('Asia/Tokyo'));
});

test('hands-4: a clock created with no time zone shows its screen\'s zone, not UTC', async () => {
  const w = await post({ widget_type: 'clock', name: 'Bare clock', config: { format: '24h' } });
  const html = await (await page(w.id, KENOSHA)).text();
  assert.ok(html.includes('America/Chicago'), 'the screen\'s zone');
  const fixed = await post({ widget_type: 'clock', name: 'Tokyo', config: { timezone: 'Asia/Tokyo' } });
  assert.ok((await (await page(fixed.id, KENOSHA)).text()).includes('Asia/Tokyo'), 'a typed zone is kept');
});

/*
 * regression-4: hands-4 was half fixed. A freshly paired screen has only the column's 'UTC' default
 * and no reported zone, and a zoneless clock on it still came out in UTC while a slide clock on the
 * same screen showed the panel's own time. Now it keeps the panel's clock too (no timeZone at all).
 */
test("regression-4: a zoneless clock on a screen whose zone is not known keeps the panel's own clock", async () => {
  assert.equal(wl.applyPlace('clock', { format: '24h' }, wl.screenPlace(db, BARE, WS)).timezone, undefined, 'the UTC default is not applied');
  assert.equal(wl.applyPlace('clock', { format: '24h' }, wl.screenPlace(db, KENOSHA, WS)).timezone, 'America/Chicago', 'a known zone still is');
  assert.equal(wl.applyPlace('clock', { timezone: 'Asia/Tokyo', timezone_source: 'screen' }, wl.screenPlace(db, BARE, WS)).timezone, 'Asia/Tokyo', 'its own zone as the fallback');
  assert.equal(wl.revSalt('clock', {}, wl.screenPlace(db, BARE, WS)), 0, 'nothing to reload for');
  const w = await post({ widget_type: 'clock', name: 'Bare clock 2', config: { format: '12h', show_date: true } });
  for (const dev of [BARE, null]) {
    const html = await (await page(w.id, dev)).text();
    assert.doesNotMatch(html, /timeZone:/, `no zone forced for ${dev}: the panel's own clock`);
  }
  // The compatibility clock (no Intl time zones) follows the panel's own offset as well.
  const legacy = await (await fetch(`${base}/api/widgets/${w.id}/render?rev=1&device=${BARE}&compat=sssp1228`)).text();
  const script = legacy.match(/<script>([\s\S]*?)<\/script>/)[1];
  const instant = Date.UTC(2026, 11, 13, 7, 9, 0);
  class FixedDate extends Date { constructor(...a) { super(...(a.length ? a : [instant])); } }
  const box = () => ({ left: 0, right: 100, top: 0, bottom: 50 });
  const elements = { time: { textContent: '', style: {}, getBoundingClientRect: box }, date: { textContent: '', style: {}, getBoundingClientRect: box } };
  require('node:vm').runInNewContext(script, { Date: FixedDate, navigator: { language: 'en-US' }, document: { documentElement: { clientWidth: 1920, clientHeight: 1080 }, getElementById: (id) => elements[id] }, window: { innerWidth: 1920, innerHeight: 1080, addEventListener() {} }, setInterval() {} });
  const local = new Date(instant);
  const h = local.getHours() % 12 || 12;
  assert.equal(elements.time.textContent, `${String(h).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}:00 ${local.getHours() < 12 ? 'AM' : 'PM'}`);
  // A clock that names UTC itself is still UTC.
  const utc = await post({ widget_type: 'clock', name: 'UTC clock', config: { timezone: 'UTC' } });
  assert.match(await (await page(utc.id, BARE)).text(), /timeZone: 'UTC'/);
});

/*
 * 3.3.0 emulator pass: a slide clock or date with no zone of its own showed the panel's OS clock
 * zone. The route only looked the screen up for slides with a "show when" condition, so a clock-only
 * slide never got the zone at all (review of #1089). A screen left on the 'UTC' default that never
 * reported its own zone keeps the panel's clock: switching it to UTC would make a right clock wrong.
 */
test("a slide clock with no zone of its own shows the screen's zone (only when the zone is known)", async () => {
  const cfg = { template: { elements: [{ kind: 'clock', clock_format: '24' }] }, fields: {} };
  assert.equal(wl.followsScreen('slide', cfg), true);
  assert.equal(wl.followsScreen('slide', { template: { elements: [{ kind: 'date', tz: 'Asia/Tokyo' }] } }), false, 'its own zone: nothing to follow');
  assert.equal(wl.followsScreen('slide', { template: { elements: [{ kind: 'date', tz: '"><x' }] } }), true, 'an invalid own zone counts as none');
  const a = wl.revSalt('slide', cfg, wl.screenPlace(db, KENOSHA, WS));
  assert.ok(a > 0, 'the rev follows the zone, so a cached page reloads when the screen moves');
  const w = await post({ widget_type: 'slide', name: 'Clock slide', config: cfg });
  const here = await (await page(w.id, KENOSHA)).text();
  assert.match(here, /<div class="stage" data-st-ctz="America\/Chicago">/);
  for (const dev of [BARE, OTHER, null]) {
    const html = await (await page(w.id, dev)).text();
    assert.ok(html.includes('<div class="stage">'), `no zone for ${dev}: the panel's own clock, as before`);
  }
});

test('the radar page: centred on the screen, inline map, sources named in a tight CSP, sandboxed', async () => {
  const w = await post({ widget_type: 'radar', name: 'Radar', config: { zoom: 7 } });
  const r = await page(w.id, KENOSHA);
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src https:\/\/api\.rainviewer\.com;/);
  assert.match(csp, /img-src https:\/\/tilecache\.rainviewer\.com http:\/\/127\.0\.0\.1:\d+ data:;/, 'no third-party map host by default');
  assert.match(csp, /sandbox allow-scripts$/);
  const html = await r.text();
  assert.ok(html.includes('var lat=42.5847,lon=-87.8212,zoom=7'));
  assert.ok(html.includes('Kenosha, Wisconsin'));
  assert.ok(html.includes('"Milwaukee"') && html.includes('"Chicago"'), 'the bundled map\'s cities around the screen are inlined');
  assert.ok(!html.includes('"Tokyo"'), 'and nothing from the other side of the world');
  assert.ok(html.length < 400 * 1024, `inline map stays small (${html.length} bytes)`);

  const none = await (await page(w.id, BARE)).text();
  assert.match(none, /Set this screen(&#39;|')s location in Device Info/);
});

test('radar settings are bounded and escaped; a custom tile URL must be a plain https template', () => {
  const n = radar.normalise({ zoom: 99, opacity: 5, basemap: 'neon', latitude: 200, longitude: 0 });
  assert.equal(n.zoom, 10);
  assert.equal(n.opacity, 1);
  assert.equal(n.basemap, 'dark');
  assert.equal(n.latitude, null, 'an impossible latitude is no location');

  const x = radar.render({ latitude: 1, longitude: 2, label: '</script><img src=x onerror=alert(1)>' }, { origin: 'http://s' }).html;
  assert.ok(!x.includes('<img src=x'));

  const own = radar.render({ latitude: 1, longitude: 2, tile_url: 'https://tiles.example.com/{z}/{x}/{y}.png?key=abc', tile_attribution: 'Example' }, { origin: 'http://s' });
  assert.match(own.csp, /img-src https:\/\/tilecache\.rainviewer\.com https:\/\/tiles\.example\.com http:\/\/s data:/);
  assert.ok(own.html.includes('tiles.example.com/{z}/{x}/{y}.png?key=abc'));
  for (const bad of ['http://tiles.example.com/{z}/{x}/{y}.png', 'javascript:alert(1)//{z}{x}{y}', 'https://a.example/{z}/{x}.png',
    'https://u:p@a.example/{z}/{x}/{y}', "https://a.example/{z}/{x}/{y}';alert(1)//"]) {
    const r = radar.render({ latitude: 1, longitude: 2, tile_url: bad }, { origin: 'http://s' });
    assert.ok(!r.csp.includes('a.example') && !r.csp.includes('tiles.example.com'), `refused: ${bad}`);
  }
});

test('the payload rev carries the place for a following widget, so moving the screen reloads it', async () => {
  const { __refreshWidgetRevs } = require('../ws/deviceSocket');
  const follow = await post({ widget_type: 'weather', name: 'W follow', config: { location_source: 'screen' } });
  const plain = await post({ widget_type: 'weather', name: 'W plain', config: { location: 'Paris' } });
  const revOf = (id, dev) => { const items = [{ widget_id: id }]; __refreshWidgetRevs(items, dev); return items[0].widget_rev; };
  const base1 = revOf(follow.id, null);
  const here = revOf(follow.id, KENOSHA);
  assert.notEqual(here, base1, 'the place is in the rev');
  assert.equal(revOf(follow.id, KENOSHA), here, 'stable while the screen stays put');
  assert.equal(revOf(plain.id, KENOSHA), revOf(plain.id, null), 'a widget with its own place is untouched');
  db.prepare('UPDATE devices SET latitude = 43.0389, longitude = -87.9065, location_label = ? WHERE id = ?').run('Milwaukee, Wisconsin', KENOSHA);
  try {
    assert.notEqual(revOf(follow.id, KENOSHA), here, 'moving the screen changes the rev');
  } finally {
    db.prepare('UPDATE devices SET latitude = 42.58474, longitude = -87.82119, location_label = ? WHERE id = ?').run('Kenosha, Wisconsin, United States', KENOSHA);
  }
});
