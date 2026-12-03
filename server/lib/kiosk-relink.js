'use strict';

/*
 * A "Kiosk: <name>" webpage widget frames /api/kiosk/<page id>/render: relative as Add Content
 * makes it, or with an origin (older assignments), with or without a query string. Both imports
 * use this: the workspace import (routes/status.js, #1045) and the organization import
 * (lib/trust/import-restore.js).
 *
 * relinkKioskUrls rewrites every such id that `kioskMap` knows, in every string of the config. The
 * map is either an object (exported page id -> imported page id) or a function (id -> new id, or
 * null). An id it does not know (a platform template page) is left exactly as written.
 *
 * A rewritten URL loses its origin when it then ends at /render, a query string or a fragment
 * (the fragment is dropped too): the page now lives on THIS server, an absolute URL naming the
 * server the export came from would frame an id that does not exist there, and those are exactly
 * the relative forms the widget renderer accepts (routes/widgets.js renderWebpage: /render then
 * "?" or the end). Anything else after /render ("/render/", "/render;x") keeps its origin, since
 * made relative it would fail that check and render blank.
 *
 * Returns the config text unchanged when there is nothing to rewrite, it is not JSON, or it cannot
 * be walked (a pathologically deep config must not fail the whole import).
 */
const KIOSK_RENDER_RE = /(https?:\/\/[^/?#\s"'\\]+)?(\/api\/kiosk\/)([^/?#\s"'\\]+)(\/render)(#[^\s"']*)?/gi;

function relinkKioskUrls(configText, kioskMap) {
  if (typeof configText !== 'string' || !/kiosk/i.test(configText)) return configText;   // escaped slashes too
  const lookup = typeof kioskMap === 'function'
    ? kioskMap
    : (id) => (Object.prototype.hasOwnProperty.call(kioskMap, id) ? kioskMap[id] : null);
  let changed = false;
  const fix = (str) => str.replace(KIOSK_RENDER_RE, (all, origin, pre, id, post, fragment, offset, whole) => {
    const next = lookup(id);
    if (typeof next !== 'string' || !next) return all;
    changed = true;
    const after = whole.charAt(offset + all.length);
    if (fragment || after === '' || after === '?') return pre + next + post;
    return (origin || '') + pre + next + post;
  });
  const deep = (v) => {
    if (typeof v === 'string') return fix(v);
    if (Array.isArray(v)) return v.map(deep);
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = deep(v[k]); return v; }
    return v;
  };
  try {
    const out = deep(JSON.parse(configText));
    return changed ? JSON.stringify(out) : configText;
  } catch {
    return configText;
  }
}

module.exports = { relinkKioskUrls, KIOSK_RENDER_RE };
