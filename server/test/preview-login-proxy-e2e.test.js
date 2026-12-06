'use strict';

/*
 * The dashboard preview behind a login proxy, in a real Chrome (test/preview-login-proxy.test.js has
 * the pieces).
 *
 * A small proxy stands in for a login proxy: a request without its session cookie (SameSite=Lax, as
 * such proxies set it) is redirected to a login page; with it, the request goes through. The person has
 * signed in to the proxy and to ScreenTinker, and opens a slide's preview. The slide's frame is an
 * opaque origin, so Chrome sends no Lax cookie with its photo and clip requests and the proxy answers
 * them with the login page. The preview page fetches them itself, with the cookie, and the slide
 * shows them.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const zlib = require('node:zlib');
const { SKIP, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');

const CLIP = path.join(__dirname, 'fixtures', 'media', 'clip-3s.webm');
const COOKIE = 'proxy_session=signed-in';

function pngFile() {
  const w = 64, h = 36;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) raw.set([40, 160, 40], y * (w * 3 + 1) + 1 + x * 3); }
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'st-png-')), 'photo.png');
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  return file;
}

/* A login gate in front of the server. Counts what it turned away, by path. */
function loginProxy(target) {
  const turnedAway = [];
  const t = new URL(target);
  const server = http.createServer((req, res) => {
    if (req.url === '/__proxy_login') {
      res.writeHead(200, { 'Set-Cookie': COOKIE + '; Path=/; HttpOnly; SameSite=Lax', 'Content-Type': 'text/html' });
      return res.end('<!DOCTYPE html><title>signed in</title>');
    }
    if (req.url.indexOf('/__proxy_login_page') === 0) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<!DOCTYPE html><title>Sign in</title><form>password</form>');
    }
    if (!String(req.headers.cookie || '').split(/;\s*/).includes(COOKIE)) {
      turnedAway.push(req.url);
      res.writeHead(302, { Location: '/__proxy_login_page?rd=' + encodeURIComponent(req.url) });
      return res.end();
    }
    const up = http.request({ host: t.hostname, port: t.port, method: req.method, path: req.url, headers: req.headers }, (ur) => {
      res.writeHead(ur.statusCode, ur.headers);
      ur.pipe(res);
    });
    up.on('error', () => { try { res.writeHead(502); res.end(); } catch { /* */ } });
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    base: `http://127.0.0.1:${server.address().port}`, turnedAway, close: () => server.close(),
  })));
}

let srv, proxy, browser;
before(async () => {
  if (SKIP) return;
  srv = await startServer('preview-login-proxy');
  proxy = await loginProxy(srv.base);
  browser = await launch(['--autoplay-policy=no-user-gesture-required']);
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (proxy) proxy.close();
  if (srv) srv.stop();
});

async function slideState(page) {
  const frame = page.frames().find((f) => /\/api\/widgets\/[^/]+\/render/.test(f.url()));
  if (!frame) return null;
  return frame.evaluate(async () => {
    try { await document.fonts.ready; } catch (e) { /* */ }
    const img = document.querySelector('img[data-st-cid]');
    const vid = document.querySelector('video[data-st-cid]');
    return {
      img: img ? { w: img.naturalWidth, blob: img.src.indexOf('blob:') === 0 } : null,
      vid: vid ? { ready: vid.readyState, blob: vid.src.indexOf('blob:') === 0 } : null,
      text: document.body.innerText,
      inter: [...document.fonts].some((f) => /inter/i.test(f.family) && f.status === 'loaded'),
    };
  }).catch(() => null);
}

