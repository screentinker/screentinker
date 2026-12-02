'use strict';

/*
 * #1004 "On this day" smart playlist rule: capture-date parsing (lib/capture-date.js), the date and
 * time zone arithmetic (lib/on-this-day.js) and rule resolution (lib/smart-playlist.js) against an
 * in-memory database. The edge cases the issue names: 29 February, DST, time zones.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const cd = require('../lib/capture-date');
const otd = require('../lib/on-this-day');
const smart = require('../lib/smart-playlist');

// ---------------------------------------------------------------------------------------------
// A hand-built EXIF block: IFD0 -> Exif IFD -> one ASCII date tag.
function tiff(dateStr, { le = true, tag = 0x9003 } = {}) {
  const b = Buffer.alloc(64);
  const w16 = (o, v) => (le ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o));
  const w32 = (o, v) => (le ? b.writeUInt32LE(v, o) : b.writeUInt32BE(v, o));
  b.write(le ? 'II' : 'MM', 0, 'latin1');
  w16(2, 42); w32(4, 8);
  w16(8, 1); w16(10, 0x8769); w16(12, 4); w32(14, 1); w32(18, 26); w32(22, 0);
  w16(26, 1); w16(28, tag); w16(30, 2); w32(32, 20); w32(36, 44); w32(40, 0);
  b.write(dateStr, 44, 'latin1');
  return b;
}
function jpeg(tiffBuf) {
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiffBuf]);
  const len = Buffer.alloc(2); len.writeUInt16BE(app1.length + 2);
  // SOI, an APP0 first (as most cameras write), APP1 Exif, then SOS.
  const app0 = Buffer.from([0xFF, 0xE0, 0x00, 0x06, 0x4A, 0x46, 0x49, 0x46]);
  return Buffer.concat([Buffer.from([0xFF, 0xD8]), app0, Buffer.from([0xFF, 0xE1]), len, app1, Buffer.from([0xFF, 0xDA, 0x00, 0x02])]);
}

test('EXIF DateTimeOriginal is read from JPEG (both byte orders) and TIFF', () => {
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff('2019:07:04 21:30:00'))), '2019-07-04 21:30:00');
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff('2019:07:04 21:30:00', { le: false }))), '2019-07-04 21:30:00');
  assert.equal(cd.exifDateFromBuffer(tiff('2016:02:29 08:00:00')), '2016-02-29 08:00:00');
  // DateTimeDigitized when there is no DateTimeOriginal.
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff('2015:01:02 03:04:05', { tag: 0x9004 }))), '2015-01-02 03:04:05');
});

test('a real encoder\'s EXIF (sharp) parses too', async () => {
  const sharp = require('sharp');
  const b = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#123456' } })
    .jpeg().withExif({ IFD0: { Make: 'Test' }, IFD2: { DateTimeOriginal: '2019:07:04 21:30:00' } }).toBuffer();
  assert.equal(cd.exifDateFromBuffer(b), '2019-07-04 21:30:00');
});

test('unset, impossible and malformed dates are not capture dates', () => {
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff('0000:00:00 00:00:00'))), null);
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff('    :  :     :  :  '))), null);
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff('2019:02:29 10:00:00'))), null, '2019 had no 29 February');
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff('2019:13:01 10:00:00'))), null);
  assert.equal(cd.exifDateFromBuffer(jpeg(tiff(`${new Date().getUTCFullYear() + 5}:01:01 10:00:00`))), null, 'far future');
  assert.equal(cd.exifDateFromBuffer(Buffer.from('not an image at all')), null);
  assert.equal(cd.exifDateFromBuffer(null), null);
});

test('truncated or corrupted EXIF never throws and never reads past the buffer', () => {
  const good = jpeg(tiff('2019:07:04 21:30:00'));
  for (let n = 0; n < good.length; n++) {
    const v = cd.exifDateFromBuffer(good.subarray(0, n));
    assert.ok(v === null || v === '2019-07-04 21:30:00');
  }
  // Every single-byte corruption: still no throw.
  for (let i = 0; i < good.length; i++) {
    for (const x of [0x00, 0xFF, 0x7F]) {
      const bad = Buffer.from(good); bad[i] = x;
      const v = cd.exifDateFromBuffer(bad);
      assert.ok(v === null || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v));
    }
  }
});

test('video creation dates: Apple local wall clock wins, creation_time stays a UTC instant, epoch zero ignored', () => {
  assert.equal(cd.videoDateFromTags({ 'com.apple.quicktime.creationdate': '2019-07-04T21:30:00-0500', creation_time: '2019-07-05T02:30:00.000000Z' }), '2019-07-04 21:30:00');
  assert.equal(cd.videoDateFromTags({ creation_time: '2019-07-05T02:30:00.000000Z' }), '2019-07-05T02:30:00Z');
  assert.equal(cd.videoDateFromTags({ creation_time: '1970-01-01T00:00:00.000000Z' }), null);
  assert.equal(cd.videoDateFromTags({ creation_time: '1904-01-01T00:00:00.000000Z' }), null);
  assert.equal(cd.videoDateFromTags(undefined), null);
});

// ---------------------------------------------------------------------------------------------
const at = (iso) => Date.parse(iso);
const up = (iso) => ({ taken_at: '', created_at: Math.floor(Date.parse(iso) / 1000) });

test('matches today\'s month and day in EARLIER years only', () => {
  const m = otd.makeMatcher('Europe/Berlin', at('2026-07-04T10:00:00Z'));
  assert.deepEqual(m({ taken_at: '2019-07-04 21:30:00' }, 'on_this_day'), { year: 2019, source: 'taken' });
  assert.equal(m({ taken_at: '2026-07-04 08:00:00' }, 'on_this_day'), null, 'this year is not a memory');
  assert.equal(m({ taken_at: '2019-07-05 00:10:00' }, 'on_this_day'), null);
  assert.deepEqual(m(up('2020-07-04T12:00:00Z'), 'on_this_day'), { year: 2020, source: 'uploaded' }, 'no capture date: upload date');
});

test('"uploaded on this day" ignores the capture date', () => {
  const m = otd.makeMatcher('UTC', at('2026-07-04T10:00:00Z'));
  const row = { taken_at: '2019-07-04 10:00:00', created_at: Math.floor(at('2021-03-01T10:00:00Z') / 1000) };
  assert.ok(m(row, 'on_this_day'));
  assert.equal(m(row, 'uploaded_on_this_day'), null);
  assert.deepEqual(m(up('2021-07-04T10:00:00Z'), 'uploaded_on_this_day'), { year: 2021, source: 'uploaded' });
});

test('29 February: on 28 February in a common year, on the 29th only in a leap year', () => {
  const feb29 = { taken_at: '2024-02-29 10:00:00' };
  const feb28 = { taken_at: '2023-02-28 10:00:00' };
  const common = otd.makeMatcher('UTC', at('2027-02-28T12:00:00Z'));
  assert.ok(common(feb29, 'on_this_day'), 'shown on 28 Feb 2027');
  assert.ok(common(feb28, 'on_this_day'), 'with 28 February\'s own');
  assert.equal(otd.makeMatcher('UTC', at('2027-03-01T12:00:00Z'))(feb29, 'on_this_day'), null, 'not again on 1 March');
  const leap = otd.makeMatcher('UTC', at('2028-02-28T12:00:00Z'));
  assert.equal(leap(feb29, 'on_this_day'), null, 'in a leap year, not on the 28th');
  assert.ok(otd.makeMatcher('UTC', at('2028-02-29T12:00:00Z'))(feb29, 'on_this_day'));
  // Upload dates (instants) follow the same rule.
  assert.ok(common(up('2020-02-29T12:00:00Z'), 'uploaded_on_this_day'));
});

test('today and upload dates are taken in the evaluation zone; wall-clock capture dates are not shifted', () => {
  // 21:30 on 4 July in Los Angeles is 04:30 on 5 July UTC.
  const lateUpload = up('2020-07-05T04:30:00Z');
  const now = at('2026-07-04T20:00:00Z');   // 4 July in both LA (13:00) and UTC
  assert.ok(otd.makeMatcher('America/Los_Angeles', now)(lateUpload, 'on_this_day'), 'a 4 July evening upload in LA');
  assert.equal(otd.makeMatcher('UTC', now)(lateUpload, 'on_this_day'), null, 'is 5 July in UTC');
  // "Today" differs by zone at the same instant: 2026-07-04T23:30Z is already 5 July in Tokyo.
  const instant = at('2026-07-04T23:30:00Z');
  assert.deepEqual(otd.makeMatcher('Asia/Tokyo', instant).day, { y: 2026, m: 7, d: 5 });
  assert.deepEqual(otd.makeMatcher('America/New_York', instant).day, { y: 2026, m: 7, d: 4 });
  // The EXIF wall clock is the photo's own date, wherever the screen is.
  const photo = { taken_at: '2019-07-05 00:30:00' };
  assert.ok(otd.makeMatcher('Asia/Tokyo', instant)(photo, 'on_this_day'));
  assert.equal(otd.makeMatcher('America/New_York', instant)(photo, 'on_this_day'), null);
  // A UTC video instant is converted like an upload date.
  const video = { taken_at: '2019-07-05T02:30:00Z' };
  assert.ok(otd.makeMatcher('America/Chicago', at('2026-07-04T15:00:00Z'))(video, 'on_this_day'));
  // Half-hour and +14 zones.
  // 20:00Z is 01:30 on 5 July in Kolkata, and 19:00Z in 2020 was 00:30 on 5 July there.
  assert.ok(otd.makeMatcher('Asia/Kolkata', at('2026-07-04T20:00:00Z'))(up('2020-07-04T19:00:00Z'), 'on_this_day'));
  assert.equal(otd.makeMatcher('UTC', at('2026-07-04T20:00:00Z'))(up('2020-07-04T19:00:00Z'), 'on_this_day').year, 2020);
  assert.ok(otd.makeMatcher('Pacific/Kiritimati', at('2026-07-04T09:00:00Z'))(up('2020-07-04T10:30:00Z'), 'on_this_day') === null);
  assert.ok(otd.makeMatcher('Pacific/Kiritimati', at('2026-07-04T09:00:00Z'))(up('2020-07-04T09:00:00Z'), 'on_this_day'));
});

test('an unknown zone falls back to UTC rather than throwing', () => {
  const m = otd.makeMatcher('Not/AZone', at('2026-07-04T10:00:00Z'));
  assert.equal(m.zone, 'UTC');
});

test('next local midnight: ordinary days, DST changes, a DST jump AT midnight, odd offsets', () => {
  const iso = (ms) => new Date(ms).toISOString();
  assert.equal(iso(otd.nextLocalMidnight('UTC', at('2026-12-02T12:00:00Z'))), '2026-12-03T00:00:00.000Z');
  assert.equal(iso(otd.nextLocalMidnight('Asia/Kolkata', at('2026-12-02T12:00:00Z'))), '2026-12-02T18:30:00.000Z');
  assert.equal(iso(otd.nextLocalMidnight('Pacific/Chatham', at('2026-12-02T00:00:00Z'))), '2026-12-02T10:15:00.000Z');
  // US spring forward (8 March 2026, 02:00 local): the midnight before it is still EST.
  assert.equal(iso(otd.nextLocalMidnight('America/New_York', at('2026-03-08T03:00:00Z'))), '2026-03-08T05:00:00.000Z');
  // ... and the next one is EDT.
  assert.equal(iso(otd.nextLocalMidnight('America/New_York', at('2026-03-08T12:00:00Z'))), '2026-03-09T04:00:00.000Z');
  // Fall back (1 November 2026): a 25-hour day.
  assert.equal(iso(otd.nextLocalMidnight('America/New_York', at('2026-11-01T12:00:00Z'))), '2026-11-02T05:00:00.000Z');
  // Chile springs forward AT midnight (6 September 2026): 00:00 never happens; the day starts at 01:00.
  assert.equal(iso(otd.nextLocalMidnight('America/Santiago', at('2026-09-05T12:00:00Z'))), '2026-09-06T04:00:00.000Z');
  // Exactly at midnight: the NEXT one, never now.
  assert.equal(iso(otd.nextLocalMidnight('UTC', at('2026-12-03T00:00:00Z'))), '2026-12-04T00:00:00.000Z');
});

// ---------------------------------------------------------------------------------------------
test('changesDaily: only a rule set that every match must satisfy by date is treated as daily live data under approval', () => {
  const j = (o) => JSON.stringify(smart.normalizeRules(o));
  const date = { field: 'date', op: 'on_this_day' };
  const tag = { field: 'tag', op: 'has', value: 'family' };
  assert.equal(smart.changesDaily(j({ rules: [date] })), true);
  assert.equal(smart.changesDaily(j({ match: 'all', rules: [date, tag] })), true);
  assert.equal(smart.changesDaily(j({ match: 'all', rules: [date, tag], fallback: 'others' })), true);
  assert.equal(smart.changesDaily(j({ match: 'any', rules: [date, { field: 'date', op: 'uploaded_on_this_day' }] })), true);
  // "on this day OR tagged family": tagging alone puts content on screens, so it is gated like any smart playlist.
  assert.equal(smart.changesDaily(j({ match: 'any', rules: [date, tag] })), false);
  assert.equal(smart.changesDaily(j({ rules: [tag] })), false);
  assert.equal(smart.changesDaily(null), false);
  assert.equal(smart.changesDaily('not json "field":"date"'), false);
});

test('normalizeRules: date rules, their options, and old rule sets unchanged', () => {
  const old = { match: 'all', rules: [{ field: 'tag', op: 'has', value: 'lobby' }], sort: 'name', limit: 200, image_duration: 10 };
  assert.deepEqual(smart.normalizeRules(old), old, 'no date rule: no new keys');
  const n = smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day', value: 'ignored' }] });
  assert.deepEqual(n.rules, [{ field: 'date', op: 'on_this_day' }]);
  assert.equal(n.timezone, '');
  assert.equal(n.fallback, 'none');
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], timezone: 'europe/berlin' }).timezone, 'Europe/Berlin', 'letter case fixed');
  // The operator's name is kept: ICU's canonical form of these is a different (older) name.
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], timezone: 'Asia/Kolkata' }).timezone, 'Asia/Kolkata');
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], timezone: 'Europe/Kyiv' }).timezone, 'Europe/Kyiv');
  // A rule set saved with the old canonical name normalises to exactly the same JSON.
  const saved = { match: 'all', rules: [{ field: 'date', op: 'on_this_day' }], sort: 'name', limit: 200, image_duration: 10, timezone: 'Asia/Calcutta', fallback: 'none' };
  assert.equal(JSON.stringify(smart.normalizeRules(saved)), JSON.stringify(saved));
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], timezone: '+05:30' }), false, 'an offset is not a zone');
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], timezone: 'Mars/Olympus' }), false);
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], timezone: "x'); alert(1)//" }), false);
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'yesterday' }] }), false);
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], fallback: 'others' }), false, 'others needs another rule');
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }, { field: 'tag', op: 'has', value: 'family' }], fallback: 'others' }).fallback, 'others');
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], fallback: 'folder' }), false, 'folder needs a folder');
  const f = smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], fallback: 'folder', fallback_folder: 'f1' });
  assert.equal(f.fallback_folder, 'f1');
  assert.equal(smart.normalizeRules({ rules: [{ field: 'date', op: 'on_this_day' }], fallback: 'bogus' }).fallback, 'none');
});

// ---------------------------------------------------------------------------------------------
function memDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, origin_node_id TEXT);
    CREATE TABLE content (id TEXT PRIMARY KEY, user_id TEXT, workspace_id TEXT, filename TEXT, filepath TEXT DEFAULT '',
      mime_type TEXT, duration_sec REAL, tags TEXT, meta TEXT, folder_id TEXT, is_active INTEGER DEFAULT 1, expires_at INTEGER,
      created_at INTEGER, updated_at INTEGER, taken_at TEXT, bundle_entry TEXT, remote_url TEXT);
    CREATE TABLE content_requests (id TEXT, workspace_id TEXT, status TEXT, content_id TEXT);
    CREATE TABLE content_folders (id TEXT PRIMARY KEY, workspace_id TEXT, parent_id TEXT);
    CREATE TABLE playlists (id TEXT PRIMARY KEY, workspace_id TEXT, user_id TEXT, smart_rules TEXT, status TEXT);
    CREATE TABLE playlist_items (id INTEGER PRIMARY KEY, playlist_id TEXT, child_playlist_id TEXT);
    CREATE TABLE devices (id TEXT PRIMARY KEY, workspace_id TEXT, playlist_id TEXT, timezone TEXT DEFAULT 'UTC', reported_timezone TEXT);
    CREATE VIEW device_resolved_playlist AS SELECT id AS device_id, playlist_id FROM devices;
  `);
  db.prepare("INSERT INTO workspaces (id) VALUES ('wa'), ('wb')").run();
  return db;
}
let seq = 0;
function add(db, ws, name, { mime = 'image/jpeg', taken = '', created = '2026-01-01T00:00:00Z', folder = null, tags = [] } = {}) {
  const id = `c${++seq}`;
  db.prepare('INSERT INTO content (id, user_id, workspace_id, filename, mime_type, created_at, taken_at, folder_id, tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'u', ws, name, mime, Math.floor(Date.parse(created) / 1000), taken, folder, JSON.stringify(tags));
  return id;
}
const NOW = Date.parse('2026-07-04T12:00:00Z');
const OTD = { match: 'all', rules: [{ field: 'date', op: 'on_this_day' }], sort: 'name', limit: 200, image_duration: 10, timezone: 'UTC', fallback: 'none' };

test('resolve: photos and videos from this day, workspace-scoped, labelled', () => {
  const db = memDb();
  add(db, 'wa', 'beach.jpg', { taken: '2019-07-04 15:00:00' });
  add(db, 'wa', 'clip.mp4', { mime: 'video/mp4', taken: '2021-07-04T10:00:00Z' });
  add(db, 'wa', 'fireworks.png', { created: '2022-07-04T20:00:00Z' });
  add(db, 'wa', 'menu.html', { mime: 'text/html', created: '2022-07-04T20:00:00Z' });   // not a photo/video
  add(db, 'wa', 'song.mp3', { mime: 'audio/mpeg', created: '2022-07-04T20:00:00Z' });
  add(db, 'wa', 'other-day.jpg', { taken: '2019-07-05 15:00:00' });
  add(db, 'wb', 'their-beach.jpg', { taken: '2019-07-04 15:00:00' });                    // another tenant
  const r = smart.resolveMatches(db, { id: 'p1', workspace_id: 'wa', user_id: 'u' }, OTD, { now: NOW });
  assert.deepEqual(r.rows.map((c) => c.filename), ['beach.jpg', 'clip.mp4', 'fireworks.png']);
  assert.equal(r.onThisDay.date, '2026-07-04');
  assert.equal(r.onThisDay.zone, 'UTC');
  assert.equal(r.onThisDay.zone_source, 'rule');
  const byName = Object.fromEntries(r.rows.map((c) => [c.filename, r.memories.get(c.id)]));
  assert.deepEqual(byName['beach.jpg'], { year: 2019, source: 'taken' });
  assert.deepEqual(byName['fireworks.png'], { year: 2022, source: 'uploaded' });
});

test('resolve: combined with other rules, and the two fallbacks for an empty day', () => {
  const db = memDb();
  db.prepare("INSERT INTO content_folders (id, workspace_id, parent_id) VALUES ('album', 'wa', NULL), ('sub', 'wa', 'album')").run();
  add(db, 'wa', 'fam-today.jpg', { taken: '2019-07-04 15:00:00', tags: ['family'] });
  add(db, 'wa', 'work-today.jpg', { taken: '2019-07-04 15:00:00', tags: ['work'] });
  add(db, 'wa', 'fam-other.jpg', { taken: '2018-03-03 15:00:00', tags: ['family'] });
  add(db, 'wa', 'in-sub.jpg', { taken: '2018-03-03 15:00:00', folder: 'sub' });
  const pl = { id: 'p1', workspace_id: 'wa', user_id: 'u' };
  const both = { ...OTD, rules: [{ field: 'date', op: 'on_this_day' }, { field: 'tag', op: 'has', value: 'family' }], fallback: 'others' };
  assert.deepEqual(smart.matchContent(db, pl, both, { now: NOW }).map((c) => c.filename), ['fam-today.jpg']);

  const emptyDay = Date.parse('2026-12-25T12:00:00Z');
  const r = smart.resolveMatches(db, pl, both, { now: emptyDay });
  assert.deepEqual(r.rows.map((c) => c.filename), ['fam-other.jpg', 'fam-today.jpg'], 'others: the family rule alone');
  assert.equal(r.onThisDay.fallback_used, 'others');

  const folder = { ...OTD, fallback: 'folder', fallback_folder: 'album' };
  const f = smart.resolveMatches(db, pl, folder, { now: emptyDay });
  assert.deepEqual(f.rows.map((c) => c.filename), ['in-sub.jpg'], 'folder fallback includes subfolders');
  assert.equal(f.onThisDay.fallback_used, 'folder');

  // A folder id from another workspace selects nothing (content is workspace-scoped).
  db.prepare("INSERT INTO content_folders (id, workspace_id, parent_id) VALUES ('theirs', 'wb', NULL)").run();
  add(db, 'wb', 'their.jpg', { folder: 'theirs' });
  assert.deepEqual(smart.matchContent(db, pl, { ...folder, fallback_folder: 'theirs' }, { now: emptyDay }), []);

  const none = smart.resolveMatches(db, pl, OTD, { now: emptyDay });
  assert.deepEqual(none.rows, []);
  assert.equal(none.onThisDay.fallback_used, null);
});

test('datePool: every item the rules can pick on some day, with what the fallback can play, uncapped', () => {
  const db = memDb();
  db.prepare("INSERT INTO content_folders (id, workspace_id, parent_id) VALUES ('album', 'wa', NULL)").run();
  add(db, 'wa', 'fam-today.jpg', { taken: '2019-07-04 15:00:00', tags: ['family'] });
  add(db, 'wa', 'fam-other.jpg', { taken: '2018-03-03 15:00:00', tags: ['family'] });
  add(db, 'wa', 'work.jpg', { taken: '2018-03-03 15:00:00', tags: ['work'] });
  add(db, 'wa', 'fam.html', { mime: 'text/html', tags: ['family'] });
  add(db, 'wa', 'in-album.html', { mime: 'text/html', folder: 'album' });
  add(db, 'wb', 'theirs.jpg', { taken: '2019-07-04 15:00:00', tags: ['family'] });
  const pool = (rules) => smart.datePool(db, { id: 'p', workspace_id: 'wa', user_id: 'u', smart_rules: JSON.stringify(smart.normalizeRules(rules)) }).map((c) => c.filename).sort();
  const date = { field: 'date', op: 'on_this_day' };
  const fam = { field: 'tag', op: 'has', value: 'family' };
  assert.deepEqual(pool({ rules: [date] }), ['fam-other.jpg', 'fam-today.jpg', 'work.jpg'], 'photos of any day, this workspace');
  assert.deepEqual(pool({ rules: [date, fam] }), ['fam-other.jpg', 'fam-today.jpg']);
  assert.deepEqual(pool({ rules: [date, fam], fallback: 'others' }), ['fam-other.jpg', 'fam-today.jpg', 'fam.html'], 'the fallback\'s other rules');
  assert.deepEqual(pool({ rules: [date, fam], fallback: 'folder', fallback_folder: 'album' }), ['fam-other.jpg', 'fam-today.jpg', 'in-album.html'], 'the fallback folder');
  assert.deepEqual(pool({ rules: [fam] }), [], 'no date rule, no pool');
});

test('a data source\'s managed images never match a date rule or join its pool (their bytes and capture date change live from a feed)', () => {
  const db = memDb();
  db.exec('CREATE TABLE data_source_images (data_source_id TEXT, url_hash TEXT, workspace_id TEXT, content_id TEXT)');
  add(db, 'wa', 'memory.jpg', { taken: '2019-07-04 15:00:00' });
  const feed = add(db, 'wa', 'feed-picture.jpg', { taken: '2019-07-04 15:00:00' });
  db.prepare("INSERT INTO data_source_images (data_source_id, url_hash, workspace_id, content_id) VALUES ('ds', 'h', 'wa', ?)").run(feed);
  const pl = { id: 'p1', workspace_id: 'wa', user_id: 'u', smart_rules: JSON.stringify(OTD) };
  assert.deepEqual(smart.matchContent(db, pl, OTD, { now: NOW }).map((c) => c.filename), ['memory.jpg']);
  assert.deepEqual(smart.datePool(db, pl).map((c) => c.filename), ['memory.jpg']);
  // Other rules still see it: only date rules leave it out.
  const plain = { match: 'all', rules: [{ field: 'type', op: 'is', value: 'image' }], sort: 'name', limit: 200, image_duration: 10 };
  assert.deepEqual(smart.matchContent(db, pl, plain).map((c) => c.filename), ['feed-picture.jpg', 'memory.jpg']);
});

test('automatic zone: the majority of this playlist\'s screens (direct or via a parent), this workspace only', () => {
  const db = memDb();
  db.prepare("INSERT INTO playlists (id, workspace_id) VALUES ('p1', 'wa'), ('parent', 'wa')").run();
  db.prepare("INSERT INTO playlist_items (playlist_id, child_playlist_id) VALUES ('parent', 'p1')").run();
  const dev = db.prepare('INSERT INTO devices (id, workspace_id, playlist_id, timezone, reported_timezone) VALUES (?, ?, ?, ?, ?)');
  dev.run('d1', 'wa', 'p1', 'UTC', 'Asia/Tokyo');                  // reported zone (override unset)
  dev.run('d2', 'wa', 'parent', 'Asia/Tokyo', 'Europe/London');    // override wins
  dev.run('d3', 'wa', 'p1', 'UTC', 'America/New_York');
  dev.run('d4', 'wb', 'p1', 'UTC', 'America/New_York');            // another workspace: not counted
  dev.run('d5', 'wa', 'p1', 'UTC', 'America/New_York');
  dev.run('d6', 'wa', 'p1', 'UTC', 'America/New_York');
  dev.run('d7', 'wa', 'unrelated', 'UTC', 'Pacific/Auckland');
  const auto = { ...OTD, timezone: '' };
  let z = otd.evaluationZone(db, { id: 'p1', workspace_id: 'wa' }, auto);
  assert.equal(z.zone, 'America/New_York');
  assert.equal(z.source, 'screens');
  assert.deepEqual(z.zones, ['America/New_York', 'Asia/Tokyo']);
  db.prepare("DELETE FROM devices WHERE id IN ('d5', 'd6')").run();
  z = otd.evaluationZone(db, { id: 'p1', workspace_id: 'wa' }, auto);
  assert.equal(z.zone, 'Asia/Tokyo', '2 Tokyo vs 1 New York');
  // A tie is broken by name, so the answer is stable from sweep to sweep.
  db.prepare("DELETE FROM devices WHERE id = 'd1'").run();
  assert.equal(otd.evaluationZone(db, { id: 'p1', workspace_id: 'wa' }, auto).zone, 'America/New_York');
  // The rule's own zone beats the screens.
  assert.deepEqual(otd.evaluationZone(db, { id: 'p1', workspace_id: 'wa' }, { ...OTD, timezone: 'Europe/Paris' }), { zone: 'Europe/Paris', source: 'rule', zones: [] });
  // No screens: the server's zone.
  assert.equal(otd.evaluationZone(db, { id: 'nobody', workspace_id: 'wa' }, auto).source, 'server');
  // The day really follows the chosen zone: 23:30 UTC on 3 July is 4 July in Tokyo.
  add(db, 'wa', 'tokyo-day.jpg', { taken: '2019-07-04 09:00:00' });
  db.prepare("UPDATE devices SET timezone = 'UTC', reported_timezone = 'Asia/Tokyo' WHERE workspace_id = 'wa'").run();
  const rows = smart.matchContent(db, { id: 'p1', workspace_id: 'wa', user_id: 'u' }, auto, { now: Date.parse('2026-07-03T23:30:00Z') });
  assert.deepEqual(rows.map((c) => c.filename), ['tokyo-day.jpg']);
});

// A publish that resolves the playlist the way publishPlaylist does (through snapshotItems).
const resolvingPublish = (db, log = []) => (id) => {
  log.push(id);
  smart.snapshotItems(db, db.prepare('SELECT * FROM playlists WHERE id = ?').get(id));
  return { changed: false };
};

test('the midnight timer aims at the earliest next midnight among the zones the last sweep evaluated, with no query of its own', () => {
  const db = memDb();
  db.prepare("INSERT INTO workspaces (id, origin_node_id) VALUES ('wcopy', 'primary-node')").run();
  const ins = db.prepare("INSERT INTO playlists (id, workspace_id, smart_rules, status) VALUES (?, ?, ?, 'published')");
  ins.run('tokyo', 'wa', JSON.stringify({ ...OTD, timezone: 'Asia/Tokyo' }));
  ins.run('ny', 'wa', JSON.stringify({ ...OTD, timezone: 'America/New_York' }));
  ins.run('copied', 'wcopy', JSON.stringify({ ...OTD, timezone: 'Australia/Brisbane' }));   // a replica's copy, midnight in 2h: not ours
  ins.run('plain', 'wa', JSON.stringify({ match: 'all', rules: [{ field: 'tag', op: 'has', value: 'x' }], sort: 'name', limit: 200, image_duration: 10 }));
  const now = Date.parse('2026-07-04T12:00:00Z');   // 21:00 in Tokyo, 08:00 in New York
  smart.refreshNow(db, resolvingPublish(db), null);
  // nextMidnightDelay takes no database: arming the timer cannot cost the sweep a query.
  assert.equal(smart.nextMidnightDelay(now), 3 * 3600 * 1000);
  assert.equal(smart.nextMidnightDelay(now, ['America/New_York']), 16 * 3600 * 1000);
  // A narrower refresh adds to what the full sweep saw; the next full sweep replaces it.
  db.prepare("DELETE FROM playlists WHERE id IN ('tokyo', 'ny')").run();
  smart.refreshNow(db, resolvingPublish(db), 'wa');
  assert.equal(smart.nextMidnightDelay(now), 3 * 3600 * 1000, 'kept until a full sweep');
  smart.refreshNow(db, resolvingPublish(db), null);
  assert.equal(smart.nextMidnightDelay(now), null, 'no local date playlists: no timer');
});

test('the midnight run refreshes only date playlists, in batches', async () => {
  const db = memDb();
  const ins = db.prepare("INSERT INTO playlists (id, workspace_id, smart_rules, status) VALUES (?, 'wa', ?, 'published')");
  for (let i = 0; i < 25; i++) ins.run(`d${String(i).padStart(2, '0')}`, JSON.stringify(OTD));
  ins.run('plain', JSON.stringify({ match: 'all', rules: [{ field: 'tag', op: 'has', value: 'x' }], sort: 'name', limit: 200, image_duration: 10 }));
  // release-policy reads workspace settings; none here means "no approval".
  const published = [];
  const t0 = Date.now();
  // The pause between batches is an unref'd timer (it must not hold a server open on shutdown).
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const run = smart.midnightRun(db, (id) => { published.push(id); return { changed: false }; });
    // The first batch ran synchronously; the run is now pausing. A regular sweep meanwhile leaves
    // the date playlists to the run, or the batching would be undone in one go.
    assert.equal(published.length, 20);
    const swept = [];
    smart.sweep(db, (id) => { swept.push(id); return { changed: false }; });
    assert.deepEqual(swept, ['plain']);
    await run;
  } finally { clearInterval(keepAlive); }
  assert.equal(published.length, 25);
  assert.ok(!published.includes('plain'));
  assert.ok(Date.now() - t0 >= 900, 'the second batch waited');
});

// ---------------------------------------------------------------------------------------------
test('boot backfill: a file read with no date is marked \'\', a file that could not be read stays NULL for a later boot', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const db = memDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otd-bf-'));
  db.exec("INSERT INTO workspaces (id, origin_node_id) VALUES ('wcopy', 'primary-node')");
  const ins = db.prepare("INSERT INTO content (id, workspace_id, filename, filepath, mime_type) VALUES (?, ?, ?, ?, 'image/jpeg')");
  fs.writeFileSync(path.join(dir, 'dated.jpg'), jpeg(tiff('2019:07:04 21:30:00')));
  fs.writeFileSync(path.join(dir, 'plain.jpg'), Buffer.from([0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x02, 0, 0, 0, 0, 0, 0]));
  fs.mkdirSync(path.join(dir, 'broken.jpg'));   // opens, then every read fails (EISDIR): a read error, not "no EXIF"
  fs.writeFileSync(path.join(dir, 'copy.jpg'), jpeg(tiff('2019:07:04 21:30:00')));
  ins.run('b1', 'wa', 'dated.jpg', 'dated.jpg');
  ins.run('b2', 'wa', 'plain.jpg', 'plain.jpg');
  ins.run('b3', 'wa', 'broken.jpg', 'broken.jpg');
  ins.run('b4', 'wa', 'gone.jpg', 'gone.jpg');
  ins.run('b5', 'wcopy', 'copy.jpg', 'copy.jpg');   // a copied workspace (scale-out replica): never written
  const changed = [];
  const stats = await cd.backfillCaptureDates({ db, contentDir: dir, delayMs: 0, onWorkspaceChanged: (ws) => changed.push(ws) });
  const taken = (id) => db.prepare('SELECT taken_at FROM content WHERE id = ?').get(id).taken_at;
  assert.equal(taken('b1'), '2019-07-04 21:30:00');
  assert.equal(taken('b2'), '', 'read, no date: never read again');
  assert.equal(taken('b3'), null, 'could not be read: tried again later');
  assert.equal(taken('b4'), null, 'not on this disk');
  assert.equal(taken('b5'), null, 'a copied row is the primary\'s');
  assert.deepEqual(stats, { scanned: 4, found: 1, none: 1, missing: 1, failed: 1 });
  assert.deepEqual(changed, ['wa']);
  assert.deepEqual(await cd.readImageTakenAt(path.join(dir, 'broken.jpg'), 'image/jpeg'), { value: null, failed: true, code: 'EISDIR' });
  assert.deepEqual(await cd.readImageTakenAt(path.join(dir, 'plain.jpg'), 'image/jpeg'), { value: null, failed: false });
  fs.rmSync(dir, { recursive: true, force: true });
});
