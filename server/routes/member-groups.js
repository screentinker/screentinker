'use strict';

/*
 * Member groups that hide dashboard pages or make them view only (lib/page-access.js, docs/member-groups.md).
 *
 * Mounted JWT-only with resolveTenancy (config/api-surface.js): every handler acts on the caller's
 * ACTIVE workspace and never takes a workspace id from the request. Workspace admins only: a group's
 * membership says who is limited, which is not for every member to read.
 *
 *   GET    /       { groups, members, core_pages, plugin_pages, locked_for_admins, scope_options }
 *   POST   /       { name, description?, everyone?, hidden_pages?, readonly_pages?, plugin_pages_default?, plugin_pages_shown?, member_ids?, scope? }
 *
 * #1192 scope: { mode: 'all' | 'limited', content_folders: [ids], playlists: [ids], slide_decks: [ids],
 * screens: [ids] } limits the group's members to those folders (and below), playlists, slide decks and screens (lib/resource-scope.js). Ids must be of this
 * workspace. Workspace admins in a limited group are not limited (the response says who is not).
 *   PUT    /:id    the same fields, each optional
 *   DELETE /:id
 *
 * A group of another workspace answers 404, like one that does not exist. member_ids must be
 * members of this workspace (a user id from elsewhere is a 400 that does not say whether it exists).
 */

const crypto = require('crypto');
const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { db } = require('../db/database');
const pa = require('../lib/page-access');
const { canAdmin } = require('../lib/permissions');
const { asText, errorBody } = require('../lib/api-errors');
const { logActivity, getClientIp } = require('../services/activity');
const rscope = require('../lib/resource-scope');

const MAX_GROUPS = 100;

function gate(req, res) {
  if (!req.workspaceId) { res.status(403).json({ error: 'No workspace context' }); return false; }
  if (!canAdmin(req)) { res.status(403).json({ error: 'Workspace admin required' }); return false; }
  return true;
}

function workspaceMembers(workspaceId) {
  return db.prepare(`
    SELECT u.id, u.name, u.email, wm.role FROM workspace_members wm JOIN users u ON u.id = wm.user_id
    WHERE wm.workspace_id = ? ORDER BY COALESCE(NULLIF(u.name, ''), u.email)`).all(workspaceId);
}

function membersOf(groupId) {
  return db.prepare('SELECT user_id FROM member_group_members WHERE group_id = ? ORDER BY added_at, user_id')
    .all(groupId).map((r) => r.user_id);
}

/* Every plugin page the registry knows now, loaded or not, so an admin can choose among them. */
function knownPluginPages() {
  let plugins = [];
  try { plugins = require('../lib/plugins/registry').listPlugins() || []; } catch { plugins = []; }
  const out = [];
  for (const p of plugins) {
    for (const page of p.dashboardPages || []) {
      out.push({
        id: pa.pluginKey(p.id, page.id), plugin_id: p.id, plugin_name: p.name || p.id, page_id: page.id, title: page.title,
        active: !!(p.enabled && p.loaded && !p.error),
      });
    }
  }
  return out;
}

function loadGroup(req, res) {
  const g = db.prepare('SELECT * FROM member_groups WHERE id = ?').get(req.params.id);
  if (!g || g.workspace_id !== req.workspaceId) { res.status(404).json({ error: 'Group not found' }); return null; }
  return g;
}

/* Validates the body; returns { fields, memberIds } or sends a 400 and returns null. */
function readBody(req, res, { creating }) {
  const b = req.body || {};
  const fields = {};
  if (b.name !== undefined || creating) {
    // QA pass 7 verify7-5: an object or list is "name must be text", not "name is required", and
    // both answers name the field (asText: a string, or a number taken as its digits).
    if (b.name !== undefined && b.name !== null && asText(b.name) === null) { res.status(400).json(errorBody('name must be text', 'name')); return null; }
    const name = b.name == null ? '' : asText(b.name).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (!name || name.length > pa.NAME_MAX) { res.status(400).json(errorBody(`name is required (at most ${pa.NAME_MAX} characters)`, 'name')); return null; }
    fields.name = name;
  }
  if (b.description !== undefined) {
    if (b.description !== null && typeof b.description !== 'string') { res.status(400).json({ error: 'description must be text', field: 'description' }); return null; }
    fields.description = (b.description || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, pa.DESC_MAX) || null;
  }
  if (b.everyone !== undefined) {
    if (typeof b.everyone !== 'boolean') { res.status(400).json({ error: 'everyone must be true or false' }); return null; }
    fields.everyone = b.everyone ? 1 : 0;
  }
  const pages = pa.cleanPages(b);
  if (pages.error) { res.status(400).json({ error: pages.error }); return null; }
  if (pages.value.hidden_pages) fields.hidden_pages = JSON.stringify(pages.value.hidden_pages);
  if (pages.value.plugin_pages_shown) fields.plugin_pages_shown = JSON.stringify(pages.value.plugin_pages_shown);
  if (pages.value.readonly_pages) fields.readonly_pages = JSON.stringify(pages.value.readonly_pages);
  if (pages.value.plugin_pages_default) fields.plugin_pages_default = pages.value.plugin_pages_default;
  const scope = rscope.cleanScope(db, req.workspaceId, b.scope);
  if (scope.error) { res.status(400).json({ error: scope.error, field: 'scope' }); return null; }

  let memberIds;
  if (b.member_ids !== undefined) {
    if (!Array.isArray(b.member_ids) || b.member_ids.some((x) => typeof x !== 'string')) {
      res.status(400).json({ error: 'member_ids must be a list of user ids' }); return null;
    }
    memberIds = [...new Set(b.member_ids)];
    const inWs = new Set(workspaceMembers(req.workspaceId).map((m) => m.id));
    if (memberIds.some((id) => !inWs.has(id))) { res.status(400).json({ error: 'member_ids must be members of this workspace' }); return null; }
  }
  return { fields, memberIds, scope: scope.value };
}

