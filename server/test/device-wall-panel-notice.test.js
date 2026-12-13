'use strict';

/*
 * A screen that is a video wall panel plays the wall's content: the server refuses a playlist or
 * added content on the panel (409 WALL_PANEL), and the wall's layout replaces the panel's own. QA
 * found the device page said nothing about it ("No content assigned", picker and Add Content
 * enabled, the wall named only in a toast after a refused add), and the players asked the
 * operator to "assign a playlist to this display".
 *
 *   - GET /api/devices/:id names the wall (wall_name), null for a screen on no wall
 *   - the device page shows a notice with a link to #/wall/<id>, escaped, and turns off the
 *     playlist picker, Add Content and the layout controls; head office's section wins over it
 *   - the web player and the native player say "part of a video wall" when idle on a wall
 *   - the wall editor's zoom floor lets Center/fit fit a 11520 px wall in a 540 px canvas
 *
 * The page helpers are evaluated out of the real source, like device-playlist-source-badge.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { freePort } = require('./helpers/free-port');

const ROOT = path.join(__dirname, '..', '..');
const SRC = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'views', 'device-detail.js'), 'utf8');

function fnSource(name) {
  const i = SRC.indexOf(`function ${name}(`);
  assert.notEqual(i, -1, `device-detail.js no longer defines ${name}`);
  let depth = 0;
  for (let k = SRC.indexOf('{', i); k < SRC.length; k++) {
    if (SRC[k] === '{') depth++;
    else if (SRC[k] === '}' && --depth === 0) return SRC.slice(i, k + 1);
  }
  throw new Error('unterminated ' + name);
}

const EN = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'i18n', 'en.js'), 'utf8');
  const out = {};
  for (const m of src.matchAll(/^\s*'((?:device\.wall_panel)\.[a-z_.]+)':\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'),?$/gm)) {
    out[m[1]] = m[2].startsWith('"') ? JSON.parse(m[2]) : m[2].slice(1, -1).replace(/\\'/g, "'");
  }
  return out;
})();

function page() {
  const els = {};
  for (const id of ['playlistPicker', 'addContentBtn', 'deviceLayoutSelect', 'applyLayoutBtn']) els[id] = { disabled: false, title: '' };
  const sandbox = {
    esc: (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    t: (k, vars) => {
      assert.ok(EN[k], `en.js has ${k}`);
      return EN[k].replace(/\{(\w+)\}/g, (m, v) => (vars && v in vars ? vars[v] : m));
    },
    encodeURIComponent, String,
    document: { getElementById: (id) => els[id] || null },
  };
  vm.runInNewContext(['isWallPanel', 'wallPanelNotice', 'lockWallPanelControls'].map(fnSource).join('\n')
    + '\nthis.notice = wallPanelNotice; this.lock = lockWallPanelControls;', sandbox);
  return { notice: sandbox.notice, lock: sandbox.lock, els };
}

test('the device page names the wall, links to it, and escapes the name', () => {
  const { notice } = page();
  const html = notice({ wall_id: 'w-1', wall_name: 'Lobby <b>wall</b>', playlist_source: 'none' });
  assert.match(html, /Part of video wall <a href="#\/wall\/w-1">Lobby &lt;b&gt;wall&lt;\/b&gt;<\/a>: it plays the wall's content\./);
  assert.match(html, /href="#\/wall\/w-1">Open the wall</);
  assert.equal(notice({ wall_id: null, playlist_source: 'device' }), '', 'not a panel: nothing');
  assert.equal(notice({ wall_id: 'w-1', wall_name: 'X', playlist_source: 'corporate' }), '', 'head office outranks the wall');
});

test('on a wall panel the playlist picker, Add Content and layout apply are off, with the reason', () => {
  const p = page();
  p.lock({ wall_id: 'w-1', wall_name: 'Lobby', playlist_source: 'wall' });
  for (const [id, el] of Object.entries(p.els)) {
    assert.equal(el.disabled, true, id);
    assert.match(el.title, /part of a video wall/, id);
  }
  const q = page();
  q.lock({ wall_id: null, playlist_source: 'device' });
  for (const [id, el] of Object.entries(q.els)) assert.equal(el.disabled, false, id);
  // And both tabs carry the notice.
  assert.equal((SRC.match(/\$\{wallPanelNotice\(device\)\}/g) || []).length, 2);
});

test('the players say a wall panel is part of a wall when nothing is assigned', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'player', 'index.html'), 'utf8');
  assert.match(html, /wall_nothing_assigned: 'This screen is part of a video wall with nothing assigned yet\.'/);
  assert.match(html, /showStatus\(wallConfig \? _t\('wall_nothing_assigned'\) : 'Waiting for content\.\.\.'\)/);
  // The generated legacy build (old TV engines) carries it too; its quoting is the transpiler's.
  const legacy = fs.readFileSync(path.join(__dirname, '..', 'player', 'legacy.html'), 'utf8');
  assert.match(legacy, /This screen is part of a video wall with nothing assigned yet\./);
  assert.match(legacy, /wallConfig \? _t\(["']wall_nothing_assigned["']\)/);
  const py = fs.readFileSync(path.join(ROOT, 'native', 'screentinker_native', 'player', 'engine.py'), 'utf8');
  assert.match(py, /on_playlist_empty=self\._idle_no_content/);
  assert.match(py, /self\._wall_panel = wall is not None/);
  assert.match(py, /This screen is part of a video wall with nothing assigned yet\./);
});

test('the wall editor zoom floor fits a 6-wide 1080p (11520 px) wall in a 540 px canvas', () => {
  const src = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'views', 'video-wall.js'), 'utf8');
  const m = src.match(/const MIN_ZOOM = ([\d.]+), MAX_ZOOM = ([\d.]+);/);
  assert.ok(m, 'MIN_ZOOM / MAX_ZOOM declared');
  const [min, max] = [Number(m[1]), Number(m[2])];
  assert.equal(max, 5);
  for (const wide of [5760, 7680, 11520]) assert.ok((540 * 0.75) / wide >= min, `${wide} px fits`);
  assert.match(src, /zoom = Math\.max\(MIN_ZOOM, Math\.min\(1, fitX, fitY\)\);/, 'fit is capped at 1x and floored at MIN_ZOOM');
  assert.match(src, /Math\.max\(MIN_ZOOM, Math\.min\(MAX_ZOOM, zoom \* factor\)\)/, 'wheel zoom uses the same range');
  assert.doesNotMatch(src, /Math\.max\(0\.1,/);
});

// ---- GET /api/devices/:id names the wall ------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, DATA_DIR, LOG, TOKEN, USER, WS;
const dbh = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
const run = (sql, ...a) => { const r = dbh(); try { return r.prepare(sql).run(...a); } finally { r.close(); } };

before(async () => {
  const PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wallpanel-'));
  LOG = path.join(DATA_DIR, 'server.log');
  const logFd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot: ' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  const r = await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `wp-${Date.now()}@acme.test`, password: 'Passw0rd123', name: 'wp' }) });
  const b = await r.json();
  assert.equal(r.status, 201, JSON.stringify(b));
  TOKEN = b.token; USER = b.user.id; WS = b.current_workspace_id;
});

after(() => { try { proc.kill('SIGKILL'); } catch { /* */ } });

