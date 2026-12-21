const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));

// A folder rule includes subfolders, so moving or deleting a folder can change what a smart
// playlist selects (lib/smart-playlist.js debounces and republishes only real changes).
router.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.on('finish', () => { if (res.statusCode < 400) require('../lib/smart-playlist').notifyContentChanged(req.workspaceId); });
  }
  next();
});
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db/database');
const { PLATFORM_ROLES } = require('../middleware/auth');
// Phase 2.2c: workspace-aware access. Mirrors devices.js / content.js.
const { resourceAccess, denyReadOnly } = require('../lib/tenancy');
const { asText } = require('../lib/api-errors');
// #1192 scoped roles: a person limited to some folders sees and changes only those and the folders
// below them. The folders granted to them (the anchors) are the admin's: they cannot rename, move or
// delete those, and they cannot create or move a folder at the root.
const rscope = require('../lib/resource-scope');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Per-workspace folder cap. The route has no rate limit (multer doesn't go
// through the global API limiter chain), so without a count cap a workspace
// could insert millions of rows. 100 is generous for a real org hierarchy.
const MAX_FOLDERS_PER_WORKSPACE = 100;

// Resolve a folder and the caller's access to its workspace. Returns:
//   { row, ctx }              - access granted; ctx.workspaceRole / ctx.actingAs available
//   { row: { id: null } }     - root (no folder id supplied) - always accessible
//   null                      - folder not found or no access
//
// Platform-template folders (workspace_id IS NULL) are readable by anyone.
// Writable only by platform_admin (same shape as content.js).
function accessibleFolder(req, folderId, requireWrite = false) {
  if (!folderId) return { row: { id: null }, ctx: null };
  if (!UUID_RE.test(folderId)) return null;
  const row = db.prepare('SELECT * FROM content_folders WHERE id = ?').get(folderId);
  if (!row) return null;

  // Platform-template path
  if (!row.workspace_id) {
    if (requireWrite && !PLATFORM_ROLES.includes(req.user.role)) return null;
    return { row, ctx: null };
  }

  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(row.workspace_id);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return null;
  // #1192: a folder outside the person's scope reads exactly like one that does not exist.
  const scope = rscope.scopeFor(db, req, row.workspace_id);
  if (scope && !scope.folders.has(row.id)) return null;
  if (requireWrite && !ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') return null;
  return { row, ctx, scope };
}

// List folders accessible to the caller in their current workspace.
// Includes platform-template folders (workspace_id IS NULL) for everyone.
router.get('/', (req, res) => {
  if (!req.workspaceId) return res.json([]);
  const scope = rscope.scopeFor(db, req, req.workspaceId);
  const inScope = rscope.folderSql(scope, 'f');
  // security-ok(sql-dynamic): the only addition is lib/resource-scope's fixed fragment, its value bound.
  const rows = db.prepare(
    'SELECT f.* FROM content_folders f WHERE (f.workspace_id = ? OR f.workspace_id IS NULL)' + inScope.sql + ' ORDER BY f.name COLLATE NOCASE'
  ).all(req.workspaceId, ...inScope.params);
  // A scoped person's granted folders are the roots of their tree: the parent above is not theirs.
  if (scope) for (const r of rows) if (scope.anchors.has(r.id)) { r.parent_id = null; r.scope_root = true; }
  res.json(rows);
});

// Create a folder in the caller's current workspace.
router.post('/', (req, res) => {
  if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before creating folders.' });
  // ⚠️ A read-only member cannot create (audit F24). Update/delete were already gated by the
  // resource-scoped write check, but a create has no resource to load, so nothing stopped a viewer
  // adding rows here — and burning the per-workspace folder cap that then 429s editors.
  if (denyReadOnly(req, res)) return;
  const nameIn = req.body.name === undefined || req.body.name === null ? '' : asText(req.body.name);
  if (nameIn === null) return res.status(400).json({ error: 'name must be text', field: 'name' });
  const name = nameIn.trim();
  if (!name) return res.status(400).json({ error: 'name is required' });
  if (name.length > 100) return res.status(400).json({ error: 'name too long' });

  // Per-workspace cap. Platform_admin exempt (cross-workspace admin tooling).
  if (!PLATFORM_ROLES.includes(req.user.role)) {
    const { count } = db.prepare('SELECT COUNT(*) AS count FROM content_folders WHERE workspace_id = ?').get(req.workspaceId);
    if (count >= MAX_FOLDERS_PER_WORKSPACE) {
      return res.status(429).json({
        error: `Folder limit reached (${MAX_FOLDERS_PER_WORKSPACE}). Delete unused folders before creating more.`
      });
    }
  }

  const parentId = req.body.parent_id || null;
  // #1192: a scoped person makes folders inside their own, never at the root.
  if (!parentId && rscope.isScoped(db, req, req.workspaceId)) return res.status(403).json(rscope.folderRequiredBody());
  if (parentId) {
    const parent = accessibleFolder(req, parentId, true);
    if (!parent || parent.row.id === null) return res.status(400).json({ error: 'Invalid parent_id' });
    // Parent must be in the same workspace as the new folder.
    if (parent.row.workspace_id !== req.workspaceId) {
      return res.status(400).json({ error: 'Parent folder is in a different workspace' });
    }
  }

  const id = uuidv4();
  db.prepare(
    'INSERT INTO content_folders (id, user_id, workspace_id, parent_id, name) VALUES (?, ?, ?, ?, ?)'
  ).run(id, req.user.id, req.workspaceId, parentId, name);

  res.status(201).json(db.prepare('SELECT * FROM content_folders WHERE id = ?').get(id));
});

// Rename / move a folder.
router.put('/:id', (req, res) => {
  const access = accessibleFolder(req, req.params.id, true);
  if (!access || access.row.id === null) return res.status(404).json({ error: 'Folder not found' });
  const folder = access.row;
  // #1192: a granted folder is the admin's anchor; renaming or moving it is theirs to do.
  if (access.scope && access.scope.anchors.has(folder.id)) return res.status(403).json(rscope.refusedBody());

  const updates = [];
  const values = [];

  if (req.body.name !== undefined) {
    const nameIn = asText(req.body.name);
    if (nameIn === null && req.body.name !== null) return res.status(400).json({ error: 'name must be text', field: 'name' });
    const name = (nameIn || '').trim();
    if (!name) return res.status(400).json({ error: 'name cannot be empty' });
    if (name.length > 100) return res.status(400).json({ error: 'name too long' });
    updates.push('name = ?');
    values.push(name);
  }

  if (req.body.parent_id !== undefined) {
    const newParent = req.body.parent_id || null;
    if (newParent === folder.id) return res.status(400).json({ error: 'Folder cannot be its own parent' });
    if (!newParent && access.scope) return res.status(403).json(rscope.folderRequiredBody());
    if (newParent) {
      const parent = accessibleFolder(req, newParent, true);
      if (!parent || parent.row.id === null) return res.status(400).json({ error: 'Invalid parent_id' });
      // New parent must be in the same workspace as this folder.
      if (parent.row.workspace_id !== folder.workspace_id) {
        return res.status(400).json({ error: 'Cannot move folder to a parent in another workspace' });
      }
      // Reject cycles: walk up from the new parent and ensure we never hit this folder.
      let cursor = parent.row;
      const seen = new Set([folder.id]);
      while (cursor && cursor.parent_id) {
        if (seen.has(cursor.parent_id)) {
          return res.status(400).json({ error: 'Move would create a cycle' });
        }
        seen.add(cursor.parent_id);
        cursor = db.prepare('SELECT * FROM content_folders WHERE id = ?').get(cursor.parent_id);
      }
    }
    updates.push('parent_id = ?');
    values.push(newParent);
    /*
     * #1192: folder rules of smart playlists match subtrees, so moving a folder can put every item
     * below it into a smart playlist the person cannot reach, or take it out of one. Checked over
     * every content row of the moved subtree, with the tree as it would be after the move.
     */
    if (access.scope) {
      const rows = db.prepare(`WITH RECURSIVE sub(id) AS (
          SELECT id FROM content_folders WHERE id = ?
          UNION SELECT cf.id FROM content_folders cf JOIN sub ON cf.parent_id = sub.id
        ) SELECT * FROM content WHERE folder_id IN (SELECT id FROM sub)`).all(folder.id);
      if (require('../lib/smart-playlist').ungrantedSmartChange(db, access.scope, rows.map((c) => ({ before: c, after: c })), { reparent: { id: folder.id, parent_id: newParent } })) {
        return res.status(403).json(rscope.smartPlaylistBody());
      }
    }
  }

  if (updates.length === 0) return res.json(folder);

  values.push(folder.id);
  db.prepare(`UPDATE content_folders SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  res.json(db.prepare('SELECT * FROM content_folders WHERE id = ?').get(folder.id));
});

// Delete a folder. Content inside it falls back to root via ON DELETE SET NULL.
// Subfolders cascade-delete; if the user wants to keep them they should move them first.
router.delete('/:id', (req, res) => {
  const access = accessibleFolder(req, req.params.id, true);
  if (!access || access.row.id === null) return res.status(404).json({ error: 'Folder not found' });
  if (access.scope && access.scope.anchors.has(access.row.id)) return res.status(403).json(rscope.refusedBody());
  /*
   * #1192: deleting a folder deletes its subfolders (foreign key cascade) and moves their content to
   * the root, which is outside every scope. For a scoped person that is a move they may not make, and
   * the subtree may hold the folder another group is limited to. So they delete only an empty subtree
   * (no content, trashed included) that no group is granted.
   */
  if (access.scope) {
    const subtree = db.prepare(`WITH RECURSIVE sub(id) AS (
        SELECT id FROM content_folders WHERE id = ?
        UNION SELECT cf.id FROM content_folders cf JOIN sub ON cf.parent_id = sub.id
      ) SELECT id FROM sub`).all(access.row.id).map((r) => r.id);
    const ids = JSON.stringify(subtree);
    let granted = null;
    try {
      granted = db.prepare(`SELECT 1 FROM member_group_scopes WHERE kind = 'content_folder' AND resource_id IN (SELECT value FROM json_each(?)) LIMIT 1`).get(ids);
    } catch (_) { granted = true; }   // fail closed
    if (granted) return res.status(403).json(rscope.refusedBody());
    if (db.prepare('SELECT 1 FROM content WHERE folder_id IN (SELECT value FROM json_each(?)) LIMIT 1').get(ids)) {
      return res.status(409).json({ error: 'This folder is not empty. Move or delete what is in it (and in its subfolders) first.', code: 'scope_folder_not_empty' });
    }
  }

  db.prepare('DELETE FROM content_folders WHERE id = ?').run(access.row.id);
  res.json({ success: true });
});

module.exports = router;