function setMembers(groupId, memberIds, byUser) {
  db.prepare('DELETE FROM member_group_members WHERE group_id = ?').run(groupId);
  const ins = db.prepare('INSERT INTO member_group_members (group_id, user_id, added_by) VALUES (?, ?, ?)');
  for (const id of memberIds) ins.run(groupId, id, byUser);
}

function summary(g) {
  const hidden = pa.parseList(g.hidden_pages);
  const readonly = pa.parseCoreList(g.readonly_pages).filter((p) => !hidden.includes(p));
  const sc = rscope.groupScopeView(db, g);
  return `${g.name}: ${g.everyone ? 'everyone' : `${membersOf(g.id).length} members`}, hides ${hidden.length ? hidden.join(', ') : 'nothing'}`
    + `${g.plugin_pages_default === 'hide' ? ', and plugin pages not listed' : ''}`
    + `${readonly.length ? `; view only: ${readonly.join(', ')}` : ''}`
    + `${sc.mode === 'limited' ? `; limited to ${scopeText(sc)}` : ''}`;
}

/* "folders Lobby, Signs; playlists Lobby", or "nothing" for a limited group with no grants. */
function scopeText(sc) {
  const parts = [];
  if (sc.content_folders.length) parts.push(`folders ${sc.content_folders.map((f) => f.name).join(', ')}`);
  if (sc.playlists.length) parts.push(`playlists ${sc.playlists.map((p) => p.name).join(', ')}`);
  if (sc.slide_decks.length) parts.push(`slide decks ${sc.slide_decks.map((d) => d.name).join(', ')}`);
  if (sc.screens.length) parts.push(`screens ${sc.screens.map((d) => d.name).join(', ')}`);
  return parts.length ? parts.join('; ') : 'nothing';
}

/* The group as the API shows it: page settings, its scope, and the members its scope does not limit (admins). */
function view(g) {
  const members = membersOf(g.id);
  const out = { ...pa.groupView(g, members), scope: rscope.groupScopeView(db, g) };
  if (out.scope.mode === 'limited') {
    const ids = g.everyone ? workspaceMembers(g.workspace_id).map((m) => m.id) : members;
    const ws = db.prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(g.workspace_id);
    out.scope.not_limited = ids.filter((id) => {
      const m = db.prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(g.workspace_id, id);
      const o = ws && db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(ws.organization_id, id);
      return (m && m.role === 'workspace_admin') || (o && (o.role === 'org_owner' || o.role === 'org_admin'));
    });
  }
  return out;
}

/* After any change to a group: who is limited may have changed, so open dashboards re-read it. */
function scopesChanged(workspaceId) {
  try { require('../ws/dashboardSocket').applyScopes(workspaceId); } catch (_) { /* best-effort */ }
}

router.get('/', (req, res) => {
  if (!gate(req, res)) return;
  const rows = db.prepare('SELECT * FROM member_groups WHERE workspace_id = ? ORDER BY created_at, id').all(req.workspaceId);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    groups: rows.map(view),
    members: workspaceMembers(req.workspaceId),
    core_pages: Object.keys(pa.CORE_PAGES).map((id) => ({ id, api_gated: pa.CORE_PAGES[id].api.length > 0, write_gated: pa.CORE_PAGES[id].write.length > 0 || Object.values(pa.WRITE_BY_SEGMENT).some((m) => Object.values(m).includes(id)) })),
    plugin_pages: knownPluginPages(),
    locked_for_admins: pa.LOCKED_FOR_ADMINS,
    // #1192: what a group's scope can name, for the editor's pickers.
    scope_options: {
      content_folders: db.prepare('SELECT id, name, parent_id FROM content_folders WHERE workspace_id = ? ORDER BY name COLLATE NOCASE').all(req.workspaceId),
      playlists: db.prepare('SELECT id, name FROM playlists WHERE workspace_id = ? ORDER BY name COLLATE NOCASE').all(req.workspaceId),
      slide_decks: db.prepare('SELECT id, name FROM slide_decks WHERE workspace_id = ? ORDER BY name COLLATE NOCASE').all(req.workspaceId),
      screens: db.prepare('SELECT id, name FROM devices WHERE workspace_id = ? ORDER BY name COLLATE NOCASE').all(req.workspaceId),
      scope_pages: rscope.SCOPE_PAGES,
    },
  });
});

