'use strict';

/*
 * An upload that takes several requests stays in the workspace it started in.
 *
 * The dashboard keeps its token in localStorage, which every tab shares, and the server takes the
 * workspace from the token. Release review 2026-12-17 (identity track): one operator, a member of
 * workspaces A and B, started a 21-file upload in A (two requests of up to 20 files); between the
 * two requests they switched to B in a second tab. 20 files landed in A, the 21st in B, and the tab
 * said all 21 were uploaded. The Content Library queue (one resumable upload per file) sent every
 * file after the switch to B, and a switch in the middle of a file failed it as "no such upload".
 *
 * Each case holds one request of the upload with request interception, switches workspace in a
 * second tab with the real workspace switcher while it is held, then lets it go. Deterministic: no
 * timing window. A same-workspace token refresh in the middle must still finish the upload.
 *
 * Skips cleanly when there is no Chrome or no puppeteer-core, like the other browser suites.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, sleep, waitFor, startServer, launch } = require('./helpers/web-player-e2e');

let srv, browser, wsA, wsB, operator;

async function call(method, p, token, body, extra = {}) {
  const r = await fetch(srv.base + '/api' + p, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${text.slice(0, 300)}`);
  return json;
}
const claims = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));

before(async () => {
  if (SKIP) return;
  srv = await startServer('upload-ws-switch');
  wsA = claims(srv.token).current_workspace_id;
  await call('PATCH', `/workspaces/${wsA}`, srv.token, { name: 'Workspace A' });
  const created = await call('POST', '/workspaces', srv.token, { name: 'Workspace B' });
  wsB = created.id || (created.workspace && created.workspace.id);
  assert.ok(wsA && wsB && wsA !== wsB, 'two workspaces');
  // The operator: an editor in both, not a platform admin (the first account is).
  const email = `operator${Date.now()}@x.test`;
  operator = await call('POST', '/auth/register', null, { email, password: 'Passw0rd123' });
  for (const ws of [wsA, wsB]) {
    const inv = await call('POST', `/workspaces/${ws}/invites`, srv.token, { email, role: 'workspace_editor' });
    await call('POST', `/auth/accept-invite/${inv.id}`, operator.token);
  }
  await call('PUT', '/auth/me', operator.token, { ui_mode: 'advanced' });
  browser = await launch();
});
after(async () => {
  try { if (browser) await browser.close(); } catch { /* */ }
  if (srv) srv.stop();
});

/** Names of the operator's content in one workspace, asked of the server for exactly that workspace. */
async function namesIn(ws, prefix) {
  const rows = await call('GET', '/content?include_expired=1', operator.token, undefined, { 'X-Workspace-Id': ws });
  const list = Array.isArray(rows) ? rows : (rows.items || []);
  return list.map((c) => c.filename || c.name).filter((n) => String(n).startsWith(prefix)).sort();
}

/**
 * A fresh browser context (its own localStorage) signed in as the operator in workspace A, with
 * `hold(request)` deciding which one request of the upload to keep until release() is called.
 */
async function session(hold) {
  const tokenA = (await call('POST', '/auth/switch-workspace', operator.token, { workspace_id: wsA })).token;
  const me = await call('GET', '/auth/me', tokenA);
  const ctx = await browser.createBrowserContext();
  const tab1 = await ctx.newPage();
  await tab1.setViewport({ width: 1440, height: 900 });
  await tab1.goto(`${srv.base}/app#/login`, { waitUntil: 'domcontentloaded' });
  await tab1.evaluate((t, u) => { localStorage.setItem('token', t); localStorage.setItem('user', JSON.stringify(u)); localStorage.setItem('rd_onboarded', '1'); }, tokenA, me);
  await tab1.goto(`${srv.base}/app#/`, { waitUntil: 'networkidle2' });

  let held = null, matched = 0;
  const seen = [];
  await tab1.setRequestInterception(true);
  tab1.on('request', (r) => {
    if (/\/api\/content/.test(r.url()) && r.method() !== 'GET') {
      const auth = r.headers().authorization || '';
      let ws = null; try { ws = claims(auth.split(' ')[1]).current_workspace_id; } catch { /* */ }
      seen.push({ method: r.method(), path: new URL(r.url()).pathname, ws: ws === wsA ? 'A' : ws === wsB ? 'B' : ws });
    }
    if (hold.match(r) && ++matched === (hold.nth || 1) && !held) { held = r; return; }
    r.continue();
  });

  async function switchToBInSecondTab() {
    const tab2 = await ctx.newPage();
    await tab2.setViewport({ width: 1440, height: 900 });
    await tab2.goto(`${srv.base}/app#/`, { waitUntil: 'networkidle2' });
    await tab2.waitForSelector('.workspace-switcher-button', { timeout: 15000 });
    await tab2.$eval('.workspace-switcher-button', (b) => b.click());
    await tab2.waitForSelector(`.workspace-switcher-item[data-workspace-id="${wsB}"]`, { timeout: 5000 });
    await tab2.$eval(`.workspace-switcher-item[data-workspace-id="${wsB}"]`, (b) => b.click());
    const switched = await waitFor(async () => {
      const t = await tab1.evaluate(() => localStorage.getItem('token'));
      return claims(t).current_workspace_id === wsB;
    }, 15000);
    assert.ok(switched, 'the second tab switched the shared token to workspace B');
  }

  return {
    tab1, ctx, seen, switchToBInSecondTab,
    heldRequest: () => waitFor(async () => held, 30000),
    release: () => held.continue(),
    close: () => ctx.close().catch(() => {}),
  };
}

