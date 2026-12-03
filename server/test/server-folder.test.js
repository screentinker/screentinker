'use strict';

/*
 * Server folder sync (lib/server-folder.js, lib/cloud-folders.js provider 'local', routes/m365.js
 * /local), against a real temp directory standing in for a mounted SMB share.
 *
 * What has to hold:
 *   - SERVER_FOLDER_ROOTS unset = the provider does not exist (API refuses, browse 404s)
 *   - a root that is, contains or sits inside the server's data is refused
 *   - paths: no .., no absolute input, no NUL, no links followed (in or out of the root)
 *   - new / changed (same name = REPLACE, same id) / renamed / deleted / subfolders / skip-list
 *   - a file still being copied waits for the next sync and is not treated as gone
 *   - an unmounted share (empty, missing or not a mount point) removes nothing
 *   - the sync only READS the share: a read-only tree syncs and is left byte-for-byte as it was
 *   - every add / replace / remove leaves an activity_log row
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-srvfolder-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.SERVER_FOLDER_ROOTS;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const config = require('../config');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const sf = require('../lib/server-folder');
const folders = require('../lib/cloud-folders');

const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}

// The "share": outside DATA_DIR, like /mnt/signage.
const SHARE = fs.mkdtempSync(path.join(os.tmpdir(), 'st-share-'));
const OUTSIDE = fs.mkdtempSync(path.join(os.tmpdir(), 'st-outside-'));
const LOBBY = path.join(SHARE, 'Lobby');
let mtimeSeq = Date.now() - 3600 * 1000;
function put(rel, bytes) {
  const p = path.join(SHARE, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, bytes);
  mtimeSeq += 1000;
  fs.utimesSync(p, new Date(mtimeSeq), new Date(mtimeSeq));
}
const useRoots = (list) => { config.serverFolderRoots = list; };
const ROOTS = [`Signage=${SHARE}`];

const O = 'o-sf', WS = 'ws-sf', ADMIN = 'u-sf-admin', EDITOR = 'u-sf-ed';
let server, base;
const tok = {};
const call = (who, method, p, body) => fetch(`${base}/api/m365${p}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}`, 'X-Workspace-Id': WS },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

before(async () => {
  fs.mkdirSync(config.contentDir, { recursive: true });
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'sfadmin@t.local', 'x', 'user'), (?, 'sfed@t.local', 'x', 'user')").run(ADMIN, EDITOR);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(O, 'Campus', ADMIN);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(O, ADMIN);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, O, 'Screens');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin'), (?, ?, 'workspace_editor')").run(WS, ADMIN, WS, EDITOR);
  tok.admin = generateToken(db.prepare('SELECT * FROM users WHERE id = ?').get(ADMIN), WS);
  tok.editor = generateToken(db.prepare('SELECT * FROM users WHERE id = ?').get(EDITOR), WS);
  config.serverFolderRequireMount = false;   // a temp dir is not a mount point; one test turns it on
  config.serverFolderSettleSec = 0;          // ctime is always "now" in a test; one test turns it on
  put('Lobby/b-second.png', png(4, 3, [255, 0, 0]));
  put('Lobby/a-first.png', png(3, 4, [0, 0, 255]));
  put('Lobby/menu.pdf', Buffer.from('%PDF-1.4'));
  for (const junk of ['.DS_Store', '._a-first.png', '~$deck.pptx', 'Thumbs.db', 'desktop.ini']) put(`Lobby/${junk}`, Buffer.from('x'));
  put('Library/old.png', png(2, 2, [1, 1, 1]));
  fs.writeFileSync(path.join(OUTSIDE, 'secret.png'), png(2, 2, [9, 9, 9]));
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/m365', requireAuth, resolveTenancy, require('../routes/m365'));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  try { server.close(); } catch { /* */ }
  try { fs.chmodSync(SHARE, 0o755); } catch { /* */ }
});

test('SERVER_FOLDER_ROOTS unset: the provider does not exist anywhere', async () => {
  useRoots([]);
  assert.equal(sf.available(), false);
  assert.deepEqual((await call('admin', 'GET', '/local')).body, { available: false });
  assert.equal((await call('admin', 'GET', '/local/browse')).status, 404);
  const r = await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/Lobby' });
  assert.equal(r.status, 400);
  assert.doesNotMatch(r.body.error, /local/, 'not even named as an option');
  assert.ok(!folders.offeredProviders().includes('local'));
});

test('a root that is, contains or sits inside the server\'s own data is refused', () => {
  for (const bad of [config.dataDir, config.contentDir, path.join(config.uploadsDir, 'x'), path.dirname(config.dataDir), '/', 'relative/path', `Bad/Label=${SHARE}`]) {
    useRoots([bad]);
    assert.equal(sf.available(), false, bad);
  }
  useRoots([SHARE, `Other=${OUTSIDE}`]);
  assert.deepEqual(sf.roots().map((r) => r.label), [path.basename(SHARE), 'Other'], 'unlabelled roots take their folder name');
  useRoots([`A=${SHARE}`, `a=${OUTSIDE}`]);
  assert.deepEqual(sf.roots().map((r) => r.label), ['A'], 'a label used twice is refused');
  useRoots(ROOTS);
  assert.equal(sf.available(), true);
});

