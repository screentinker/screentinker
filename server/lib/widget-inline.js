'use strict';
/* A page for a screen that checks signatures must carry its code with it: a script fetched on its own afterwards
 * would be code nobody checked. Only this server's own vendored libraries; anything else is left, and the signer notes it. */
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..', 'frontend', 'vendor'), held = new Map();
function read(rel) {
  if (held.has(rel)) return held.get(rel);
  let s = null; const f = path.join(ROOT, rel);
  try { if (f.startsWith(ROOT + path.sep)) s = fs.readFileSync(f, 'utf8'); } catch (_) { /* left as it is */ }
  if (s && /<\/?script|<!--/i.test(s)) s = null;      // could not be put inside a page as it stands
  held.set(rel, s); return s;
}
function inlineOwnScripts(html, origin) {
  return html.replace(/<script src="([^"]+)"><\/script[^>]*>/gi, (all, src) => {
    const at = src.startsWith(origin + '/vendor/') ? src.slice(origin.length + 8) : src.startsWith('/vendor/') ? src.slice(8) : null;
    const js = at && /^[\w./-]+\.js$/.test(at) && !at.includes('..') ? read(at) : null;
    // security-ok(server-html-interp): js is a file of this server's own frontend/vendor folder; read() refuses one with a script tag in it
    return js == null ? all : `<script>${js}</script>`;
  });
}
module.exports = { inlineOwnScripts };
