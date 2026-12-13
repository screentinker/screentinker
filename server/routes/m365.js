'use strict';

/*
 * Microsoft 365 (lib/m365.js), Google Drive (lib/gdrive.js), and the cloud folder syncs that use
 * them (lib/cloud-folders.js). Mounted at /api/m365 for history; the folder endpoints serve both.
 *
 * JWT only (config/api-surface.js): the app holds a credential into the customer's tenant.
 *   /app       the ORGANIZATION's Entra app. Org owners/admins only; the secret is never returned.
 *   /google/app  the ORGANIZATION's Google service account. Same rules; the private key is never returned.
 *   /folders   folder syncs into the CURRENT workspace. Read: any member. Sync now, settings, stop
 *              syncing: editor or above. ADDING one (choosing what is synced): org owners/admins only —
 *              the org's app may read far more than this workspace should see (another person's
 *              OneDrive, a private site), and the folder lands in a library the whole workspace sees.
 *              The source of an existing folder cannot be changed (PUT takes no share_url).
 *   /local     server folders (lib/server-folder.js): folders on this server's disk, e.g. a mounted SMB
 *              share. Only when the operator set SERVER_FOLDER_ROOTS; otherwise every route here
 *              answers as if the provider did not exist. Browsing is org owners/admins only, like
 *              adding, and shows root LABELS and paths under them, never a host path.
 *   /immich    Immich albums (lib/immich.js): POST /immich/albums lists the albums an Immich server
 *              shows for a URL and API key, so the add form can offer them. Org owners/admins only,
 *              like adding. The key is per sync and write-only: POST /folders takes it as api_key,
 *              PUT /folders/:id replaces it (org owners/admins, checked against Immich first), and
 *              nothing returns it (has_api_key). Every request goes through lib/ssrf-guard.js.
 */

const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const { resourceAccess } = require('../lib/tenancy');
const m365 = require('../lib/m365');
const gdrive = require('../lib/gdrive');
const folders = require('../lib/cloud-folders');
const serverFolder = require('../lib/server-folder');
const immich = require('../lib/immich');

function workspaceCtx(req, res, { write = false } = {}) {
  if (!req.workspaceId) { res.status(403).json({ error: 'No workspace context' }); return null; }
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.workspaceId);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) { res.status(403).json({ error: 'Access denied' }); return null; }
  if (write && !ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') { res.status(403).json({ error: 'Read-only access' }); return null; }
  return { ws, ctx, orgId: ws.organization_id };
}

function isOrgAdmin(req, orgId) {
  if (!orgId) return false;
  const row = db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(orgId, req.user.id);
  return !!row && (row.role === 'org_owner' || row.role === 'org_admin');
}

function audit(req, action, details) {
  try { require('../lib/audit').audit(action, { userId: req.user.id, workspaceId: req.workspaceId, ip: req.ip || null, details }); } catch (_) { /* */ }
}

const fail = (res, e) => res.status(e && e.status ? e.status : 500).json({ error: e && e.status ? e.message : 'Something went wrong', code: e && e.code });

/* ============================== the organization's app ============================== */

router.get('/app', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  const manage = isOrgAdmin(req, w.orgId);
  const pub = m365.present(m365.appRow(w.orgId));
  // Members may know whether it is set up (the folder screen needs that); only admins see the ids.
  res.json(manage ? { ...pub, can_manage: true } : { configured: pub.configured, can_manage: false });
});

