'use strict';

/*
 * Sample dashboard-page plugin (#945). The page is declared in plugin.json ("dashboard.pages") and
 * served from public/; there is nothing to register at runtime, so activate() does nothing.
 *
 * A real page that reads or writes data would also declare the "routes" capability and register an
 * Express router here. That router is mounted at /api/plugins/hello-page behind requireAuth +
 * resolveTenancy, and it must check roles itself: the sidebar hiding a page is not a security check.
 */

module.exports = {
  activate() {},
};
