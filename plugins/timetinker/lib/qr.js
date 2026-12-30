'use strict';

/*
 * QR codes as inline SVG, synchronously (widget render cannot wait). Uses the `qrcode` package the
 * server already ships, resolved from the server's own node_modules (a plugin folder has none).
 * If it cannot be found, callers show the address as text instead; nothing fails.
 */

const path = require('path');

let lib;
function qrcode() {
  if (lib !== undefined) return lib;
  const from = [require.main && require.main.filename ? path.dirname(require.main.filename) : null, process.cwd(),
    path.join(process.cwd(), 'server'), path.join(__dirname, '..', '..', '..', 'server')].filter(Boolean);
  // security-ok(dynamic-require): the fixed package name qrcode resolved from the server directory; no request data
  try { lib = require(require.resolve('qrcode', { paths: from })); } catch { lib = null; }
  return lib;
}

/* -> '<svg ...>' or '' when QR generation is unavailable. Text is only ever an http(s) URL we built. */
function svg(text, { dark = '#000000', light = '#ffffff', margin = 2 } = {}) {
  const q = qrcode();
  if (!q || typeof text !== 'string' || !text || text.length > 1000) return '';
  let model;
  try { model = q.create(text, { errorCorrectionLevel: 'M' }); } catch { return ''; }
  const size = model.modules.size;
  const data = model.modules.data;
  const dim = size + margin * 2;
  let d = '';
  for (let y = 0; y < size; y++) {
    let run = 0;
    for (let x = 0; x <= size; x++) {
      const on = x < size && data[y * size + x];
      if (on) { run++; continue; }
      if (run) { d += `M${x - run + margin} ${y + margin}h${run}v1h-${run}z`; run = 0; }
    }
  }
  const safe = (c) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : '#000000');
  // security-ok(server-html-interp): dim and the path data are integers; colors pass a #rrggbb check
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges" role="img" aria-label="QR code">`   // security-ok(server-html-interp): integers and #rrggbb colors only, as above
    + `<rect width="${dim}" height="${dim}" fill="${safe(light)}"/><path d="${d}" fill="${safe(dark)}"/></svg>`;
}

/*
 * CSS for the smallest box that keeps a code readable: two whole pixels for each module, however small the
 * screen. Below that the browser draws some modules one pixel wide and others two, and whether a scanner can
 * still read the code depends on the address in it (at 480x270 about one address in five could not be read).
 * `padding` is the box's own padding, both sides together.
 */
const MIN_MODULE_PX = 2;
function minBox(markup, padding) {
  const m = /viewBox="0 0 (\d{1,4}) /.exec(markup || '');
  if (!m) return '';
  const side = `calc(${Number(m[1]) * MIN_MODULE_PX}px + ${padding})`;
  return `.qr{min-width:${side};min-height:${side}}`;
}

module.exports = { svg, minBox, MIN_MODULE_PX, available: () => !!qrcode() };