router.put('/app', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can set up Microsoft 365.' });
  const b = req.body || {};
  const existing = m365.appRow(w.orgId);
  const tenant = b.tenant_id !== undefined ? m365.validateTenant(b.tenant_id) : existing && existing.tenant_id;
  if (!tenant) return res.status(400).json({ error: 'Enter your Directory (tenant) ID — a GUID, or your tenant\'s domain. "common" and "organizations" are not allowed.' });
  const clientId = b.client_id !== undefined ? String(b.client_id || '').trim().toLowerCase() : existing && existing.client_id;
  if (!clientId || !m365.GUID_RE.test(clientId)) return res.status(400).json({ error: 'The Application (client) ID is a GUID, from the app registration\'s Overview page.' });
  // Absent keeps the stored secret; it is never sent back, so a form round trip must not blank it.
  let secretEnc = existing ? existing.client_secret_enc : null;
  if (b.client_secret !== undefined && b.client_secret !== null && b.client_secret !== '') {
    const secret = String(b.client_secret);
    if (secret.length < 8 || secret.length > 512) return res.status(400).json({ error: 'That client secret does not look right. Copy the secret VALUE, not its ID.' });
    secretEnc = require('../lib/secretbox').encrypt(secret);
  }
  if (!secretEnc) return res.status(400).json({ error: 'A client secret is required.' });
  db.prepare(`INSERT INTO org_m365_apps (organization_id, tenant_id, client_id, client_secret_enc, last_test_at, last_test_ok, last_error)
      VALUES (?, ?, ?, ?, NULL, NULL, NULL)
      ON CONFLICT(organization_id) DO UPDATE SET tenant_id = excluded.tenant_id, client_id = excluded.client_id,
        client_secret_enc = excluded.client_secret_enc, last_test_at = NULL, last_test_ok = NULL, last_error = NULL,
        updated_at = MAX(CAST(strftime('%s','now') AS INTEGER), org_m365_apps.updated_at + 1)`)
    .run(w.orgId, tenant, clientId, secretEnc);
  m365.forgetToken(w.orgId);
  audit(req, 'm365_app.save', { organization_id: w.orgId, tenant_id: tenant, client_id: clientId, secret_changed: !existing || secretEnc !== existing.client_secret_enc });
  res.json({ ...m365.present(m365.appRow(w.orgId)), can_manage: true });
});

router.delete('/app', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can remove Microsoft 365.' });
  db.prepare('DELETE FROM org_m365_apps WHERE organization_id = ?').run(w.orgId);
  m365.forgetToken(w.orgId);
  audit(req, 'm365_app.delete', { organization_id: w.orgId });
  res.json({ success: true });
});

router.post('/app/test', async (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can test Microsoft 365.' });
  let ok = false, error = null;
  try { await m365.testApp(w.orgId); ok = true; } catch (e) { error = e && e.status ? e.message : 'The test failed.'; }
  try {
    db.prepare("UPDATE org_m365_apps SET last_test_at = strftime('%s','now'), last_test_ok = ?, last_error = ? WHERE organization_id = ?").run(ok ? 1 : 0, error, w.orgId);
  } catch (_) { /* */ }
  res.json({ ok, error });
});

/* ============================== the organization's Google service account ============================== */

router.get('/google/app', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  const manage = isOrgAdmin(req, w.orgId);
  const pub = gdrive.present(gdrive.appRow(w.orgId));
  res.json(manage ? { ...pub, can_manage: true } : { configured: pub.configured, can_manage: false });
});

router.put('/google/app', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can set up Google Drive.' });
  const b = req.body || {};
  const existing = gdrive.appRow(w.orgId);
  // The key is pasted whole (the JSON file Google downloads). Absent keeps the stored one.
  let email = existing ? existing.client_email : null;
  let keyEnc = existing ? existing.private_key_enc : null;
  if (b.service_account_json !== undefined && b.service_account_json !== null && b.service_account_json !== '') {
    if (String(b.service_account_json).length > 20000) return res.status(400).json({ error: 'That is too long to be a service account key.' });
    const k = gdrive.parseKey(String(b.service_account_json));
    if (k.error) return res.status(400).json({ error: k.error });
    email = k.client_email.slice(0, 320);
    keyEnc = require('../lib/secretbox').encrypt(k.private_key);
  }
  if (!email || !keyEnc) return res.status(400).json({ error: 'Paste the service account\'s JSON key.' });
  db.prepare(`INSERT INTO org_google_drive (organization_id, client_email, private_key_enc, last_test_at, last_test_ok, last_error)
      VALUES (?, ?, ?, NULL, NULL, NULL)
      ON CONFLICT(organization_id) DO UPDATE SET client_email = excluded.client_email, private_key_enc = excluded.private_key_enc,
        last_test_at = NULL, last_test_ok = NULL, last_error = NULL,
        updated_at = MAX(CAST(strftime('%s','now') AS INTEGER), org_google_drive.updated_at + 1)`)
    .run(w.orgId, email, keyEnc);
  gdrive.forgetToken(w.orgId);
  audit(req, 'gdrive_app.save', { organization_id: w.orgId, client_email: email, key_changed: !existing || keyEnc !== existing.private_key_enc });
  res.json({ ...gdrive.present(gdrive.appRow(w.orgId)), can_manage: true });
});

