'use strict';

/*
 * #962: connect a screen by scanning a QR code instead of typing its pairing code.
 *
 *   - lib/pair-link.js: strict code format, the deep link, loopback never linked.
 *   - The player socket: device:registered carries pair_link (url + QR rows) while the screen is
 *     unpaired, on first register AND on reconnect, and stops once it is paired.
 *   - GET /api/pair-qr.png: a PNG for any well-formed code, identical whether the code exists or not
 *     (no oracle), refusing anything that is not six digits.
 *   - The pair endpoint is untouched: wrong codes still lock out, a deep link adds no bypass.
 *   - Browser (skips without Chrome): the web player draws the QR beside the code; the dashboard deep
 *     link opens a dialog with the code filled in and pairs NOTHING until Connect is pressed; signed
 *     out, the code survives the sign-in.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const ioClient = require('socket.io-client');
const { SKIP, waitFor, startServer, launch, playerPage, player } = require('./helpers/web-player-e2e');

const APP_URL = 'https://signage.example.test';
const pairLink = require('../lib/pair-link');

test('a pairing code is exactly six ASCII digits, as a string', () => {
  assert.equal(pairLink.isValidCode('123456'), true);
  assert.equal(pairLink.isValidCode('000000'), true);
  for (const bad of ['12345', '1234567', '12345a', ' 123456', '123456\n', '１２３４５６', '', null, undefined, 123456, ['123456'], { code: '123456' }]) {
    assert.equal(pairLink.isValidCode(bad), false, `refused: ${JSON.stringify(bad)}`);
  }
});

test('the deep link is the dashboard pair route on the public origin; loopback or junk gives nothing', () => {
  const prev = process.env.APP_URL;
  delete process.env.APP_URL;
  try {
    assert.equal(pairLink.pairUrl('123456', 'https://signage.example.com/'), 'https://signage.example.com/app#/pair?code=123456');
    assert.equal(pairLink.pairUrl('123456', 'http://192.168.1.20:3001'), 'http://192.168.1.20:3001/app#/pair?code=123456');
    assert.equal(pairLink.pairUrl('123456', 'http://localhost:3001'), '', 'a phone cannot reach localhost');
    assert.equal(pairLink.pairUrl('123456', 'http://127.0.0.1:3001'), '');
    assert.equal(pairLink.pairUrl('123456', 'javascript:alert(1)'), '');
    assert.equal(pairLink.pairUrl('12345<', 'https://signage.example.com'), '', 'a malformed code is never put in a link');
    const l = pairLink.buildPairLink('654321', 'https://signage.example.com');
    assert.equal(l.url, 'https://signage.example.com/app#/pair?code=654321');
    assert.ok(Array.isArray(l.qr.rows) && l.qr.rows.length === l.qr.size && l.qr.rows.every((r) => r.length === l.qr.size && /^[01]+$/.test(r)));
    assert.equal(pairLink.buildPairLink('654321', ''), null);
  } finally {
    if (prev === undefined) delete process.env.APP_URL; else process.env.APP_URL = prev;
  }
});

test('ST_HIDE_PAIRING_QR suppresses the deep link and QR rows even when a public origin is set', () => {
  const prevApp = process.env.APP_URL;
  const prevHide = process.env.ST_HIDE_PAIRING_QR;
  process.env.APP_URL = APP_URL;
  try {
    for (const off of ['', '0', 'false', 'no']) {
      process.env.ST_HIDE_PAIRING_QR = off;
      assert.equal(pairLink.isHidden(), false, `off for ${JSON.stringify(off)}`);
      assert.equal(pairLink.pairUrl('123456', APP_URL), `${APP_URL}/app#/pair?code=123456`);
    }
    for (const on of ['true', '1', 'YES']) {
      process.env.ST_HIDE_PAIRING_QR = on;
      assert.equal(pairLink.isHidden(), true, `on for ${JSON.stringify(on)}`);
      assert.equal(pairLink.pairUrl('123456', APP_URL), '');
      assert.equal(pairLink.buildPairLink('123456', APP_URL), null);
      assert.equal(pairLink.forSocket('123456', { headers: { host: 'signage.example.test' }, secure: true }), null);
    }
  } finally {
    if (prevApp === undefined) delete process.env.APP_URL; else process.env.APP_URL = prevApp;
    if (prevHide === undefined) delete process.env.ST_HIDE_PAIRING_QR; else process.env.ST_HIDE_PAIRING_QR = prevHide;
  }
});

let srv;
before(async () => { srv = await startServer('pair-link-qr', { APP_URL }); });
after(() => { if (srv) srv.stop(); });

function register(msg, base = srv.base) {
  return new Promise((resolve) => {
    const sock = ioClient(`${base}/device`, { transports: ['websocket'], reconnection: false, forceNew: true });
    const done = (v) => { try { sock.close(); } catch { /* */ } resolve(v); };
    sock.on('connect', () => sock.emit('device:register', msg));
    sock.on('device:registered', (d) => setTimeout(() => done(d), 50));
    sock.on('device:auth-error', (e) => done({ error: e }));
    setTimeout(() => done(null), 6000);
  });
}
const code6 = () => String(100000 + Math.floor(Math.random() * 900000));

