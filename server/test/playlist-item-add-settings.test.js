'use strict';

/*
 * POST /api/playlists/:id/items takes the same per-item settings as PUT /items/:itemId.
 *
 * The add used to read content fields only and answer 201 for everything else, so a caller that
 * sent fit_mode or muted with the add believed it was set (QA pass 9, api-1). Both routes now read
 * the settings through readItemSettings in routes/playlists.js. Here: every field set on the add
 * lands exactly as the same field set by PUT (row and published snapshot), a bad value is a 400
 * naming the field with no row written, and an add of content alone is what it always was.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { freePort } = require('./helpers/free-port');

let PORT, BASE, proc, db;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-add-settings-'));
const LOG = path.join(DATA_DIR, 'server.log');
const S = {};

async function jfetch(p, opts = {}) {
  const res = await fetch(BASE + p, opts);
  let body = null; try { body = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body };
}
const auth = (tok) => ({ headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } });
const post = (tok, obj) => ({ method: 'POST', ...auth(tok), body: JSON.stringify(obj || {}) });
const put = (tok, obj) => ({ method: 'PUT', ...auth(tok), body: JSON.stringify(obj || {}) });
const row = (id) => db.prepare('SELECT * FROM playlist_items WHERE id = ?').get(id);
const count = (pl) => db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE playlist_id = ?').get(pl).n;

const SETTING_COLS = ['play_from', 'play_until', 'enabled', 'log_play', 'fit_mode', 'play_when', 'weight',
  'repeat_every_sec', 'play_to_end', 'transparent_bg', 'muted'];
const settingsOf = (r) => Object.fromEntries(SETTING_COLS.map((c) => [c, r[c]]));

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const logFd = fs.openSync(LOG, 'w');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));

  const reg = await jfetch('/api/auth/register', post(null, { email: 'a' + crypto.randomBytes(4).toString('hex') + '@x.local', password: 'Passw0rd123' }));
  S.jwt = reg.body.token;
  S.ws = reg.body.current_workspace_id;
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'), { timeout: 5000 });
  const mk = (name, mime, url = null) => {
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO content (id, filename, filepath, mime_type, file_size, duration_sec, remote_url, workspace_id) VALUES (?,?,?,?,1,10,?,?)')
      .run(id, name, name, mime, url, S.ws);
    return id;
  };
  S.video = mk('clip.mp4', 'video/mp4');
  S.image = mk('poster.png', 'image/png');
  S.yt = mk('Talk', 'video/youtube', 'https://www.youtube.com/embed/abc123?enablejsapi=1');
  const w = await jfetch('/api/widgets', post(S.jwt, { name: 'Clock', widget_type: 'clock', config: {} }));
  assert.equal(w.status, 201, JSON.stringify(w.body));
  S.widget = w.body.id;
  const child = await jfetch('/api/playlists', post(S.jwt, { name: 'child' }));
  S.child = child.body.id;
});

after(() => {
  try { db?.close(); } catch { /* */ }
  try { proc?.kill('SIGKILL'); } catch { /* */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});

