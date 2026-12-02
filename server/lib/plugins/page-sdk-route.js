'use strict';

const path = require('path');

/*
 * GET /plugins/_sdk.js: the optional browser helper for plugin dashboard pages (#945). Mounted by
 * load.js boot() only when PLUGINS_ENABLED is set (P1), so an install with plugins off has no such
 * path. The file is browser code and lives under browser/ so nothing on the server requires it.
 */
const SDK_FILE = path.join(__dirname, 'browser', 'page-sdk.js');

module.exports = function pageSdk(_req, res) {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type('application/javascript');
  return res.sendFile(SDK_FILE);
};
