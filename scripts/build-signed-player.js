#!/usr/bin/env node
'use strict';
/*
 * Packs the web player into ONE file with the signature checks around it (server/player/signed.js), for the apps that show the web player.
 *   node scripts/build-signed-player.js <ios|vega|brightsign> <out.html>
 * Made at build time, never by hand and never committed: it carries the player and the keys of the source it is built from.
 */
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..'), rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
// A BrightSign can be too old for the modern page; the legacy build is the same player.
const PAGE = { ios: 'index.html', vega: 'index.html', brightsign: 'legacy.html' };

/** Where the server takes each /player/ script from: read out of server.js, so a new one cannot be forgotten here. */
function sourceOf(url, routes) {
  if (url === '/socket.io/socket.io.js') return fs.readFileSync(path.join(path.dirname(require.resolve('socket.io/package.json', { paths: [ROOT + '/server'] })), 'client-dist', 'socket.io.min.js'), 'utf8');
  if (url === '/player/transitions.js') return require(ROOT + '/server/lib/transition-bundle').bundle();
  const at = routes.indexOf(`app.get('${url}'`);
  if (at < 0) return rd('server' + url);
  const m = /path\.join\(__dirname, ((?:'[^']+'(?:, )?)+)\)/.exec(routes.slice(at, at + 900).split(/\n\}\);/)[0]);
  if (!m) throw new Error('no file for ' + url);
  return rd(path.join('server', ...m[1].split(', ').map((x) => x.slice(1, -1))));
}

function build(shell, version) {
  if (!PAGE[shell]) throw new Error('one of: ' + Object.keys(PAGE).join(', '));
  const routes = rd('server/server.js'), safe = (js) => js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--'), ver = version || rd('VERSION').trim();
  let html = rd('server/player/' + PAGE[shell]), n = 0;
  const cut = (re, by) => { const was = html; html = html.replace(re, by); if (html === was) throw new Error('the page changed: ' + re); };
  cut(/((?:const|var|let) PLAYER_VERSION\s*=\s*)['"][^'"]*['"]/, (_, a) => `${a}'${ver}'`);
  let redirects = 0;
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi, (all, attrs, body) => {
    const known = /^(?:\s+src="([^"]+)")?(?:\s+defer)?\s*$/.exec(attrs), src = known && known[1];
    if (!known) throw new Error('a script tag this build does not know: <script' + attrs + '>');
    if (!src && n++ === 0) return all;                                                       // the error log starts first, as always
    if (!src && body.includes("window.location.replace('/player/legacy'")) { redirects++; return ''; }      // old engines to the server's legacy page: not from inside an app
    return `<script type="st/held">${safe(src ? sourceOf(src, routes) : body)}</script>`;
  });
  if (redirects !== 1) throw new Error('the page changed: the step to the legacy player');
  if (/<script[^>]+src=/i.test(html.replace(/<script type="st\/held">[\s\S]*?<\/script\b[^>]*>/gi, ''))) throw new Error('a script was left outside');
  const packed = JSON.stringify({ '/player/hls.light.min.js': rd('server/player/hls.light.min.js') }).replace(/</g, '\\u003c');
  const head = `<script>window.__stShell=${JSON.stringify(shell)};window.__stVersion=${JSON.stringify(ver)};window.__stPacked=${packed};</script>\n<script>${safe(rd('tizen/js/trust.js'))}</script>\n<script>${safe(rd('server/player/kept.js'))}</script>\n<script>${safe(rd('server/player/signed.js'))}</script>\n`;
  return html.replace('</head>', () => head + '</head>');
}
module.exports = { build };
if (require.main === module) {
  const [shell, out] = process.argv.slice(2), h = build(shell);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, h);
  console.log(`${out}: ${Math.round(h.length / 1024)} KB`);
}
