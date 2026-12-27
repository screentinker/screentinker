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
const OPEN = '<script src="', CLOSE = '"></script>';         // exactly how this server writes them; anything else is left alone, and the signer notes it
function inlineOwnScripts(html, origin) {
  let out = '', at = 0;
  for (;;) {
    const from = html.indexOf(OPEN, at); if (from < 0) return out + html.slice(at);
    const q = html.indexOf('"', from + OPEN.length), src = q < 0 ? '' : html.slice(from + OPEN.length, q);
    if (!src || !html.startsWith(CLOSE, q)) { out += html.slice(at, from + OPEN.length); at = from + OPEN.length; continue; }
    const rel = src.startsWith(origin + '/vendor/') ? src.slice(origin.length + 8) : src.startsWith('/vendor/') ? src.slice(8) : null;
    const js = rel && /^[\w./-]+\.js$/.test(rel) && !rel.includes('..') ? read(rel) : null, end = q + CLOSE.length;
    // security-ok(server-html-interp): js is a file of this server's own frontend/vendor folder; read() refuses one with a script tag in it
    out += html.slice(at, from) + (js == null ? html.slice(from, end) : `<script>${js}</script>`); at = end;
  }
}
module.exports = { inlineOwnScripts };