// In the page: n small distinct PNGs (or one big one of several 1 MB chunks) named <prefix>-NN.png.
function makeFilesSource() {
  return `window.__mkFiles = async (prefix, n, size) => {
    const out = [];
    for (let i = 1; i <= n; i++) {
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      const g = c.getContext('2d');
      if (size > 100) {
        const img = g.createImageData(size, size);
        for (let o = 0; o < img.data.length; o += 65536) crypto.getRandomValues(img.data.subarray(o, Math.min(o + 65536, img.data.length)));
        for (let o = 3; o < img.data.length; o += 4) img.data[o] = 255;
        g.putImageData(img, 0, 0);
      } else {
        g.fillStyle = 'rgb(' + (i * 37 % 256) + ',' + (i * 91 % 256) + ',' + (i * 53 % 256) + ')'; g.fillRect(0, 0, size, size);
      }
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      out.push(new File([blob], prefix + '-' + String(i).padStart(2, '0') + '.png', { type: 'image/png' }));
    }
    return out;
  };`;
}

const isBatchPost = (r) => r.method() === 'POST' && /\/api\/content$/.test(r.url());

test('a 21-file upload (two requests) with a switch to B in another tab stops, and none of it lands in B', { skip: SKIP, timeout: 120000 }, async () => {
  const s = await session({ match: isBatchPost });
  try {
    await s.tab1.evaluate(makeFilesSource());
    await s.tab1.evaluate(async () => {
      const files = await window.__mkFiles('batch', 21, 32);
      const { api } = await import('/js/api.js');
      window.__out = null;
      api.uploadContent(files, () => {})
        .then((r) => { window.__out = { ok: true, count: Array.isArray(r) ? r.length : 1 }; })
        .catch((e) => { window.__out = { ok: false, message: e.message, code: e.code || null }; });
    });
    assert.ok(await s.heldRequest(), 'the first request (20 files) was sent');
    await s.switchToBInSecondTab();
    s.release();
    const out = await waitFor(() => s.tab1.evaluate(() => window.__out), 30000);
    assert.ok(out, 'the upload settled');

    assert.deepEqual(await namesIn(wsB, 'batch-'), [], 'nothing from the upload is in workspace B');
    assert.equal((await namesIn(wsA, 'batch-')).length, 20, 'the first 20 are in workspace A, where it started');
    assert.equal(s.seen.filter((q) => q.ws === 'B').length, 0, 'no upload request went out with the workspace B token');
    assert.equal(out.ok, false, 'it does not report all 21 as uploaded');
    assert.equal(out.code, 'workspace_changed');
    assert.match(out.message, /20 of 21/, 'the message says how many landed');
    assert.match(out.message, /Workspace A/, 'and where');
    assert.match(out.message, /another tab/, 'and why it stopped');
  } finally { await s.close(); }
});

