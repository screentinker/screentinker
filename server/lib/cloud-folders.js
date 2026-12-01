'use strict';

/*
 * Cloud folder sync (cloud_folders): a SharePoint / OneDrive folder (provider 'm365', lib/m365.js),
 * a Google Drive folder (provider 'google', lib/gdrive.js) or, on a server that opted in with
 * SERVER_FOLDER_ROOTS, a folder on the server's own disk such as a mounted SMB share (provider
 * 'local', lib/server-folder.js), kept in step with the workspace content
 * library — and, optionally, with a playlist of its own. A provider supplies resolveFolder,
 * listFolder and downloadFile; everything below is the same for both.
 *
 *   new file upstream      -> downloaded and added exactly like an upload (lib/content-ingest)
 *   changed file upstream  -> downloaded and REPLACED through lib/content-replace, so the item keeps
 *                             its id, its revision bumps and every screen's cached copy is evicted.
 *                             (Never written over in place: that would skip the revision bump.)
 *   file gone upstream     -> taken out of the folder's playlist, and deleted from the library if
 *                             nothing else uses it; kept (and unlinked from the sync) if something does
 *
 * Only images, video and audio are synced. Office files cannot be played as files — show those
 * with a cloud document widget and the file's Embed link (lib/cloud-docs.js). They are counted and
 * reported as skipped, so a folder of PowerPoints does not look like a sync that silently did nothing.
 *
 * Quotas: each file's size is known before it is downloaded, so it is refused up front against the
 * owner's plan (middleware/subscription storageRoomBytes) and the server's MAX_FILE_SIZE.
 *
 * Scale-out: a sync takes a short lease on its row (sync_lease_until), so two nodes never sync the
 * same folder at once. The lease is renewed after every file, and every renewal and the final clear
 * are conditional on sync_lease_until still holding the value THIS sync wrote: a sync that outlived
 * its lease (another node took the folder over) stops at the next file and leaves the row alone.
 *
 * Removal is the dangerous direction, so it runs only on a COMPLETE listing. A folder over
 * MAX_FILES media files, or one too long to page through, syncs its first MAX_FILES and removes
 * nothing; the summary says so.
 *
 * A sync runs as the person who set the folder up. If they can no longer write to the workspace, or
 * the workspace (or its organization) is gone, the folder is paused (enabled = 0) with the reason.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const m365 = require('./m365');
const gdrive = require('./gdrive');
const serverFolder = require('./server-folder');

// 'local' is always here so its existing rows keep resolving (and fail with a clear reason if the
// operator later unsets SERVER_FOLDER_ROOTS); ADDING one is gated on serverFolder.available().
const PROVIDERS = { m365, google: gdrive, local: serverFolder };
const PROVIDER_LABEL = { m365: 'SharePoint sync', google: 'Google Drive sync', local: 'Server folder sync' };
const PROVIDER_PLAYLIST = {
  m365: ['SharePoint', 'SharePoint/OneDrive'], google: ['Google Drive', 'Google Drive'], local: ['Server folder', 'server'],
};
/** Providers that may be ADDED on this server right now. */
function offeredProviders() { return Object.keys(PROVIDERS).filter((p) => p !== 'local' || serverFolder.available()); }
function providerOf(name) {
  const p = PROVIDERS[name || 'm365'];
  if (!p) { const e = new Error('Unknown folder provider.'); e.status = 400; throw e; }
  return p;
}

function dbOf() { return require('../db/database').db; }

const TICK_MS = 60 * 1000;
const LEASE_SEC = 15 * 60;
const MIN_INTERVAL_MIN = 5;
const MAX_INTERVAL_MIN = 24 * 60;
const DEFAULT_INTERVAL_MIN = 15;
let MAX_FILES = 500;            // media files per folder; _setMaxFiles in tests
// Include subfolders: how deep, and how many folders one sync may list (each is a provider call).
const MAX_DEPTH = 5;
const MAX_SUBFOLDERS = 200;

let io = null;
let timer = null;
const running = new Set();

/* ============================== input ============================== */

function normaliseInput(body, existing = null) {
  const b = body || {};
  const out = {};
  if (!existing || b.name !== undefined) {
    const name = String(b.name || '').trim().slice(0, 120);
    if (!name && !existing) out.name = null;   // filled from the folder's own name
    else if (name) out.name = name;
  }
  if (!existing || b.interval_min !== undefined) {
    const n = Math.round(Number(b.interval_min ?? DEFAULT_INTERVAL_MIN));
    if (!Number.isFinite(n) || n < MIN_INTERVAL_MIN || n > MAX_INTERVAL_MIN) return { error: `Sync every ${MIN_INTERVAL_MIN} to ${MAX_INTERVAL_MIN} minutes.` };
    out.interval_min = n;
  }
  if (!existing || b.default_duration_sec !== undefined) {
    const d = Math.round(Number(b.default_duration_sec ?? 10));
    if (!Number.isFinite(d) || d < 1 || d > 86400) return { error: 'Image duration must be 1 to 86400 seconds.' };
    out.default_duration_sec = d;
  }
  if (b.enabled !== undefined) out.enabled = b.enabled ? 1 : 0;
  if (!existing || b.auto_playlist !== undefined) out.auto_playlist = b.auto_playlist === false || b.auto_playlist === 0 ? 0 : 1;
  // On for a NEW folder unless turned off; an existing folder changes only when asked, so an upgrade
  // never suddenly fills a playlist with a folder's subfolders.
  if (!existing || b.include_subfolders !== undefined) out.include_subfolders = b.include_subfolders === false || b.include_subfolders === 0 ? 0 : 1;
  // One playlist per immediate subfolder: off unless asked for. It lists subfolders whatever
  // include_subfolders says (a subfolder's files are what fill its playlist).
  if (!existing || b.playlist_per_subfolder !== undefined) out.playlist_per_subfolder = b.playlist_per_subfolder === true || b.playlist_per_subfolder === 1 ? 1 : 0;
  return { fields: out };
}

