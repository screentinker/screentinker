'use strict';

/*
 * Boundaries between a screen, a workspace's roles and the dashboard, asserted against a running
 * server: what a screen sends is data, and what a person may read or send follows their role.
 *
 *   - a screenshot is base64 or it is dropped, and the dashboard builds the picture as an element
 *   - every field of the provisioning card is escaped, not only the pairing code
 *   - an http_request answer reaches the people who could have sent the request, nobody else
 *   - Talk to a group needs write access, on the route and on both socket events
 *   - no list and no API token carries a screen's credentials
 *   - a brand name is text in the pages it is written into, `$&` included
 *   - an imported file cannot point a content row at a file it did not bring
 *   - the dashboard's policy refuses inline event handlers, on the wire
 *   - an export ticket is refused after its minute
 *   - a session in a picture's address is refused, and a replica keeps shell output to the same people
 *   - a pairing code is not logged, and a malformed one from an older version is cleared
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Database = require('better-sqlite3');
const ioClient = require('socket.io-client');
const { freePort } = require('./helpers/free-port');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bounds-'));
const LOG = path.join(DATA_DIR, 'server.log');
const PAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'views', 'dashboard.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, db;
const U = {};

async function call(who, method, p, body, headers = {}) {
  const h = { 'Content-Type': 'application/json', ...(who ? { Authorization: 'Bearer ' + U[who].token } : {}), ...headers };
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body: json, text, headers: r.headers };
}

before(async () => {
  const port = await freePort();
  BASE = `http://127.0.0.1:${port}`;
  const fd = fs.openSync(LOG, 'a');
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(port), NODE_ENV: 'test', MESH_ACCEPT_ENROLLMENT: '1' },
    stdio: ['ignore', fd, fd],
  });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) { try { up = (await fetch(BASE + '/api/status')).ok; } catch { /* booting */ } if (!up) await sleep(250); }
  if (!up) throw new Error('server did not boot:\n' + fs.readFileSync(LOG, 'utf8').slice(-2000));
  db = new Database(path.join(DATA_DIR, 'db', 'remote_display.db'));
  for (const name of ['admin', 'editor', 'viewer']) {
    const r = await call(null, 'POST', '/api/auth/register', { email: `${name}-${crypto.randomBytes(3).toString('hex')}@bounds.test`, password: 'Passw0rd123', name });
    assert.equal(r.status, 201, r.text);
    U[name] = { token: r.body.token, id: r.body.user.id, ws: r.body.current_workspace_id };
  }
  for (const name of ['editor', 'viewer']) {
    db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(U.admin.ws, U[name].id, 'workspace_' + name);
    const sw = await call(name, 'POST', '/api/auth/switch-workspace', { workspace_id: U.admin.ws });
    assert.equal(sw.status, 200, sw.text);
    U[name].token = sw.body.token || U[name].token;
  }
});
after(async () => {
  try { db.close(); } catch { /* */ }
  if (proc) await new Promise((r) => { proc.once('exit', r); proc.kill('SIGKILL'); });
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

function screen(extra = {}) {
  const d = { id: crypto.randomUUID(), token: crypto.randomBytes(32).toString('hex') };
  db.prepare(`INSERT INTO devices (id, name, status, workspace_id, user_id, device_token, client_type, created_at,
      settings_pin, trigger_secret, local_api_secret, enrol_key, trigger_clear_all_token)
    VALUES (?, 'Lobby', 'offline', ?, ?, ?, 'apk', strftime('%s','now'), '424242', ?, ?, ?, ?)`)
    .run(d.id, U.admin.ws, U.admin.id, d.token, ...['trig', 'lapi', 'enrol', 'clear'].map((k) => k + crypto.randomBytes(8).toString('hex')));
  for (const [k, v] of Object.entries(extra)) db.prepare(`UPDATE devices SET ${k.replace(/\W/g, '')} = ? WHERE id = ?`).run(v, d.id);
  return d;
}
const open = (ns, auth) => new Promise((resolve, reject) => {
  const s = ioClient(BASE + ns, { transports: ['websocket'], reconnection: false, forceNew: true, auth });
  s.on('connect', () => resolve(s)); s.on('connect_error', reject);
});
async function connectScreen(d) {
  const s = await open('/device');
  await new Promise((resolve, reject) => {
    s.on('device:registered', resolve); s.on('device:auth-error', () => reject(new Error('refused')));
    s.emit('device:register', { device_id: d.id, device_token: d.token, device_info: { app_version: 'test' } });
  });
  return s;
}
const ask = (s, ev, data) => new Promise((resolve) => { const t = setTimeout(() => resolve(null), 4000); s.emit(ev, data, (a) => { clearTimeout(t); resolve(a); }); });

test('a screenshot is a base64 string or it is dropped; a real frame still arrives', async () => {
  const d = screen();
  const dash = await open('/dashboard', { token: U.admin.token });
  const got = [];
  dash.on('dashboard:screenshot-ready', (p) => { if (p.device_id === d.id) got.push(p.image_data); });
  const dev = await connectScreen(d);
  try {
    const frame = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
    for (const bad of ['AAAA" data-planted="1', '<b>', 'data:image/jpeg;base64,AAAA', ['AAAA'], { length: 4 }, 42]) {
      dev.emit('device:screenshot', { device_id: d.id, image_b64: bad });
    }
    dev.emit('device:screenshot', { device_id: d.id, image_b64: frame });   // the same socket: in order, so nothing before it is still under way
    for (let i = 0; i < 60 && !got.length; i++) await sleep(50);
    await sleep(150);
    assert.deepEqual(got, ['data:image/jpeg;base64,' + frame]);
  } finally { dev.close(); dash.close(); }
});

test('the dashboard builds a screenshot as an element, never as markup', () => {
  const start = PAGE.indexOf('screenshotHandler = (data) => {');
  const src = PAGE.slice(start + 'screenshotHandler = '.length, PAGE.indexOf('\n  };', start) + 4);
  const el = (tag) => ({ tag, attrs: {} });
  const status = { tag: 'status' };
  let children = null;
  const preview = {
    querySelector: (q) => (q === 'img' ? null : status),
    replaceChildren: (...n) => { children = n; },
    set innerHTML(_v) { throw new Error('a screen\'s text was parsed as markup'); },
  };
  const value = 'data:image/jpeg;base64,AA" data-planted="1';
  vm.runInNewContext(`(${src})(data)`, { data: { device_id: 'd1', image_data: value }, document: { querySelectorAll: () => [preview], createElement: el }, t: (k) => k, esc: (x) => x, frameCard() {} });
  assert.equal(children.length, 2);
  assert.equal(children[0].tag, 'img');
  assert.equal(children[0].src, value, 'the text is the address of one image and nothing more');
  assert.equal(children[1], status, 'the status badge stays');
});

test('every field of the provisioning card is escaped', () => {
  const start = PAGE.indexOf('function renderDeviceCard(device) {');
  const src = PAGE.slice(start, PAGE.indexOf('\n}\n', start) + 2);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
  const bad = '"><b data-planted="1">';
  const read = new Set();
  const flags = { waiting_for_player: false, status: 'provisioning', ota_status: 'manual_update_required', battery_level: bad };
  const objects = { tags: [bad, bad], plan_paused: { reason: bad }, ota_failure_current: { code: 'signature_mismatch', version: bad }, capabilities: [bad] };
  const device = new Proxy({}, { get: (_t, k) => { if (typeof k !== 'string') return undefined; read.add(k); return k in flags ? flags[k] : k in objects ? objects[k] : bad; } });
  const plain = (v) => (typeof v === 'object' && v ? JSON.stringify(v) : String(v));
  const html = vm.runInNewContext(`${src}; renderDeviceCard(device)`, {
    device, esc, screenshotUrl: (id, at) => `/api/devices/${id}/screenshot?t=${at}`, selectedDeviceIds: new Set(), servedApkVersion: '1',
    isBehindServedApk: () => true, worstLevel: () => 'error', markedWarnings: () => [bad], healthWarningText: plain, healthIcon: () => '',
    livenessBadge: () => ({ state: 'online', reason: bad, title: bad, label: bad }), canWrite: () => true, mirrorBadge: () => '', healthBadge: () => '',
    plansVisible: () => true, isEmbeddedCard: () => true, formatTimeAgo: plain, formatBytes: (n) => `${Number(n)} MB`,
    t: (k, v) => k + (v ? Object.values(v).join(' ') : ''), tn: (k, n) => `${k} ${n}`,
  });
  for (const f of ['id', 'name', 'pairing_code', 'app_version', 'orientation', 'tags', 'owner_name', 'battery_level', 'wifi_rssi', 'storage_free_mb', 'temperature_c', 'humidity', 'last_heartbeat']) {
    assert.ok(read.has(f), `the card shows ${f}`);
  }
  assert.doesNotMatch(html, /<b data-planted/, 'no field reached the card as markup');
  assert.match(html, /&lt;b data-planted/, 'and the text is there, as text');
});

test('an http_request answer goes to the workspace admin, not to editors or viewers', async () => {
  const d = screen();
  const got = { admin: [], editor: [], viewer: [] }, seen = { admin: 0, editor: 0, viewer: 0 }, socks = [];
  for (const who of Object.keys(got)) {
    const s = await open('/dashboard', { token: U[who].token });
    s.on('dashboard:http-result', (p) => { if (p.device_id === d.id) got[who].push(p); });
    s.on('dashboard:device-status', (p) => { if (p.device_id === d.id) seen[who]++; });
    socks.push(s);
  }
  const dev = await connectScreen(d);
  try {
    dev.emit('device:http-result', { device_id: d.id, id: 'r1', url: 'http://192.0.2.10/', status: 200, ok: true, snippet: 'internal page' });
    for (let i = 0; i < 60 && !got.admin.length; i++) await sleep(50);
    await sleep(250);
    assert.equal(got.admin.length, 1);
    for (const who of ['editor', 'viewer']) {
      assert.ok(seen[who] > 0, `${who} is in the room`);
      assert.equal(got[who].length, 0, `${who} must not receive it`);
    }
  } finally { dev.close(); for (const s of socks) s.close(); }
});

test('Talk to a group needs write access: the publish route and both socket events', async () => {
  const d = screen({ capabilities: JSON.stringify(['remote.talk']) });
  const g = await call('admin', 'POST', '/api/groups', { name: 'Lobbies' });
  assert.ok(g.status < 300, g.text);
  db.prepare('INSERT INTO device_group_members (group_id, device_id) VALUES (?, ?)').run(g.body.id, d.id);
  const sdp = 'v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
  const publish = (who) => call(who, 'POST', `/api/groups/${g.body.id}/talk/publish`, sdp, { 'Content-Type': 'application/sdp' });
  assert.equal((await publish('viewer')).status, 403);
  const editor = await publish('editor');
  assert.ok(![401, 403, 404].includes(editor.status), `an editor gets past the access check: ${editor.status}`);
  const s = await open('/dashboard', { token: U.viewer.token });
  try {
    const one = await ask(s, 'dashboard:talk-start', { device_id: d.id });
    assert.ok(one, 'answered');
    assert.equal(one.delivered, false);
    assert.notEqual(one.reason, 'talk_unavailable', 'refused for the role, not because Talk is not set up here');
    const many = await ask(s, 'dashboard:group-talk-start', { scope: { kind: 'group', id: g.body.id } });
    assert.equal(many && many.delivered, false);
  } finally { s.close(); }
});

test('no list and no API token carries a screen\'s credentials', async () => {
  const d = screen();
  const names = ['settings_pin', 'trigger_secret', 'local_api_secret', 'enrol_key', 'trigger_clear_all_token', 'device_token'];
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(d.id);
  const g = await call('admin', 'POST', '/api/groups', { name: 'All' });
  db.prepare('INSERT INTO device_group_members (group_id, device_id) VALUES (?, ?)').run(g.body.id, d.id);
  const made = await call('admin', 'POST', '/api/tokens', { name: 'reader', scope: 'full' });
  assert.ok(made.status < 300 && made.body.token, made.text);
  const token = { Authorization: 'Bearer ' + made.body.token };
  for (const [what, r] of [
    ['the list', await call('admin', 'GET', '/api/devices')],
    ['the group list', await call('admin', 'GET', '/api/groups')],
    ['the group\'s screens', await call('admin', 'GET', `/api/groups/${g.body.id}/devices`)],
    ['a token on the list', await call(null, 'GET', '/api/devices', undefined, token)],
    ['a token on the screen', await call(null, 'GET', `/api/devices/${d.id}`, undefined, token)],
  ]) {
    assert.equal(r.status, 200, `${what}: ${r.text.slice(0, 200)}`);
    // The settings PIN needs a hand on the panel; a token reads it on the screen's own page (lib/device-sanitize.js).
    for (const k of what === 'a token on the screen' ? names.slice(1) : names) assert.ok(!r.text.includes(row[k]), `${what} carries ${k}`);
  }
});

test('a brand name is text in the dashboard and player pages, replacement patterns included', async () => {
  const name = 'A$&B$\'C$`D';
  const set = await call('admin', 'POST', '/api/white-label', { brand_name: name, custom_domain: 'signs.bounds.test' });
  assert.ok(set.status < 300, set.text);
  const get = (p) => new Promise((resolve, reject) => {
    require('node:http').get(BASE + p, { headers: { Host: 'signs.bounds.test' } }, (res) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => resolve(s)); }).on('error', reject);
  });
  const app = await get('/app');
  const brand = JSON.parse(app.match(/<meta name="ssr-brand" content="([^"]*)">/)[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  assert.ok(JSON.stringify(brand).includes(name), 'the dashboard shows this brand');
  assert.equal(app.split('</head>').length, 2, 'one head');
  const player = await get('/player');
  assert.ok(player.includes(`<title>${name.replace(/&/g, '&amp;').replace(/'/g, '&#39;')} Player</title>`) || player.includes(`<title>${name.replace(/&/g, '&amp;')} Player</title>`), 'the player title is the name');
  assert.equal(player.split('<h1 data-brand>').length, 2, 'and nothing of the page was copied into it');
});