router.delete('/google/app', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can remove Google Drive.' });
  db.prepare('DELETE FROM org_google_drive WHERE organization_id = ?').run(w.orgId);
  gdrive.forgetToken(w.orgId);
  audit(req, 'gdrive_app.delete', { organization_id: w.orgId });
  res.json({ success: true });
});

router.post('/google/app/test', async (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can test Google Drive.' });
  let ok = false, error = null;
  try { await gdrive.testApp(w.orgId); ok = true; } catch (e) { error = e && e.status ? e.message : 'The test failed.'; }
  try {
    db.prepare("UPDATE org_google_drive SET last_test_at = strftime('%s','now'), last_test_ok = ?, last_error = ? WHERE organization_id = ?").run(ok ? 1 : 0, error, w.orgId);
  } catch (_) { /* */ }
  res.json({ ok, error });
});

/* ============================== server folders ============================== */

router.get('/local', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  const available = serverFolder.available();
  // Unset = the feature does not exist: say only that, to everyone.
  if (!available) return res.json({ available: false });
  res.json({ available: true, can_manage: isOrgAdmin(req, w.orgId), settle_sec: require('../config').serverFolderSettleSec });
});

router.get('/local/browse', async (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  if (!serverFolder.available()) return res.status(404).json({ error: 'Server folders are not enabled on this server.' });
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can add a server folder.' });
  try { res.json(await serverFolder.browse(req.query.path)); } catch (e) { fail(res, e); }
});

/* ============================== Immich albums ============================== */

router.post('/immich/albums', async (req, res) => {
  const w = workspaceCtx(req, res, { write: true }); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can add an Immich album.' });
  const b = req.body || {};
  try {
    const out = await immich.listAlbums(b.base_url, b.api_key);
    res.json({ base_url: out.base, albums: out.albums });
  } catch (e) { fail(res, e); }
});

/* ============================== folder syncs ============================== */

function loadFolder(req, res) {
  const row = db.prepare('SELECT * FROM cloud_folders WHERE id = ? AND workspace_id = ?').get(req.params.id, req.workspaceId);
  if (!row) { res.status(404).json({ error: 'Folder not found' }); return null; }
  return row;
}

router.get('/folders', (req, res) => {
  const w = workspaceCtx(req, res); if (!w) return;
  res.json(db.prepare('SELECT * FROM cloud_folders WHERE workspace_id = ? ORDER BY name').all(req.workspaceId).map(folders.present));
});

router.post('/folders', async (req, res) => {
  const w = workspaceCtx(req, res, { write: true }); if (!w) return;
  if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can add a cloud folder.' });
  const provider = (req.body || {}).provider === undefined ? 'm365' : String((req.body || {}).provider);
  const offered = folders.offeredProviders();
  if (!offered.includes(provider)) return res.status(400).json({ error: `provider must be ${offered.map((p) => `"${p}"`).join(' or ')}.` });
  const { fields, error, field } = folders.normaliseInput(req.body);
  if (error) return res.status(400).json(require('../lib/api-errors').errorBody(error, field));
  let row;
  try {
    row = await folders.createFolder({ workspaceId: req.workspaceId, organizationId: w.orgId, userId: req.user.id, shareUrl: (req.body || {}).share_url, fields, provider, apiKey: (req.body || {}).api_key });
  } catch (e) { return fail(res, e); }
  audit(req, 'cloud_folder.create', { folder_id: row.id, name: row.name, provider });
  // The first sync runs now, in the background; the list shows its outcome.
  folders.syncFolder(row.id, { trigger: 'created' }).catch(() => { /* recorded on the row */ });
  res.status(201).json(folders.present(row));
});