router.post('/', (req, res) => {
  if (!gate(req, res)) return;
  const n = db.prepare('SELECT COUNT(*) AS n FROM member_groups WHERE workspace_id = ?').get(req.workspaceId).n;
  if (n >= MAX_GROUPS) return res.status(409).json({ error: `A workspace can have at most ${MAX_GROUPS} member groups.` });
  const body = readBody(req, res, { creating: true });
  if (!body) return;
  const id = crypto.randomUUID();
  const f = body.fields;
  db.transaction(() => {
    db.prepare(`INSERT INTO member_groups (id, workspace_id, name, description, everyone, hidden_pages, plugin_pages_default, plugin_pages_shown, readonly_pages, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, req.workspaceId, f.name, f.description || null, f.everyone || 0,
      f.hidden_pages || '[]', f.plugin_pages_default || 'show', f.plugin_pages_shown || '[]', f.readonly_pages || '[]', req.user.id);
    if (body.memberIds) setMembers(id, body.memberIds, req.user.id);
    if (body.scope) rscope.setScope(db, id, body.scope, req.user.id);
  })();
  const g = db.prepare('SELECT * FROM member_groups WHERE id = ?').get(id);
  try { logActivity(req.user.id, 'member_group_created', summary(g), null, getClientIp(req), req.workspaceId); } catch (_) { /* never fail over the log line */ }
  if (body.scope && body.scope.mode === 'limited') {
    try { logActivity(req.user.id, 'member_group_scope_changed', `${g.name}: limited to ${scopeText(rscope.groupScopeView(db, g))}`, null, getClientIp(req), req.workspaceId); } catch (_) { /* never fail over the log line */ }
  }
  scopesChanged(req.workspaceId);
  res.status(201).json(view(g));
});

router.put('/:id', (req, res) => {
  if (!gate(req, res)) return;
  const g = loadGroup(req, res);
  if (!g) return;
  const body = readBody(req, res, { creating: false });
  if (!body) return;
  const keys = Object.keys(body.fields);
  const scopeBefore = body.scope ? rscope.groupScopeView(db, g) : null;
  db.transaction(() => {
    if (keys.length) {
      // security-ok(sql-dynamic): column names come from readBody's fixed set, values are bound
      db.prepare(`UPDATE member_groups SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = strftime('%s','now') WHERE id = ?`)
        .run(...keys.map((k) => body.fields[k]), g.id);
    }
    if (body.memberIds) setMembers(g.id, body.memberIds, req.user.id);
    if (body.scope) rscope.setScope(db, g.id, body.scope, req.user.id);
  })();
  const fresh = db.prepare('SELECT * FROM member_groups WHERE id = ?').get(g.id);
  try { logActivity(req.user.id, 'member_group_updated', summary(fresh), null, getClientIp(req), req.workspaceId); } catch (_) { /* never fail over the log line */ }
  if (scopeBefore) {
    const after = rscope.groupScopeView(db, fresh);
    const text = (sc) => (sc.mode === 'limited' ? `limited to ${scopeText(sc)}` : 'the whole workspace');
    if (text(scopeBefore) !== text(after)) {
      try { logActivity(req.user.id, 'member_group_scope_changed', `${fresh.name}: ${text(scopeBefore)} -> ${text(after)}`, null, getClientIp(req), req.workspaceId); } catch (_) { /* never fail over the log line */ }
    }
  }
  scopesChanged(req.workspaceId);
  res.json(view(fresh));
});

router.delete('/:id', (req, res) => {
  if (!gate(req, res)) return;
  const g = loadGroup(req, res);
  if (!g) return;
  db.transaction(() => {
    try { db.prepare('DELETE FROM member_group_scopes WHERE group_id = ?').run(g.id); } catch (_) { /* table absent in a bare fixture */ }
    db.prepare('DELETE FROM member_groups WHERE id = ?').run(g.id);
  })();
  try { logActivity(req.user.id, 'member_group_deleted', `Deleted member group ${g.name}`, null, getClientIp(req), req.workspaceId); } catch (_) { /* never fail over the log line */ }
  scopesChanged(req.workspaceId);
  res.json({ ok: true });
});

module.exports = router;
