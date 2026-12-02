'use strict';

/*
 * Dashboard pages a plugin declares in plugin.json (#945):
 *
 *   "dashboard": { "pages": [ { "id", "title", "icon", "entry", "minRole", "platformAdminOnly" } ] }
 *
 * Declared, never registered at runtime: activate() cannot add a page. The dashboard shows each page
 * under a "Plugins" sidebar group and renders it in a same-origin <iframe> at
 * /plugins/<pluginId>/<entry without "public/">. See docs/plugins.md "Dashboard pages".
 *
 * Validation is strict and PER PAGE (P3): a bad page is dropped with a warning and the plugin, and
 * its other pages, still load. A bad `dashboard` block as a whole only drops the pages.
 *
 * Visibility here is a convenience, not the security check (P6). The plugin's own router still has
 * to enforce auth and roles; this only decides which links a person is shown.
 *
 * Pure: no db, no fs, no require of the auth stack, so plugins-invariants can load it without the
 * native sqlite addon.
 */

const PAGE_ID_RE = /^[a-z][a-z0-9-]{0,63}$/;
// The workspace bands a page can ask for (lib/permissions.js canRead / canWrite / canAdmin).
const PAGE_ROLES = Object.freeze(['viewer', 'editor', 'admin']);
const ROLE_RANK = Object.freeze({ viewer: 1, editor: 2, admin: 3 });
/*
 * The icon is a NAME from this fixed set, drawn by the dashboard from its own path data
 * (frontend/js/components/plugin-nav.js). Never markup from the manifest. An unknown name falls back
 * to the default rather than dropping the page: the icon is cosmetic.
 */
const PAGE_ICONS = Object.freeze([
  'puzzle', 'wrench', 'chart', 'table', 'list', 'calendar', 'clock', 'bell',
  'map', 'users', 'settings', 'file', 'link', 'box', 'terminal', 'star',
]);
const DEFAULT_ICON = 'puzzle';
const MAX_PAGES = 20;
const MAX_TITLE = 64;
const MAX_ENTRY = 200;
/*
 * public/ then one or more path segments of safe characters, ending in .html. Every segment
 * starts with a letter, digit, "_" or "-", so "." and ".." (and dot-files) cannot appear; ":" "%"
 * "\" "?" "#" and "//" cannot appear at all, so the result is never a URL, never absolute, never
 * percent-encoded traversal, and needs no encoding to sit in the frame's address.
 */
const ENTRY_RE = /^public\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.html$/;

function entryProblem(entry) {
  if (typeof entry !== 'string' || !entry) return 'entry is required';
  if (entry.length > MAX_ENTRY) return 'entry is too long';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(entry) || entry.startsWith('//')) return 'entry must be a relative path, not a URL';
  if (entry.startsWith('/') || entry.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(entry)) return 'entry must be a relative path, not absolute';
  if (entry.split(/[\\/]/).some((seg) => seg === '..' || seg === '.')) return 'entry must not contain ".." or "."';
  if (!entry.startsWith('public/')) return 'entry must be under public/';
  if (!ENTRY_RE.test(entry)) return 'entry must be an .html file under public/ (letters, digits, "-", "_", "." only)';
  return null;
}

function cleanTitle(v) {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  // Control characters, and the bidi overrides/isolates that could make a title read as something else.
  return v.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
}

/**
 * Validate a manifest's `dashboard` block. Never throws, never errors the plugin.
 * @returns {{ pages: object[], warnings: string[] }}
 */
function validateDashboard(raw) {
  const pages = [];
  const warnings = [];
  if (raw === undefined || raw === null) return { pages, warnings };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('dashboard must be an object; no pages loaded');
    return { pages, warnings };
  }
  if (raw.pages === undefined) return { pages, warnings };
  if (!Array.isArray(raw.pages)) {
    warnings.push('dashboard.pages must be an array; no pages loaded');
    return { pages, warnings };
  }
  const seen = new Set();
  raw.pages.forEach((p, i) => {
    const label = `dashboard page ${p && typeof p.id === 'string' ? `"${p.id.slice(0, 64)}"` : `#${i + 1}`}`;
    const drop = (why) => warnings.push(`${label} dropped: ${why}`);
    if (!p || typeof p !== 'object' || Array.isArray(p)) return drop('must be an object');
    if (pages.length >= MAX_PAGES) return drop(`more than ${MAX_PAGES} pages`);
    if (typeof p.id !== 'string' || !PAGE_ID_RE.test(p.id)) return drop(`id must match ${PAGE_ID_RE}`);
    if (seen.has(p.id)) return drop('duplicate id');
    const title = cleanTitle(p.title);
    if (!title) return drop('title is required');
    const why = entryProblem(p.entry);
    if (why) return drop(why);
    let minRole = 'viewer';
    if (p.minRole !== undefined) {
      if (typeof p.minRole !== 'string' || !PAGE_ROLES.includes(p.minRole)) {
        return drop(`minRole must be one of ${PAGE_ROLES.join(', ')}`);
      }
      minRole = p.minRole;
    }
    let platformAdminOnly = false;
    if (p.platformAdminOnly !== undefined) {
      if (typeof p.platformAdminOnly !== 'boolean') return drop('platformAdminOnly must be true or false');
      platformAdminOnly = p.platformAdminOnly;
    }
    let icon = DEFAULT_ICON;
    if (p.icon !== undefined) {
      if (typeof p.icon === 'string' && PAGE_ICONS.includes(p.icon)) icon = p.icon;
      else warnings.push(`${label}: unknown icon, using "${DEFAULT_ICON}" (one of ${PAGE_ICONS.join(', ')})`);
    }
    seen.add(p.id);
    // Unknown keys are ignored: only these fields are carried forward.
    pages.push({
      id: p.id,
      title,
      icon,
      entry: p.entry,
      path: p.entry.slice('public/'.length),
      minRole,
      platformAdminOnly,
    });
  });
  return { pages, warnings };
}

/**
 * The pages a caller may see, from the registry's plugin list.
 * @param {object[]} plugins  registry.listPlugins()
 * @param {{ canRead: boolean, canWrite: boolean, canAdmin: boolean, isPlatformAdmin: boolean }} access
 */
function visiblePages(plugins, access) {
  const rank = access.canAdmin ? 3 : access.canWrite ? 2 : access.canRead ? 1 : 0;
  const out = [];
  for (const plugin of plugins || []) {
    if (!plugin || !plugin.enabled || !plugin.loaded || plugin.error) continue;
    for (const page of plugin.dashboardPages || []) {
      if (page.platformAdminOnly && !access.isPlatformAdmin) continue;
      if (rank < (ROLE_RANK[page.minRole] || 1)) continue;
      out.push({
        plugin_id: plugin.id,
        plugin_name: plugin.name || plugin.id,
        id: page.id,
        title: page.title,
        icon: page.icon,
        url: `/plugins/${plugin.id}/${page.path}`,
        route: `#/plugins/${plugin.id}/${page.id}`,
      });
    }
  }
  return out;
}

/** The role a plugin page is told it is running as: the caller's band in the active workspace. */
function effectiveRole(access) {
  if (access.canAdmin) return 'admin';
  if (access.canWrite) return 'editor';
  if (access.canRead) return 'viewer';
  return null;
}

module.exports = {
  PAGE_ID_RE,
  PAGE_ROLES,
  PAGE_ICONS,
  DEFAULT_ICON,
  MAX_PAGES,
  validateDashboard,
  visiblePages,
  effectiveRole,
  entryProblem,
};