test('an imported file cannot name a subtitle file it did not bring', async () => {
  const dir = path.join(DATA_DIR, 'uploads', 'content');
  fs.mkdirSync(dir, { recursive: true });
  const other = path.join(dir, 'other-tenant.vtt');
  fs.writeFileSync(other, 'WEBVTT\n');
  const cid = crypto.randomUUID();
  const r = await call('admin', 'POST', '/api/status/import', { format: 'screentinker-export-v3', version: 3,
    content: [{ id: cid, filename: 'clip', mime_type: 'video/youtube', remote_url: 'https://www.youtube.com/embed/abc123', subtitle_url: 'other-tenant.vtt', subtitle_lang: 'en' }] });
  assert.ok(r.status < 300, r.text);
  const row = db.prepare("SELECT * FROM content WHERE workspace_id = ? AND filename = 'clip'").get(U.admin.ws);
  assert.ok(row, 'the content itself was imported');
  assert.equal(row.subtitle_url, null);
  const del = await call('admin', 'DELETE', `/api/content/${row.id}`);
  assert.ok(del.status < 300, del.text);
  assert.ok(fs.existsSync(other), 'the other file is still there');
});

test('the dashboard is served with a policy that refuses inline event handlers', async () => {
  const csp = (await fetch(BASE + '/app')).headers.get('content-security-policy') || '';
  assert.match(csp, /script-src-attr 'none'/);
  assert.doesNotMatch((csp.match(/script-src [^;]*/) || [''])[0], /'unsafe-inline'/);
});

