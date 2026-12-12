'use strict';

/*
 * GET /api/plugin-pages: the plugin dashboard pages (#945) this caller may see in the active
 * workspace, for the sidebar's "Plugins" group and the #/plugins/<id>/<page> route.
 *
 * JWT-only with tenancy (config/api-surface.js). 404 when PLUGINS_ENABLED is unset (P1), without
 * touching the registry. Read-only: no mutating handler here.
 *
 * Role filtering happens HERE, server-side, not only in the dashboard. It is still a convenience, not
 * the security check (P6): the page itself is a static file under /plugins/<id>/, and the plugin's
 * own router behind /api/plugins/<id> has to enforce auth and roles on the data.
 */

const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const config = require('../config');
const registry = require('../lib/plugins/registry');
const { visiblePages, effectiveRole } = require('../lib/plugins/dashboard-pages');
const { canRead, canWrite, canAdmin } = require('../lib/permissions');

router.get('/', (req, res) => {
  if (!config.pluginsEnabled) return res.status(404).json({ error: 'Not found' });
  const access = {
    canRead: canRead(req),
    canWrite: canWrite(req),
    canAdmin: canAdmin(req),
    isPlatformAdmin: !!req.isPlatformAdmin,
  };
  const groups = require('../lib/page-access').accessForReq(require('../db/database').db, req);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    role: effectiveRole(access),
    // Member groups (lib/page-access.js) can hide a plugin page, a whole plugin, or every plugin
    // page they do not name, including pages of plugins installed later.
    pages: visiblePages(registry.listPlugins(), access).filter((p) => !groups.pluginHidden(p.plugin_id, p.id)),
  });
});

module.exports = router;