test('folder references: no .., no absolute paths, no NUL, no backslashes', () => {
  for (const bad of ['', '/mnt/signage', 'Signage/../etc', 'Signage/./Lobby', 'Signage//Lobby', 'Signage/Lob\0by', 'Signage\\Lobby', '..']) {
    assert.throws(() => sf.parseRef(bad), sf.ServerFolderError, JSON.stringify(bad));
  }
  assert.deepEqual(sf.parseRef('Signage/Lobby/'), { label: 'Signage', rel: 'Lobby' });
  assert.equal(sf.validateShareUrl('Signage'), 'Signage');
});

test('browse: org admins only, labels not host paths, and nothing outside a root', async () => {
  useRoots(ROOTS);
  assert.equal((await call('editor', 'GET', '/local/browse')).status, 403);
  const top = await call('admin', 'GET', '/local/browse');
  assert.equal(top.status, 200);
  assert.deepEqual(top.body.folders.map((f) => [f.name, f.available]), [['Signage', true]]);
  assert.ok(!JSON.stringify(top.body).includes(SHARE), 'the host path is never returned');
  const sig = await call('admin', 'GET', '/local/browse?path=Signage');
  assert.deepEqual(sig.body.folders.map((f) => f.path), ['Signage/Library', 'Signage/Lobby']);
  const lobby = await call('admin', 'GET', '/local/browse?path=Signage%2FLobby');
  assert.equal(lobby.body.media, 2);
  assert.equal(lobby.body.parent, 'Signage');
  for (const bad of ['Signage%2F..', '%2Fetc', 'Nope', 'Signage%2F..%2F..%2Fetc']) {
    const r = await call('admin', 'GET', `/local/browse?path=${bad}`);
    assert.ok(r.status >= 400 && r.status < 500, `${bad}: ${r.status}`);
  }
  assert.deepEqual((await call('editor', 'GET', '/local')).body, { available: true, can_manage: false, settle_sec: 0 });
});

let folderId, playlistId;
const waitSynced = async (id) => { for (let i = 0; i < 100 && !db.prepare('SELECT last_sync_at FROM cloud_folders WHERE id = ?').get(id).last_sync_at; i++) await new Promise((res) => setTimeout(res, 50)); };
const items = () => db.prepare('SELECT remote_id, content_id, name FROM cloud_folder_items WHERE folder_id = ? ORDER BY name COLLATE NOCASE').all(folderId);
const playlistNames = () => db.prepare(`SELECT c.filename FROM playlist_items pi JOIN content c ON c.id = pi.content_id
  WHERE pi.playlist_id = ? ORDER BY pi.sort_order`).all(playlistId).map((r) => r.filename);
const sync = () => folders.syncFolder(folderId, { trigger: 'manual' });
const trail = (action) => db.prepare('SELECT details FROM activity_log WHERE action = ? AND workspace_id = ? ORDER BY id').all(action, WS).map((r) => JSON.parse(r.details));