router.put('/folders/:id', async (req, res) => {
  const w = workspaceCtx(req, res, { write: true }); if (!w) return;
  const row = loadFolder(req, res); if (!row) return;
  const { fields, error, field } = folders.normaliseInput(req.body, row);
  if (error) return res.status(400).json(require('../lib/api-errors').errorBody(error, field));
  const b = req.body || {};
  // A new API key (Immich): org owners/admins only, like adding, and only once Immich accepts it for
  // this album. Absent or empty keeps the stored one (it is never sent back, so a form must not blank it).
  let keyEnc = null;
  if (b.api_key !== undefined && b.api_key !== null && b.api_key !== '') {
    const provider = folders.PROVIDERS[row.provider];
    if (!provider || !provider.NEEDS_API_KEY) return res.status(400).json({ error: 'This folder does not use an API key.' });
    if (!isOrgAdmin(req, w.orgId)) return res.status(403).json({ error: 'Only an organization owner or admin can change the API key.' });
    try {
      const key = provider.validateApiKey(b.api_key);
      const target = await provider.resolveFolder(w.orgId, row.share_url, { apiKey: key });
      if (target.driveId !== row.drive_id || target.itemId !== row.item_id) return res.status(409).json({ error: 'That is a different album.' });
      keyEnc = require('../lib/secretbox').encrypt(key);
    } catch (e) { return fail(res, e); }
  }
  const cols = Object.keys(fields).filter((k) => fields[k] !== null && fields[k] !== undefined);
  db.transaction(() => {
    if (cols.length) db.prepare(`UPDATE cloud_folders SET ${cols.map((c) => `${c} = @${c}`).join(', ')}, updated_at = strftime('%s','now') WHERE id = @id`).run({ ...fields, id: row.id });
    if (keyEnc) db.prepare("UPDATE cloud_folders SET api_key_enc = ?, updated_at = strftime('%s','now') WHERE id = ?").run(keyEnc, row.id);
  })();
  // Checking a new key waits on Immich: the folder may have been removed meanwhile.
  const after = db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(row.id);
  if (!after) return res.status(404).json({ error: 'Folder not found' });
  audit(req, 'cloud_folder.update', { folder_id: row.id, fields: cols, ...(keyEnc ? { api_key_changed: true } : {}) });
  res.json(folders.present(after));
});

router.delete('/folders/:id', (req, res) => {
  const w = workspaceCtx(req, res, { write: true }); if (!w) return;
  const row = loadFolder(req, res); if (!row) return;
  // Stop syncing. The files already in the library and the playlist stay: they may be on screens.
  db.transaction(() => {
    db.prepare('DELETE FROM cloud_folder_items WHERE folder_id = ?').run(row.id);
    db.prepare('DELETE FROM cloud_folder_removed WHERE folder_id = ?').run(row.id);
    // The subfolder playlists themselves stay, like the folder's own playlist.
    db.prepare('DELETE FROM cloud_folder_playlists WHERE folder_id = ?').run(row.id);
    db.prepare('DELETE FROM cloud_folders WHERE id = ?').run(row.id);
  })();
  audit(req, 'cloud_folder.delete', { folder_id: row.id, name: row.name });
  res.json({ success: true });
});

router.post('/folders/:id/sync', async (req, res) => {
  const w = workspaceCtx(req, res, { write: true }); if (!w) return;
  const row = loadFolder(req, res); if (!row) return;
  try {
    const out = await folders.syncFolder(row.id, { trigger: 'manual' });
    res.json({ ...out, folder: folders.present(db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(row.id)) });
  } catch (e) { fail(res, e); }
});

module.exports = router;
