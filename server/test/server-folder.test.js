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
    assert.match(out.error, /completely empty.*nothing was removed/i);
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

/* ── one playlist per subfolder ───────────────────────────────────────────────────────── */

test('one playlist per subfolder: a folder on the share becomes a sign group, and a gone one is emptied, not deleted', async () => {
  useRoots(ROOTS);
  const LONG = 'L'.repeat(150);
  put('Campus/root.png', png(2, 2, [10, 10, 10]));
  put('Campus/Lobby/a.png', png(2, 2, [20, 20, 20]));
  put('Campus/Lobby/Week 1/deep.png', png(2, 2, [25, 25, 25]));
  put('Campus/Cafe/b.png', png(2, 2, [30, 30, 30]));
  fs.mkdirSync(path.join(SHARE, 'Campus', LONG.slice(0, 120)));
  const r = await call('admin', 'POST', '/folders', { provider: 'local', share_url: 'Signage/Campus', playlist_per_subfolder: true, include_subfolders: false });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id;
  assert.equal(r.body.playlist_per_subfolder, true);
  await waitSynced(id);
  const row = () => db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(id);
  assert.equal(row().last_status, 'ok', row().last_error);
  const subs = () => new Map(db.prepare('SELECT subfolder, playlist_id, gone FROM cloud_folder_playlists WHERE folder_id = ?').all(id).map((x) => [x.subfolder, x]));
  const names = (pid) => db.prepare(`SELECT c.filename FROM playlist_items pi JOIN content c ON c.id = pi.content_id WHERE pi.playlist_id = ? ORDER BY pi.sort_order`).all(pid).map((x) => x.filename);
  let m = subs();
  assert.deepEqual([...m.keys()].sort(), ['Cafe', LONG.slice(0, 120), 'Lobby'].sort(), 'an empty new folder gets its playlist straight away');
  assert.equal(db.prepare('SELECT name FROM playlists WHERE id = ?').get(m.get('Lobby').playlist_id).name, 'Lobby');
  assert.equal(db.prepare('SELECT name FROM playlists WHERE id = ?').get(m.get(LONG.slice(0, 120)).playlist_id).name.length, 100, 'names are length-limited');
  assert.deepEqual(names(m.get('Lobby').playlist_id), ['a.png', 'deep.png'], 'deeper folders feed their top folder\'s playlist');
  assert.deepEqual(names(m.get('Cafe').playlist_id), ['b.png']);
  assert.deepEqual(names(row().playlist_id), ['root.png'], 'files directly in the folder go to its own playlist');
  assert.ok(trail('cloud_folder.subfolder_playlist_create').some((d) => d.subfolder === 'Lobby'));

  // A new folder on the share: a new playlist at the next sync.
  put('Campus/Gym/g.png', png(2, 2, [40, 40, 40]));
  let out = await folders.syncFolder(id, { trigger: 'manual' });
  assert.deepEqual(out.summary.subfolder_playlists_created, ['Gym']);
  assert.deepEqual(names(subs().get('Gym').playlist_id), ['g.png']);

  // The Cafe folder is deleted: its playlist stays (screens may use it) but is emptied.
  const cafe = subs().get('Cafe').playlist_id;
  fs.rmSync(path.join(SHARE, 'Campus', 'Cafe'), { recursive: true });
  out = await folders.syncFolder(id, { trigger: 'manual' });
  assert.equal(out.status, 'ok', out.error);
  assert.deepEqual(out.summary.subfolder_playlists_emptied, ['Cafe']);
  assert.match(out.summary.errors.join(' '), /emptied and kept/);
  assert.ok(db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(cafe), 'not deleted');
  assert.deepEqual(names(cafe), []);
  assert.equal(subs().get('Cafe').gone, 1);
  assert.equal(out.summary.removed, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM content WHERE filename = 'b.png'").get().n, 0, 'its file left the library: no other playlist used it');

  // It comes back: the same playlist is used again.
  put('Campus/Cafe/b2.png', png(2, 2, [50, 50, 50]));
  out = await folders.syncFolder(id, { trigger: 'manual' });
  assert.equal(subs().get('Cafe').playlist_id, cafe);
  assert.equal(subs().get('Cafe').gone, 0);
  assert.deepEqual(names(cafe), ['b2.png']);

  // A file moved between subfolders moves between playlists.
  fs.renameSync(path.join(SHARE, 'Campus', 'Gym', 'g.png'), path.join(SHARE, 'Campus', 'Lobby', 'g.png'));
  await folders.syncFolder(id, { trigger: 'manual' });
  assert.deepEqual(names(subs().get('Lobby').playlist_id), ['a.png', 'g.png', 'deep.png']);
  assert.deepEqual(names(subs().get('Gym').playlist_id), []);

  // Stop syncing: the playlists all stay.
  const pids = [...subs().values()].map((x) => x.playlist_id);
  assert.equal((await call('editor', 'DELETE', `/folders/${id}`)).status, 200);
  for (const pid of pids) assert.ok(db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(pid));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cloud_folder_playlists WHERE folder_id = ?').get(id).n, 0);
});