test('an export ticket is refused after its minute', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'status.js'), 'utf8');
  assert.match(src, /EXPORT_TICKET_TTL_MS = 60 \* 1000;/);
  assert.match(src, /exportTickets\.set\(ticket, \{ token, expires: Date\.now\(\) \+ EXPORT_TICKET_TTL_MS \}\)/);
  assert.match(src, /if \(t && t\.expires > Date\.now\(\)\) token = t\.token;\s*else return res\.status\(401\)/);
});

test('a session in the address of a picture is not a session', async () => {
  const p = `/api/mesh/screenshot/${crypto.randomUUID()}/${crypto.randomUUID()}`;
  assert.equal((await call(null, 'GET', `${p}?token=${encodeURIComponent(U.admin.token)}`)).status, 401);
  assert.notEqual((await call('admin', 'GET', p)).status, 401, 'the same session in the header is one');
});

test('through a replica, shell output and the debug log still go to the people who may use the shell', () => {
  // The mirror is a closure of the socket module, so it is taken from there and given stand-in senders.
  const src = fs.readFileSync(path.join(__dirname, '..', 'ws', 'deviceSocket.js'), 'utf8');
  const from = src.indexOf('function localMirrorSideEffects(');
  const body = src.slice(from, src.indexOf('\n    }\n', from) + 6);
  const sent = [];
  const mirror = vm.runInNewContext(`(${body})`, {
    dashboardNs: {}, String, Number, Date,
    emitToShellUsers: (ns, id, ev) => sent.push(['shell', ev]),
    emitToDeviceWorkspace: (ns, id, ev) => sent.push(['workspace', ev]),
    playbackStateFor: () => ({}),
  });
  mirror('shell-result', 'd', { cmd: 'id', output: 'x' });
  mirror('log', 'd', { tag: 't', level: 'i', message: 'm' });
  mirror('playback-state', 'd', {});
  assert.deepEqual(sent, [['shell', 'dashboard:shell-result'], ['shell', 'dashboard:device-log'], ['workspace', 'dashboard:playback-state']]);
});

