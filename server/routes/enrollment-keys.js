'use strict';

/*
 * #1194: manage zero-touch enrollment keys (lib/enrollment-keys.js, docs/zero-touch-enrollment.md).
 *
 * Mounted as a PUBLIC router (config/api-surface.js): bearerAuth + resolveTenancy + tokenScopeGate,
 * so a dashboard session and an API token both reach it. Every method needs scope `full` (a key adds
 * screens, the same power as POST /api/provision/pair) AND a workspace admin (or an org owner/admin
 * acting in the workspace): a key admits screens without anyone approving each one, which is more
 * than an editor's "pair the screen in front of me".
 *
 * The key itself is in the POST answer and nowhere else, ever. The list carries its prefix.
 */

const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const crypto = require('crypto');
const { db } = require('../db/database');
const keys = require('../lib/enrollment-keys');
const { canAdmin } = require('../lib/permissions');
const { resourceAccess } = require('../lib/tenancy');
const { requireScope } = require('../middleware/apiToken');
const { logActivity, getClientIp } = require('../services/activity');

router.use(requireScope('full'));
router.use((req, res, next) => {
  if (!req.workspaceId) return res.status(403).json({ error: 'No active workspace' });
  if (!canAdmin(req)) return res.status(403).json({ error: 'Workspace admin required' });
  next();
});

function audit(req, action, details, workspaceId = req.workspaceId) {
  try {
    const via = req.viaToken && req.apiToken ? { via_token: `${req.apiToken.prefix}… (${req.apiToken.name})` } : {};
    logActivity(req.user.id, action, JSON.stringify({ ...details, ...via }), null, getClientIp(req), workspaceId);
  } catch (e) { console.warn(`[enroll] audit ${action} failed: ${e && e.message}`); }
}

// List the workspace's keys, newest first. Never the key or its hash.
router.get('/', (req, res) => {
  const now = keys.nowSec();
  const rows = db.prepare('SELECT * FROM enrollment_keys WHERE workspace_id = ? ORDER BY created_at DESC, id').all(req.workspaceId);
  res.json(rows.map((r) => keys.publicRow(db, r, now)));
});

// Create a key in the active workspace. The full key is returned ONCE.
router.post('/', (req, res) => {
  const v = keys.validateCreate(db, req.workspaceId, req.body);
  if (v.error) return res.status(v.status).json({ error: v.error, ...(v.code ? { code: v.code } : {}) });
  const live = db.prepare('SELECT COUNT(*) AS n FROM enrollment_keys WHERE workspace_id = ? AND revoked_at IS NULL').get(req.workspaceId).n;
  if (live >= keys.MAX_KEYS_PER_WORKSPACE) {
    return res.status(429).json({ error: `This workspace already has ${keys.MAX_KEYS_PER_WORKSPACE} enrollment keys. Revoke some first.` });
  }
  const { name, namePrefix, maxUses, expiresAt, groupId, playlistId } = v.value;
  const key = keys.generateKey();
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO enrollment_keys (id, key_hash, prefix, name, workspace_id, created_by, default_group_id, default_playlist_id,
                name_prefix, max_uses, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`)
    .run(id, keys.hashKey(key), keys.displayPrefix(key), name, req.workspaceId, req.user.id, groupId, playlistId,
      namePrefix, maxUses, expiresAt);
  audit(req, 'enrollment_key_created', {
    name, prefix: keys.displayPrefix(key), max_uses: maxUses, expires_at: expiresAt,
    default_group_id: groupId, default_playlist_id: playlistId,
  });
  const row = db.prepare('SELECT * FROM enrollment_keys WHERE id = ?').get(id);
  // `key` is returned only here, never again.
  res.status(201).json({ ...keys.publicRow(db, row), key });
});

// Revoke (soft delete: the row stays for the audit trail and the list). Takes effect on the next enrollment.
router.delete('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM enrollment_keys WHERE id = ?').get(String(req.params.id));
  const ws = row && db.prepare('SELECT * FROM workspaces WHERE id = ?').get(row.workspace_id);
  // Another workspace's key answers exactly like a key that does not exist.
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return res.status(404).json({ error: 'Enrollment key not found' });
  if (!(req.isPlatformAdmin || ctx.actingAs || ctx.workspaceRole === 'workspace_admin')) {
    return res.status(403).json({ error: 'Workspace admin required' });
  }
  if (!row.revoked_at) {
    db.prepare("UPDATE enrollment_keys SET revoked_at = strftime('%s','now'), revoked_by = ? WHERE id = ? AND revoked_at IS NULL")
      .run(req.user.id, row.id);
    audit(req, 'enrollment_key_revoked', { name: row.name, prefix: row.prefix, use_count: row.use_count }, row.workspace_id);
  }
  res.json({ success: true });
});

module.exports = router;