test('an unpaired screen is sent the QR deep link for its code, on first register and on reconnect, and not once paired', async () => {
  const code = code6();
  const first = await register({ pairing_code: code, device_info: { app_version: 'test' } });
  assert.ok(first && first.device_id, 'registered');
  assert.equal(first.status, 'provisioning');
  assert.equal(first.pair_link.url, `${APP_URL}/app#/pair?code=${code}`);
  const rows = first.pair_link.qr.rows;
  assert.ok(rows.length >= 21 && rows.every((r) => r.length === rows.length && /^[01]+$/.test(r)), 'square binary QR rows');

  const again = await register({ device_id: first.device_id, device_token: first.device_token, device_info: { app_version: 'test' } });
  assert.equal(again && again.pair_link && again.pair_link.url, `${APP_URL}/app#/pair?code=${code}`, 'reconnect while unpaired keeps the link');
  // QA tv2-1: an unclaimed screen that reconnects is still provisioning (Tizen shows its code only then).
  assert.equal(again.status, 'provisioning', 'reconnect while unclaimed answers provisioning');

  const paired = await srv.api('POST', '/provision/pair', { pairing_code: code, name: 'QR screen' });
  assert.equal(paired && paired.id, first.device_id, 'paired: ' + JSON.stringify(paired).slice(0, 200));
  const after = await register({ device_id: first.device_id, device_token: first.device_token, device_info: { app_version: 'test' } });
  assert.ok(after && after.device_id, 'reconnected after pairing');
  assert.equal(after.pair_link, undefined, 'a paired screen gets no pairing link');
  assert.equal(after.status, 'online', 'a claimed screen reconnects online');
});

test('GET /api/pair-qr.png draws any well-formed code without looking it up, and refuses anything else', async () => {
  const a = await fetch(`${srv.base}/api/pair-qr.png?code=123456`);
  assert.equal(a.status, 200);
  assert.match(a.headers.get('content-type') || '', /image\/png/);
  assert.equal(a.headers.get('cache-control'), 'no-store');
  const bytes = Buffer.from(await a.arrayBuffer());
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  // A code nobody registered answers the same way: no oracle for which codes exist.
  const b = await fetch(`${srv.base}/api/pair-qr.png?code=999998`);
  assert.equal(b.status, 200);
  for (const bad of ['12345', 'abcdef', '1234567', '%3Cscript%3E', '']) {
    const r = await fetch(`${srv.base}/api/pair-qr.png?code=${bad}`);
    assert.equal(r.status, 400, `refused ${bad}`);
  }
  const arr = await fetch(`${srv.base}/api/pair-qr.png?code=123456&code=654321`);
  assert.equal(arr.status, 400, 'a repeated parameter (an array) is refused');
});

test('server with ST_HIDE_PAIRING_QR=true omits pair_link, answers 404 on /api/pair-qr.png, and still pairs by 6-digit code', async () => {
  const hiddenSrv = await startServer('pair-link-qr-hidden', { APP_URL, ST_HIDE_PAIRING_QR: 'true' });
  try {
    const code = code6();
    const first = await register({ pairing_code: code, device_info: { app_version: 'test' } }, hiddenSrv.base);
    assert.ok(first && first.device_id, 'registered');
    assert.equal(first.status, 'provisioning');
    assert.equal(first.pair_link, undefined, 'no pair_link on first register');

    const again = await register({ device_id: first.device_id, device_token: first.device_token, device_info: { app_version: 'test' } }, hiddenSrv.base);
    assert.ok(again && again.device_id, 'reconnected');
    assert.equal(again.pair_link, undefined, 'no pair_link on reconnect while unpaired');
    assert.equal(again.status, 'provisioning', 'unclaimed reconnect is provisioning without a QR link too');

    const png = await fetch(`${hiddenSrv.base}/api/pair-qr.png?code=${code}`);
    assert.equal(png.status, 404, '/api/pair-qr.png answers 404');
    assert.deepEqual(await png.json(), { error: 'Not found' });
    const badPng = await fetch(`${hiddenSrv.base}/api/pair-qr.png?code=bad`);
    assert.equal(badPng.status, 404, '/api/pair-qr.png answers 404 regardless of query');

    const paired = await hiddenSrv.api('POST', '/provision/pair', { pairing_code: code, name: 'Code-only screen' });
    assert.equal(paired && paired.id, first.device_id, '6-digit code pairing still works');
  } finally {
    hiddenSrv.stop();
  }
});