async function newPlaylist(name) {
  const r = await jfetch('/api/playlists', post(S.jwt, { name }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id;
}

// Each case: the item it lands on, and the settings sent (once with the add, once by PUT).
const CASES = [
  ['fit_mode', { content_id: 'video' }, { fit_mode: 'cover' }],
  ['fit_mode alias', { content_id: 'video' }, { fit_mode: 'stretch' }],
  ['muted', { content_id: 'video' }, { muted: true }],
  ['enabled', { content_id: 'image' }, { enabled: false }],
  ['log_play', { content_id: 'image' }, { log_play: false }],
  ['play window', { content_id: 'image' }, { play_from: '2027-01-01T08:00', play_until: '2027-01-31T18:00' }],
  ['weight', { content_id: 'image' }, { weight: 7 }],
  ['repeat_every_sec', { content_id: 'image' }, { repeat_every_sec: 120 }],
  ['play_when', { content_id: 'image' }, { play_when: { type: 'tag', value: 'Lobby' } }],
  ['play_to_end off', { content_id: 'yt' }, { play_to_end: false }],
  ['transparent_bg', { widget_id: 'widget' }, { transparent_bg: true }],
  ['all at once', { content_id: 'video' }, { fit_mode: 'fill', muted: true, enabled: false, log_play: false, weight: 3, repeat_every_sec: 60, play_from: '2027-02-01T00:00' }],
];
const ref = (target) => Object.fromEntries(Object.entries(target).map(([k, v]) => [k, S[v]]));

const snapshotOf = (pl) => JSON.parse(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(pl).published_snapshot);

test('every setting sent with the add lands exactly as the same setting sent by PUT', async () => {
  for (const [name, target, settings] of CASES) {
    // Two playlists, one item each: the add with the settings, and a plain add then PUT.
    const plA = await newPlaylist(`add ${name}`);
    const plB = await newPlaylist(`put ${name}`);
    const added = await jfetch(`/api/playlists/${plA}/items`, post(S.jwt, { ...ref(target), ...settings }));
    assert.equal(added.status, 201, `${name}: ${JSON.stringify(added.body)}`);
    const plain = await jfetch(`/api/playlists/${plB}/items`, post(S.jwt, ref(target)));
    assert.equal(plain.status, 201, name);
    const edited = await jfetch(`/api/playlists/${plB}/items/${plain.body.id}`, put(S.jwt, settings));
    assert.equal(edited.status, 200, `${name}: ${JSON.stringify(edited.body)}`);
    assert.deepEqual(settingsOf(row(added.body.id)), settingsOf(row(plain.body.id)), name);
    const untouched = await jfetch(`/api/playlists/${plB}/items`, post(S.jwt, ref(target)));
    assert.notDeepEqual(settingsOf(row(added.body.id)), settingsOf(row(untouched.body.id)), `${name}: the setting changed something`);
    // The add's response shows them too, as PUT's does.
    for (const c of SETTING_COLS) assert.deepEqual(added.body[c], edited.body[c], `${name}: response ${c}`);
    // And the screens get the same thing.
    const pubA = await jfetch(`/api/playlists/${plA}/publish`, post(S.jwt, {}));
    assert.equal(pubA.status, 200, JSON.stringify(pubA.body));
    await jfetch(`/api/playlists/${plB}/items/${untouched.body.id}`, { method: 'DELETE', ...auth(S.jwt) });
    const pubB = await jfetch(`/api/playlists/${plB}/publish`, post(S.jwt, {}));
    assert.equal(pubB.status, 200, JSON.stringify(pubB.body));
    assert.deepEqual(snapshotOf(plA), snapshotOf(plB), `${name}: snapshot`);
  }
});

test('a bad value on the add is a 400 naming the field, and nothing is written', async () => {
  const pl = await newPlaylist('add-bad');
  const bad = [
    [{ content_id: S.video, fit_mode: 'zoom' }, /fit_mode/],
    [{ content_id: S.video, fit_mode: 7 }, /fit_mode/],
    [{ content_id: S.image, play_from: '2027-13-01T00:00' }, /play_from/],
    [{ content_id: S.image, play_until: 'tomorrow' }, /play_until/],
    [{ content_id: S.image, play_from: '2027-02-01T00:00', play_until: '2027-01-01T00:00' }, /play_from/],
    [{ content_id: S.image, weight: 0 }, /weight/],
    [{ content_id: S.image, repeat_every_sec: 3 }, /repeat_every_sec/],
    [{ child_playlist_id: S.child, repeat_every_sec: 60 }, /nested playlist/],
    [{ content_id: S.image, play_when: { op: 'eq' } }, /play_when/],
    [{ content_id: S.image, play_to_end: true }, /play_to_end/],
    [{ content_id: S.video, transparent_bg: true }, /transparent_bg/],
  ];
  for (const [body, re] of bad) {
    const r = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, body));
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, re, JSON.stringify(body));
    assert.equal(count(pl), 0, `nothing written for ${JSON.stringify(body)}`);
  }
  // PUT refuses the same values with the same message.
  const ok = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, { content_id: S.video }));
  const r1 = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, { content_id: S.video, fit_mode: 'zoom' }));
  const r2 = await jfetch(`/api/playlists/${pl}/items/${ok.body.id}`, put(S.jwt, { fit_mode: 'zoom' }));
  assert.equal(r2.status, 400);
  assert.equal(r1.body.error, r2.body.error);
});

test('an add of content alone is unchanged: defaults, YouTube plays to end, a draft with a revision', async () => {
  const pl = await newPlaylist('add-plain');
  await jfetch(`/api/playlists/${pl}/publish`, post(S.jwt, {}));
  const snapBefore = db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(pl).published_snapshot;
  const revs = () => db.prepare("SELECT COUNT(*) AS n FROM revisions WHERE resource_type = 'playlist' AND resource_id = ?").get(pl).n;
  const revsBefore = revs();
  const r = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, { content_id: S.video }));
  assert.equal(r.status, 201);
  const it = row(r.body.id);
  assert.equal(it.fit_mode, null); assert.equal(it.muted, 0); assert.equal(it.enabled, 1);
  assert.equal(it.play_to_end, null); assert.equal(it.repeat_every_sec, null);
  const yt = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, { content_id: S.yt }));
  assert.equal(row(yt.body.id).play_to_end, 1, 'YouTube still defaults to play to end');
  const muted = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, { content_id: S.video, muted: true, fit_mode: 'cover' }));
  assert.equal(muted.status, 201);
  const p = db.prepare('SELECT status, published_snapshot FROM playlists WHERE id = ?').get(pl);
  assert.equal(p.status, 'draft', 'an add with settings is a draft like any add');
  assert.equal(p.published_snapshot, snapBefore, 'nothing reaches screens before publish');
  assert.ok(revs() > revsBefore, 'the adds are recorded as revisions (the approval rule reads who)');
});

test('a layout step (3.0 campaign) takes the settings on its add too', async () => {
  const lay = await jfetch('/api/layouts', post(S.jwt, { name: 'L', zones: [{ name: 'Main', x_percent: 0, y_percent: 0, width_percent: 100, height_percent: 100 }] }));
  assert.equal(lay.status, 201, JSON.stringify(lay.body));
  const pl = await newPlaylist('campaign');
  const r = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, { layout_ref_id: lay.body.id, enabled: false, weight: 4, play_until: '2027-06-01T00:00' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const it = row(r.body.id);
  assert.equal(it.enabled, 0); assert.equal(it.weight, 4); assert.equal(it.play_until, '2027-06-01T00:00');
  const bad = await jfetch(`/api/playlists/${pl}/items`, post(S.jwt, { layout_ref_id: lay.body.id, weight: -1 }));
  assert.equal(bad.status, 400); assert.match(bad.body.error, /weight/);
  assert.equal(count(pl), 1);
});