describe('dashboard preview behind a login proxy', { skip: SKIP }, () => {
  test('a slide\'s photo and clip show in the preview although the proxy turns the frame away', async () => {
    const photo = await srv.upload(pngFile(), 'image/png');
    const clip = await srv.upload(CLIP, 'video/webm');
    const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: 'Offer', config: { template: {
      background: '#102030', background_video_content_id: clip.id,
      elements: [
        { kind: 'image', slot: 'p', content_id: photo.id, box: { x: 5, y: 5, w: 40, h: 40 } },
        { kind: 'head', slot: 'h', box: { x: 5, y: 60, w: 90 }, style: { color: '#FFFFFF', size_cqw: 6 } },
      ] }, fields: { h: 'Behind the proxy' } } });
    const pl = await srv.api('POST', '/playlists', { name: 'Slides' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: w.id, duration_sec: 60 });

    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      // Without the proxy's cookie nothing gets through: the gate really is closed.
      const shut = await fetch(proxy.base + '/uploads/content/' + photo.filepath, { redirect: 'manual' });
      assert.equal(shut.status, 302, 'the proxy turns a cookie-less request away');

      // Signed in to the proxy, and to ScreenTinker (the dashboard keeps its token in localStorage).
      await page.goto(proxy.base + '/__proxy_login');
      await page.evaluate((t) => localStorage.setItem('token', t), srv.token);
      await page.goto(`${proxy.base}/player?preview=1&playlist=${encodeURIComponent(pl.id)}`, { waitUntil: 'domcontentloaded' });

      const shown = await waitFor(async () => {
        const s = await slideState(page);
        return s && s.img && s.img.w > 0 && s.vid && s.vid.ready >= 2 && s.inter ? s : null;
      }, 45000);
      assert.ok(shown, `the slide's media did not show: ${JSON.stringify(await slideState(page))}\nturned away: ${proxy.turnedAway.join(', ')}\nlog:\n${page.logs.slice(-20).join('\n')}`);
      assert.match(shown.text, /Behind the proxy/);
      assert.ok(shown.img.blob && shown.vid.blob, 'filled in by the preview page, not loaded by the frame itself');
      assert.ok(proxy.turnedAway.some((u) => u.includes(photo.filepath)),
        'the frame\'s own request really was turned away (otherwise this test proves nothing)');
      // Only the frame's own media requests are turned away; nothing the preview page asks for itself.
      const pageOwn = proxy.turnedAway.filter((u) => !u.startsWith('/uploads/content/') && !u.startsWith('/fonts/'));
      assert.deepEqual(pageOwn, [], 'the preview page own requests carry the proxy cookie');
      console.log('turned away (frame only): ' + proxy.turnedAway.join(', '));
      assert.deepEqual(page.errors, [], 'the player threw');
      assert.equal(await player(page, 'PREVIEW_MODE'), true);
    } finally { await ctx.close(); }
  });

  test('the dashboard fills in a slide frame of its own the same way (widget, template, history previews)', async () => {
    const photo = await srv.upload(pngFile(), 'image/png');
    const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: 'Dash', config: { template: {
      background: '#203040',
      elements: [{ kind: 'image', slot: 'p', content_id: photo.id, box: { x: 5, y: 5, w: 40, h: 40 } }] }, fields: {} } });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(proxy.base + '/__proxy_login');
      await page.evaluate((t) => localStorage.setItem('token', t), srv.token);
      await page.goto(proxy.base + '/app', { waitUntil: 'networkidle2' });
      // Mounted exactly as the dashboard's previews mount a widget: sandboxed to allow-scripts.
      // Loaded as a preview where it is made, as the dashboard's own previews are (setPreviewSrc).
      await page.evaluate(async (src) => {
        const { setPreviewSrc } = await import('/js/components/frame-asset-bridge.js');
        const f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;z-index:99999';
        setPreviewSrc(f, src);
        document.body.appendChild(f);
      }, `/api/widgets/${w.id}/render?rev=${Date.now()}`);
      const shown = await waitFor(async () => {
        const s = await slideState(page);
        return s && s.img && s.img.w > 0 ? s : null;
      }, 30000);
      assert.ok(shown, `the dashboard did not fill in the photo: ${JSON.stringify(await slideState(page))}\nlog:\n${page.logs.slice(-15).join('\n')}`);
      assert.ok(shown.img.blob, 'handed over by the dashboard page');
    } finally { await ctx.close(); }
  });

  test('the dashboard does not answer a frame it did not mark (a designer URL element, a plugin page)', async () => {
    const photo = await srv.upload(pngFile(), 'image/png');
    const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: 'Stranger', config: { template: {
      background: '#203040',
      elements: [{ kind: 'image', slot: 'p', content_id: photo.id, box: { x: 5, y: 5, w: 40, h: 40 } }] }, fields: {} } });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(proxy.base + '/__proxy_login');
      await page.evaluate((t) => localStorage.setItem('token', t), srv.token);
      await page.goto(proxy.base + '/app', { waitUntil: 'networkidle2' });
      await page.evaluate((src) => {
        const f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;z-index:99999';
        f.src = src;
        document.body.appendChild(f);
      }, `/api/widgets/${w.id}/render?rev=${Date.now()}`);
      // Give it the time the marked frame needs, then check it is still without the photo.
      await waitFor(async () => { const s = await slideState(page); return s && s.img ? s : null; }, 15000);
      await new Promise((r) => setTimeout(r, 4000));
      const s = await slideState(page);
      assert.ok(s && s.img, 'the slide page rendered');
      assert.ok(!(s.img.w > 0 && s.img.blob), `an unmarked frame was answered: ${JSON.stringify(s)}`);
    } finally { await ctx.close(); }
  });

  test('#1106 a page that lands in a preview frame without its key is not answered', async () => {
    const photo = await srv.upload(pngFile(), 'image/png');
    const w = await srv.api('POST', '/widgets', { widget_type: 'slide', name: 'Navigates', config: { template: {
      background: '#203040',
      elements: [{ kind: 'image', slot: 'p', content_id: photo.id, box: { x: 5, y: 5, w: 40, h: 40 } }] }, fields: {} } });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(proxy.base + '/__proxy_login');
      await page.evaluate((t) => localStorage.setItem('token', t), srv.token);
      await page.goto(proxy.base + '/app', { waitUntil: 'networkidle2' });
      await page.evaluate(async (src) => {
        const { setPreviewSrc } = await import('/js/components/frame-asset-bridge.js');
        const f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;z-index:99999';
        setPreviewSrc(f, src);
        document.body.appendChild(f);
      }, `/api/widgets/${w.id}/render?rev=${Date.now()}`);
      const first = await waitFor(async () => { const s = await slideState(page); return s && s.img && s.img.w > 0 ? s : null; }, 30000);
      assert.ok(first && first.img.blob, 'the preview as loaded is answered');
      // A new page lands in the same frame (same element, same window) without a key: what a
      // frame navigating itself looks like to the dashboard. The dashboard CSP lets a preview frame
      // reach only this server and YouTube, and behind the proxy a frame's own navigation to this
      // server gets the login page, so the test loads it from the parent. The slide script in it
      // asks for its photo exactly as before.
      const next = `/api/widgets/${w.id}/render?rev=${Date.now() + 1}`;
      await page.evaluate((u) => { document.querySelector('iframe[sandbox]').src = u; }, next);
      await waitFor(async () => page.frames().find((f) => f.url().indexOf(next) >= 0) || null, 15000);
      await waitFor(async () => { const s = await slideState(page); return s && s.img ? s : null; }, 15000);
      await new Promise((r) => setTimeout(r, 4000));
      const s = await slideState(page);
      assert.ok(s && s.img, 'the next page rendered');
      assert.ok(!(s.img.w > 0 && s.img.blob), `a page loaded without the key was answered: ${JSON.stringify(s)}`);
    } finally { await ctx.close(); }
  });

  /* ---------------------------------------------- the frame bridge: other widgets' own reads ---- */

  // A text widget whose page reads the public paths a newsfeed, a board and a template read: a JSON
  // poll by fetch() and by XMLHttpRequest, and a picture. It writes what it got onto the page.
  async function probeWidget(photo) {
    const board = await srv.api('POST', '/widgets', { widget_type: 'directory-board', name: 'Board',
      config: { categories: [{ name: 'Floor 1', entries: [] }, { name: 'Floor 2', entries: [] }] } });
    const data = `/api/widgets/${board.id}/data.json`;
    const html = `<img id="pic" src="/uploads/content/${photo.filepath}" style="width:64px">
<div id="f">fetch:-</div><div id="x">xhr:-</div>
<script>
fetch('${data}').then(function (r) { return r.json(); })
  .then(function (d) { document.getElementById('f').textContent = 'fetch:' + d.categories.length; })
  .catch(function () { document.getElementById('f').textContent = 'fetch:failed'; });
var x = new XMLHttpRequest();
x.open('GET', '${data}', true);
x.onload = function () { try { document.getElementById('x').textContent = 'xhr:' + x.status + ':' + JSON.parse(x.responseText).categories.length; } catch (e) { document.getElementById('x').textContent = 'xhr:bad'; } };
x.onerror = function () { document.getElementById('x').textContent = 'xhr:failed'; };
x.send();
</script>`;
    return srv.api('POST', '/widgets', { widget_type: 'text', name: 'Probe', config: { html, overflow: 'clip' } });
  }
  // The text widget runs its markup in a nested frame (about:srcdoc) inside the widget page, so look
  // in the frame under the matching one too.
  async function probeState(page, re) {
    const outer = page.frames().find((f) => re.test(f.url()));
    if (!outer) return null;
    const inner = outer.childFrames()[0];
    const frame = re.source.includes('kiosk') || !inner ? outer : inner;
    return frame.evaluate(() => ({
      f: (document.getElementById('f') || {}).textContent, x: (document.getElementById('x') || {}).textContent,
      pic: (() => { const i = document.getElementById('pic'); return i ? { w: i.naturalWidth, data: i.src.indexOf('data:') === 0 } : null; })(),
      logo: (() => { const i = document.querySelector('img[alt="Logo"]'); return i ? { w: i.naturalWidth, data: i.src.indexOf('data:') === 0 } : null; })(),
    })).catch(() => null);
  }
  const done = (s) => s && s.f === 'fetch:2' && s.x === 'xhr:200:2' && s.pic && s.pic.w > 0;

  test('player preview: a widget\'s fetch, XMLHttpRequest and picture work behind the proxy', async () => {
    const photo = await srv.upload(pngFile(), 'image/png');
    const w = await probeWidget(photo);
    const pl = await srv.api('POST', '/playlists', { name: 'Probe' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: w.id, duration_sec: 60 });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      proxy.turnedAway.length = 0;
      await page.goto(proxy.base + '/__proxy_login');
      await page.evaluate((t) => localStorage.setItem('token', t), srv.token);
      await page.goto(`${proxy.base}/player?preview=1&playlist=${encodeURIComponent(pl.id)}`, { waitUntil: 'domcontentloaded' });
      const re = new RegExp('/api/widgets/' + w.id + '/render');
      const s = await waitFor(async () => { const st = await probeState(page, re); return done(st) ? st : null; }, 30000);
      assert.ok(s, `the widget did not get its data: ${JSON.stringify(await probeState(page, re))}\nturned away: ${proxy.turnedAway.join(', ')}\nlog:\n${page.logs.slice(-15).join('\n')}`);
      assert.ok(s.pic.data, 'the picture came from the page (a data: URL)');
      assert.ok(proxy.turnedAway.some((u) => u.includes('/data.json')), 'the frame\'s own reads really were turned away');
      assert.deepEqual(page.errors, []);
    } finally { await ctx.close(); }
  });

  test('dashboard: a widget frame and a kiosk page (its logo) work behind the proxy', async () => {
    const photo = await srv.upload(pngFile(), 'image/png');
    const w = await probeWidget(photo);
    const kiosk = await srv.api('POST', '/kiosk', { name: 'Lobby kiosk', config: { logoUrl: `/uploads/content/${photo.filepath}`, buttons: [] } });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(proxy.base + '/__proxy_login');
      await page.evaluate((t) => localStorage.setItem('token', t), srv.token);
      await page.goto(proxy.base + '/app', { waitUntil: 'networkidle2' });
      await page.evaluate(async (srcs) => {
        const { setPreviewSrc } = await import('/js/components/frame-asset-bridge.js');
        for (const src of srcs) {
          const f = document.createElement('iframe');
          f.setAttribute('sandbox', 'allow-scripts');   // as the dashboard mounts them
          f.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;z-index:99999';
          setPreviewSrc(f, src);
          document.body.appendChild(f);
        }
      }, [`/api/widgets/${w.id}/render?rev=${Date.now()}`, `/api/kiosk/${kiosk.id}/render`]);
      const wre = new RegExp('/api/widgets/' + w.id + '/render');
      const s = await waitFor(async () => { const st = await probeState(page, wre); return done(st) ? st : null; }, 30000);
      assert.ok(s, `the widget did not get its data: ${JSON.stringify(await probeState(page, wre))}`);
      const kre = new RegExp('/api/kiosk/' + kiosk.id + '/render');
      const k = await waitFor(async () => { const st = await probeState(page, kre); return st && st.logo && st.logo.w > 0 ? st : null; }, 30000);
      assert.ok(k, `the kiosk logo did not show: ${JSON.stringify(await probeState(page, kre))}`);
      assert.ok(k.logo.data, 'filled in by the dashboard');
    } finally { await ctx.close(); }
  });

  test('a paired web player (no proxy) is unchanged: the widget reads for itself and nothing is asked', async () => {
    const photo = await srv.upload(pngFile(), 'image/png');
    const w = await probeWidget(photo);
    const d = await srv.webPlayerDisplay('Paired');
    const pl = await srv.api('POST', '/playlists', { name: 'Paired' });
    await srv.api('POST', `/playlists/${pl.id}/items`, { widget_id: w.id, duration_sec: 60 });
    await srv.api('POST', `/playlists/${pl.id}/publish`);
    await srv.api('POST', `/playlists/${pl.id}/assign`, { device_id: d.id });
    const ctx = await browser.createBrowserContext();
    const page = await playerPage(ctx);
    try {
      await page.goto(`${srv.base}/player?k=${encodeURIComponent(d.key)}`, { waitUntil: 'domcontentloaded' });
      const re = new RegExp('/api/widgets/' + w.id + '/render');
      const s = await waitFor(async () => { const st = await probeState(page, re); return done(st) ? st : null; }, 45000);
      assert.ok(s, `the widget did not work on a paired player: ${JSON.stringify(await probeState(page, re))}`);
      assert.ok(!s.pic.data, 'its picture is its own network load, untouched');
      assert.equal(await player(page, 'previewSession()'), false);
    } finally { await ctx.close(); }
  });
});

