'use strict';

/*
 * POST /api/status/import relinks "Kiosk: <name>" webpage widgets to the kiosk pages the SAME import
 * creates. A kiosk page reaches a screen through a webpage widget framing /api/kiosk/<page id>/render.
 * The import used to copy widgets with their config unchanged (and before the kiosk pages), so the
 * imported widget still framed the exported page id: on the same server that is the SOURCE
 * workspace's page, on another server nothing, and the imported page copy had no widget at all.
 *
 * Boots the real server.js and drives the real export and import routes.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { freePort } = require('./helpers/free-port');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let proc, BASE, DATA_DIR, PORT, owner, dump;
const ids = {};

const J = (t, b, m = 'POST', client) => ({
  method: m,
  headers: {
    'Content-Type': 'application/json',
    ...(t ? { Authorization: `Bearer ${t}` } : {}),
    // The import route is limited per client address; each import names its own.
    ...(client ? { 'X-Forwarded-For': client } : {}),
  },
  ...(b === undefined ? {} : { body: JSON.stringify(b) }),
});
const api = async (p, ...a) => { const r = await fetch(BASE + p, ...a); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const dbHandle = () => new (require('better-sqlite3'))(path.join(DATA_DIR, 'db', 'remote_display.db'));
// Registration is rate limited per client address too: each account names its own.
let regN = 0;
const register = async (tag) => {
  const r = await fetch(BASE + '/api/auth/register', J(null, {
    email: `kiosk-relink-${tag}-${Date.now()}@example.com`, password: 'Passw0rd123', name: tag,
  }, 'POST', `203.0.113.${++regN}`));
  const body = await r.json();
  assert.equal(r.status, 201, JSON.stringify(body));
  return body;
};

function widgetsIn(ws) {
  const raw = dbHandle();
  try {
    const rows = raw.prepare('SELECT id, widget_type, name, config FROM widgets WHERE workspace_id = ?').all(ws);
    return Object.fromEntries(rows.map((r) => [r.name, { ...r, raw: r.config, config: JSON.parse(r.config) }]));
  } finally { raw.close(); }
}
function pagesIn(ws) {
  const raw = dbHandle();
  try { return raw.prepare('SELECT id, name FROM kiosk_pages WHERE workspace_id = ?').all(ws); } finally { raw.close(); }
}

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kiosk-relink-'));
  const logFd = fs.openSync(path.join(DATA_DIR, 'server.log'), 'a');
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR, SELF_HOSTED: 'true', PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', logFd, logFd],
  });
  let up = false;
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/status'); if (r.ok) { up = true; break; } } catch { /* */ }
    await sleep(250);
  }
  if (!up) throw new Error('server did not boot');

  owner = await register('owner');
  const ws = owner.current_workspace_id;
  const page = await api('/api/kiosk', J(owner.token, { name: 'Lobby' }));
  assert.equal(page.status, 201, JSON.stringify(page.body));
  ids.page = page.body.id;
  const page2 = await api('/api/kiosk', J(owner.token, { name: 'Menu' }));
  ids.page2 = page2.body.id;

  // A content item the page shows as its logo: the page's logoUrl names its file by content id.
  {
    const raw0 = dbHandle();
    try {
      ids.content = crypto.randomUUID();
      raw0.prepare("INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type) VALUES (?, ?, ?, 'promo.png', '', 'image/png')")
        .run(ids.content, owner.user.id, ws);
      raw0.prepare('UPDATE kiosk_pages SET config = ? WHERE id = ?')
        .run(JSON.stringify({ title: 'Lobby', logoUrl: `/uploads/content/${ids.content}.png`, buttons: [] }), ids.page);
    } finally { raw0.close(); }
  }

  // A platform template page (workspace_id NULL): shared by every workspace, authored by someone
  // else (a platform admin), so it is never in this person's export.
  const author = await register('platform');
  const raw = dbHandle();
  try {
    ids.template = crypto.randomUUID();
    raw.prepare('INSERT INTO kiosk_pages (id, user_id, workspace_id, name, config) VALUES (?, ?, NULL, ?, ?)')
      .run(ids.template, author.user.id, 'Shared template', '{}');
    const ins = raw.prepare('INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, ?, ?, ?)');
    ids.raw = {};
    const w = (name, type, config) => {
      const id = crypto.randomUUID(); const text = JSON.stringify(config);
      ins.run(id, owner.user.id, ws, type, name, text); ids[name] = id; ids.raw[name] = text;
    };
    // Every form the code produces: relative (Add Content -> Kiosk), absolute with an origin (older
    // assignments, any host), with and without a query string.
    w('Kiosk: relative', 'webpage', { url: `/api/kiosk/${ids.page}/render` });
    w('Kiosk: absolute', 'webpage', { url: `https://signage.example.com/api/kiosk/${ids.page}/render`, zoom: 90 });
    w('Kiosk: localhost query', 'webpage', { url: `http://localhost:3001/api/kiosk/${ids.page2}/render?t=123` });
    w('Kiosk: fragment', 'webpage', { url: `HTTPS://Old.Example.com/API/KIOSK/${ids.page2}/RENDER#top` });
    // Something other than "?", "#" or the end after /render: relinked, but the origin is kept (made
    // relative, the widget renderer would not accept it and the screen would go blank).
    w('Kiosk: trailing slash', 'webpage', { url: `https://signage.example.com/api/kiosk/${ids.page}/render/` });
    w('Kiosk: template', 'webpage', { url: `/api/kiosk/${ids.template}/render` });
    w('Plain webpage', 'webpage', { url: 'https://example.org/menu' });
    // Not a webpage widget: its text happens to carry a kiosk path and is not touched.
    w('Ticker', 'ticker', { text: `/api/kiosk/${ids.page}/render`, speed: 3 });
  } finally { raw.close(); }

  // A playlist that plays the relative kiosk widget, published.
  const pl = await api('/api/playlists', J(owner.token, { name: 'Kiosk loop' }));
  ids.playlist = pl.body.id;
  assert.equal((await api(`/api/playlists/${ids.playlist}/items`, J(owner.token, { widget_id: ids['Kiosk: relative'], duration_sec: 30 }))).status, 201);
  assert.equal((await api(`/api/playlists/${ids.playlist}/publish`, J(owner.token, {}))).status, 200);

  dump = await (await fetch(`${BASE}/api/status/export`, { headers: { Authorization: 'Bearer ' + owner.token } })).json();
  assert.equal(dump.kiosk_pages.length, 2, 'the export carries the workspace\'s two pages, not the template');
});
after(() => { try { proc.kill('SIGKILL'); } catch { /* */ } });

