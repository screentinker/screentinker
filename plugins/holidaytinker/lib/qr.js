'use strict';

/*
 * QR codes as SVG, synchronously, from the server's own `qrcode` dependency (lib/host.js). Only
 * ever for an address HolidayTinker built from a validated base URL. If the library cannot be
 * found, callers show the address as text instead; nothing fails.
 */

const host = require('./host');

function svg(text, { dark = '#000000', light = '#ffffff', margin = 2 } = {}) {
  const q = host.qrcode();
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

const dataUri = (text) => { const s = svg(text); return s ? 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64') : ''; };

module.exports = { svg, dataUri, available: () => !!host.qrcode() };