function present(row) {
  let summary = null;
  try { summary = row.last_summary ? JSON.parse(row.last_summary) : null; } catch { summary = null; }
  return {
    id: row.id, name: row.name, provider: row.provider, share_url: row.share_url, web_url: row.web_url,
    playlist_id: row.playlist_id, auto_playlist: !!row.auto_playlist, include_subfolders: !!row.include_subfolders,
    playlist_per_subfolder: !!row.playlist_per_subfolder,
    subfolder_playlists: (() => { try { return dbOf().prepare('SELECT subfolder, playlist_id, gone FROM cloud_folder_playlists WHERE folder_id = ? ORDER BY subfolder COLLATE NOCASE').all(row.id).map((r) => ({ subfolder: r.subfolder, playlist_id: r.playlist_id, gone: !!r.gone })); } catch { return []; } })(),
    interval_min: row.interval_min, default_duration_sec: row.default_duration_sec, enabled: !!row.enabled,
    last_sync_at: row.last_sync_at, last_status: row.last_status, last_error: row.last_error, last_summary: summary,
    file_count: (() => { try { return dbOf().prepare('SELECT COUNT(*) n FROM cloud_folder_items WHERE folder_id = ?').get(row.id).n; } catch { return 0; } })(),
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

/* ============================== playlist ============================== */

function ensurePlaylist(db, folder) {
  if (!folder.auto_playlist) return null;
  if (folder.playlist_id && db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(folder.playlist_id)) return folder.playlist_id;
  const [short, long] = PROVIDER_PLAYLIST[folder.provider] || PROVIDER_PLAYLIST.m365;
  const id = require('./auto-playlist').createAutoGeneratedPlaylist(db, {
    name: `${folder.name} (${short})`, workspaceId: folder.workspace_id, userId: folder.user_id,
    description: `Kept in step with a ${long} folder. Changes made here are overwritten by the next sync.`,
  });
  db.prepare('UPDATE cloud_folders SET playlist_id = ? WHERE id = ?').run(id, folder.id);
  folder.playlist_id = id;
  return id;
}

// Longest playlist name made from a subfolder's name (an untrusted name from the source).
const SUBFOLDER_NAME_MAX = 100;
const topOf = (p) => { const i = String(p).indexOf('/'); return i < 0 ? null : String(p).slice(0, i); };

/**
 * playlist_per_subfolder: the playlist of each immediate subfolder, made when it first appears and
 * kept for good. `present` is the subfolders the listing saw; with a COMPLETE listing, one that is no
 * longer there is marked gone (its playlist is emptied by fillPlaylist, never deleted: screens may be
 * assigned to it). Returns { map: Map(subfolder -> playlist id), created: [], gone: [] }.
 */
function ensureSubfolderPlaylists(db, folder, present, complete) {
  const rows = db.prepare('SELECT subfolder, playlist_id, gone FROM cloud_folder_playlists WHERE folder_id = ?').all(folder.id);
  const byName = new Map(rows.map((r) => [r.subfolder, r]));
  const created = [];
  const gone = [];
  const [, long] = PROVIDER_PLAYLIST[folder.provider] || PROVIDER_PLAYLIST.m365;
  for (const name of present) {
    const r = byName.get(name);
    const alive = r && db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(r.playlist_id);
    if (alive) {
      if (r.gone) db.prepare('UPDATE cloud_folder_playlists SET gone = 0 WHERE folder_id = ? AND subfolder = ?').run(folder.id, name);
      continue;
    }
    // New (or its playlist was deleted by hand): a playlist named after the folder, as the source spells it.
    const id = require('./auto-playlist').createAutoGeneratedPlaylist(db, {
      name: name.slice(0, SUBFOLDER_NAME_MAX) || 'Folder', workspaceId: folder.workspace_id, userId: folder.user_id,
      description: `Kept in step with the subfolder "${name.slice(0, SUBFOLDER_NAME_MAX)}" of the ${long} folder "${folder.name}". Changes made here are overwritten by the next sync.`,
    });
    db.prepare(`INSERT INTO cloud_folder_playlists (folder_id, subfolder, playlist_id, gone) VALUES (?, ?, ?, 0)
      ON CONFLICT(folder_id, subfolder) DO UPDATE SET playlist_id = excluded.playlist_id, gone = 0`).run(folder.id, name, id);
    created.push(name);
  }
  if (complete) {
    for (const r of rows) {
      if (present.has(r.subfolder) || r.gone) continue;
      db.prepare('UPDATE cloud_folder_playlists SET gone = 1 WHERE folder_id = ? AND subfolder = ?').run(folder.id, r.subfolder);
      gone.push(r.subfolder);
    }
  }
  const map = new Map(db.prepare('SELECT subfolder, playlist_id FROM cloud_folder_playlists WHERE folder_id = ?').all(folder.id).map((r) => [r.subfolder, r.playlist_id]));
  return { map, created, gone };
}

/** Every playlist this folder keeps: its own and its subfolders'. */
function folderPlaylistIds(db, folder) {
  let subs = [];
  try { subs = db.prepare('SELECT playlist_id FROM cloud_folder_playlists WHERE folder_id = ?').all(folder.id).map((r) => r.playlist_id); } catch { subs = []; }
  return [folder.playlist_id, ...subs].filter(Boolean);
}

/**
 * Make one playlist hold exactly the synced items `wanted(item)` selects, in file-name order. Items a
 * person added by hand (other content, widgets) are kept, after the synced ones; a synced item that
 * belongs elsewhere now (left the folder, or moved to another subfolder) is taken out. Returns true
 * if anything changed.
 */
function fillPlaylist(db, folder, pid, wanted) {
  const synced = db.prepare(`SELECT i.content_id, i.name, c.mime_type, c.duration_sec FROM cloud_folder_items i
    JOIN content c ON c.id = i.content_id WHERE i.folder_id = ? ORDER BY i.name COLLATE NOCASE, i.remote_id`).all(folder.id).filter(wanted);
  const syncedIds = new Set(synced.map((r) => r.content_id));
  const allSynced = new Set(db.prepare('SELECT content_id FROM cloud_folder_items WHERE folder_id = ?').all(folder.id).map((r) => r.content_id));
  const current = db.prepare('SELECT id, content_id, widget_id, sort_order FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order, id').all(pid);
  const before = current.map((r) => `${r.content_id || ''}|${r.widget_id || ''}`).join(',');
  db.transaction(() => {
    // Drop items for files that left the folder (rows still pointing at content this sync owned once),
    // and synced files that now belong to another of the folder's playlists.
    const owned = new Set(db.prepare('SELECT content_id FROM cloud_folder_removed WHERE folder_id = ?').all(folder.id).map((r) => r.content_id));
    for (const r of current) {
      if (r.content_id && (owned.has(r.content_id) || allSynced.has(r.content_id)) && !syncedIds.has(r.content_id)) {
        db.prepare('DELETE FROM playlist_items WHERE id = ?').run(r.id);
      }
    }
    const left = db.prepare('SELECT id, content_id, widget_id FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order, id').all(pid);
    const have = new Map(left.filter((r) => r.content_id && syncedIds.has(r.content_id)).map((r) => [r.content_id, r.id]));
    const manual = left.filter((r) => !(r.content_id && syncedIds.has(r.content_id)));
    let order = 0;
    // A file new to the folder is a new item: it takes the playlist's default zone (zoneForNewItem).
    const newZone = require('./playlist-layout').zoneForNewItem(db, pid);
    const ins = db.prepare('INSERT INTO playlist_items (playlist_id, content_id, zone_id, sort_order, duration_sec) VALUES (?, ?, ?, ?, ?)');
    const setOrder = db.prepare('UPDATE playlist_items SET sort_order = ? WHERE id = ?');
    for (const s of synced) {
      const dur = s.mime_type && /^(video|audio)\//.test(s.mime_type) && s.duration_sec ? Math.max(1, Math.round(s.duration_sec)) : folder.default_duration_sec;
      if (have.has(s.content_id)) setOrder.run(order++, have.get(s.content_id));
      else ins.run(pid, s.content_id, newZone, order++, dur);
    }
    for (const m of manual) setOrder.run(order++, m.id);
  })();
  const after = db.prepare('SELECT content_id, widget_id FROM playlist_items WHERE playlist_id = ? ORDER BY sort_order, id').all(pid)
    .map((r) => `${r.content_id || ''}|${r.widget_id || ''}`).join(',');
  return before !== after;
}

/**
 * Bring the folder's playlists in step with what is synced. Without playlist_per_subfolder that is
 * the one playlist (auto_playlist) holding every synced file. With it, each immediate subfolder has a
 * playlist of its own holding that subfolder's files (deeper ones included), and the folder's own
 * playlist, if kept, holds the files directly in the folder. `listing` ({ topFolders, complete })
 * says which subfolders exist now; without it nothing is created or marked gone.
 * Returns { changed: [playlist ids], created: [names], gone: [names] }.
 */
function syncPlaylistItems(db, folder, listing = null) {
  const out = { changed: [], created: [], gone: [] };
  if (folder.playlist_per_subfolder) {
    const { map, created, gone } = ensureSubfolderPlaylists(db, folder, new Set(listing ? listing.topFolders : []), !!(listing && listing.complete));
    out.created = created;
    out.gone = gone;
    const goneSet = new Set(db.prepare('SELECT subfolder FROM cloud_folder_playlists WHERE folder_id = ? AND gone = 1').all(folder.id).map((r) => r.subfolder));
    for (const [sub, pid] of map) {
      // A gone subfolder's playlist is emptied of synced files (wanted: nothing).
      const want = goneSet.has(sub) ? () => false : (it) => topOf(it.name) === sub;
      if (db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(pid) && fillPlaylist(db, folder, pid, want)) out.changed.push(pid);
    }
    const pid = ensurePlaylist(db, folder);
    if (pid && fillPlaylist(db, folder, pid, (it) => topOf(it.name) === null)) out.changed.push(pid);
    return out;
  }
  const pid = ensurePlaylist(db, folder);
  if (pid && fillPlaylist(db, folder, pid, () => true)) out.changed.push(pid);
  return out;
}

/** Publish one of the folder's playlists, unless the workspace requires review (then it waits as a draft). */
function publishIfAllowed(db, folder, pid = folder.playlist_id) {
  if (!pid) return 'none';
  try {
    if (require('./release-policy').approvalRequired(db, folder.workspace_id)) return 'pending_review';
    require('./releases').releasePlaylist(db, pid, io, { actor: { userId: null, kind: 'system', label: PROVIDER_LABEL[folder.provider] || 'Folder sync' }, source: 'cloud-folder' });
    return 'published';
  } catch (e) {
    console.warn(`[cloud-folders] publish ${folder.id} failed: ${e && e.message}`);
    return 'publish_failed';
  }
}

/* ============================== sync ============================== */

/** Take the folder's lease. Returns the expiry written (this sync's token for it), or null if held. */
function takeLease(db, id) {
  const now = Math.floor(Date.now() / 1000);
  const r = db.prepare('UPDATE cloud_folders SET sync_lease_until = ? WHERE id = ? AND (sync_lease_until IS NULL OR sync_lease_until < ?)')
    .run(now + LEASE_SEC, id, now);
  return r.changes === 1 ? now + LEASE_SEC : null;
}
/**
 * Push the lease out again, but only if it is still ours. Returns the new expiry, or null if another
 * node has taken the folder over (ours ran out). A later taker always writes a later expiry than any
 * of ours (it can take only once ours is in the past), so the value is a safe holder token.
 */
function renewLease(db, id, held) {
  const until = Math.max(held, Math.floor(Date.now() / 1000) + LEASE_SEC);
  // Run even when the expiry would not move: the WHERE is the "still ours?" check.
  const r = db.prepare('UPDATE cloud_folders SET sync_lease_until = ? WHERE id = ? AND sync_lease_until = ?').run(until, id, held);
  return r.changes === 1 ? until : null;
}
function releaseLease(db, id, held) {
  try { db.prepare('UPDATE cloud_folders SET sync_lease_until = NULL WHERE id = ? AND sync_lease_until = ?').run(id, held); } catch { /* */ }
}

class LeaseLost extends Error {}

/** Pause a folder that can no longer sync, with the reason, so the poller stops picking it up. */
function pauseFolder(db, id, reason) {
  try { db.prepare("UPDATE cloud_folders SET enabled = 0, updated_at = strftime('%s','now') WHERE id = ?").run(id); } catch { /* */ }
  return new m365.M365Error(reason);
}

/**
 * Why this folder must not sync any more, or null. The workspace and its organization must still
 * exist (and still be the folder's), and the person it syncs as must still be able to write there:
 * a workspace editor or admin, or an owner/admin of the organization.
 */
function cannotSync(db, folder) {
  const ws = db.prepare('SELECT id, organization_id FROM workspaces WHERE id = ?').get(folder.workspace_id);
  if (!ws) return 'This folder\'s workspace no longer exists. The sync is paused.';
  if (ws.organization_id !== folder.organization_id || !db.prepare('SELECT 1 FROM organizations WHERE id = ?').get(folder.organization_id)) {
    return 'This folder\'s workspace is no longer in the organization it was set up in. The sync is paused.';
  }
  const owner = folder.user_id && db.prepare('SELECT id FROM users WHERE id = ?').get(folder.user_id);
  if (!owner) return 'The person who set up this folder no longer has an account. The sync is paused: remove it and have an organization admin add it again.';
  const wsRole = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(folder.workspace_id, folder.user_id);
  const orgRole = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(folder.organization_id, folder.user_id);
  const canWrite = (wsRole && wsRole.role !== 'workspace_viewer') || (orgRole && (orgRole.role === 'org_owner' || orgRole.role === 'org_admin'));
  if (!canWrite) return 'The person who set up this folder can no longer edit this workspace. The sync is paused: remove it and have an organization admin add it again.';
  return null;
}

function maxBytesFor(userId, workspaceId) {
  let room = null;
  try { room = require('../middleware/subscription').storageRoomBytes(userId, workspaceId); } catch { room = null; }
  return { room, cap: config.maxFileSize };
}

/** Delete a library item the sync created, if nothing outside its own playlist still uses it. */
function retireContent(db, folder, contentId) {
  const c = db.prepare('SELECT * FROM content WHERE id = ?').get(contentId);
  if (!c) return 'gone';
  // Not counting the folder's own playlists (its own and, playlist_per_subfolder, its subfolders').
  const own = folderPlaylistIds(db, folder);
  const notOwn = own.length ? `NOT IN (${own.map(() => '?').join(', ')})` : 'IS NOT NULL';
  const elsewhere = db.prepare(`SELECT COUNT(*) n FROM playlist_items WHERE content_id = ? AND (playlist_id IS NULL OR playlist_id ${notOwn})`).get(contentId, ...own).n
    + db.prepare(`SELECT COUNT(*) n FROM playlists WHERE id ${notOwn} AND published_snapshot LIKE ?`).get(...own, `%${contentId}%`).n
    + [['schedules', 'content_id'], ['video_walls', 'content_id'], ['devices', 'default_content_id'], ['assignments', 'content_id']]
      .reduce((n, [t, col]) => { try { return n + db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${col} = ?`).get(contentId).n; } catch { return n; } }, 0);
  if (elsewhere > 0) return 'kept';
  const purge = require('../routes/content').purgeContentRow;
  if (typeof purge !== 'function') return 'kept';
  const affected = db.transaction(() => purge(c))();
  require('./content-replace').pushDevices(io, affected || []);
  return 'deleted';
}

/**
 * Sync one folder now. Returns the summary it stored. Never throws for an upstream problem — it
 * records it on the row (last_status / last_error) — but does throw for "already syncing".
 */
/*
 * The folder's media, and (include_subfolders) its subfolders' to MAX_DEPTH levels, breadth first.
 * Each file carries `path`, its place under the synced folder ("2026-08-28/clip.mp4"), which is what
 * cloud_folder_items.name stores and the playlist sorts by: folder, then file name. A file directly in
 * the folder has path === name, so folders synced before subfolders existed keep their rows as they are.
 *
 * ⚠️ COMPLETE MEANS EVERY LEVEL. A subfolder that could not be listed in full (or a walk cut short by
 * MAX_SUBFOLDERS or the media cap) makes the whole listing incomplete, and an incomplete listing removes
 * nothing: a hiccup on one subfolder must never retire the files in it. Only the synced folder itself is
 * checked for being unshared or trashed (gdrive checkSelf); a subfolder that vanished simply lists empty
 * and its files leave, like files deleted from the folder.
 */
async function listTree(provider, folder, { maxMedia, heartbeat }) {
  const files = [];
  let complete = true;
  let media = 0;
  let listed = 0;
  let skippedFolders = 0;
  let tooDeep = 0;
  let rootEmpty = false;
  let topFolders = [];
  const ignored = { hidden: 0, links: 0, settling: 0 };
  const errors = [];
  const seen = new Set([String(folder.item_id)]);
  const queue = [{ id: folder.item_id, path: '', depth: 0 }];
  while (queue.length) {
    const node = queue.shift();
    if (node.depth > 0 && ++listed > MAX_SUBFOLDERS) { complete = false; break; }
    let listing;
    try {
      listing = await provider.listFolder(folder.organization_id, folder.drive_id, node.id,
        { maxMedia: Math.max(1, maxMedia - media), checkSelf: node.depth === 0 });
    } catch (e) {
      // The synced folder itself failing is the sync failing (unshared, trashed, no access). One
      // subfolder failing is not: the rest syncs, and the listing is incomplete so nothing leaves.
      if (node.depth === 0) throw e;
      complete = false;
      if (errors.length < 5) errors.push(`${node.path}: ${(e && e.message) || 'could not be listed'}`);
      continue;
    }
    if (heartbeat) heartbeat();
    if (!listing.complete) complete = false;
    // Optional provider counts (lib/server-folder.js): skipped names, links, files still being copied,
    // and whether the synced folder itself had no entries at all.
    for (const k of Object.keys(ignored)) ignored[k] += Number(listing[k]) || 0;
    if (node.depth === 0 && listing.entries === 0) rootEmpty = true;
    if (node.depth === 0) topFolders = (listing.folders || []).map((f) => f.name);
    for (const f of listing.files) {
      files.push({ ...f, path: node.path + f.name });
      if (f.media) media++;
    }
    const subs = (listing.folders || []).slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    if (!folder.include_subfolders && !folder.playlist_per_subfolder) { skippedFolders += subs.length; continue; }
    for (const s of subs) {
      if (seen.has(String(s.id))) continue;          // a folder shortcut looping back
      seen.add(String(s.id));
      if (node.depth + 1 > MAX_DEPTH) { tooDeep++; continue; }
      queue.push({ id: s.id, path: `${node.path}${s.name}/`, depth: node.depth + 1 });
    }
    if (media >= maxMedia) { if (queue.length) complete = false; break; }
  }
  return { files, complete, skippedFolders, tooDeep, errors, cutShort: listed > MAX_SUBFOLDERS, rootEmpty, ignored, topFolders };
}

/*
 * One activity_log row per file a sync adds, replaces or removes, so the library's history lines up
 * with the source's own audit (SharePoint audit, Drive activity, SMB file auditing on the share):
 * the folder, the file's path under it, its size and change tag (size:mtime for a server folder) and
 * the library item. user_id is the person the sync runs as.
 */
function auditSync(folder, action, details) {
  try {
    require('./audit').audit(action, {
      userId: folder.user_id || null, workspaceId: folder.workspace_id,
      // Not share_url: for SharePoint that can be an "anyone with the link" URL.
      details: { folder_id: folder.id, folder: folder.name, provider: folder.provider, sync: PROVIDER_LABEL[folder.provider] || 'Folder sync', ...details },
    });
  } catch { /* the trail must never break the sync */ }
}

async function syncFolder(folderId, { trigger = 'schedule' } = {}) {
  const db = dbOf();
  if (running.has(folderId)) { const e = new Error('This folder is already syncing.'); e.status = 409; throw e; }
  let lease = takeLease(db, folderId);
  if (!lease) { const e = new Error('This folder is already syncing.'); e.status = 409; throw e; }
  running.add(folderId);
  const summary = { trigger, added: 0, updated: 0, removed: 0, kept: 0, unchanged: 0, skipped_other: 0, skipped_too_large: 0, failed: 0, playlist: 'none', errors: [] };
  let status = 'ok';
  let lastError = null;
  let leaseLost = false;
  const heartbeat = () => { lease = renewLease(db, folderId, lease); if (!lease) throw new LeaseLost(); };
  try {
    const folder = db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(folderId);
    if (!folder) return null;
    const why = cannotSync(db, folder);
    if (why) throw pauseFolder(db, folder.id, why);

    const provider = providerOf(folder.provider);
    const listing = await listTree(provider, folder, { maxMedia: MAX_FILES + 1, heartbeat });
    heartbeat();
    /*
     * ⚠️ AN EMPTY FOLDER THAT USED TO HAVE FILES IS NOT BELIEVED, for a provider that says so
     * (lib/server-folder.js): an unmounted share is an empty directory, and a complete empty listing
     * would remove every synced file and publish an empty playlist. Fail instead; nothing changes.
     */
    if (provider.EMPTY_IS_SUSPECT && listing.rootEmpty) {
      const had = db.prepare('SELECT COUNT(*) n FROM cloud_folder_items WHERE folder_id = ?').get(folder.id).n;
      if (had > 0) {
        const e = new Error(`The folder is completely empty, but ${had} file(s) were synced from it. That is what an unmounted or disconnected share looks like, so nothing was removed. If you emptied it on purpose, leave any one file in it (a text file will do) and sync again.`);
        e.status = 409;
        throw e;
      }
    }
    if (listing.ignored.settling) summary.settling = listing.ignored.settling;
    if (listing.ignored.hidden) summary.skipped_hidden = listing.ignored.hidden;
    if (listing.ignored.links) {
      summary.skipped_links = listing.ignored.links;
      summary.errors.push(`${listing.ignored.links} link(s) skipped: links on a server folder are not followed.`);
    }
    if (listing.ignored.settling) summary.errors.push(`${listing.ignored.settling} file(s) changed in the last ${config.serverFolderSettleSec} seconds and may still be copying; they are picked up by the next sync.`);
    if (listing.skippedFolders) summary.subfolders_skipped = listing.skippedFolders;
    for (const e of listing.errors) summary.errors.push(`${e} Nothing is removed until it lists again.`);
    if (listing.tooDeep) summary.errors.push(`${listing.tooDeep} folder(s) deeper than ${MAX_DEPTH} levels are not synced.`);
    if (listing.cutShort) summary.errors.push(`Only the first ${MAX_SUBFOLDERS} subfolders are synced, and nothing is removed while there are more.`);
    const allMedia = listing.files.filter((f) => f.media);
    const media = allMedia.slice(0, MAX_FILES);
    // Only a complete listing can say a file has gone; otherwise nothing is removed this time.
    const complete = listing.complete && allMedia.length <= MAX_FILES;
    summary.listing_complete = complete;
    if (allMedia.length > MAX_FILES) summary.errors.push(`Only the first ${MAX_FILES} media files are synced, and nothing is removed while the folder holds more.`);
    else if (!complete) summary.errors.push('The folder is too large to list in full, so nothing is removed this time.');
    summary.skipped_other = listing.files.filter((f) => !f.media).length;

    const mapped = new Map(db.prepare('SELECT * FROM cloud_folder_items WHERE folder_id = ?').all(folder.id).map((r) => [r.remote_id, r]));
    const actor = { userId: null, kind: 'system', label: PROVIDER_LABEL[folder.provider] || 'Folder sync' };
    /*
     * WHO the bytes are written for (lib/content-replace.js `writer`): the folder's creator. Without
     * it the sync runs as system, and a synced file that head office later put in a corporate
     * playlist would be rewritten on every mandated screen from SharePoint — the same hole the Canva
     * sync had. A refused file is a per-file error in the summary; the rest of the folder syncs.
     */
    const ownerRow = db.prepare('SELECT id, role FROM users WHERE id = ?').get(folder.user_id);
    const writer = ownerRow ? require('./corporate/actor').fromUser(ownerRow) : null;
    const { ingestUploadedFile } = require('./content-ingest');
    const { replaceContentBytes } = require('./content-replace');

    // A server folder's file is also named by its path under the ROOT ("Signage/Lobby/a.png"), which is
    // what the file server's own audit log shows; its tag is size:mtime.
    const trail = (action, f, contentId) => auditSync(folder, action, {
      path: f.path, size: f.size, ...(f.tag ? { tag: f.tag } : {}), content_id: contentId,
      ...(folder.provider === 'local' ? { root_path: `${folder.drive_id}/${f.id}`, mtime: Number(String(f.tag).split(':')[1]) ? new Date(Number(String(f.tag).split(':')[1])).toISOString() : null } : {}),
    });
    for (const f of media) {
      const row = mapped.get(f.id);
      // Present but maybe still being written (lib/server-folder.js settle time): not copied this
      // time, and not "gone" either, so a file being replaced is never removed.
      if (f.pending) continue;
      const live = row && db.prepare('SELECT * FROM content WHERE id = ?').get(row.content_id);
      if (row && live && row.tag === f.tag) {
        if (row.name !== f.path) db.prepare('UPDATE cloud_folder_items SET name = ? WHERE folder_id = ? AND remote_id = ?').run(f.path, folder.id, f.id);
        summary.unchanged++;
        continue;
      }
      const { room, cap } = maxBytesFor(folder.user_id, folder.workspace_id);
      if ((cap && f.size > cap) || (room != null && f.size > room)) {
        summary.skipped_too_large++;
        if (summary.errors.length < 10) summary.errors.push(`${f.path}: ${cap && f.size > cap ? 'larger than this server accepts' : 'not enough storage left on the plan'}`);
        continue;
      }
      let tmp = null;
      try {
        tmp = await provider.downloadFile(folder.organization_id, folder.drive_id, f.id, { destDir: config.contentDir, maxBytes: Math.min(cap || Infinity, room == null ? Infinity : room) });
        const file = { path: tmp.path, size: tmp.size, originalname: f.name };
        if (row && live) {
          const r = await replaceContentBytes({ content: live, file, actor, writer, reqOrIo: io });
          if (r.status !== 200) throw new Error(r.body && r.body.error ? r.body.error : `replace failed (${r.status})`);
          db.prepare('UPDATE cloud_folder_items SET tag = ?, name = ?, size = ? WHERE folder_id = ? AND remote_id = ?').run(f.tag, f.path, f.size, folder.id, f.id);
          summary.updated++;
          trail('cloud_folder.file_replace', f, live.id);
        } else {
          const content = await ingestUploadedFile({ file, userId: folder.user_id, workspaceId: folder.workspace_id });
          db.prepare(`INSERT INTO cloud_folder_items (folder_id, remote_id, content_id, name, tag, size) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(folder_id, remote_id) DO UPDATE SET content_id = excluded.content_id, name = excluded.name, tag = excluded.tag, size = excluded.size`)
            .run(folder.id, f.id, content.id, f.path, f.tag, f.size);
          summary.added++;
          trail('cloud_folder.file_add', f, content.id);
        }
      } catch (e) {
        summary.failed++;
        if (summary.errors.length < 10) summary.errors.push(`${f.path}: ${e && e.message}`);
      } finally {
        // ingest/replace rename the .part on success; anything left is ours to remove.
        if (tmp && fs.existsSync(tmp.path)) { try { fs.unlinkSync(tmp.path); } catch { /* */ } }
      }
      heartbeat();
    }

    // Files that left the folder — known only from a complete listing.
    const present = new Set(media.map((f) => f.id));
    for (const [remoteId, row] of complete ? mapped : []) {
      if (present.has(remoteId)) continue;
      db.prepare('DELETE FROM cloud_folder_items WHERE folder_id = ? AND remote_id = ?').run(folder.id, remoteId);
      db.prepare('INSERT OR IGNORE INTO cloud_folder_removed (folder_id, content_id) VALUES (?, ?)').run(folder.id, row.content_id);
      summary.removed++;
      trail('cloud_folder.file_remove', { id: remoteId, path: row.name, size: row.size, tag: row.tag }, row.content_id);
    }

    const pl = syncPlaylistItems(db, folder, { topFolders: listing.topFolders, complete });
    if (pl.created.length) summary.subfolder_playlists_created = pl.created.map((n) => n.slice(0, SUBFOLDER_NAME_MAX));
    if (pl.gone.length) {
      summary.subfolder_playlists_emptied = pl.gone.map((n) => n.slice(0, SUBFOLDER_NAME_MAX));
      for (const n of pl.gone.slice(0, 5)) summary.errors.push(`The subfolder "${n.slice(0, SUBFOLDER_NAME_MAX)}" is gone: its playlist was emptied and kept, since screens may be assigned to it. Delete the playlist by hand if it is no longer needed.`);
    }
    for (const n of pl.created) auditSync(folder, 'cloud_folder.subfolder_playlist_create', { subfolder: n.slice(0, SUBFOLDER_NAME_MAX) });
    for (const n of pl.gone) auditSync(folder, 'cloud_folder.subfolder_playlist_empty', { subfolder: n.slice(0, SUBFOLDER_NAME_MAX) });
    // Retire removed content only after it has left the playlist.
    for (const r of db.prepare('SELECT content_id FROM cloud_folder_removed WHERE folder_id = ?').all(folder.id)) {
      const outcome = retireContent(db, folder, r.content_id);
      if (outcome === 'kept') summary.kept++;
      auditSync(folder, 'cloud_folder.content_retire', { content_id: r.content_id, outcome });
      db.prepare('DELETE FROM cloud_folder_removed WHERE folder_id = ? AND content_id = ?').run(folder.id, r.content_id);
    }
    // Publish every playlist whose items changed; the folder's own also on any add/remove, as before.
    const toPublish = new Set(pl.changed);
    if ((summary.added || summary.removed) && folder.playlist_id) toPublish.add(folder.playlist_id);
    for (const pid of toPublish) {
      const r = publishIfAllowed(db, folder, pid);
      if (summary.playlist === 'none' || r !== 'published') summary.playlist = r;
    }
    if (summary.failed || summary.skipped_too_large) status = 'partial';
  } catch (e) {
    status = 'error';
    if (e instanceof LeaseLost) { leaseLost = true; lastError = 'This sync ran past its lease and another server took the folder over; it stopped.'; }
    else lastError = String((e && e.message) || e).slice(0, 500);
  } finally {
    // Only while the lease is still ours: a node that took the folder over records its own outcome.
    if (lease && !leaseLost) {
      try {
        db.prepare("UPDATE cloud_folders SET last_sync_at = strftime('%s','now'), last_status = ?, last_error = ?, last_summary = ?, sync_lease_until = NULL WHERE id = ? AND sync_lease_until = ?")
          .run(status, lastError, JSON.stringify(summary), folderId, lease);
      } catch { releaseLease(db, folderId, lease); }
    }
    running.delete(folderId);
  }
  return { status, error: lastError, summary };
}

/* ============================== create ============================== */

async function createFolder({ workspaceId, organizationId, userId, shareUrl, fields, provider: providerName = 'm365' }) {
  const db = dbOf();
  const provider = providerOf(providerName);
  const target = await provider.resolveFolder(organizationId, shareUrl);
  const dup = db.prepare('SELECT id FROM cloud_folders WHERE workspace_id = ? AND drive_id = ? AND item_id = ?').get(workspaceId, target.driveId, target.itemId);
  if (dup) { const e = new Error('This folder is already synced into this workspace.'); e.status = 409; throw e; }
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO cloud_folders (id, workspace_id, organization_id, user_id, provider, name, share_url, drive_id, item_id, web_url,
      interval_min, default_duration_sec, auto_playlist, include_subfolders, playlist_per_subfolder, enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
    .run(id, workspaceId, organizationId, userId, providerName, fields.name || target.name, provider.validateShareUrl(shareUrl), target.driveId, target.itemId,
      target.webUrl, fields.interval_min, fields.default_duration_sec, fields.auto_playlist, fields.include_subfolders ? 1 : 0, fields.playlist_per_subfolder ? 1 : 0);
  return db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(id);
}

/* ============================== poller ============================== */

function tick() {
  const db = dbOf();
  let due = [];
  try {
    // A server folder syncs only on a node that has the roots (scale-out: every node that should
    // sync needs the same mount and SERVER_FOLDER_ROOTS; one without leaves those rows to the others).
    due = db.prepare(`SELECT id FROM cloud_folders WHERE enabled = 1
      AND (provider <> 'local' OR ? = 1)
      AND (last_sync_at IS NULL OR last_sync_at + interval_min * 60 <= strftime('%s','now'))
      AND (sync_lease_until IS NULL OR sync_lease_until < strftime('%s','now'))`).all(serverFolder.available() ? 1 : 0);
  } catch { return; }
  for (const { id } of due) {
    if (running.has(id)) continue;
    syncFolder(id).catch((e) => { if (e && e.status !== 409) console.warn(`[cloud-folders] ${id}: ${e && e.message}`); });
  }
}

function start(ioRef) {
  io = ioRef || null;
  if (timer) return;
  timer = setInterval(() => { try { tick(); } catch (e) { console.warn(`[cloud-folders] tick: ${e && e.message}`); } }, TICK_MS);
  if (timer.unref) timer.unref();
}

function _setIo(ref) { io = ref || null; }
function _setMaxFiles(n) { MAX_FILES = n; }

module.exports = { PROVIDERS, providerOf, offeredProviders, normaliseInput, present, syncFolder, createFolder, syncPlaylistItems, start, tick, _setIo, MIN_INTERVAL_MIN, MAX_INTERVAL_MIN, _setMaxFiles };