test('⚠️ same server: imported kiosk widgets frame the IMPORTED pages, not the source workspace\'s', async () => {
  const imp = await register('same');
  const r = await api('/api/status/import', J(imp.token, dump, 'POST', '198.51.100.21'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ws = imp.current_workspace_id;

  const pages = pagesIn(ws);
  const lobby = pages.find((p) => p.name === 'Lobby');
  const menu = pages.find((p) => p.name === 'Menu');
  assert.ok(lobby && menu, 'both pages imported');
  assert.notEqual(lobby.id, ids.page);

  const w = widgetsIn(ws);
  assert.equal(w['Kiosk: relative'].config.url, `/api/kiosk/${lobby.id}/render`,
    'the imported widget still frames the source workspace\'s page');
  assert.equal(w['Kiosk: absolute'].config.url, `/api/kiosk/${lobby.id}/render`,
    'an absolute URL is relinked (and made relative: the page now lives on this server)');
  assert.equal(w['Kiosk: absolute'].config.zoom, 90, 'the rest of the config is kept');
  assert.equal(w['Kiosk: localhost query'].config.url, `/api/kiosk/${menu.id}/render?t=123`,
    'the query string survives the relink');
  assert.equal(w['Kiosk: trailing slash'].config.url, `https://signage.example.com/api/kiosk/${lobby.id}/render/`,
    'a URL that does not end at /render keeps its origin (relative, the renderer would reject it)');
  // A hand-edited fragment or upper-case path: relinked to a URL the widget renderer accepts (it takes
  // a relative kiosk path only when it ends at /render or a query string).
  assert.match(w['Kiosk: fragment'].config.url, new RegExp(`^/API/KIOSK/${menu.id}/RENDER$`));

  // The kiosk page's own widget lookup (routes/kiosk.js kioskWidgetIds) now finds the copy: saving
  // the imported page re-revs the imported widget, and the source page's save does not.
  const raw = dbHandle();
  try {
    const srcRefs = raw.prepare("SELECT COUNT(*) AS n FROM widgets WHERE workspace_id = ? AND widget_type = 'webpage' AND config LIKE ?").get(ws, `%${ids.page}%`).n;
    assert.equal(srcRefs, 0, 'no imported widget names the source page any more');
    // The revision the import records for the widget describes the relinked state.
    const rev = raw.prepare("SELECT state FROM revisions WHERE resource_type = 'widget' AND resource_id = ? ORDER BY rev_no ASC LIMIT 1").get(w['Kiosk: relative'].id);
    assert.ok(rev, 'the import records a first revision for the widget');
    assert.match(rev.state, new RegExp(lobby.id), 'the import revision recorded the stale URL');
  } finally { raw.close(); }
});

test('template references, other widget types and plain webpages are left exactly as exported', async () => {
  const imp = await register('untouched');
  const r = await api('/api/status/import', J(imp.token, dump, 'POST', '198.51.100.22'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const w = widgetsIn(imp.current_workspace_id);
  assert.equal(w['Kiosk: template'].config.url, `/api/kiosk/${ids.template}/render`,
    'a platform template page is shared: its widget must keep naming it');
  // Byte for byte: nothing to rewrite means the config text is not even re-serialised.
  for (const name of ['Kiosk: template', 'Plain webpage', 'Ticker']) {
    assert.equal(w[name].raw, ids.raw[name], `${name}: config bytes changed`);
  }
  assert.equal(w.Ticker.widget_type, 'ticker');
  assert.equal(w.Ticker.config.text, `/api/kiosk/${ids.page}/render`, 'a non-webpage widget is not rewritten');
});

test('⚠️ cross-server shape (source pages absent here): widgets relink to the imported pages', async () => {
  // An export from ANOTHER server: its page ids exist nowhere on this one.
  const foreign = JSON.parse(JSON.stringify(dump));
  const remap = new Map(foreign.kiosk_pages.map((k) => [k.id, crypto.randomUUID()]));
  for (const k of foreign.kiosk_pages) k.id = remap.get(k.id);
  for (const w of foreign.widgets) {
    let text = typeof w.config === 'string' ? w.config : JSON.stringify(w.config);
    for (const [from, to] of remap) text = text.split(from).join(to);
    w.config = text;
  }
  const imp = await register('cross');
  const r = await api('/api/status/import', J(imp.token, foreign, 'POST', '198.51.100.23'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ws = imp.current_workspace_id;
  const pages = pagesIn(ws);
  const lobby = pages.find((p) => p.name === 'Lobby');
  const w = widgetsIn(ws);
  assert.equal(w['Kiosk: relative'].config.url, `/api/kiosk/${lobby.id}/render`,
    'the imported widget frames a page id that does not exist on this server');
  assert.equal(w['Kiosk: absolute'].config.url, `/api/kiosk/${lobby.id}/render`);

  // And the page actually renders through the widget's URL.
  const page = await fetch(BASE + w['Kiosk: relative'].config.url);
  assert.equal(page.status, 200, 'the relinked render URL answers');
});

test('the imported playlist publishes a snapshot that plays the relinked widget', async () => {
  const imp = await register('snap');
  const r = await api('/api/status/import', J(imp.token, dump, 'POST', '198.51.100.24'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ws = imp.current_workspace_id;
  const raw = dbHandle();
  let pl;
  try { pl = raw.prepare("SELECT id FROM playlists WHERE workspace_id = ? AND name = 'Kiosk loop'").get(ws); } finally { raw.close(); }
  assert.ok(pl, 'playlist imported');
  const pub = await api(`/api/playlists/${pl.id}/publish`, J(imp.token, {}));
  assert.equal(pub.status, 200, JSON.stringify(pub));

  const raw2 = dbHandle();
  try {
    const snap = JSON.parse(raw2.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(pl.id).published_snapshot);
    const w = widgetsIn(ws)['Kiosk: relative'];
    const lobby = pagesIn(ws).find((p) => p.name === 'Lobby');
    assert.equal(snap.length, 1);
    assert.equal(snap[0].widget_id, w.id, 'the snapshot plays the imported widget');
    // A snapshot names widgets by id only; whatever it embeds must not name the source page.
    assert.ok(!JSON.stringify(snap).includes(ids.page), 'the snapshot still carries the source page id');
    assert.equal(w.config.url, `/api/kiosk/${lobby.id}/render`);
  } finally { raw2.close(); }
});

test('an imported kiosk page names the IMPORTED content, not the source workspace\'s', async () => {
  const imp = await register('content');
  const r = await api('/api/status/import', J(imp.token, dump, 'POST', '198.51.100.25'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ws = imp.current_workspace_id;
  const raw = dbHandle();
  try {
    const content = raw.prepare("SELECT id FROM content WHERE workspace_id = ? AND filename = 'promo.png'").get(ws);
    assert.ok(content, 'content imported');
    const page = raw.prepare("SELECT config FROM kiosk_pages WHERE workspace_id = ? AND name = 'Lobby'").get(ws);
    const cfg = JSON.parse(page.config);
    assert.equal(cfg.logoUrl, `/uploads/content/${content.id}.png`, 'the page still names the source workspace\'s content');
    assert.ok(!page.config.includes(ids.content));
  } finally { raw.close(); }
});

test('a pathologically deep widget config does not fail the import; it is kept as written', async () => {
  const N = 30000;
  const deepText = '{"a":'.repeat(N) + JSON.stringify(`/api/kiosk/${ids.page}/render`) + '}'.repeat(N);
  const withDeep = JSON.parse(JSON.stringify(dump));
  withDeep.widgets.push({ id: crypto.randomUUID(), widget_type: 'webpage', name: 'Deep', config: deepText });
  const imp = await register('deep');
  const r = await api('/api/status/import', J(imp.token, withDeep, 'POST', '198.51.100.26'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const raw = dbHandle();
  try {
    const row = raw.prepare("SELECT config FROM widgets WHERE workspace_id = ? AND name = 'Deep'").get(imp.current_workspace_id);
    assert.ok(row, 'the deep widget imported');
    assert.equal(row.config, deepText);
  } finally { raw.close(); }
});