test('the pair endpoint still locks out wrong codes (the deep link adds no way around it)', async () => {
  // The /api/provision limiter (20/min per network) and the failed-guess lockout both answer 429. The
  // test above already spent one of this minute's requests on a real pairing.
  const statuses = [];
  for (let i = 0; i < 7; i++) {
    const r = await fetch(`${srv.base}/api/provision/pair`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + srv.token },
      body: JSON.stringify({ pairing_code: String(100000 + i) }),
    });
    statuses.push(r.status);
  }
  assert.ok(statuses.every((s) => s === 404 || s === 429), 'never anything but not-found or refused: ' + statuses.join(','));
  assert.ok(statuses.filter((s) => s === 404).length <= 5, 'at most five guesses: ' + statuses.join(','));
  assert.deepEqual(statuses.slice(-2), [429, 429], 'then refused: ' + statuses.join(','));
});

test('browser: the web player shows the QR beside its code, and the deep link only pairs on Connect', { skip: SKIP, timeout: 120000 }, async () => {
  // A fresh server: the lockout test above spent this address's pairing budget on purpose.
  const s2 = await startServer('pair-link-qr-ui', { APP_URL });
  const browser = await launch();
  try {
    const p = await playerPage(browser);
    await p.setViewport({ width: 1280, height: 720 });
    await p.goto(`${s2.base}/player`, { waitUntil: 'domcontentloaded' });
    const code = await waitFor(() => player(p, 'socket && socket.connected && config.pairingCode'), 30000);
    assert.ok(code, 'the player shows a pairing code');
    const qrShown = await waitFor(() => p.evaluate(() => {
      const box = document.getElementById('pairingQr');
      const c = box && box.querySelector('canvas');
      return !!(c && box.style.display !== 'none' && c.width > 100);
    }), 15000);
    assert.ok(qrShown, 'the QR canvas is drawn beside the code');
    assert.equal(await p.evaluate(() => document.getElementById('pairingCode').textContent), code, 'the code stays on screen');
    assert.deepEqual(p.errors, [], 'the player never threw');

    // Signed out: the link goes through the sign-in and comes back to the dialog.
    const d = await browser.newPage();
    d.errors = [];
    d.on('pageerror', (e) => d.errors.push(e.message));
    // Everything the dashboard page said, so a failure explains itself (see dashboardState below).
    const dlog = [];
    const note = (line) => { dlog.push(`${new Date().toISOString().slice(11, 23)} ${line}`); if (dlog.length > 200) dlog.shift(); };
    d.on('console', (m) => note(`console.${m.type()}: ${m.text()}`));
    d.on('requestfailed', (r) => note(`requestfailed ${r.url()} ${(r.failure() || {}).errorText || ''}`));
    d.on('response', (r) => { if (r.status() >= 400) note(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`); });
    d.on('framenavigated', (f) => { if (f === d.mainFrame()) note(`navigated ${f.url()}`); });
    // Requests the page started and has not seen finish or fail: what a stuck navigation waits on.
    const pending = new Map();
    d.on('request', (r) => { pending.set(r, Date.now()); if (r.isNavigationRequest()) note(`nav request ${r.method()} ${r.url()}`); });
    d.on('requestfinished', (r) => pending.delete(r));
    d.on('requestfailed', (r) => pending.delete(r));
    // Service workers: the player's (root scope) and the dashboard's (/app). A navigation in a scope
    // whose worker is mid-swap waits for it to activate, so the log says when each one moved.
    const cdp = await d.createCDPSession();
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      for (const v of versions) note(`sw ${v.scriptURL.replace(s2.base, '')} v${v.versionId} ${v.status}/${v.runningStatus}`);
    });
    cdp.on('ServiceWorker.workerErrorReported', ({ errorMessage }) => note(`sw error ${errorMessage.errorMessage} ${errorMessage.sourceURL}`));
    await cdp.send('ServiceWorker.enable');
    const within = (pr, ms) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error(`no answer in ${ms} ms`)), ms))]);
    const dashboardState = async () => {
      let page = null;
      try {
        page = await within(d.evaluate(() => ({
          url: location.href,
          readyState: document.readyState,
          stash: (() => { try { return sessionStorage.getItem('st_pending_pair'); } catch (e) { return 'unreadable: ' + e.message; } })(),
          token: !!localStorage.getItem('token'),
          user: !!localStorage.getItem('user'),
          overlays: [...document.querySelectorAll('.modal-overlay')].map((o) => `${o.id || '-'}.${o.className}[${o.style.display}]`),
          pairCode: (document.getElementById('pairLinkCode') || {}).value,
          app: ((document.getElementById('app') || {}).innerHTML || '').replace(/\s+/g, ' ').slice(0, 300),
          sw: navigator.serviceWorker && navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null,
        })), 5000);
      } catch (e) { page = { evaluateFailed: e.message }; }
      const now = Date.now();
      const open = [...pending].map(([r, t]) => `${now - t} ms ${r.method()} ${r.url()}${r.isNavigationRequest() ? ' (navigation)' : ''}`);
      let serverLog = '';
      try { serverLog = require('node:fs').readFileSync(s2.dataDir + '.log', 'utf8').slice(-1500); } catch { /* */ }
      return '\n--- dashboard page ---\n' + JSON.stringify(page, null, 1) + '\n--- page errors ---\n' + d.errors.join('\n')
        + '\n--- requests still open ---\n' + open.join('\n')
        + '\n--- page log ---\n' + dlog.join('\n') + '\n--- server log (tail) ---\n' + serverLog;
    };
    // A navigation that does not reach DOMContentLoaded fails with the state of the page, not a bare
    // "Navigation timeout" (CI, Node 22.14.0, the signed-in load below).
    const nav = async (url, how = 'goto') => {
      note(`test ${how} ${url.replace(s2.base, '')}`);
      try {
        await (how === 'reload' ? d.reload({ waitUntil: 'domcontentloaded' }) : d.goto(url, { waitUntil: 'domcontentloaded' }));
      } catch (e) {
        throw new Error(`${how} ${url.replace(s2.base, '')}: ${e.message}` + await dashboardState());
      }
    };
    const expectDialog = async (got, msg, want = code) => assert.equal(got, want, got === want ? msg : msg + await dashboardState());
    await nav(`${s2.base}/app#/pair?code=${code}`);
    await waitFor(() => d.evaluate(() => location.hash.startsWith('#/login')), 15000);
    const stashed = await d.evaluate(() => JSON.parse(sessionStorage.getItem('st_pending_pair') || 'null'));
    assert.equal(await d.evaluate(() => localStorage.getItem('st_pending_pair')), null, 'never in localStorage');
    assert.equal(stashed && stashed.code, code, 'the code is kept across the sign-in');
    // Signing in ends with a fresh load of the dashboard (the SSO round trip included).
    await d.evaluate((tok) => { localStorage.setItem('token', tok); localStorage.setItem('rd_onboarded', '1'); }, s2.token);
    await nav(`${s2.base}/app?signed-in=1#/`);
    const dialogCode = () => waitFor(() => d.evaluate(() => {
      const m = document.getElementById('pairLinkModal');
      const i = document.getElementById('pairLinkCode');
      return m && i && i.value ? i.value : null;
    }), 45000);
    await expectDialog(await dialogCode(), 'the dialog opens with the code filled in');

    // The player and the dashboard keep separate service workers. Both used to take the root scope,
    // so every dashboard load swapped out the player's worker, and a navigation that met the swap
    // waited for it to activate: the signed-in load above timed out at 30 s in CI (Node 22.14.0).
    const regs = await waitFor(() => d.evaluate(async () => {
      const all = await navigator.serviceWorker.getRegistrations();
      const list = all.map((r) => {
        const w = r.active || r.waiting || r.installing;
        return `${new URL(r.scope).pathname} ${w ? new URL(w.scriptURL).pathname : '-'}`;
      }).sort();
      return list.includes('/app /sw-admin.js') ? list : null;
    }), 10000);
    assert.deepEqual(regs, ['/ /sw.js', '/app /sw-admin.js'], 'one registration each: ' + JSON.stringify(regs));

    // The page can go away before the person answers (a sign-in's last load, a reload). The code was
    // deleted on first read and the next page found nothing (CI, Node 22.14.0): it is now kept until
    // the dialog is closed, and the next page opens the dialog again.
    await nav(d.url(), 'reload');
    await expectDialog(await dialogCode(), 'a reload before answering opens the dialog again');
    assert.equal(await d.evaluate(() => document.querySelectorAll('#pairLinkModal').length), 1, 'one dialog, not one per route()');

    // Nothing is paired just by opening the link.
    const before = await s2.api('GET', '/devices');
    const list = Array.isArray(before) ? before : (before.devices || []);
    assert.ok(!list.some((x) => x.status !== 'provisioning' && x.name === 'Scanned screen'), 'not paired yet');
    assert.equal(await player(p, '!!config.paired'), false, 'the player is still unpaired');

    await d.type('#pairLinkName', 'Scanned screen');
    await d.click('#pairLinkConfirm');
    const paired = await waitFor(() => player(p, 'config.paired'), 20000);
    assert.ok(paired, 'Connect pairs the screen');
    // The screen hears it is paired (over its socket) before this page has read the answer to its own
    // request, which is what closes the dialog: wait for the close, do not sample it.
    assert.equal(await waitFor(() => d.evaluate(() => !document.getElementById('pairLinkModal')), 10000), true, 'the dialog closes');
    assert.equal(await d.evaluate(() => sessionStorage.getItem('st_pending_pair')), null, 'the code is forgotten once used');
    assert.deepEqual(d.errors, [], 'the dashboard never threw');

    // /me unavailable: the dialog cannot say which workspace, so Connect stays disabled.
    await d.setRequestInterception(true);
    const blockMe = (r) => (/\/api\/auth\/me(\?|$)/.test(r.url()) ? r.abort() : r.continue());
    d.on('request', blockMe);
    await nav(`${s2.base}/app?nome=1#/pair?code=123456`);
    const disabled = await waitFor(() => d.evaluate(() => {
      const b = document.getElementById('pairLinkConfirm');
      return b && document.getElementById('pairLinkNoWs') ? String(b.disabled) : null;
    }), 20000);
    assert.equal(disabled, 'true', 'no workspace shown, so Connect is disabled');
    d.off('request', blockMe);
    await d.setRequestInterception(false);

    // A malformed link never opens the dialog.
    await nav(`${s2.base}/app?bad=1#/pair?code=12<b>3`);
    await waitFor(() => d.evaluate(() => location.hash === '#/'), 15000);
    assert.equal(await d.evaluate(() => !!document.getElementById('pairLinkModal')), false, 'no dialog for a bad code');

    // The Socket.IO client is a separate <script>. When that one request failed, io() threw at the
    // top of app.js before route() ran, so a signed-in page stayed blank and the link opened nothing.
    // That is one way to the CI failure on Node 22.14.0 (code still stashed, no dialog in 45 s); if it
    // fails some other way, dashboardState() in the message says how.
    let ioAsked = 0;
    const failIoOnce = (r) => {
      if (/\/socket\.io\/socket\.io\.js(\?|$)/.test(r.url()) && ioAsked++ === 0) return r.abort();
      return r.continue();
    };
    await d.setRequestInterception(true);
    d.on('request', failIoOnce);
    d.errors.length = 0;
    const noIoCode = code6();
    await nav(`${s2.base}/app?noio=1#/pair?code=${noIoCode}`);
    const noIoDialog = await waitFor(() => d.evaluate(() => {
      const i = document.getElementById('pairLinkCode');
      return document.getElementById('pairLinkModal') && i && i.value ? i.value : null;
    }), 20000);
    await expectDialog(noIoDialog, 'a failed Socket.IO client does not stop the page', noIoCode);
    assert.ok(await waitFor(() => d.evaluate(() => typeof window.io === 'function'), 15000), 'the client is fetched again');
    assert.ok(ioAsked >= 2, 'asked for the client again: ' + ioAsked);
    assert.deepEqual(d.errors, [], 'nothing thrown');
    d.off('request', failIoOnce);
    await d.setRequestInterception(false);
  } finally {
    try { await browser.close(); } catch { /* */ }
    s2.stop();
  }
});
