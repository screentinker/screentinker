'use strict';

/*
 * The few things HolidayTinker borrows from the ScreenTinker server it runs in, found at run time
 * and each optional: if one cannot be found, the feature that needs it says so and everything else
 * keeps working (P3). A plugin folder has no node_modules of its own, so these resolve from the
 * server's directory, the way the bundled TimeTinker finds `qrcode`.
 *
 *   qrcode            the server's own dependency, for QR codes as inline SVG
 *   lib/image-ops     core's image worker (decode, orient, resize, re-encode JPEG) off the main thread
 *   lib/image-dims    header-only width x height, to refuse a decompression bomb before decoding
 */

const path = require('path');

function serverDirs() {
  const out = [];
  if (process.env.HOLIDAYTINKER_SERVER_DIR) out.push(process.env.HOLIDAYTINKER_SERVER_DIR);
  if (require.main && require.main.filename) out.push(path.dirname(require.main.filename));
  out.push(process.cwd(), path.join(process.cwd(), 'server'), path.join(__dirname, '..', '..', '..', 'server'));
  return out;
}

const cache = new Map();
function find(key, resolver) {
  if (cache.has(key)) return cache.get(key);
  let v = null;
  try { v = resolver(); } catch { v = null; }
  cache.set(key, v);
  return v;
}

function qrcode() {
  // security-ok(dynamic-require): the fixed package name qrcode, resolved from the ScreenTinker server directory; no request data
  return find('qrcode', () => require(require.resolve('qrcode', { paths: serverDirs() })));
}

function coreLib(name) {
  return find('lib:' + name, () => {
    for (const d of serverDirs()) {
      const file = path.join(d, 'lib', `${name}.js`);
      // security-ok(dynamic-require): name is one of the fixed literals image-ops or image-dims (below), joined to the server's own lib directory
      try { require.resolve(file); return require(file); } catch { /* next */ }
    }
    return null;
  });
}

const imageOps = () => coreLib('image-ops');
const imageDims = () => coreLib('image-dims');

module.exports = { qrcode, imageOps, imageDims, _cache: cache };