test('Content Library queue: files queued in A are not sent to B after a switch in another tab', { skip: SKIP, timeout: 120000 }, async () => {
  const s = await session({ match: (r) => r.method() === 'POST' && /\/api\/content\/uploads\/[^/]+\/finalize$/.test(r.url()) });
  try {
    await s.tab1.evaluate(makeFilesSource());
    await s.tab1.evaluate(async () => {
      const files = await window.__mkFiles('queue', 3, 32);
      const q = await import('/js/components/library/upload-queue.js');
      window.__q = q;
      q.enqueue(files, { folderId: null, folderLabel: '' });
    });
    assert.ok(await s.heldRequest(), 'the first file reached its finalize');
    await s.switchToBInSecondTab();
    s.release();
    assert.ok(await waitFor(() => s.tab1.evaluate(() => window.__q.activeCount() === 0), 30000), 'the queue finished');
    await sleep(200);

    assert.deepEqual(await namesIn(wsB, 'queue-'), [], 'nothing from the queue is in workspace B');
    assert.deepEqual(await namesIn(wsA, 'queue-'), ['queue-01.png'], 'the file that was finishing is in A');
    assert.equal(s.seen.filter((q) => q.ws === 'B').length, 0, 'no upload request went out with the workspace B token');
    const tray = await s.tab1.evaluate(() => [...document.querySelectorAll('#libUploadTray .lib-tray-item')]
      .map((li) => ({ name: li.querySelector('.lib-tray-name').textContent, cls: li.className, meta: li.querySelector('.lib-tray-meta').textContent })));
    assert.equal(tray.length, 3);
    assert.match(tray[0].cls, /is-ready/);
    for (const it of tray.slice(1)) {
      assert.match(it.cls, /is-failed/, `${it.name} is shown as not uploaded`);
      assert.match(it.meta, /switched in another tab/, `${it.name} says why`);
      assert.match(it.meta, /Workspace A/, `${it.name} says where to go back to`);
    }
  } finally { await s.close(); }
});

test('Content Library queue: a switch in the middle of a file stops it with the reason and gives the session back', { skip: SKIP, timeout: 120000 }, async () => {
  // The second PATCH of a file of several 1 MB chunks is held.
  const s = await session({ match: (r) => r.method() === 'PATCH' && /\/api\/content\/uploads\/[^/]+$/.test(r.url()), nth: 2 });
  try {
    await s.tab1.evaluate(makeFilesSource());
    await s.tab1.evaluate(async () => {
      const files = await window.__mkFiles('midfile', 1, 1200);
      const q = await import('/js/components/library/upload-queue.js');
      window.__q = q;
      q.enqueue(files, { folderId: null, folderLabel: '' });
    });
    assert.ok(await s.heldRequest(), 'the second chunk was sent');
    await s.switchToBInSecondTab();
    s.release();
    assert.ok(await waitFor(() => s.tab1.evaluate(() => window.__q.activeCount() === 0), 30000), 'the queue finished');
    await sleep(200);

    assert.deepEqual(await namesIn(wsB, 'midfile-'), [], 'nothing in B');
    assert.deepEqual(await namesIn(wsA, 'midfile-'), [], 'and no half file in A');
    assert.equal(s.seen.filter((q) => q.ws === 'B').length, 0, 'no request with the workspace B token');
    assert.ok(s.seen.some((q) => q.method === 'DELETE' && q.ws === 'A'), 'the half-sent session is given back in A');
    const meta = await s.tab1.evaluate(() => document.querySelector('#libUploadTray .lib-tray-item .lib-tray-meta').textContent);
    assert.match(meta, /switched in another tab/, 'the file says why it stopped, not "no such upload"');
  } finally { await s.close(); }
});

test('a fresh token for the SAME workspace in the middle of an upload does not stop it', { skip: SKIP, timeout: 120000 }, async () => {
  const s = await session({ match: isBatchPost });
  try {
    await s.tab1.evaluate(makeFilesSource());
    await s.tab1.evaluate(async () => {
      const files = await window.__mkFiles('refresh', 21, 32);
      const { api } = await import('/js/api.js');
      window.__out = null;
      api.uploadContent(files, () => {})
        .then((r) => { window.__out = { ok: true, count: Array.isArray(r) ? r.length : 1 }; })
        .catch((e) => { window.__out = { ok: false, message: e.message, code: e.code || null }; });
    });
    assert.ok(await s.heldRequest());
    // Another tab re-selecting A mints a new token for A (the old one stays valid).
    const fresh = (await call('POST', '/auth/switch-workspace', operator.token, { workspace_id: wsA })).token;
    await s.tab1.evaluate((t) => localStorage.setItem('token', t), fresh);
    s.release();
    const out = await waitFor(() => s.tab1.evaluate(() => window.__out), 30000);
    assert.deepEqual(out, { ok: true, count: 21 }, 'all 21 uploaded');
    assert.equal((await namesIn(wsA, 'refresh-')).length, 21, 'all in A');
    assert.deepEqual(await namesIn(wsB, 'refresh-'), []);
  } finally { await s.close(); }
});