test('adding a server folder syncs its media, skips the litter, and keeps a playlist', async () => {
  useRoots(ROOTS);
  assert.equal((await call('editor', 'POST', '/folders', { provider: 'local', share_url: 'Signage/Lobby' })).status, 403);
  assert.equal((await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/Lobby/a-first.png' })).status, 400, 'a file, not a folder');
  assert.equal((await call('admin', 'POST', '/folders', { provider: 'local', share_url: '/etc' })).status, 400);
  assert.equal((await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/../..' })).status, 400);
  const r = await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/Lobby', default_duration_sec: 7, include_subfolders: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  folderId = r.body.id;
  assert.equal(r.body.name, 'Lobby');
  assert.equal(r.body.share_url, 'Signage/Lobby');
  assert.equal(r.body.web_url, null);
  assert.equal((await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/Lobby' })).status, 409, 'already synced');
  await waitSynced(folderId);
  const row = db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(folderId);
  assert.equal(row.last_status, 'ok', row.last_error || row.last_summary);
  const s = JSON.parse(row.last_summary);
  assert.equal(s.added, 2);
  assert.equal(s.skipped_other, 1, 'the PDF');
  assert.equal(s.skipped_hidden, 5, 'dotfiles, the Office lock file, Thumbs.db, desktop.ini');
  playlistId = row.playlist_id;
  assert.deepEqual(playlistNames(), ['a-first.png', 'b-second.png']);
  assert.match(db.prepare('SELECT name FROM playlists WHERE id = ?').get(playlistId).name, /^Lobby \(Server folder\)$/);
  const adds = trail('cloud_folder.file_add');
  assert.equal(adds.length, 2);
  const a = adds.find((d) => d.path === 'a-first.png');
  assert.equal(a.root_path, 'Signage/Lobby/a-first.png');
  assert.equal(a.size, fs.statSync(path.join(LOBBY, 'a-first.png')).size);
  assert.ok(a.mtime && a.content_id && a.folder_id === folderId && a.sync === 'Server folder sync');
});

test('the same name copied over again is a REPLACE (same item, new revision), not a new item', async () => {
  const before = items().find((i) => i.name === 'a-first.png').content_id;
  const rev = db.prepare('SELECT updated_at FROM content WHERE id = ?').get(before).updated_at;
  put('Lobby/a-first.png', png(6, 6, [0, 255, 0]));
  const out = await sync();
  assert.equal(out.status, 'ok', out.error);
  assert.equal(out.summary.updated, 1);
  assert.equal(out.summary.added, 0);
  assert.equal(items().find((i) => i.name === 'a-first.png').content_id, before, 'same library item');
  assert.ok(db.prepare('SELECT updated_at FROM content WHERE id = ?').get(before).updated_at > rev, 'revision bumped');
  assert.equal(trail('cloud_folder.file_replace').at(-1).content_id, before);
  assert.equal((await sync()).summary.unchanged, 2, 'and then nothing to do');
});

test('a rename is the old name leaving and the new one arriving; a delete leaves', async () => {
  fs.renameSync(path.join(LOBBY, 'b-second.png'), path.join(LOBBY, 'c-third.png'));
  let out = await sync();
  assert.equal(out.summary.added, 1);
  assert.equal(out.summary.removed, 1);
  assert.deepEqual(playlistNames(), ['a-first.png', 'c-third.png']);
  assert.ok(trail('cloud_folder.file_remove').some((d) => d.root_path === 'Signage/Lobby/b-second.png'));
  fs.unlinkSync(path.join(LOBBY, 'c-third.png'));
  out = await sync();
  assert.equal(out.summary.removed, 1);
  assert.deepEqual(playlistNames(), ['a-first.png']);
});

test('subfolders sync with their path', async () => {
  put('Lobby/Week 2/clip.png', png(2, 3, [3, 3, 3]));
  const out = await sync();
  assert.equal(out.summary.added, 1);
  assert.deepEqual(items().map((i) => [i.name, i.remote_id]), [['a-first.png', 'Lobby/a-first.png'], ['Week 2/clip.png', 'Lobby/Week 2/clip.png']]);
});

test('a file still being copied waits for the next sync, and is not treated as gone', async () => {
  config.serverFolderSettleSec = 60;
  try {
    put('Lobby/new.png', png(2, 2, [7, 7, 7]));
    fs.utimesSync(path.join(LOBBY, 'new.png'), new Date(), new Date());
    fs.writeFileSync(path.join(LOBBY, 'a-first.png'), png(7, 7, [1, 2, 3]));   // being replaced right now
    const n = items().length;
    const out = await sync();
    assert.equal(out.status, 'ok', out.error);
    // ctime cannot be set back in a test, so every media file here counts as just changed (3).
    assert.equal(out.summary.settling, 3);
    assert.equal(out.summary.added, 0);
    assert.equal(out.summary.updated, 0);
    assert.equal(out.summary.removed, 0, 'the file being replaced is still there');
    assert.equal(items().length, n);
    assert.match(out.summary.errors.join(' '), /picked up by the next sync/);
  } finally { config.serverFolderSettleSec = 0; }
  const out = await sync();
  assert.equal(out.summary.added, 1);
  assert.equal(out.summary.updated, 1);
});

test('links are never followed: escaping or not, file or folder', async () => {
  fs.symlinkSync(path.join(OUTSIDE, 'secret.png'), path.join(LOBBY, 'z-secret.png'));
  fs.symlinkSync(OUTSIDE, path.join(LOBBY, 'z-outside'));
  fs.symlinkSync(path.join(SHARE, 'Library'), path.join(SHARE, 'LinkToLibrary'));
  try {
    const out = await sync();
    assert.equal(out.summary.skipped_links, 2);
    assert.ok(!items().some((i) => /secret/.test(i.name)));
    const viaLink = await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/LinkToLibrary' });
    assert.equal(viaLink.status, 400);
    assert.match(viaLink.body.error, /link/);
    await assert.rejects(sf.downloadFile(null, 'Signage', 'Lobby/z-secret.png', { destDir: config.contentDir }), /link/);
    await assert.rejects(sf.listFolder(null, 'Signage', 'Lobby/z-outside'), /link/);
    await assert.rejects(sf.downloadFile(null, 'Signage', '../' + path.basename(OUTSIDE) + '/secret.png', { destDir: config.contentDir }), /not a valid path/);
  } finally {
    for (const p of [path.join(LOBBY, 'z-secret.png'), path.join(LOBBY, 'z-outside'), path.join(SHARE, 'LinkToLibrary')]) fs.unlinkSync(p);
  }
});

test('an unmounted share removes nothing: empty, missing, or not a mount point', async () => {
  const n = items().length;
  const names = playlistNames();
  assert.ok(n > 0);
  // 1. The folder lists completely empty (what an unmounted mount point looks like).
  const aside = path.join(OUTSIDE, 'lobby-aside');
  fs.renameSync(LOBBY, aside);
  fs.mkdirSync(LOBBY);
  try {
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /No files were found anywhere.*nothing was removed/i);
    assert.equal(items().length, n);
    assert.deepEqual(playlistNames(), names);
  } finally { fs.rmdirSync(LOBBY); fs.renameSync(aside, LOBBY); }
  // 2. The root itself is gone.
  const rootAside = SHARE + '-aside';
  fs.renameSync(SHARE, rootAside);
  try {
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /Nothing was removed/);
    assert.ok(!out.error.includes(SHARE), 'no host path in the message');
    assert.equal(items().length, n);
  } finally { fs.renameSync(rootAside, SHARE); }
  // 3. Mount required, and the root is a plain directory.
  config.serverFolderRequireMount = true;
  try {
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /not a mounted share/);
    assert.equal(items().length, n);
  } finally { config.serverFolderRequireMount = false; }
  // 4. The operator unset SERVER_FOLDER_ROOTS: the row errors with a reason and the poller skips it.
  useRoots([]);
  try {
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /not configured/);
    assert.equal(items().length, n);
  } finally { useRoots(ROOTS); }
  assert.equal((await sync()).status, 'ok', 'back: syncs normally');
});

test('the sync only reads: a read-only share syncs and is left exactly as it was', async () => {
  const snapshot = (dir) => fs.readdirSync(dir, { recursive: true }).sort().map((n) => {
    const st = fs.lstatSync(path.join(dir, n));
    return `${n}|${st.size}|${st.mtimeMs}|${st.mode}`;
  }).join('\n');
  put('Lobby/ro-new.png', png(3, 3, [5, 6, 7]));
  const all = fs.readdirSync(SHARE, { recursive: true }).map((n) => path.join(SHARE, n));
  const dirs = [SHARE, ...all.filter((p) => fs.lstatSync(p).isDirectory())];
  for (const f of all.filter((p) => fs.lstatSync(p).isFile())) fs.chmodSync(f, 0o444);
  for (const d of dirs) fs.chmodSync(d, 0o555);
  const before = snapshot(SHARE);
  try {
    const out = await sync();
    assert.equal(out.status, 'ok', out.error);
    assert.equal(out.summary.added, 1);
    assert.equal(snapshot(SHARE), before, 'nothing under the root was written, renamed or removed');
  } finally {
    for (const d of dirs) fs.chmodSync(d, 0o755);
    for (const f of all.filter((p) => fs.lstatSync(p).isFile())) fs.chmodSync(f, 0o644);
  }
});

test('the poller leaves server folders alone on a node without SERVER_FOLDER_ROOTS', () => {
  useRoots([]);
  try {
    db.prepare('UPDATE cloud_folders SET last_sync_at = 0 WHERE id = ?').run(folderId);
    folders.tick();
    assert.equal(db.prepare('SELECT sync_lease_until FROM cloud_folders WHERE id = ?').get(folderId).sync_lease_until, null, 'not picked up');
  } finally { useRoots(ROOTS); db.prepare("UPDATE cloud_folders SET last_sync_at = strftime('%s','now') WHERE id = ?").run(folderId); }
});


/* ── review fixes: guards, crash, stalls, change detection, subfolder playlists ─────────── */

async function addSync(rel, extra = {}) {
  const r = await call('admin', 'POST', '/folders', { provider: 'local', share_url: `Signage/${rel}`, include_subfolders: true, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await waitSynced(r.body.id);
  const row = db.prepare('SELECT last_status, last_error FROM cloud_folders WHERE id = ?').get(r.body.id);
  assert.equal(row.last_status, 'ok', row.last_error);
  return r.body.id;
}
const syncId = (id) => folders.syncFolder(id, { trigger: 'manual' });
const subRows = (id) => new Map(db.prepare('SELECT * FROM cloud_folder_playlists WHERE folder_id = ?').all(id).map((x) => [x.name, x]));
const listOf = (pid) => db.prepare(`SELECT c.filename FROM playlist_items pi JOIN content c ON c.id = pi.content_id WHERE pi.playlist_id = ? ORDER BY pi.sort_order`).all(pid).map((x) => x.filename);
const inLibrary = (filename) => db.prepare('SELECT COUNT(*) n FROM content WHERE filename = ?').get(filename).n;
const itemCount = (id) => db.prepare('SELECT COUNT(*) n FROM cloud_folder_items WHERE folder_id = ?').get(id).n;

test('A: a tree of EMPTY folders (an unmounted share with its old folders) removes nothing', async () => {
  put('TreeA/Lobby/ta-a.png', png(2, 2, [61, 1, 1]));
  put('TreeA/Cafe/ta-b.png', png(2, 2, [62, 1, 1]));
  const id = await addSync('TreeA');
  assert.equal(itemCount(id), 2);
  for (const f of ['Lobby/ta-a.png', 'Cafe/ta-b.png']) fs.unlinkSync(path.join(SHARE, 'TreeA', f));
  const out = await syncId(id);
  assert.equal(out.status, 'error');
  assert.match(out.error, /No files were found anywhere/);
  assert.equal(itemCount(id), 2);
  assert.equal(inLibrary('ta-a.png') + inLibrary('ta-b.png'), 2);
});

test('A: per subfolder, every subfolder that had files going to zero at once is not believed', async () => {
  put('TreeB/tb-root.png', png(2, 2, [63, 1, 1]));
  put('TreeB/Lobby/tb-a.png', png(2, 2, [64, 1, 1]));
  put('TreeB/Cafe/tb-b.png', png(2, 2, [65, 1, 1]));
  const id = await addSync('TreeB', { playlist_per_subfolder: true });
  const lobby = subRows(id).get('Lobby').playlist_id;
  for (const f of ['Lobby/tb-a.png', 'Cafe/tb-b.png']) fs.unlinkSync(path.join(SHARE, 'TreeB', f));
  let out = await syncId(id);
  assert.equal(out.status, 'error');
  assert.match(out.error, /All 2 subfolders that had files are empty/);
  assert.deepEqual(listOf(lobby), ['tb-a.png'], 'nothing published empty');
  put('TreeB/Lobby/tb-a.png', png(2, 2, [64, 1, 1]));
  out = await syncId(id);
  assert.equal(out.status, 'ok', out.error);
  assert.equal(out.summary.removed, 1, 'one sign cleared on purpose is fine');
});

test('B: a write failure on our side rejects (no crash) and leaves no temp file', async () => {
  put('TreeBB/bb.png', png(2, 2, [66, 1, 1]));
  const missing = path.join(config.dataDir, 'no-such-dir', 'deeper');
  await assert.rejects(sf.downloadFile(null, 'Signage', 'TreeBB/bb.png', { destDir: missing }), /could not be stored on this server/);
  assert.equal(fs.existsSync(missing), false);
});

test('C: server folder syncs run one at a time; a busy root answers browse with 503', async () => {
  put('TreeC1/c1.png', png(2, 2, [67, 1, 1]));
  put('TreeC2/c2.png', png(2, 2, [68, 1, 1]));
  const a = await addSync('TreeC1');
  const b = await addSync('TreeC2');
  const real = sf.listFolder;
  let inFlight = 0, most = 0;
  sf.listFolder = async (...args) => {
    inFlight++; most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, 30));
    try { return await real(...args); } finally { inFlight--; }
  };
  try {
    const p1 = syncId(a);
    const p2 = syncId(b);
    await assert.rejects(syncId(a), (e) => e.status === 409, 'a queued folder is not queued twice');
    const [o1, o2] = await Promise.all([p1, p2]);
    assert.equal(o1.status, 'ok', o1.error);
    assert.equal(o2.status, 'ok', o2.error);
    assert.equal(most, 1, 'never two listings at once');
  } finally { sf.listFolder = real; }
  sf._browsing.add('Signage');
  try {
    const r = await call('admin', 'GET', '/local/browse?path=Signage');
    assert.equal(r.status, 503);
    assert.match(r.body.error, /not responding/);
    const top = await call('admin', 'GET', '/local/browse');
    assert.equal(top.body.folders[0].available, false);
  } finally { sf._browsing.delete('Signage'); }
});

test('D: a same-size copy that keeps the old mtime is still a change', async () => {
  const one = png(2, 2, [1, 1, 1]);
  const two = png(2, 2, [2, 2, 2]);
  assert.equal(one.length, two.length, 'the fixture needs two images of the same size');
  put('TreeD/td.png', one);
  const id = await addSync('TreeD');
  const p = path.join(SHARE, 'TreeD', 'td.png');
  const old = fs.statSync(p).mtime;
  fs.writeFileSync(p, two);
  fs.utimesSync(p, old, old);                  // docker cp / robocopy / Explorer keep the mtime
  const out = await syncId(id);
  assert.equal(out.summary.updated, 1);
});

test('E: a subfolder renamed (case only) keeps its playlist; one that disappears is FROZEN, not emptied', async () => {
  put('TreeE/Lobby/te-a.png', png(2, 2, [71, 1, 1]));
  put('TreeE/Cafe/te-c.png', png(2, 2, [72, 1, 1]));
  const id = await addSync('TreeE', { playlist_per_subfolder: true });
  const lobby = subRows(id).get('Lobby').playlist_id;
  const cafe = subRows(id).get('Cafe').playlist_id;
  fs.renameSync(path.join(SHARE, 'TreeE', 'Lobby'), path.join(SHARE, 'TreeE', 'lobby'));
  const before = db.prepare("SELECT content_id FROM cloud_folder_items WHERE folder_id = ? AND remote_id = 'TreeE/Lobby/te-a.png'").get(id).content_id;
  let out = await syncId(id);
  assert.equal(out.status, 'ok', out.error);
  assert.equal(out.summary.added + out.summary.removed + out.summary.updated, 0, 'no churn: the same items under the new case');
  assert.equal(db.prepare("SELECT content_id FROM cloud_folder_items WHERE folder_id = ? AND remote_id = 'TreeE/lobby/te-a.png'").get(id).content_id, before);
  assert.equal(subRows(id).get('lobby').playlist_id, lobby, 'the same playlist, re-keyed');
  assert.equal(subRows(id).get('lobby').gone, 0);
  assert.deepEqual(listOf(lobby), ['te-a.png']);
  assert.equal(out.summary.subfolder_playlists_created, undefined);

  fs.rmSync(path.join(SHARE, 'TreeE', 'Cafe'), { recursive: true });
  out = await syncId(id);
  assert.equal(out.status, 'ok', out.error);
  assert.deepEqual(out.summary.subfolder_playlists_frozen, ['Cafe']);
  assert.deepEqual(listOf(cafe), ['te-c.png'], 'still shows what it showed');
  assert.equal(inLibrary('te-c.png'), 1, 'its content stays in the library');
  assert.equal(subRows(id).get('Cafe').gone, 1);
  assert.ok(trail('cloud_folder.subfolder_playlist_freeze').some((d) => d.subfolder === 'Cafe'));

  put('TreeE/Cafe/te-c2.png', png(2, 2, [73, 1, 1]));
  out = await syncId(id);
  assert.deepEqual(out.summary.subfolder_playlists_revived, ['Cafe']);
  assert.equal(subRows(id).get('Cafe').playlist_id, cafe);
  assert.deepEqual(listOf(cafe), ['te-c2.png'], 'back: what it showed while frozen leaves');
  assert.equal(inLibrary('te-c.png'), 0);
});

test('H: turning the option off freezes the subfolder playlists; their content is kept', async () => {
  const id = db.prepare("SELECT id FROM cloud_folders WHERE share_url = 'Signage/TreeE'").get().id;
  const cafe = subRows(id).get('Cafe').playlist_id;
  assert.equal((await call('admin', 'PUT', `/folders/${id}`, { playlist_per_subfolder: false })).status, 200);
  let out = await syncId(id);
  assert.equal(out.status, 'ok', out.error);
  assert.equal(out.summary.subfolder_playlists_frozen.length, 2);
  fs.unlinkSync(path.join(SHARE, 'TreeE', 'Cafe', 'te-c2.png'));
  out = await syncId(id);
  assert.equal(out.summary.removed, 1);
  assert.deepEqual(listOf(cafe), ['te-c2.png'], 'the frozen playlist is left alone');
  assert.equal(inLibrary('te-c2.png'), 1, 'and what it shows is not deleted');
  assert.match(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(cafe).published_snapshot || '',
    new RegExp(db.prepare("SELECT id FROM content WHERE filename = 'te-c2.png'").get().id));
});

test('H: with review required, a removed file stays until the playlist change is published', async () => {
  put('TreeH/th1.png', png(2, 2, [81, 1, 1]));
  put('TreeH/th2.png', png(2, 2, [82, 1, 1]));
  const id = await addSync('TreeH');
  const pid = db.prepare('SELECT playlist_id FROM cloud_folders WHERE id = ?').get(id).playlist_id;
  db.prepare('UPDATE workspaces SET require_approval = 1 WHERE id = ?').run(WS);
  try {
    fs.unlinkSync(path.join(SHARE, 'TreeH', 'th1.png'));
    let out = await syncId(id);
    assert.equal(out.summary.removed, 1);
    assert.equal(out.summary.waiting_review, 1);
    assert.equal(inLibrary('th1.png'), 1, 'the published version still shows it');
    // The sync's change waits for review AS A DRAFT, like an editor's edit: left 'published', its rows
    // looked released to anything that trusts the status (a content request's approval).
    assert.equal(db.prepare('SELECT status FROM playlists WHERE id = ?').get(pid).status, 'draft');
    assert.equal(require('../lib/revisions').latest(db, 'playlist', pid).summary, 'Synced from folder');
    assert.ok(JSON.parse(db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(pid).published_snapshot).some((i) => i.filename === 'th1.png'),
      'screens keep the released version');
    out = await syncId(id);
    assert.equal(inLibrary('th1.png'), 1, 'still waiting');
    // The reviewer approves: the change is published (simulated outside the review flow).
    db.prepare('UPDATE workspaces SET require_approval = 0 WHERE id = ?').run(WS);
    require('../lib/releases').releasePlaylist(db, pid, null, { actor: { userId: ADMIN, kind: 'user', label: 'test' }, source: 'test' });
    out = await syncId(id);
    assert.equal(inLibrary('th1.png'), 0, 'approved and published: now it goes');
  } finally { db.prepare('UPDATE workspaces SET require_approval = 0 WHERE id = ?').run(WS); }
});

test('F: at most 50 subfolder playlists, and none from an incomplete listing', async () => {
  put('TreeF/tf-root.png', png(2, 2, [91, 1, 1]));
  for (let i = 0; i < 55; i++) fs.mkdirSync(path.join(SHARE, 'TreeF', `Sign ${String(i).padStart(2, '0')}`));
  const id = await addSync('TreeF', { playlist_per_subfolder: true });
  assert.equal(subRows(id).size, folders.MAX_SUBFOLDER_PLAYLISTS);
  const s = JSON.parse(db.prepare('SELECT last_summary FROM cloud_folders WHERE id = ?').get(id).last_summary);
  assert.match(s.errors.join(' '), /5 subfolder\(s\) have no playlist/);

  put('TreeF2/a/f2a.png', png(2, 2, [92, 1, 1]));
  put('TreeF2/b/f2b.png', png(2, 2, [93, 1, 1]));
  folders._setMaxFiles(1);
  try {
    const r = await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/TreeF2', playlist_per_subfolder: true });
    await waitSynced(r.body.id);
    assert.equal(subRows(r.body.id).size, 0);
    assert.match(JSON.parse(db.prepare('SELECT last_summary FROM cloud_folders WHERE id = ?').get(r.body.id).last_summary).errors.join(' '), /not complete/);
  } finally { folders._setMaxFiles(500); }
});

test('G: subfolder playlists are keyed by the provider\'s id: "/" in a name, and duplicate names', async () => {
  const tree = {
    root: { folders: [{ id: 'F1', name: 'A/B' }, { id: 'F2', name: 'Lobby' }, { id: 'F3', name: 'Lobby' }], files: [] },
    F1: { folders: [], files: [{ id: 'x1', name: 'g1.png' }] },
    F2: { folders: [], files: [{ id: 'x2', name: 'g2.png' }] },
    F3: { folders: [], files: [{ id: 'x3', name: 'g3.png' }] },
  };
  const bytes = { x1: png(2, 2, [101, 1, 1]), x2: png(2, 2, [102, 1, 1]), x3: png(2, 2, [103, 1, 1]) };
  folders.PROVIDERS.fake = {
    async listFolder(_o, _d, itemId) {
      const n = tree[itemId];
      return { folders: n.folders, files: n.files.map((f) => ({ ...f, size: bytes[f.id].length, tag: 't1', media: true })), complete: true };
    },
    async downloadFile(_o, _d, itemId, { destDir }) {
      const p = path.join(destDir, `${crypto.randomUUID()}.part`);
      fs.writeFileSync(p, bytes[itemId]);
      return { path: p, size: bytes[itemId].length };
    },
  };
  try {
    db.prepare(`INSERT INTO cloud_folders (id, workspace_id, organization_id, user_id, provider, name, share_url, drive_id, item_id, include_subfolders, playlist_per_subfolder, enabled)
      VALUES ('cf-fake', ?, ?, ?, 'fake', 'Drive', 'x', 'd', 'root', 1, 1, 0)`).run(WS, O, ADMIN);
    const out = await syncId('cf-fake');
    assert.equal(out.status, 'ok', out.error);
    const rows = db.prepare(`SELECT m.subfolder_id, p.name FROM cloud_folder_playlists m JOIN playlists p ON p.id = m.playlist_id WHERE m.folder_id = 'cf-fake' ORDER BY m.subfolder_id`).all();
    assert.deepEqual(rows.map((r) => [r.subfolder_id, r.name]), [['F1', 'A/B'], ['F2', 'Lobby'], ['F3', 'Lobby (2)']]);
    const pl = (sub) => db.prepare("SELECT playlist_id FROM cloud_folder_playlists WHERE folder_id = 'cf-fake' AND subfolder_id = ?").get(sub).playlist_id;
    assert.deepEqual(listOf(pl('F1')), ['g1.png']);
    assert.deepEqual(listOf(pl('F2')), ['g2.png']);
    assert.deepEqual(listOf(pl('F3')), ['g3.png'], 'two folders with one name are not merged');
  } finally { delete folders.PROVIDERS.fake; }
});

test('I: a future time (clock skew) settles once two listings saw the same size and times', async () => {
  put('TreeI/ti.png', png(2, 2, [111, 1, 1]));
  const p = path.join(SHARE, 'TreeI', 'ti.png');
  const future = new Date(Date.now() + 3600 * 1000);
  fs.utimesSync(p, future, future);
  config.serverFolderSettleSec = 60;
  try {
    assert.equal((await sf.listFolder(null, 'Signage', 'TreeI')).files[0].pending, true, 'first sight: maybe still being written');
    assert.equal((await sf.listFolder(null, 'Signage', 'TreeI')).files[0].pending, false, 'unchanged since: settled, no waiting for our clock');
    fs.appendFileSync(p, Buffer.from('more'));                 // still growing
    fs.utimesSync(p, future, future);
    assert.equal((await sf.listFolder(null, 'Signage', 'TreeI')).files[0].pending, true, 'it grew: wait again');
    assert.equal((await sf.listFolder(null, 'Signage', 'TreeI')).files[0].pending, false);
  } finally { config.serverFolderSettleSec = 0; }
});

test('J/K: hard links and names with a backslash are skipped, counted, and do not stop removals', async () => {
  put('TreeJ/tj-a.png', png(2, 2, [121, 1, 1]));
  put('TreeJ/tj-b.png', png(2, 2, [122, 1, 1]));
  fs.linkSync(path.join(OUTSIDE, 'secret.png'), path.join(SHARE, 'TreeJ', 'tj-hard.png'));
  put('TreeJ/we\\ird.png', png(2, 2, [123, 1, 1]));
  const id = await addSync('TreeJ');
  let s = JSON.parse(db.prepare('SELECT last_summary FROM cloud_folders WHERE id = ?').get(id).last_summary);
  assert.equal(s.added, 2);
  assert.equal(s.skipped_hardlinks, 1);
  assert.equal(s.skipped_bad_names, 1);
  assert.equal(s.listing_complete, true);
  await assert.rejects(sf.downloadFile(null, 'Signage', 'TreeJ/tj-hard.png', { destDir: config.contentDir }), /hard link/);
  fs.unlinkSync(path.join(SHARE, 'TreeJ', 'tj-b.png'));
  const out = await syncId(id);
  assert.equal(out.summary.removed, 1, 'removals still happen');
});

test('L: the root is checked once per sync, not once per file', async () => {
  for (let i = 0; i < 6; i++) put(`TreeL/tl${i}.png`, png(2, 2, [130 + i, 1, 1]));
  const r = await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/TreeL' });
  const real = fs.promises.readdir;
  let calls = 0;
  fs.promises.readdir = (...a) => { calls++; return real(...a); };
  try {
    await waitSynced(r.body.id);
    assert.equal(db.prepare('SELECT last_status FROM cloud_folders WHERE id = ?').get(r.body.id).last_status, 'ok');
    assert.equal(itemCount(r.body.id), 6);
    assert.ok(calls <= 2, `readdir called ${calls} times for 6 files`);
  } finally { fs.promises.readdir = real; }
});

/* ── round 3: no sync fs on the share, browse timeout, tag, case, write errors ────────────── */

test('1: nothing touches the share synchronously (available, sync, browse, routes)', async () => {
  put('TreeS/ts1.png', png(2, 2, [141, 1, 1]));
  put('TreeS/Sub/ts2.png', png(2, 2, [142, 1, 1]));
  const id = await addSync('TreeS');
  put('TreeS/ts3.png', png(2, 2, [143, 1, 1]));
  fs.unlinkSync(path.join(SHARE, 'TreeS', 'ts1.png'));
  sf._realCache.clear();
  const shareReal = fs.realpathSync(SHARE);
  const hits = [];
  const saved = {};
  for (const k of Object.keys(fs)) {
    if (!k.endsWith('Sync') || typeof fs[k] !== 'function') continue;
    saved[k] = fs[k];
    fs[k] = function (...args) {
      const a = args[0];
      if (typeof a === 'string' && (a.startsWith(SHARE) || a.startsWith(shareReal))) hits.push(`${k}(${a})`);
      return saved[k].apply(this, args);
    };
  }
  try {
    assert.equal(sf.available(), true);
    assert.deepEqual(sf.roots().map((r) => r.label), ['Signage']);
    const out = await syncId(id);
    assert.equal(out.status, 'ok', out.error);
    assert.equal(out.summary.added, 1);
    assert.equal(out.summary.removed, 1);
    assert.equal((await call('admin', 'GET', '/local')).status, 200);
    assert.equal((await call('admin', 'GET', '/local/browse')).status, 200);
    assert.equal((await call('admin', 'GET', '/local/browse?path=Signage%2FTreeS')).status, 200);
  } finally { Object.assign(fs, saved); }
  assert.deepEqual(hits, [], 'no synchronous fs call on a share path');
});

test('2: a browse that hangs answers 503 after the timeout and keeps its slot until the call returns', async () => {
  const real = fs.promises.readdir;
  const shareReal = fs.realpathSync(SHARE);
  let release;
  const hung = new Promise((r) => { release = r; });
  sf._setBrowseTimeout(150);
  fs.promises.readdir = (p, ...rest) => (String(p).startsWith(shareReal) ? hung.then(() => real(p, ...rest)) : real(p, ...rest));
  try {
    const t0 = Date.now();
    const r = await call('admin', 'GET', '/local/browse?path=Signage');
    assert.equal(r.status, 503);
    assert.ok(Date.now() - t0 < 2000, 'answered promptly');
    assert.ok(sf._browsing.has('Signage'), 'the slot stays held while the call is still hung');
    const t1 = Date.now();
    const again = await call('admin', 'GET', '/local/browse?path=Signage');
    assert.equal(again.status, 503);
    assert.ok(Date.now() - t1 < 100, 'a further browse of that root is refused at once, taking no thread');
    const top = await call('admin', 'GET', '/local/browse');
    assert.equal(top.body.folders[0].available, false);
    release();
    for (let i = 0; i < 50 && sf._browsing.size; i++) await new Promise((res) => setTimeout(res, 10));
    assert.equal(sf._browsing.size, 0, 'freed once the hung call returned');
  } finally { release(); fs.promises.readdir = real; sf._setBrowseTimeout(15000); }
  assert.equal((await call('admin', 'GET', '/local/browse?path=Signage')).status, 200);
});

test('3: the change tag has no inode (cifs renumbers inodes on reconnect)', () => {
  assert.equal(sf.tagOf({ size: 10, mtimeMs: 2000.7, ctimeMs: 3000.2, ino: 99 }), '10:2000:3000');
});

test('4: a case-only rename keeps the same items; an exact name always wins on a case-sensitive share', async () => {
  put('TreeCI/Pic.png', png(2, 2, [151, 1, 1]));
  const id = await addSync('TreeCI');
  const content = () => db.prepare('SELECT remote_id, content_id FROM cloud_folder_items WHERE folder_id = ? ORDER BY remote_id').all(id)
    .map((r) => ({ ...r }));   // node:sqlite (Node 24 fallback) returns null-prototype rows
  const before = content()[0].content_id;
  fs.renameSync(path.join(SHARE, 'TreeCI', 'Pic.png'), path.join(SHARE, 'TreeCI', 'pic.png'));
  let out = await syncId(id);
  assert.equal(out.summary.added + out.summary.removed + out.summary.updated, 0);
  assert.deepEqual(content(), [{ remote_id: 'TreeCI/pic.png', content_id: before }]);
  put('TreeCI/PIC.png', png(2, 2, [152, 1, 1]));           // both now: the exact one keeps its item
  out = await syncId(id);
  assert.equal(out.summary.added, 1);
  assert.equal(content().find((r) => r.remote_id === 'TreeCI/pic.png').content_id, before);
  fs.unlinkSync(path.join(SHARE, 'TreeCI', 'pic.png'));
  out = await syncId(id);
  assert.equal(out.summary.removed, 1, 'PIC.png has its own item, so pic.png simply leaves');
  assert.deepEqual(content().map((r) => r.remote_id), ['TreeCI/PIC.png']);
});

test('5: a write error on our side (ENOSPC) is reported as ours', async () => {
  put('TreeW/tw.png', png(2, 2, [161, 1, 1]));
  const { Writable } = require('node:stream');
  const real = fs.createWriteStream;
  fs.createWriteStream = () => new Writable({ write(_c, _e, cb) { const e = new Error('no space left on device'); e.code = 'ENOSPC'; cb(e); } });
  try {
    await assert.rejects(sf.downloadFile(null, 'Signage', 'TreeW/tw.png', { destDir: config.contentDir }), /could not be stored on this server \(ENOSPC\)/);
  } finally { fs.createWriteStream = real; }
});
