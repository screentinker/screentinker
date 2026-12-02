/*
 * The dashboard side of the plugin page handshake (#945). Pure: no imports, no DOM lookups, so the
 * server tests load this file as it ships (test/plugin-dashboard-pages-frontend.test.js).
 *
 * Protocol (both sides check origin AND source on every message):
 *   frame -> shell   { type: 'st-plugin:hello', v: 1 }
 *   shell -> frame   { type: 'st-plugin:context', v: 1, context: { workspace_id, role, theme, locale } }
 * The shell sends the context when the frame loads, in answer to a hello, and again when the theme
 * changes. It NEVER carries a token: a plugin page that calls its API reads the session the same way
 * the dashboard does (the frame is same-origin; see docs/plugins.md, "this is not a sandbox").
 */

export const MSG_HELLO = 'st-plugin:hello';
export const MSG_CONTEXT = 'st-plugin:context';
export const PAGE_SLUG_RE = /^[a-z][a-z0-9-]{0,63}$/;
const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{1,63}$/;
const ROLES = ['viewer', 'editor', 'admin'];

/**
 * True only for a hello from the plugin frame we created: same origin as the dashboard, and sent by
 * that frame's own window (not another frame, not a popup, not the dashboard itself).
 */
export function isFrameHello(event, frameWindow, origin) {
  if (!event || !frameWindow) return false;
  if (event.origin !== origin) return false;
  if (event.source !== frameWindow) return false;
  const d = event.data;
  return !!d && typeof d === 'object' && d.type === MSG_HELLO;
}

/** The only context a plugin page is given. Four fields, no token, no user id, no email. */
export function buildContext({ workspaceId, role, theme, locale }) {
  return {
    workspace_id: typeof workspaceId === 'string' && workspaceId ? workspaceId : null,
    role: ROLES.includes(role) ? role : null,
    theme: typeof theme === 'string' && theme ? theme : 'graphite',
    locale: typeof locale === 'string' && locale ? locale : 'en',
  };
}

export function contextMessage(context) {
  return { type: MSG_CONTEXT, v: 1, context };
}

/**
 * The frame address, re-checked on this side: the server builds it, but the dashboard only frames a
 * same-origin path under /plugins/<pluginId>/ ending in .html, with no traversal, scheme or query.
 * Returns the part after /plugins/<pluginId>/ (the caller rebuilds the address from that fixed
 * prefix), or null for anything else.
 */
export function framePath(url, pluginId) {
  if (typeof url !== 'string' || !PLUGIN_ID_RE.test(String(pluginId || ''))) return null;
  const prefix = `/plugins/${pluginId}/`;
  if (!url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);
  if (!/^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.html?$/.test(rest)) return null;
  return rest;
}

/** Parse #/plugins/<pluginId>/<pageId>. Returns null for anything that is not exactly that. */
export function parsePluginRoute(hash) {
  const m = /^#\/plugins\/([^/?#]+)\/([^/?#]+)\/?$/.exec(String(hash || ''));
  if (!m) return null;
  if (!PLUGIN_ID_RE.test(m[1]) || !PAGE_SLUG_RE.test(m[2])) return null;
  return { pluginId: m[1], pageId: m[2] };
}