test('GET /api/devices/:id carries wall_name for a panel and null otherwise', async () => {
  const wall = crypto.randomUUID(), panel = crypto.randomUUID(), solo = crypto.randomUUID();
  for (const [id, name] of [[panel, 'Panel'], [solo, 'Solo']]) {
    run('INSERT INTO devices (id, user_id, workspace_id, name, pairing_code, platform) VALUES (?, ?, ?, ?, ?, ?)',
      id, USER, WS, name, crypto.randomUUID().slice(0, 6), 'android');
  }
  run('INSERT INTO video_walls (id, user_id, workspace_id, name, grid_cols, grid_rows) VALUES (?, ?, ?, ?, 1, 1)', wall, USER, WS, 'Lobby wall');
  run('INSERT INTO video_wall_devices (wall_id, device_id, grid_col, grid_row) VALUES (?, ?, 0, 0)', wall, panel);
  run('UPDATE devices SET wall_id = ? WHERE id = ?', wall, panel);
  const get = async (id) => {
    const r = await fetch(`${BASE}/api/devices/${id}`, { headers: { Authorization: `Bearer ${TOKEN}`, 'X-Workspace-Id': WS } });
    assert.equal(r.status, 200);
    return r.json();
  };
  const p = await get(panel);
  assert.equal(p.wall_id, wall);
  assert.equal(p.wall_name, 'Lobby wall');
  const s = await get(solo);
  assert.equal(s.wall_name, null);
});