test('a pairing code stays out of the log, and a malformed one from before the check is cleared at start', async () => {
  const code = '73' + String(crypto.randomInt(1000, 9999));
  const s = await open('/device');
  const id = await new Promise((resolve, reject) => {
    s.on('device:registered', (d) => resolve(d.device_id)); s.on('device:auth-error', () => reject(new Error('refused')));
    s.emit('device:register', { pairing_code: code, device_info: { app_version: 'test' } });
  });
  assert.equal(db.prepare('SELECT pairing_code FROM devices WHERE id = ?').get(id).pairing_code, code);
  assert.ok(!fs.readFileSync(LOG, 'utf8').includes(code), 'the code is not logged');
  s.close();

  // A copy of the database as an older version could have left it, opened by the server's own start-up code.
  const old = path.join(DATA_DIR, 'older'); fs.mkdirSync(path.join(old, 'db'), { recursive: true });
  const file = path.join(old, 'db', 'remote_display.db');
  db.prepare('VACUUM INTO ?').run(file);
  const bad = screen().id;
  let o = new Database(file);
  o.exec('DROP TRIGGER trg_devices_pairing_code_ins; DROP TRIGGER trg_devices_pairing_code_upd;');
  const columns = "id, name, status, workspace_id, user_id, device_token, client_type, created_at, pairing_code";
  o.prepare(`INSERT INTO devices (${columns}) VALUES (?, 'Old', 'offline', ?, ?, 'x', 'apk', 1, '<b>1</b>')`).run(bad, U.admin.ws, U.admin.id);
  o.close();
  const boot = spawn(process.execPath, ['-e', "require('./db/database'); process.exit(0)"], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: old, NODE_ENV: 'test' }, stdio: 'ignore' });
  assert.equal(await new Promise((r) => boot.once('exit', r)), 0);
  o = new Database(file);
  assert.equal(o.prepare('SELECT pairing_code FROM devices WHERE id = ?').get(bad).pairing_code, null);
  assert.equal(o.prepare('SELECT pairing_code FROM devices WHERE id = ?').get(id).pairing_code, code, 'a proper one is kept');
  assert.throws(() => o.prepare("UPDATE devices SET pairing_code = '<b>' WHERE id = ?").run(bad), /INVALID_PAIRING_CODE/);
  o.close();
});
